import {
  Injectable,
  NotFoundException,
  ConflictException,
  Logger,
  Optional,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { AlertLifecycleAction, AlertLifecycleState, Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma/prisma.service';
import { WebsocketGateway } from '../websocket/websocket.gateway';

export interface AlertEventInput {
  deviceId: string;
  bootId: string;
  eventSequence: number;
  alertType: 'SOS' | 'FALL' | 'LOW_BATTERY' | 'DEVICE_ERROR';
  priority: 'INFO' | 'MEDIUM' | 'HIGH' | 'EMERGENCY';
  eventTimestamp: Date;
  isSimulated?: boolean;
  source?: string;
}

export interface UpdateDeliveryStateDto {
  alertId: string;
  deliveryState:
    | 'DETECTED'
    | 'DEVICE_RECORDED'
    | 'RECEIVED_BY_PHONE'
    | 'SAVED_LOCALLY'
    | 'PENDING_SYNC'
    | 'SENT_TO_SERVER'
    | 'SERVER_ACKNOWLEDGED'
    | 'REMOTE_NOTIFICATION_CONFIRMED'
    | 'DELIVERY_UNKNOWN'
    | 'FAILED';
}

const DELIVERY_TRANSITIONS: Record<string, Set<string>> = {
  DETECTED: new Set(['DEVICE_RECORDED', 'RECEIVED_BY_PHONE', 'SAVED_LOCALLY', 'PENDING_SYNC', 'SENT_TO_SERVER', 'SERVER_ACKNOWLEDGED', 'DELIVERY_UNKNOWN', 'FAILED']),
  DEVICE_RECORDED: new Set(['RECEIVED_BY_PHONE', 'SAVED_LOCALLY', 'PENDING_SYNC', 'SENT_TO_SERVER', 'SERVER_ACKNOWLEDGED', 'DELIVERY_UNKNOWN', 'FAILED']),
  RECEIVED_BY_PHONE: new Set(['SAVED_LOCALLY', 'PENDING_SYNC', 'SENT_TO_SERVER', 'SERVER_ACKNOWLEDGED', 'DELIVERY_UNKNOWN', 'FAILED']),
  SAVED_LOCALLY: new Set(['PENDING_SYNC', 'SENT_TO_SERVER', 'SERVER_ACKNOWLEDGED', 'DELIVERY_UNKNOWN', 'FAILED']),
  PENDING_SYNC: new Set(['SENT_TO_SERVER', 'SERVER_ACKNOWLEDGED', 'DELIVERY_UNKNOWN', 'FAILED']),
  SENT_TO_SERVER: new Set(['SERVER_ACKNOWLEDGED', 'REMOTE_NOTIFICATION_CONFIRMED', 'DELIVERY_UNKNOWN', 'FAILED']),
  SERVER_ACKNOWLEDGED: new Set(['REMOTE_NOTIFICATION_CONFIRMED', 'SERVER_ACKNOWLEDGED']),
  REMOTE_NOTIFICATION_CONFIRMED: new Set(['REMOTE_NOTIFICATION_CONFIRMED']),
  DELIVERY_UNKNOWN: new Set(['PENDING_SYNC', 'SENT_TO_SERVER', 'SERVER_ACKNOWLEDGED', 'FAILED']),
  FAILED: new Set(['PENDING_SYNC', 'SENT_TO_SERVER', 'DELIVERY_UNKNOWN']),
};

const TERMINAL_LIFECYCLE_STATES = new Set<AlertLifecycleState>([
  AlertLifecycleState.ACKNOWLEDGED,
  AlertLifecycleState.CANCELLED_BY_OWNER,
  AlertLifecycleState.RESOLVED,
]);

type Actor = { id: string; role: string };

type LifecycleResult = { alert: any; changed: boolean; duplicate: boolean };

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private prisma: PrismaService,
    @Optional() private websocket?: WebsocketGateway,
  ) {}

  private serverProvenance(device: { isSimulated: boolean }, trustedSource?: 'ANDROID_APP' | 'SIMULATED' | 'UNKNOWN') {
    if (trustedSource === 'ANDROID_APP') return { isSimulated: false, source: 'ANDROID_APP' as const };
    if (device.isSimulated) return { isSimulated: true, source: 'SIMULATED' as const };
    return { isSimulated: false, source: 'WEARABLE' as const };
  }

  async ingestAlert(
    input: AlertEventInput,
    options: {
      trustedSource?: 'ANDROID_APP' | 'SIMULATED' | 'UNKNOWN';
      deliveryState?: 'DETECTED' | 'RECEIVED_BY_PHONE' | 'SAVED_LOCALLY' | 'SENT_TO_SERVER' | 'SERVER_ACKNOWLEDGED';
      syncStatus?: 'PENDING' | 'SYNCED';
      originEventId?: string;
    } = {},
  ): Promise<{ created: boolean; alert: any }> {
    const eventId = options.originEventId
      ? `${input.deviceId}:${input.bootId}:${input.eventSequence}:${options.originEventId}`
      : `${input.deviceId}:${input.bootId}:${input.eventSequence}`;

    const existing = await this.prisma.alertEvent.findUnique({ where: { eventId } });
    if (existing) return { created: false, alert: existing };

    const device = await this.prisma.device.findUnique({ where: { deviceId: input.deviceId } });
    if (!device) throw new NotFoundException('Device not found');

    const isPhoneDevice = input.deviceId.startsWith('PHONE_') && device.protocolVersion === 'PHONE-SOS/1';
    if (isPhoneDevice && options.trustedSource !== 'ANDROID_APP') {
      throw new BadRequestException('Phone SOS must use the phone SOS endpoint');
    }
    if (options.trustedSource === 'ANDROID_APP' && !isPhoneDevice) {
      throw new BadRequestException('ANDROID_APP source requires a registered phone device');
    }

    const provenance = this.serverProvenance(device, options.trustedSource);
    const deliveryState = options.deliveryState || 'DETECTED';
    const syncStatus = options.syncStatus || 'PENDING';

    try {
      const alert = await this.prisma.alertEvent.create({
        data: {
          deviceId: input.deviceId,
          bootId: input.bootId,
          eventSequence: input.eventSequence,
          eventId,
          alertType: input.alertType,
          priority: input.priority,
          deliveryState,
          lifecycleState: AlertLifecycleState.OPEN,
          eventTimestamp: input.eventTimestamp,
          isSimulated: provenance.isSimulated,
          source: provenance.source,
          syncStatus,
        },
        include: { device: { select: { deviceId: true, name: true, ownerUserId: true } } },
      });

      if (syncStatus !== 'SYNCED') {
        await this.prisma.device.update({
          where: { deviceId: input.deviceId },
          data: { pendingCount: { increment: 1 } },
        });
      }

      this.websocket?.emitAlertCreated(alert);
      return { created: true, alert };
    } catch (error: any) {
      if (error.code === 'P2002') {
        const existing = await this.prisma.alertEvent.findUnique({ where: { eventId } });
        if (existing) {
          this.logger.warn(`Duplicate logical alert ${eventId} safely ignored`);
          return { created: false, alert: existing };
        }
        throw new ConflictException('Alert identity conflicts with an existing record');
      }
      throw error;
    }
  }

  async createAlert(input: AlertEventInput) {
    const result = await this.ingestAlert(input);
    return { ...result.alert, eventId: result.alert.eventId };
  }

  async createPhoneSos(input: {
    deviceId: string;
    bootId: string;
    eventSequence: number;
    alertType: 'SOS';
    priority: 'EMERGENCY';
    eventTimestamp: Date;
    originId: string;
    originEventId: string;
  }, userId: string) {
    const device = await this.prisma.device.findUnique({ where: { deviceId: input.deviceId } });
    if (!device) throw new NotFoundException('Device not found');
    if (device.ownerUserId !== userId) throw new ForbiddenException('Phone SOS device does not belong to user');
    if (!input.deviceId.startsWith('PHONE_') || device.protocolVersion !== 'PHONE-SOS/1') {
      throw new BadRequestException('Device is not a registered phone SOS device');
    }
    if (input.originId !== device.bootId) throw new BadRequestException('originId must match the registered phone device');

    const { created, alert } = await this.ingestAlert({
      deviceId: input.deviceId,
      bootId: input.bootId,
      eventSequence: input.eventSequence,
      alertType: 'SOS',
      priority: 'EMERGENCY',
      eventTimestamp: input.eventTimestamp,
    }, {
      trustedSource: 'ANDROID_APP',
      deliveryState: 'SERVER_ACKNOWLEDGED',
      syncStatus: 'SYNCED',
      originEventId: input.originEventId,
    });

    return { ...alert, duplicate: !created, kind: 'PHONE' };
  }

  async updateDeliveryState(input: UpdateDeliveryStateDto) {
    if (input.deliveryState === 'REMOTE_NOTIFICATION_CONFIRMED') {
      throw new ForbiddenException('REMOTE_NOTIFICATION_CONFIRMED cannot be asserted by client');
    }

    const alert = await this.prisma.alertEvent.findUnique({ where: { id: input.alertId } });
    if (!alert) throw new NotFoundException('Alert not found');

    if (TERMINAL_LIFECYCLE_STATES.has(alert.lifecycleState as AlertLifecycleState)) {
      throw new ConflictException(`Delivery updates are not allowed in ${alert.lifecycleState} lifecycle state`);
    }
    if (alert.deliveryState === input.deliveryState) {
      return alert;
    }

    const allowed = DELIVERY_TRANSITIONS[alert.deliveryState];
    if (!allowed || !allowed.has(input.deliveryState)) {
      throw new BadRequestException(`Invalid delivery-state transition: ${alert.deliveryState} -> ${input.deliveryState}`);
    }

    const data: Prisma.AlertEventUpdateInput = { deliveryState: input.deliveryState };
    if (input.deliveryState === 'SERVER_ACKNOWLEDGED') data.ackedByServerAt = alert.ackedByServerAt || new Date();
    if (input.deliveryState === 'SAVED_LOCALLY') data.ackedByAppAt = alert.ackedByAppAt || new Date();

    const updated = await this.prisma.alertEvent.update({ where: { id: input.alertId }, data });

    if (alert.deliveryState !== 'SERVER_ACKNOWLEDGED' && input.deliveryState === 'SERVER_ACKNOWLEDGED') {
      await this.prisma.device.update({
        where: { deviceId: alert.deviceId },
        data: { pendingCount: { decrement: 1 } },
      }).catch(() => undefined);
    }

    this.websocket?.emitAlertDeliveryUpdated(updated.id, { alertId: updated.id, deliveryState: updated.deliveryState } as any, updated.deviceId);
    return updated;
  }

  private async getAlertForLifecycle(alertId: string) {
    const alert = await this.prisma.alertEvent.findUnique({
      where: { id: alertId },
      include: { device: { select: { deviceId: true, name: true, ownerUserId: true } } },
    });
    if (!alert) throw new NotFoundException('Alert not found');
    return alert;
  }

  private emitLifecycle(alert: any, previousState: AlertLifecycleState) {
    this.websocket?.emitAlertLifecycleUpdated({
      alertId: alert.id,
      deviceId: alert.deviceId,
      eventId: alert.eventId,
      lifecycleState: alert.lifecycleState,
      previousLifecycleState: previousState,
      actorUserId: alert.lifecycleActorUserId ?? null,
      actorRole: alert.lifecycleActorRole ?? null,
      lifecycleUpdatedAt: alert.lifecycleUpdatedAt ? new Date(alert.lifecycleUpdatedAt).toISOString() : null,
      caregiverAcknowledgedAt: alert.caregiverAcknowledgedAt ? new Date(alert.caregiverAcknowledgedAt).toISOString() : null,
      deliveryState: alert.deliveryState,
      alertType: alert.alertType,
    });
    // Backward-compatible delivery event for existing desktop clients that key on caregiverAcknowledgedAt.
    this.websocket?.emitAlertDeliveryUpdated(alert.id, {
      alertId: alert.id,
      deliveryState: alert.deliveryState,
      caregiverAcknowledgedAt: alert.caregiverAcknowledgedAt ? new Date(alert.caregiverAcknowledgedAt).toISOString() : null,
      lifecycleState: alert.lifecycleState,
      lifecycleUpdatedAt: alert.lifecycleUpdatedAt ? new Date(alert.lifecycleUpdatedAt).toISOString() : null,
    } as any, alert.deviceId);
  }

  private async applyLifecycleTransition(
    alertId: string,
    user: Actor,
    action: AlertLifecycleAction,
    toState: AlertLifecycleState,
    authorize: (alert: any) => Promise<void> | void,
  ): Promise<LifecycleResult> {
    const alert = await this.getAlertForLifecycle(alertId);
    await authorize(alert);

    if (alert.lifecycleState === toState) {
      return { alert, changed: false, duplicate: true };
    }

    const allowed = this.isLifecycleTransitionAllowed(alert.lifecycleState as AlertLifecycleState, toState, action);
    if (!allowed) {
      throw new ConflictException(`Invalid lifecycle transition: ${alert.lifecycleState} -> ${toState}`);
    }

    const now = new Date();
    const idempotencyKey = `${action}:${alert.id}:${user.id}:${alert.lifecycleState}:${toState}`;
    const data: Prisma.AlertEventUpdateManyMutationInput = {
      lifecycleState: toState,
      lifecycleUpdatedAt: now,
      lifecycleActorUserId: user.id,
      lifecycleActorRole: user.role,
    };
    if (toState === AlertLifecycleState.ACKNOWLEDGED) {
      data.caregiverAcknowledgedAt = alert.caregiverAcknowledgedAt || now;
    }

    try {
      const updated = await this.prisma.$transaction(async (tx) => {
        const claim = await tx.alertEvent.updateMany({
          where: { id: alert.id, lifecycleState: alert.lifecycleState as AlertLifecycleState },
          data,
        });
        if (claim.count !== 1) {
          throw new ConflictException(`Lifecycle transition lost a concurrent update: ${alert.lifecycleState} -> ${toState}`);
        }
        await tx.alertAuditLog.create({
          data: {
            alertId: alert.id,
            eventId: alert.eventId,
            action,
            fromState: alert.lifecycleState as AlertLifecycleState,
            toState,
            actorUserId: user.id,
            actorRole: user.role,
            idempotencyKey,
            occurredAt: now,
          },
        });
        const current = await tx.alertEvent.findUnique({
          where: { id: alert.id },
          include: { device: { select: { deviceId: true, name: true, ownerUserId: true } } },
        });
        if (!current) throw new ConflictException('Alert not found after lifecycle transition');
        return current;
      });
      this.emitLifecycle(updated, alert.lifecycleState as AlertLifecycleState);
      return { alert: updated, changed: true, duplicate: false };
    } catch (error: any) {
      if (error?.code === 'P2002') {
        const current = await this.getAlertForLifecycle(alertId);
        return { alert: current, changed: false, duplicate: true };
      }
      throw error;
    }
  }

  private isLifecycleTransitionAllowed(from: AlertLifecycleState, to: AlertLifecycleState, action: AlertLifecycleAction) {
    if (from === to) return true;
    if (from === AlertLifecycleState.OPEN && to === AlertLifecycleState.ACKNOWLEDGED && action === AlertLifecycleAction.ACKNOWLEDGED) return true;
    if (from === AlertLifecycleState.OPEN && to === AlertLifecycleState.CANCELLED_BY_OWNER && action === AlertLifecycleAction.CANCELLED_BY_OWNER) return true;
    // Policy A: ACKNOWLEDGED + Owner cancel -> Reject unless explicitly justified by lifecycle policy. Default reject.
    // CANCELLED_BY_OWNER + Caregiver acknowledge -> Reject.
    // RESOLVED + any ordinary action -> Reject.
    return false;
  }

  async acknowledgeByCaregiver(alertId: string, user: Actor) {
    const result = await this.applyLifecycleTransition(
      alertId,
      user,
      AlertLifecycleAction.ACKNOWLEDGED,
      AlertLifecycleState.ACKNOWLEDGED,
      async (alert) => {
        if (alert.alertType !== 'SOS') {
          throw new BadRequestException('Only SOS alerts can be acknowledged through this endpoint');
        }
        if (user.role === 'ADMIN') return;
        const device = await this.prisma.device.findUnique({ where: { deviceId: alert.deviceId } });
        if (!device) throw new NotFoundException('Device not found');
        const caregiver = await this.prisma.caregiver.findUnique({
          where: { userId_caregiverUserId: { userId: device.ownerUserId, caregiverUserId: user.id } },
        });
        const perms = String(caregiver?.permissions || '').split(',').map((s) => s.trim().toLowerCase());
        if (!perms.includes('sos') && !perms.includes('manage')) {
          throw new ForbiddenException('Caregiver does not have sos/manage permission');
        }
        // Owners are not caregivers by this action; owner self-ack remains forbidden by Policy A.
        if (device.ownerUserId === user.id) {
          throw new ForbiddenException('Owner must use Cancel SOS for their own alert');
        }
      },
    );
    return { ...result.alert, duplicate: result.duplicate };
  }

  async cancelByOwner(alertId: string, user: Actor) {
    const result = await this.applyLifecycleTransition(
      alertId,
      user,
      AlertLifecycleAction.CANCELLED_BY_OWNER,
      AlertLifecycleState.CANCELLED_BY_OWNER,
      async (alert) => {
        if (alert.alertType !== 'SOS') {
          throw new BadRequestException('Only SOS alerts can be cancelled through this endpoint');
        }
        const device = await this.prisma.device.findUnique({ where: { deviceId: alert.deviceId } });
        if (!device) throw new NotFoundException('Device not found');
        if (device.ownerUserId !== user.id) {
          throw new ForbiddenException('Only the device owner can cancel this SOS');
        }
      },
    );
    return { ...result.alert, duplicate: result.duplicate };
  }

  async findByDevice(deviceId: string, limit = 50) {
    return this.prisma.alertEvent.findMany({ where: { deviceId }, orderBy: { eventTimestamp: 'desc' }, take: limit });
  }

  async findPendingSync(limit = 50) {
    return this.prisma.alertEvent.findMany({ where: { syncStatus: 'PENDING' }, orderBy: { eventTimestamp: 'asc' }, take: limit });
  }

  async markSynced(alertIds: string[]) {
    return this.prisma.alertEvent.updateMany({ where: { id: { in: alertIds } }, data: { syncStatus: 'SYNCED' } });
  }

  async findAllUnacknowledged(user: { id: string; role: string }, deviceId?: string, limit = 100) {
    const safeLimit = Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit), 1), 200) : 100;
    const where: Prisma.AlertEventWhereInput = {
      alertType: 'SOS',
      lifecycleState: AlertLifecycleState.OPEN,
      caregiverAcknowledgedAt: null,
    };
    if (user.role === 'ADMIN') {
      if (deviceId) where.deviceId = deviceId;
    } else {
      const owned = await this.prisma.device.findMany({ where: { ownerUserId: user.id }, select: { deviceId: true } });
      const grants = await this.prisma.caregiver.findMany({ where: { caregiverUserId: user.id }, select: { userId: true, permissions: true } });
      const grantOwnerIds = grants
        .filter((g) => {
          const tokens = String(g.permissions || '')
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          return tokens.some((token) => token === 'view' || token === 'sos' || token === 'manage');
        })
        .map((g) => g.userId);
      const grantDevices = grantOwnerIds.length
        ? await this.prisma.device.findMany({ where: { ownerUserId: { in: grantOwnerIds } }, select: { deviceId: true } })
        : [];
      const allowed = new Set<string>([...owned.map((d) => d.deviceId), ...grantDevices.map((d) => d.deviceId)]);
      if (deviceId) {
        if (!allowed.has(deviceId)) throw new ForbiddenException('Device access denied');
        where.deviceId = deviceId;
      } else {
        if (!allowed.size) return [];
        where.deviceId = { in: Array.from(allowed) };
      }
    }

    const rows = await this.prisma.alertEvent.findMany({
      where,
      orderBy: { eventTimestamp: 'desc' },
      take: safeLimit,
      include: { device: { select: { deviceId: true, name: true, ownerUserId: true, protocolVersion: true } } },
    });
    return rows.map((r) => ({
      ...r,
      kind: String((r as any).device?.protocolVersion || '') === 'PHONE-SOS/1' ? 'PHONE' : 'WEARABLE',
    }));
  }
}