import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  OnGatewayInit,
  OnGatewayConnection,
  OnGatewayDisconnect,
  ConnectedSocket,
  MessageBody,
  WsException,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { config as loadDotEnv } from 'dotenv';
import { AuthService, TokenPayload } from '../auth/auth.service';
import { DeviceAccessService } from '../common/auth/device-access.service';

// Gateway decorator options are evaluated before AppModule's ConfigModule.forRoot().
loadDotEnv();

interface SocketUser {
  id: string;
  email: string;
  name?: string | null;
  role: string;
}

function wsCorsOrigin() {
  const v = (process.env.CORS_ORIGIN || '*').trim();
  if (!v || v === '*') return true;
  const parts = v.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length === 1 ? parts[0] : parts;
}

@WebSocketGateway({
  cors: { origin: wsCorsOrigin(), credentials: false },
  namespace: '/sv-health',
})
export class WebsocketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(WebsocketGateway.name);

  constructor(
    private jwt: JwtService,
    private auth: AuthService,
    private access: DeviceAccessService,
  ) {}

  afterInit(server: Server) {
    this.logger.log('WebSocket gateway initialized');
    server.use(async (socket, next) => {
      try {
        const user = await this.authenticateSocket(socket);
        socket.data.user = user;
        next();
      } catch (error) {
        next(error as Error);
      }
    });
  }

  private extractToken(socket: Socket): string | null {
    const authToken = (socket.handshake.auth as Record<string, unknown> | undefined)?.token;
    if (typeof authToken === 'string' && authToken.trim()) return authToken.trim();

    const header = socket.handshake.headers.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      return header.slice('Bearer '.length).trim();
    }
    return null;
  }

  private async authenticateSocket(socket: Socket): Promise<SocketUser> {
    const token = this.extractToken(socket);
    if (!token) throw new Error('Unauthorized');
    const payload = this.jwt.verify<TokenPayload>(token);
    const user = await this.auth.validateUser(payload.userId);
    return user as SocketUser;
  }

  async handleConnection(client: Socket) {
    if (!client.data?.user) {
      this.logger.warn(`Unauthenticated WebSocket connection rejected: ${client.id}`);
      client.disconnect(true);
      return;
    }
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('subscribe:device')
  async handleSubscribeDevice(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { deviceId: string },
  ) {
    const deviceId = typeof data?.deviceId === 'string' ? data.deviceId : '';
    const user = client.data?.user as SocketUser | undefined;
    if (!user) throw new WsException('Unauthorized');
    if (!deviceId) throw new WsException('deviceId required');
    const allowed = user.role === 'ADMIN' || (await this.access.canAccess(user.id, deviceId));
    if (!allowed) throw new WsException('Forbidden');
    const room = `device:${deviceId}`;
    await client.join(room);
    this.logger.log(`Client ${client.id} subscribed to ${room}`);
    return { ok: true, room };
  }

  @SubscribeMessage('unsubscribe:device')
  async handleUnsubscribeDevice(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { deviceId: string },
  ) {
    const deviceId = typeof data?.deviceId === 'string' ? data.deviceId : '';
    const user = client.data?.user as SocketUser | undefined;
    if (!user) throw new WsException('Unauthorized');
    if (!deviceId) throw new WsException('deviceId required');
    const allowed = user.role === 'ADMIN' || (await this.access.canAccess(user.id, deviceId));
    if (!allowed) throw new WsException('Forbidden');
    const room = `device:${deviceId}`;
    await client.leave(room);
    return { ok: true };
  }

  // Per-device rooms prevent cross-device data leaks; never emit namespace-wide.
  emitDeviceStatusUpdated(deviceId: string, payload: any) {
    const room = `device:${deviceId}`;
    this.server.to(room).emit('device.status.updated', payload);
  }

  emitHealthRecordCreated(payload: any) {
    const room = `device:${payload.deviceId}`;
    this.server.to(room).emit('health.record.created', payload);
  }

  emitMotionRecordCreated(payload: any) {
    const room = `device:${payload.deviceId}`;
    this.server.to(room).emit('motion.record.created', payload);
  }

  emitAlertCreated(payload: any) {
    const room = `device:${payload.deviceId}`;
    this.server.to(room).emit('alert.created', payload);
  }

  emitAlertDeliveryUpdated(alertId: string, payload: { alertId: string; deliveryState: string; [key: string]: any }, deviceId?: string) {
    const id = deviceId || payload.alertId;
    if (!id) return;
    const room = deviceId ? `device:${deviceId}` : undefined;
    const body = { ...payload, deviceId: deviceId || undefined };
    if (room) this.server.to(room).emit('alert.delivery.updated', body);
  }

  emitAlertLifecycleUpdated(payload: {
    alertId: string;
    deviceId: string;
    eventId?: string;
    lifecycleState: string;
    previousLifecycleState: string;
    actorUserId?: string | null;
    actorRole?: string | null;
    lifecycleUpdatedAt?: string | null;
    caregiverAcknowledgedAt?: string | null;
    deliveryState?: string;
    alertType?: string;
  }) {
    if (!payload?.deviceId) return;
    const room = `device:${payload.deviceId}`;
    this.server.to(room).emit('alert.lifecycle.updated', payload);
  }

  emitDeviceDisconnected(deviceId: string) {
    const room = `device:${deviceId}`;
    this.server.to(room).emit('device.disconnected', { deviceId, at: new Date().toISOString() });
  }
}