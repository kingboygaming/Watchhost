import {
  Injectable,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { WebsocketGateway } from '../websocket/websocket.gateway';

export interface HealthRecordInput {
  deviceId: string;
  bootId: string;
  sequenceNumber: number;
  heartRateBpm?: number | null;
  spo2Percent?: number | null;
  signalQuality: number;
  rrIntervalMs?: number | null;
  isValid: boolean;
  recordedAt: Date;
  isSimulated?: boolean;
  source?: string;
}

export interface BatchHealthInput {
  records: HealthRecordInput[];
}

export interface BatchResult {
  accepted: number;
  duplicates: number;
  rejected: number;
  acceptedIds: string[];
  duplicateIds: string[];
  rejectedIds: string[];
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private prisma: PrismaService,
    @Optional() private gateway?: WebsocketGateway,
  ) {}

  async ingestBatch(input: BatchHealthInput): Promise<BatchResult> {
    const result: BatchResult = {
      accepted: 0,
      duplicates: 0,
      rejected: 0,
      acceptedIds: [],
      duplicateIds: [],
      rejectedIds: [],
    };

    for (const record of input.records) {
      try {
        // Validate required fields
        if (!record.deviceId || !record.bootId || record.sequenceNumber == null) {
          result.rejected++;
          result.rejectedIds.push('missing-required-fields');
          continue;
        }

        // Check if device exists
        const device = await this.prisma.device.findUnique({
          where: { deviceId: record.deviceId },
        });
        if (!device) {
          result.rejected++;
          result.rejectedIds.push(record.deviceId);
          continue;
        }

        // Attempt create (unique constraint handles duplicates)
        const created = await this.prisma.healthRecord.create({
          data: {
            deviceId: record.deviceId,
            bootId: record.bootId,
            sequenceNumber: record.sequenceNumber,
            heartRateBpm: record.heartRateBpm,
            spo2Percent: record.spo2Percent,
            signalQuality: record.signalQuality,
            rrIntervalMs: record.rrIntervalMs,
            isValid: record.isValid,
            recordedAt: record.recordedAt,
            isSimulated: record.isSimulated ?? false,
            source: record.source ?? (record.isSimulated ? 'SIMULATED' : 'UNKNOWN'),
            syncStatus: 'SYNCED', // Backend-ingested records are synced
          },
        });

        result.accepted++;
        result.acceptedIds.push(created.id);
        this.gateway?.emitHealthRecordCreated(created);
      } catch (error: any) {
        if (error.code === 'P2002') {
          // Unique constraint violation
          result.duplicates++;
          result.duplicateIds.push(`${record.deviceId}:${record.bootId}:${record.sequenceNumber}`);
        } else {
          result.rejected++;
          result.rejectedIds.push(record.deviceId);
          this.logger.error(`Health record error: ${error.message}`);
        }
      }
    }

    return result;
  }

  async findByDevice(deviceId: string, limit = 50) {
    return this.prisma.healthRecord.findMany({
      where: { deviceId },
      orderBy: { recordedAt: 'desc' },
      take: limit,
    });
  }

  async findPending(deviceId: string) {
    return this.prisma.healthRecord.findMany({
      where: { deviceId, syncStatus: 'PENDING' },
      orderBy: { recordedAt: 'asc' },
    });
  }

  async markSynced(recordIds: string[]) {
    return this.prisma.healthRecord.updateMany({
      where: { id: { in: recordIds } },
      data: { syncStatus: 'SYNCED' },
    });
  }
}
