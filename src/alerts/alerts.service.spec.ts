import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException, ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { RolesGuard } from '../common/auth/roles.guard';
import { WebsocketGateway } from '../websocket/websocket.gateway';

describe('AlertsService', () => {
  let service: AlertsService;
  let prisma: any;
  let gateway: any;

  beforeEach(async () => {
    prisma = {
      alertEvent: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
      },
      device: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn(),
      },
      caregiver: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
      },
      alertAuditLog: {
        create: jest.fn(),
      },
      $transaction: jest.fn(async (fn: any) => fn(prisma)),
    };
    gateway = {
      emitAlertCreated: jest.fn(),
      emitAlertDeliveryUpdated: jest.fn(),
      emitAlertLifecycleUpdated: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AlertsService,
        { provide: PrismaService, useValue: prisma },
        { provide: WebsocketGateway, useValue: gateway },
      ],
    }).compile();

    service = module.get(AlertsService);
  });

  const baseInput = () => ({
    deviceId: 'WATCH_001',
    bootId: 'boot_abc',
    eventSequence: 1,
    alertType: 'SOS' as const,
    priority: 'EMERGENCY' as const,
    eventTimestamp: new Date('2026-05-29T10:00:00Z'),
  });

  const openAlert = (overrides: any = {}) => ({
    id: 'a1',
    deviceId: 'WATCH_001',
    eventId: 'WATCH_001:boot_abc:1',
    alertType: 'SOS',
    deliveryState: 'SERVER_ACKNOWLEDGED',
    lifecycleState: 'OPEN',
    caregiverAcknowledgedAt: null,
    lifecycleActorUserId: null,
    lifecycleActorRole: null,
    lifecycleUpdatedAt: null,
    device: { deviceId: 'WATCH_001', name: 'W', ownerUserId: 'owner1' },
    ...overrides,
  });

  const primeLifecycleSuccess = (updatedOverrides: any = {}) => {
    const initial = openAlert();
    const updated = { ...initial, ...updatedOverrides };
    prisma.alertEvent.findUnique
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(updated);
    prisma.alertEvent.updateMany.mockResolvedValue({ count: 1 });
    prisma.alertEvent.update.mockImplementation(async ({ data }: any) => ({ ...initial, ...data, ...updatedOverrides }));
    prisma.alertAuditLog.create.mockResolvedValue({ id: 'audit1' });
    return updated;
  };

  it('creates alert with server-derived provenance and emits once', async () => {
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'u1', isSimulated: false });
    prisma.alertEvent.findUnique.mockResolvedValue(null);
    prisma.alertEvent.create.mockImplementation(async ({ data }: any) => ({ id: 'a1', ...data, device: { deviceId: 'WATCH_001', name: 'W', ownerUserId: 'u1' } }));
    prisma.device.update.mockResolvedValue({});

    const result = await service.createAlert({
      ...baseInput(),
      isSimulated: true,
      source: 'SIMULATED',
    } as any);

    expect(result.eventId).toBe('WATCH_001:boot_abc:1');
    expect(prisma.alertEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        source: 'WEARABLE',
        isSimulated: false,
        deliveryState: 'DETECTED',
        lifecycleState: 'OPEN',
      }),
    }));
    expect(prisma.device.update).toHaveBeenCalledWith(expect.objectContaining({
      data: { pendingCount: { increment: 1 } },
    }));
    expect(gateway.emitAlertCreated).toHaveBeenCalledTimes(1);
  });

  it('is idempotent for duplicate logical event: no create, no emit, no pending increment', async () => {
    const existing = { id: 'a1', eventId: 'WATCH_001:boot_abc:1', deviceId: 'WATCH_001' };
    prisma.alertEvent.findUnique.mockResolvedValue(existing);

    const result = await service.createAlert(baseInput());

    expect(result).toMatchObject({ id: 'a1', eventId: 'WATCH_001:boot_abc:1' });
    expect(prisma.alertEvent.create).not.toHaveBeenCalled();
    expect(prisma.device.update).not.toHaveBeenCalled();
    expect(gateway.emitAlertCreated).not.toHaveBeenCalled();
  });

  it('handles concurrent P2002 create as idempotent success', async () => {
    const existing = { id: 'a1', eventId: 'WATCH_001:boot_abc:1', deviceId: 'WATCH_001' };
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'u1', isSimulated: false });
    prisma.alertEvent.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    prisma.alertEvent.create.mockRejectedValue({ code: 'P2002' });

    const result = await service.createAlert(baseInput());

    expect(result).toMatchObject({ id: 'a1' });
    expect(prisma.device.update).not.toHaveBeenCalled();
    expect(gateway.emitAlertCreated).not.toHaveBeenCalled();
  });

  it('rejects client-forged REMOTE_NOTIFICATION_CONFIRMED delivery update', async () => {
    prisma.alertEvent.findUnique.mockResolvedValue({ id: 'a1', deviceId: 'WATCH_001', deliveryState: 'DETECTED' });
    await expect(service.updateDeliveryState({ alertId: 'a1', deliveryState: 'REMOTE_NOTIFICATION_CONFIRMED' } as any))
      .rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.alertEvent.update).not.toHaveBeenCalled();
  });

  it('rejects invalid delivery-state transition', async () => {
    prisma.alertEvent.findUnique.mockResolvedValue({ id: 'a1', deviceId: 'WATCH_001', deliveryState: 'SERVER_ACKNOWLEDGED' });
    await expect(service.updateDeliveryState({ alertId: 'a1', deliveryState: 'DETECTED' } as any))
      .rejects.toBeInstanceOf(BadRequestException);
  });

  it('ingests phone SOS with stable originEventId as idempotent ANDROID_APP alert', async () => {
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'PHONE_abc', ownerUserId: 'u1', isSimulated: false, protocolVersion: 'PHONE-SOS/1', bootId: 'origin-1' });
    prisma.alertEvent.findUnique.mockResolvedValue(null);
    prisma.alertEvent.create.mockImplementation(async ({ data }: any) => ({ id: 'a-phone', ...data }));

    const input = {
      deviceId: 'PHONE_abc',
      bootId: 'origin-1',
      eventSequence: 42,
      alertType: 'SOS' as const,
      priority: 'EMERGENCY' as const,
      eventTimestamp: new Date('2026-05-29T10:00:00Z'),
    };
    const r1 = await service.ingestAlert(input, { trustedSource: 'ANDROID_APP', deliveryState: 'SERVER_ACKNOWLEDGED', syncStatus: 'SYNCED', originEventId: 'evt-uuid-1' });
    expect(r1.created).toBe(true);
    expect(prisma.alertEvent.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        source: 'ANDROID_APP',
        isSimulated: false,
        eventId: 'PHONE_abc:origin-1:42:evt-uuid-1',
        deliveryState: 'SERVER_ACKNOWLEDGED',
      }),
    }));
    expect(prisma.device.update).not.toHaveBeenCalled();
  });

  // --- Phase 2.2 Policy A ---

  it('owner can cancel own pending SOS', async () => {
    primeLifecycleSuccess({ lifecycleState: 'CANCELLED_BY_OWNER', lifecycleActorUserId: 'owner1', lifecycleActorRole: 'USER' });
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });

    const result = await service.cancelByOwner('a1', { id: 'owner1', role: 'USER' });

    expect(result.lifecycleState).toBe('CANCELLED_BY_OWNER');
    expect(result.lifecycleActorUserId).toBe('owner1');
    expect(result.lifecycleActorRole).toBe('USER');
    expect(prisma.alertAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'CANCELLED_BY_OWNER', fromState: 'OPEN', toState: 'CANCELLED_BY_OWNER', actorUserId: 'owner1' }),
    }));
    expect(gateway.emitAlertLifecycleUpdated).toHaveBeenCalledTimes(1);
    expect(gateway.emitAlertDeliveryUpdated).toHaveBeenCalledTimes(1);
  });

  it('owner cannot cancel another owner\'s SOS', async () => {
    prisma.alertEvent.findUnique.mockResolvedValue(openAlert());
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    await expect(service.cancelByOwner('a1', { id: 'other', role: 'USER' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.alertEvent.update).not.toHaveBeenCalled();
  });

  it('owner cannot acknowledge as caregiver', async () => {
    prisma.alertEvent.findUnique.mockResolvedValue(openAlert());
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue(null);
    await expect(service.acknowledgeByCaregiver('a1', { id: 'owner1', role: 'USER' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('caregiver with sos can acknowledge', async () => {
    primeLifecycleSuccess({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date(), lifecycleActorUserId: 'cg1', lifecycleActorRole: 'CAREGIVER' });
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'view,sos' });

    const result = await service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' });
    expect(result.lifecycleState).toBe('ACKNOWLEDGED');
    expect(result.caregiverAcknowledgedAt).toBeTruthy();
  });

  it('caregiver with manage can acknowledge', async () => {
    primeLifecycleSuccess({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date(), lifecycleActorUserId: 'cg1', lifecycleActorRole: 'CAREGIVER' });
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'manage' });

    const result = await service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' });
    expect(result.lifecycleState).toBe('ACKNOWLEDGED');
  });

  it('view-only caregiver cannot acknowledge', async () => {
    prisma.alertEvent.findUnique.mockResolvedValue(openAlert());
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'view' });
    await expect(service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('ADMIN can acknowledge', async () => {
    primeLifecycleSuccess({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date(), lifecycleActorUserId: 'admin1', lifecycleActorRole: 'ADMIN' });

    const result = await service.acknowledgeByCaregiver('a1', { id: 'admin1', role: 'ADMIN' });
    expect(result.lifecycleState).toBe('ACKNOWLEDGED');
    expect(prisma.caregiver.findUnique).not.toHaveBeenCalled();
  });

  it('duplicate cancellation is idempotent', async () => {
    const cancelled = openAlert({ lifecycleState: 'CANCELLED_BY_OWNER', lifecycleActorUserId: 'owner1' });
    prisma.alertEvent.findUnique.mockResolvedValue(cancelled);
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });

    const result = await service.cancelByOwner('a1', { id: 'owner1', role: 'USER' });
    expect(result.lifecycleState).toBe('CANCELLED_BY_OWNER');
    expect(result.duplicate).toBe(true);
    expect(prisma.alertEvent.update).not.toHaveBeenCalled();
    expect(prisma.alertEvent.updateMany).not.toHaveBeenCalled();
    expect(prisma.alertAuditLog.create).not.toHaveBeenCalled();
    expect(gateway.emitAlertLifecycleUpdated).not.toHaveBeenCalled();
  });

  it('duplicate acknowledgment is idempotent', async () => {
    const acked = openAlert({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date('2026-01-01T00:00:00Z'), lifecycleActorUserId: 'cg1' });
    prisma.alertEvent.findUnique.mockResolvedValue(acked);
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'sos' });

    const result = await service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' });
    expect(result.lifecycleState).toBe('ACKNOWLEDGED');
    expect(result.duplicate).toBe(true);
    expect(prisma.alertEvent.update).not.toHaveBeenCalled();
    expect(prisma.alertEvent.updateMany).not.toHaveBeenCalled();
    expect(gateway.emitAlertLifecycleUpdated).not.toHaveBeenCalled();
  });

  it('invalid transitions are rejected', async () => {
    const acked = openAlert({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date() });
    prisma.alertEvent.findUnique.mockResolvedValue(acked);
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    await expect(service.cancelByOwner('a1', { id: 'owner1', role: 'USER' })).rejects.toBeInstanceOf(ConflictException);

    const cancelled = openAlert({ lifecycleState: 'CANCELLED_BY_OWNER' });
    prisma.alertEvent.findUnique.mockResolvedValue(cancelled);
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'sos' });
    await expect(service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('claims a lifecycle transition with a conditional update on the observed OPEN state', async () => {
    primeLifecycleSuccess({ lifecycleState: 'CANCELLED_BY_OWNER', lifecycleActorUserId: 'owner1', lifecycleActorRole: 'USER' });
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });

    await service.cancelByOwner('a1', { id: 'owner1', role: 'USER' });

    expect(prisma.alertEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'a1', lifecycleState: 'OPEN' },
      data: expect.objectContaining({ lifecycleState: 'CANCELLED_BY_OWNER' }),
    }));
  });

  it('rejects a lost lifecycle race without audit row or realtime emission', async () => {
    prisma.alertEvent.findUnique
      .mockResolvedValueOnce(openAlert())
      .mockResolvedValueOnce(openAlert({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date() }));
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.alertEvent.updateMany.mockResolvedValue({ count: 0 });
    // Legacy unconditional write is mocked so the RED failure is the missing conflict, not a TypeError.
    prisma.alertEvent.update.mockResolvedValue(openAlert({ lifecycleState: 'ACKNOWLEDGED' }));

    await expect(service.cancelByOwner('a1', { id: 'owner1', role: 'USER' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.alertAuditLog.create).not.toHaveBeenCalled();
    expect(gateway.emitAlertLifecycleUpdated).not.toHaveBeenCalled();
    expect(gateway.emitAlertDeliveryUpdated).not.toHaveBeenCalled();
  });

  it('treats an audit idempotency conflict as a duplicate without emissions', async () => {
    prisma.alertEvent.findUnique
      .mockResolvedValueOnce(openAlert())
      .mockResolvedValueOnce(openAlert({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date() }));
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'sos' });
    prisma.alertEvent.updateMany.mockResolvedValue({ count: 1 });
    prisma.alertEvent.update.mockResolvedValue(openAlert());
    prisma.alertAuditLog.create.mockRejectedValue({ code: 'P2002' });

    const result = await service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' });

    expect(result.duplicate).toBe(true);
    expect(result.lifecycleState).toBe('ACKNOWLEDGED');
    expect(gateway.emitAlertLifecycleUpdated).not.toHaveBeenCalled();
    expect(gateway.emitAlertDeliveryUpdated).not.toHaveBeenCalled();
  });

  it.each(['ACKNOWLEDGED', 'CANCELLED_BY_OWNER', 'RESOLVED'])(
    'rejects delivery updates on %s lifecycle state',
    async (lifecycleState) => {
      prisma.alertEvent.findUnique.mockResolvedValue(openAlert({ lifecycleState, deliveryState: 'SERVER_ACKNOWLEDGED' }));
      // Legacy unconditional write is mocked so the RED failure is the missing rejection, not a TypeError.
      prisma.alertEvent.update.mockResolvedValue(openAlert({ lifecycleState, deliveryState: 'SERVER_ACKNOWLEDGED' }));

      await expect(service.updateDeliveryState({ alertId: 'a1', deliveryState: 'SERVER_ACKNOWLEDGED' } as any)).rejects.toBeInstanceOf(ConflictException);
      expect(prisma.alertEvent.update).not.toHaveBeenCalled();
      expect(prisma.device.update).not.toHaveBeenCalled();
      expect(gateway.emitAlertDeliveryUpdated).not.toHaveBeenCalled();
    },
  );

  it('repeated SERVER_ACKNOWLEDGED delivery update is a no-op without re-emission', async () => {
    const alert = openAlert({ deliveryState: 'SERVER_ACKNOWLEDGED' });
    prisma.alertEvent.findUnique.mockResolvedValue(alert);
    prisma.alertEvent.update.mockResolvedValue(alert);

    const result = await service.updateDeliveryState({ alertId: 'a1', deliveryState: 'SERVER_ACKNOWLEDGED' } as any);

    expect(result).toEqual(alert);
    expect(prisma.alertEvent.update).not.toHaveBeenCalled();
    expect(prisma.device.update).not.toHaveBeenCalled();
    expect(gateway.emitAlertDeliveryUpdated).not.toHaveBeenCalled();
  });

  it('emits once when delivery first reaches SERVER_ACKNOWLEDGED', async () => {
    prisma.alertEvent.findUnique.mockResolvedValue(openAlert({ deliveryState: 'SENT_TO_SERVER' }));
    prisma.device.update.mockResolvedValue({});
    prisma.alertEvent.update.mockImplementation(async ({ data }: any) => ({ ...openAlert({ deliveryState: 'SENT_TO_SERVER' }), ...data }));

    await service.updateDeliveryState({ alertId: 'a1', deliveryState: 'SERVER_ACKNOWLEDGED' } as any);

    expect(prisma.alertEvent.update).toHaveBeenCalledTimes(1);
    expect(prisma.device.update).toHaveBeenCalledWith(expect.objectContaining({ data: { pendingCount: { decrement: 1 } } }));
    expect(gateway.emitAlertDeliveryUpdated).toHaveBeenCalledTimes(1);
  });

  it('realtime events are emitted only after successful persistence', async () => {
    prisma.alertEvent.findUnique
      .mockResolvedValueOnce(openAlert())
      .mockRejectedValueOnce(new Error('db fail'));
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.alertAuditLog.create.mockResolvedValue({ id: 'audit1' });
    prisma.alertEvent.updateMany.mockResolvedValue({ count: 1 });

    await expect(service.cancelByOwner('a1', { id: 'owner1', role: 'USER' })).rejects.toThrow('db fail');
    expect(gateway.emitAlertLifecycleUpdated).not.toHaveBeenCalled();
    expect(gateway.emitAlertDeliveryUpdated).not.toHaveBeenCalled();
  });

  it('no duplicate emissions on idempotent retries', async () => {
    const acked = openAlert({ lifecycleState: 'ACKNOWLEDGED', caregiverAcknowledgedAt: new Date(), lifecycleActorUserId: 'cg1' });
    prisma.alertEvent.findUnique.mockResolvedValue(acked);
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'sos' });

    await service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' });
    await service.acknowledgeByCaregiver('a1', { id: 'cg1', role: 'CAREGIVER' });
    expect(gateway.emitAlertLifecycleUpdated).not.toHaveBeenCalled();
  });

  it('audit actor and timestamp are correct', async () => {
    primeLifecycleSuccess({ lifecycleState: 'CANCELLED_BY_OWNER', lifecycleActorUserId: 'owner1', lifecycleActorRole: 'USER' });
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });

    await service.cancelByOwner('a1', { id: 'owner1', role: 'USER' });
    expect(prisma.alertAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        alertId: 'a1',
        eventId: 'WATCH_001:boot_abc:1',
        actorUserId: 'owner1',
        actorRole: 'USER',
        fromState: 'OPEN',
        toState: 'CANCELLED_BY_OWNER',
        occurredAt: expect.any(Date),
      }),
    }));
  });

  it('client cannot spoof actor identity or permissions', async () => {
    prisma.alertEvent.findUnique.mockResolvedValue(openAlert());
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
    prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'view' });
    // Even if someone tried to pass a fake user object, the service uses the user arg as server-derived actor.
    await expect(service.acknowledgeByCaregiver('a1', { id: 'spoofed-admin', role: 'CAREGIVER' } as any)).rejects.toBeInstanceOf(ForbiddenException);
    // Ensure the actor passed in is the one used (no body field) - here caregiver lacks permission.
    expect(prisma.alertAuditLog.create).not.toHaveBeenCalled();
  });

  describe('GET /alerts/unacknowledged authorization', () => {
    const canActivateFor = (user: { id: string; role: string }) => {
      const guard = new RolesGuard(new Reflector());
      const context = {
        getHandler: () => AlertsController.prototype.getUnacknowledged,
        getClass: () => AlertsController,
        switchToHttp: () => ({ getRequest: () => ({ user }) }),
      } as unknown as ExecutionContext;
      return guard.canActivate(context);
    };

    it('allows a device owner (USER role) to retrieve their own unacknowledged SOS', () => {
      expect(() => canActivateFor({ id: 'owner1', role: 'USER' })).not.toThrow();
    });

    it('keeps caregiver and admin roles allowed and rejects unknown roles', () => {
      expect(() => canActivateFor({ id: 'cg1', role: 'CAREGIVER' })).not.toThrow();
      expect(() => canActivateFor({ id: 'admin1', role: 'ADMIN' })).not.toThrow();
      expect(() => canActivateFor({ id: 'x', role: 'GUEST' })).toThrow(ForbiddenException);
    });

    it('uses JWT identity for the service and ignores client-supplied identity fields', async () => {
      const alerts = { findAllUnacknowledged: jest.fn().mockResolvedValue([]) };
      const controller = new AlertsController(alerts as any);
      const request = { user: { id: 'owner1', role: 'USER' }, query: { userId: 'intruder', ownerUserId: 'intruder' } };

      await controller.getUnacknowledged(request as any, undefined, '100');

      expect(alerts.findAllUnacknowledged).toHaveBeenCalledWith({ id: 'owner1', role: 'USER' }, undefined, 100);
    });

    it('owner sees only eligible SOS from devices they own', async () => {
      prisma.device.findMany.mockResolvedValue([{ deviceId: 'WATCH_OWN' }]);
      prisma.caregiver.findMany.mockResolvedValue([]);
      const row = {
        id: 'a1',
        deviceId: 'WATCH_OWN',
        device: { deviceId: 'WATCH_OWN', name: 'W', ownerUserId: 'owner1', protocolVersion: 'WEARABLE/1' },
      };
      prisma.alertEvent.findMany.mockResolvedValue([row]);

      const result = await service.findAllUnacknowledged({ id: 'owner1', role: 'USER' });

      expect(prisma.device.findMany).toHaveBeenCalledWith({ where: { ownerUserId: 'owner1' }, select: { deviceId: true } });
      expect(prisma.alertEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          alertType: 'SOS',
          lifecycleState: 'OPEN',
          caregiverAcknowledgedAt: null,
          deviceId: { in: ['WATCH_OWN'] },
        }),
      }));
      expect(result).toEqual([{ ...row, kind: 'WEARABLE' }]);
    });

    it('owner cannot retrieve another owner\'s device by deviceId query', async () => {
      prisma.device.findMany.mockResolvedValue([{ deviceId: 'WATCH_OWN' }]);
      prisma.caregiver.findMany.mockResolvedValue([]);

      await expect(service.findAllUnacknowledged({ id: 'owner1', role: 'USER' }, 'WATCH_OTHER')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.alertEvent.findMany).not.toHaveBeenCalled();
    });

    it('caregiver with sos sees only devices from their grant relationship', async () => {
      prisma.device.findMany.mockImplementation(async ({ where }: any) => {
        const ownerIds = Array.isArray(where.ownerUserId?.in) ? where.ownerUserId.in : [where.ownerUserId];
        if (ownerIds.includes('owner1')) return [{ deviceId: 'WATCH_CG' }];
        return [];
      });
      prisma.caregiver.findMany.mockResolvedValue([{ userId: 'owner1', permissions: 'view,sos' }]);
      prisma.alertEvent.findMany.mockResolvedValue([]);

      await service.findAllUnacknowledged({ id: 'cg1', role: 'CAREGIVER' });

      expect(prisma.caregiver.findMany).toHaveBeenCalledWith({ where: { caregiverUserId: 'cg1' }, select: { userId: true, permissions: true } });
      expect(prisma.alertEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ deviceId: { in: ['WATCH_CG'] } }),
      }));
    });

    it('does not grant read scope from malformed permission substrings', async () => {
      prisma.device.findMany.mockImplementation(async ({ where }: any) => {
        const ownerIds = Array.isArray(where.ownerUserId?.in) ? where.ownerUserId.in : [where.ownerUserId];
        if (ownerIds.includes('owner1') || ownerIds.includes('owner2')) return [{ deviceId: 'WATCH_BAD' }];
        return [];
      });
      prisma.caregiver.findMany.mockResolvedValue([
        { userId: 'owner1', permissions: 'viewer' },
        { userId: 'owner2', permissions: 'sosonly' },
      ]);
      prisma.alertEvent.findMany.mockResolvedValue([]);

      await expect(service.findAllUnacknowledged({ id: 'cgBad', role: 'CAREGIVER' })).resolves.toEqual([]);
      expect(prisma.device.findMany).not.toHaveBeenCalledWith(expect.objectContaining({
        where: { ownerUserId: { in: expect.arrayContaining(['owner1', 'owner2']) } },
      }));
      expect(prisma.alertEvent.findMany).not.toHaveBeenCalled();
    });

    it('accepts exact permission tokens with mixed case and whitespace', async () => {
      prisma.device.findMany.mockImplementation(async ({ where }: any) => {
        const ownerIds = Array.isArray(where.ownerUserId?.in) ? where.ownerUserId.in : [where.ownerUserId];
        if (ownerIds.includes('owner1')) return [{ deviceId: 'WATCH_CG' }];
        return [];
      });
      prisma.caregiver.findMany.mockResolvedValue([{ userId: 'owner1', permissions: ' View , SOS ' }]);
      prisma.alertEvent.findMany.mockResolvedValue([]);

      await service.findAllUnacknowledged({ id: 'cg1', role: 'CAREGIVER' });

      expect(prisma.alertEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ deviceId: { in: ['WATCH_CG'] } }),
      }));
    });

    it('caregiver cannot retrieve a device outside their grant relationship', async () => {
      prisma.device.findMany.mockImplementation(async ({ where }: any) => {
        const ownerIds = Array.isArray(where.ownerUserId?.in) ? where.ownerUserId.in : [where.ownerUserId];
        if (ownerIds.includes('owner1')) return [{ deviceId: 'WATCH_CG' }];
        return [];
      });
      prisma.caregiver.findMany.mockResolvedValue([{ userId: 'owner1', permissions: 'sos' }]);

      await expect(service.findAllUnacknowledged({ id: 'cg1', role: 'CAREGIVER' }, 'WATCH_OTHER')).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.alertEvent.findMany).not.toHaveBeenCalled();
    });

    it('view-only caregiver can read SOS but cannot acknowledge or cancel', async () => {
      prisma.device.findMany.mockImplementation(async ({ where }: any) => {
        const ownerIds = Array.isArray(where.ownerUserId?.in) ? where.ownerUserId.in : [where.ownerUserId];
        if (ownerIds.includes('owner1')) return [{ deviceId: 'WATCH_001' }];
        return [];
      });
      prisma.caregiver.findMany.mockResolvedValue([{ userId: 'owner1', permissions: 'view' }]);
      prisma.alertEvent.findMany.mockResolvedValue([]);

      await expect(service.findAllUnacknowledged({ id: 'cgView', role: 'CAREGIVER' })).resolves.toEqual([]);
      expect(prisma.alertEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ deviceId: { in: ['WATCH_001'] } }),
      }));

      prisma.alertEvent.findUnique.mockResolvedValue(openAlert());
      prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001', ownerUserId: 'owner1' });
      prisma.caregiver.findUnique.mockResolvedValue({ permissions: 'view' });
      await expect(service.acknowledgeByCaregiver('a1', { id: 'cgView', role: 'CAREGIVER' })).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.cancelByOwner('a1', { id: 'cgView', role: 'CAREGIVER' })).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.alertEvent.update).not.toHaveBeenCalled();
      expect(prisma.alertAuditLog.create).not.toHaveBeenCalled();
    });

    it('admin retains access to unacknowledged SOS without relationship filtering', async () => {
      prisma.alertEvent.findMany.mockResolvedValue([]);

      await service.findAllUnacknowledged({ id: 'admin1', role: 'ADMIN' }, 'WATCH_ANY');

      expect(prisma.device.findMany).not.toHaveBeenCalled();
      expect(prisma.caregiver.findMany).not.toHaveBeenCalled();
      expect(prisma.alertEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ deviceId: 'WATCH_ANY' }),
      }));
    });

    it('unrelated user receives no unacknowledged SOS', async () => {
      prisma.device.findMany.mockResolvedValue([]);
      prisma.caregiver.findMany.mockResolvedValue([]);

      await expect(service.findAllUnacknowledged({ id: 'outsider', role: 'USER' })).resolves.toEqual([]);
      expect(prisma.alertEvent.findMany).not.toHaveBeenCalled();
    });

    it('does not trust client-supplied owner identity to widen the device scope', async () => {
      prisma.device.findMany.mockResolvedValue([{ deviceId: 'WATCH_OWN' }]);
      prisma.caregiver.findMany.mockResolvedValue([]);
      prisma.alertEvent.findMany.mockResolvedValue([]);

      await (service.findAllUnacknowledged as any)(
        { id: 'owner1', role: 'USER' },
        undefined,
        100,
        { userId: 'owner2', ownerUserId: 'owner2', deviceId: 'WATCH_OTHER' },
      );

      expect(prisma.device.findMany).toHaveBeenCalledWith({ where: { ownerUserId: 'owner1' }, select: { deviceId: true } });
      expect(prisma.alertEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({ deviceId: { in: ['WATCH_OWN'] } }),
      }));
    });
  });
});