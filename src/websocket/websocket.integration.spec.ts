import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from '../auth/auth.service';
import { DeviceAccessService } from '../common/auth/device-access.service';
import { WebsocketGateway } from './websocket.gateway';

// The browser client vendored in assets is the same socket.io-client build as
// the one shipped with socket.io; no new backend dependency is needed.
const { io } = require('../../public/assets/js/socket.io.min.js');

jest.setTimeout(20000);

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('WebSocket authentication and reconnection (integration)', () => {
  let app: INestApplication;
  let gateway: WebsocketGateway;
  let url: string;

  const jwtVerify = jest.fn((token: string) => {
    if (token === 'valid-token') return { userId: 'u1', email: 'u@e.com', role: 'USER' };
    throw new Error('invalid token');
  });
  const validateUser = jest.fn(async (userId: string) => ({
    id: userId,
    email: 'u@e.com',
    name: 'Test User',
    role: 'USER',
  }));
  const canAccess = jest.fn(async (_userId: string, deviceId: string) =>
    deviceId === 'owned' || deviceId === 'other-owned',
  );

  const connect = (auth: Record<string, unknown>): Promise<any> =>
    new Promise((resolve, reject) => {
      const socket = io(`${url}/sv-health`, {
        auth,
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
      });
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', (error: Error) => {
        socket.close();
        reject(error);
      });
    });

  const nextEvent = (socket: any, event: string, timeoutMs = 3000): Promise<any> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off(event, handler);
        reject(new Error(`Timed out waiting for ${event}`));
      }, timeoutMs);
      const handler = (payload: any) => {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      };
      socket.on(event, handler);
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        WebsocketGateway,
        { provide: JwtService, useValue: { verify: jwtVerify } },
        { provide: AuthService, useValue: { validateUser } },
        { provide: DeviceAccessService, useValue: { canAccess } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.listen(0);
    gateway = app.get(WebsocketGateway);
    const address = app.getHttpServer().address();
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    jwtVerify.mockClear();
    validateUser.mockClear();
    canAccess.mockClear();
  });

  it('rejects an anonymous connection', async () => {
    await expect(connect({})).rejects.toThrow('Unauthorized');
  });

  it('rejects an invalid token', async () => {
    await expect(connect({ token: 'bad-token' })).rejects.toThrow('invalid token');
    expect(jwtVerify).toHaveBeenCalledWith('bad-token');
    expect(validateUser).not.toHaveBeenCalled();
  });

  it('accepts a valid token and delivers events only to authorized device rooms', async () => {
    const socket = await connect({ token: 'valid-token' });

    const ownedEvent = nextEvent(socket, 'device.status.updated');
    socket.emit('subscribe:device', { deviceId: 'owned' });
    await delay(100);
    gateway.emitDeviceStatusUpdated('owned', { deviceId: 'owned', state: 'BLE_CONNECTED' });
    await expect(ownedEvent).resolves.toMatchObject({ deviceId: 'owned' });

    const unsubscribedListener = jest.fn();
    socket.on('device.status.updated', unsubscribedListener);
    socket.emit('subscribe:device', { deviceId: 'other' });
    await delay(100);
    gateway.emitDeviceStatusUpdated('other', { deviceId: 'other', state: 'BLE_CONNECTED' });
    await delay(150);

    expect(canAccess).toHaveBeenCalledWith('u1', 'other');
    expect(unsubscribedListener).not.toHaveBeenCalled();
    socket.close();
  });

  it('emits alert lifecycle and backward-compatible delivery updates only to the authorized device room', async () => {
    const ownerSocket = await connect({ token: 'valid-token' });
    const otherSocket = await connect({ token: 'valid-token' });

    const ownerLifecycle = jest.fn();
    const ownerDelivery = jest.fn();
    const otherLifecycle = jest.fn();
    const otherDelivery = jest.fn();
    ownerSocket.on('alert.lifecycle.updated', ownerLifecycle);
    ownerSocket.on('alert.delivery.updated', ownerDelivery);
    otherSocket.on('alert.lifecycle.updated', otherLifecycle);
    otherSocket.on('alert.delivery.updated', otherDelivery);

    ownerSocket.emit('subscribe:device', { deviceId: 'owned' });
    // Authorized for a different device only; must never receive 'owned' events.
    otherSocket.emit('subscribe:device', { deviceId: 'other-owned' });
    await delay(150);

    expect(canAccess).toHaveBeenCalledWith('u1', 'owned');
    expect(canAccess).toHaveBeenCalledWith('u1', 'other-owned');

    const lifecycle = {
      alertId: 'a-lifecycle',
      deviceId: 'owned',
      eventId: 'WATCH_001:boot_abc:1',
      lifecycleState: 'ACKNOWLEDGED',
      previousLifecycleState: 'OPEN',
      actorUserId: 'cg1',
      actorRole: 'CAREGIVER',
      lifecycleUpdatedAt: '2026-11-30T00:00:00.000Z',
      caregiverAcknowledgedAt: '2026-11-30T00:00:00.000Z',
      deliveryState: 'REMOTE_NOTIFICATION_CONFIRMED',
      alertType: 'SOS',
    };
    gateway.emitAlertLifecycleUpdated(lifecycle);
    gateway.emitAlertDeliveryUpdated(lifecycle.alertId, {
      alertId: lifecycle.alertId,
      deliveryState: lifecycle.deliveryState,
      caregiverAcknowledgedAt: lifecycle.caregiverAcknowledgedAt,
      lifecycleState: lifecycle.lifecycleState,
      lifecycleUpdatedAt: lifecycle.lifecycleUpdatedAt,
    } as any, lifecycle.deviceId);
    await delay(150);

    expect(ownerLifecycle).toHaveBeenCalledTimes(1);
    expect(ownerLifecycle).toHaveBeenCalledWith(expect.objectContaining({
      alertId: 'a-lifecycle',
      deviceId: 'owned',
      lifecycleState: 'ACKNOWLEDGED',
      previousLifecycleState: 'OPEN',
    }));
    expect(ownerDelivery).toHaveBeenCalledTimes(1);
    expect(ownerDelivery).toHaveBeenCalledWith(expect.objectContaining({
      alertId: 'a-lifecycle',
      deviceId: 'owned',
      deliveryState: 'REMOTE_NOTIFICATION_CONFIRMED',
      lifecycleState: 'ACKNOWLEDGED',
      caregiverAcknowledgedAt: '2026-11-30T00:00:00.000Z',
    }));

    expect(otherLifecycle).not.toHaveBeenCalled();
    expect(otherDelivery).not.toHaveBeenCalled();

    ownerSocket.close();
    otherSocket.close();
  });

  it('reconnects with the same token and re-subscribes to device rooms', async () => {
    const first = await connect({ token: 'valid-token' });
    const firstEvent = nextEvent(first, 'device.status.updated');
    first.emit('subscribe:device', { deviceId: 'owned' });
    await delay(100);
    gateway.emitDeviceStatusUpdated('owned', { deviceId: 'owned', session: 1 });
    await expect(firstEvent).resolves.toMatchObject({ session: 1 });
    first.close();

    const second = await connect({ token: 'valid-token' });
    const secondEvent = nextEvent(second, 'device.status.updated');
    second.emit('subscribe:device', { deviceId: 'owned' });
    await delay(100);
    gateway.emitDeviceStatusUpdated('owned', { deviceId: 'owned', session: 2 });
    await expect(secondEvent).resolves.toMatchObject({ session: 2 });
    second.close();
  });
});
