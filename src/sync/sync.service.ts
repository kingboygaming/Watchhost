import { Injectable, Logger, ConflictException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AlertsService } from '../alerts/alerts.service';

export interface SyncRequest {
  deviceId: string;
  idempotencyKey: string;
  healthRecords?: any[];
  motionRecords?: any[];
  alertEvents?: any[];
}

export interface SyncResult {
  accepted: number;
  duplicates: number;
  rejected: number;
  acceptedIds: string[];
  duplicateIds: string[];
  rejectedIds: string[];
}

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private prisma: PrismaService,
    private alerts: AlertsService,
  ) {}

  async sync(userId: string, input: SyncRequest): Promise<SyncResult> {
    // Claim the idempotency key in PostgreSQL. The unique constraint also
    // serialises concurrent requests and survives restarts.
    let receipt;
    try {
      receipt = await this.prisma.syncReceipt.create({
        data: {
          idempotencyKey: input.idempotencyKey,
          deviceId: input.deviceId,
          userId,
          status: 'PENDING',
        },
      });
    } catch (error: any) {
      if (error.code === 'P2002') {
        this.logger.warn(`Duplicate sync request with idempotency key: ${input.idempotencyKey}`);
        const existing = await this.prisma.syncReceipt.findUnique({
          where: { userId_idempotencyKey: { userId, idempotencyKey: input.idempotencyKey } },
        });
        if (existing?.status === 'SYNCED' && existing.response) return existing.response as unknown as SyncResult;
        if (existing?.status === 'FAILED') throw new ConflictException('Previous sync failed; retry with a new idempotency key');
        throw new ConflictException('Sync already in progress for this idempotency key');
      }
      throw error;
    }

    const result: SyncResult = {
      accepted: 0,
      duplicates: 0,
      rejected: 0,
      acceptedIds: [],
      duplicateIds: [],
      rejectedIds: [],
    };

    let syncLog: { id: string } | undefined;

    try {
      syncLog = await this.prisma.syncLog.create({
        data: {
          deviceId: input.deviceId,
          userId,
          recordCount: 0,
          status: 'PENDING',
        },
      });

      let totalAccepted = 0;
      let totalDuplicates = 0;
      let totalRejected = 0;

      // Process health records
      if (input.healthRecords?.length) {
        for (const record of input.healthRecords) {
          try {
            const created = await this.prisma.healthRecord.create({
              data: {
                deviceId: record.deviceId || input.deviceId,
                bootId: record.bootId,
                sequenceNumber: record.sequenceNumber,
                heartRateBpm: record.heartRateBpm,
                spo2Percent: record.spo2Percent,
                signalQuality: record.signalQuality,
                rrIntervalMs: record.rrIntervalMs,
                isValid: record.isValid,
                recordedAt: new Date(record.recordedAt),
                isSimulated: false,
                source: 'UNKNOWN',
                syncStatus: 'SYNCED',
              },
            });
            totalAccepted++;
            result.acceptedIds.push(created.id);
          } catch (error: any) {
            if (error.code === 'P2002') {
              totalDuplicates++;
              result.duplicateIds.push(`${record.deviceId}:${record.bootId}:${record.sequenceNumber}`);
            } else {
              totalRejected++;
              result.rejectedIds.push(record.deviceId || 'unknown');
            }
          }
        }
      }

      // Process motion records
      if (input.motionRecords?.length) {
        for (const record of input.motionRecords) {
          try {
            const created = await this.prisma.motionRecord.create({
              data: {
                deviceId: record.deviceId || input.deviceId,
                bootId: record.bootId,
                sequenceNumber: record.sequenceNumber,
                accelX: record.accelX,
                accelY: record.accelY,
                accelZ: record.accelZ,
                gyroX: record.gyroX,
                gyroY: record.gyroY,
                gyroZ: record.gyroZ,
                motionState: record.motionState,
                eventFlags: record.eventFlags,
                isFallDetected: record.isFallDetected,
                recordedAt: new Date(record.recordedAt),
                isSimulated: false,
                source: 'UNKNOWN',
                syncStatus: 'SYNCED',
              },
            });
            totalAccepted++;
            result.acceptedIds.push(created.id);
          } catch (error: any) {
            if (error.code === 'P2002') {
              totalDuplicates++;
              result.duplicateIds.push(`${record.deviceId}:${record.bootId}:${record.sequenceNumber}`);
            } else {
              totalRejected++;
              result.rejectedIds.push(record.deviceId || 'unknown');
            }
          }
        }
      }

      // Process alert events
      if (input.alertEvents?.length) {
        for (const record of input.alertEvents) {
          const deviceId = record.deviceId || input.deviceId;
          const eventId = `${deviceId}:${record.bootId}:${record.eventSequence}`;
          try {
            const { created, alert } = await this.alerts.ingestAlert(
              {
                deviceId,
                bootId: record.bootId,
                eventSequence: record.eventSequence,
                alertType: record.alertType,
                priority: record.priority,
                eventTimestamp: new Date(record.eventTimestamp),
              },
              { deliveryState: 'SERVER_ACKNOWLEDGED', syncStatus: 'SYNCED' },
            );
            if (created) {
              totalAccepted++;
              result.acceptedIds.push(alert.id);
            } else {
              totalDuplicates++;
              result.duplicateIds.push(eventId);
            }
          } catch (error: any) {
            if (error?.code === 'P2002') {
              totalDuplicates++;
              result.duplicateIds.push(eventId);
            } else {
              totalRejected++;
              result.rejectedIds.push(deviceId || 'unknown');
            }
          }
        }
      }

      await this.prisma.syncLog.update({
        where: { id: syncLog.id },
        data: {
          recordCount: totalAccepted,
          status: totalRejected > 0 ? 'FAILED' : 'SYNCED',
          completedAt: new Date(),
        },
      });

      result.accepted = totalAccepted;
      result.duplicates = totalDuplicates;
      result.rejected = totalRejected;

      await this.prisma.syncReceipt.update({
        where: { id: receipt.id },
        data: {
          status: 'SYNCED',
          response: result as any,
          completedAt: new Date(),
        },
      });

      return result;
    } catch (error: any) {
      if (syncLog) {
        try {
          await this.prisma.syncLog.update({
            where: { id: syncLog.id },
            data: {
              status: 'FAILED',
              completedAt: new Date(),
              errorMessage: error.message,
            },
          });
        } catch (updateError: any) {
          this.logger.error(`Failed to update sync log: ${updateError.message}`);
        }
      }

      // Release the key so the same request can be retried after a failure.
      try {
        await this.prisma.syncReceipt.delete({ where: { id: receipt.id } });
      } catch (deleteError: any) {
        this.logger.error(`Failed to release sync receipt: ${deleteError.message}`);
      }
      throw error;
    }
  }

  async getSyncStatus(deviceId: string) {
    const pendingHealth = await this.prisma.healthRecord.count({
      where: { deviceId, syncStatus: 'PENDING' },
    });
    const pendingMotion = await this.prisma.motionRecord.count({
      where: { deviceId, syncStatus: 'PENDING' },
    });
    const pendingAlerts = await this.prisma.alertEvent.count({
      where: { deviceId, syncStatus: 'PENDING' },
    });

    return {
      deviceId,
      pendingHealth,
      pendingMotion,
      pendingAlerts,
      totalPending: pendingHealth + pendingMotion + pendingAlerts,
      allSynced: pendingHealth === 0 && pendingMotion === 0 && pendingAlerts === 0,
    };
  }
}
