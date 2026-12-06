import { SyncService, SyncRequest } from './sync.service';

describe('SyncService persistent idempotency', () => {
  let prisma: any;
  let alerts: any;
  let receipts: Map<string, any>;

  const input: SyncRequest = {
    deviceId: 'D1',
    idempotencyKey: 'key-1',
    healthRecords: [
      {
        deviceId: 'D1',
        bootId: 'boot-1',
        sequenceNumber: 1,
        signalQuality: 100,
        isValid: true,
        recordedAt: new Date().toISOString(),
        isSimulated: true,
        source: 'SIMULATED',
      },
    ],
  };

  const uniqueError = () => {
    const error: any = new Error('Unique constraint failed');
    error.code = 'P2002';
    return error;
  };

  beforeEach(() => {
    receipts = new Map();
    prisma = {
      syncReceipt: {
        create: jest.fn(async ({ data }: any) => {
          const key = `${data.userId}:${data.idempotencyKey}`;
          if (receipts.has(key)) throw uniqueError();
          const receipt = { id: `receipt-${receipts.size + 1}`, ...data };
          receipts.set(key, receipt);
          return receipt;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          for (const receipt of receipts.values()) {
            if (receipt.id === where.id) Object.assign(receipt, data);
          }
          return {};
        }),
        delete: jest.fn(async ({ where }: any) => {
          for (const [key, receipt] of receipts.entries()) {
            if (receipt.id === where.id) receipts.delete(key);
          }
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          if (where?.userId_idempotencyKey) {
            const { userId, idempotencyKey } = where.userId_idempotencyKey;
            return receipts.get(`${userId}:${idempotencyKey}`) || null;
          }
          for (const receipt of receipts.values()) if (receipt.id === where?.id) return receipt;
          return null;
        }),
      },
      syncLog: {
        create: jest.fn(async () => ({ id: 'log-1' })),
        update: jest.fn(async () => ({})),
      },
      healthRecord: {
        create: jest.fn(async ({ data }: any) => ({ id: `health-${data.sequenceNumber}`, ...data })),
      },
      motionRecord: { create: jest.fn(async ({ data }: any) => ({ id: `motion-${data.sequenceNumber}`, ...data })) },
      alertEvent: { create: jest.fn(async ({ data }: any) => ({ id: `alert-${data.eventSequence}`, ...data })) },
    };
    alerts = {
      ingestAlert: jest.fn(async ({ deviceId, bootId, eventSequence }: any) => ({
        created: true,
        alert: { id: `alert-${eventSequence}`, eventId: `${deviceId}:${bootId}:${eventSequence}`, deviceId },
      })),
    };
  });

  const svc = () => new SyncService(prisma, alerts);

  it('replays stored response for repeated idempotency key after restart', async () => {
    const first = await svc().sync('u1', input);
    expect(first).toMatchObject({ accepted: 1, duplicates: 0, rejected: 0 });

    const second = await svc().sync('u1', input);
    expect(second).toEqual(first);
    expect(prisma.healthRecord.create).toHaveBeenCalledTimes(1);
  });

  it('allows the same key to be retried after a failed sync', async () => {
    prisma.syncLog.create.mockRejectedValueOnce(new Error('database unavailable'));

    await expect(svc().sync('u1', input)).rejects.toThrow('database unavailable');
    expect(prisma.syncReceipt.delete).toHaveBeenCalled();

    const retry = await svc().sync('u1', input);
    expect(retry.accepted).toBe(1);
  });

  it('scopes idempotency keys per user', async () => {
    await svc().sync('u1', input);
    const otherUser = await svc().sync('u2', input);
    expect(otherUser.accepted).toBe(1);
  });

  it('ignores client provenance on health records (server-derived)', async () => {
    await svc().sync('u1', input);
    expect(prisma.healthRecord.create).toHaveBeenCalledWith({
      data: expect.not.objectContaining({ source: 'SIMULATED', isSimulated: true }),
    });
    expect(prisma.healthRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ source: 'UNKNOWN', isSimulated: false }),
    });
  });

  it('still reports per-record duplicates via unique constraints', async () => {
    prisma.healthRecord.create.mockRejectedValueOnce(uniqueError());
    const result = await svc().sync('u1', input);
    expect(result.duplicates).toBe(1);
    expect(result.duplicateIds).toEqual(['D1:boot-1:1']);
  });

  it('ingests alert through canonical path once, no emit on duplicate', async () => {
    alerts.ingestAlert
      .mockResolvedValueOnce({ created: true, alert: { id: 'a1', eventId: 'D1:boot-1:7', deviceId: 'D1' } })
      .mockResolvedValueOnce({ created: false, alert: { id: 'a1', eventId: 'D1:boot-1:7', deviceId: 'D1' } });

    const req: SyncRequest = {
      deviceId: 'D1',
      idempotencyKey: 'k-alert',
      alertEvents: [
        { deviceId: 'D1', bootId: 'boot-1', eventSequence: 7, alertType: 'SOS', priority: 'EMERGENCY', eventTimestamp: '2026-05-29T10:00:00Z', source: 'SIMULATED', isSimulated: true },
        { deviceId: 'D1', bootId: 'boot-1', eventSequence: 7, alertType: 'SOS', priority: 'EMERGENCY', eventTimestamp: '2026-05-29T10:00:00Z' },
      ],
    };

    const result = await svc().sync('u1', req);
    expect(alerts.ingestAlert).toHaveBeenCalledTimes(2);
    expect(alerts.ingestAlert).toHaveBeenCalledWith(expect.objectContaining({
      deviceId: 'D1', bootId: 'boot-1', eventSequence: 7, alertType: 'SOS', priority: 'EMERGENCY',
    }), expect.any(Object));
    expect(result.accepted).toBe(1);
    expect(result.duplicates).toBe(1);
    expect(result.acceptedIds).toEqual(['a1']);
    expect(result.duplicateIds).toEqual(['D1:boot-1:7']);
  });
});