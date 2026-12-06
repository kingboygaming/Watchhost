import {
  Injectable,
  NotFoundException,
  Logger,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { WebsocketGateway } from '../websocket/websocket.gateway';

export interface MotionRecordInput {
  deviceId: string;
  bootId: string;
  sequenceNumber: number;
  accelX: number;
  accelY: number;
  accelZ: number;
  gyroX: number;
  gyroY: number;
  gyroZ: number;
  motionState: 'STILL' | 'WALKING' | 'RUNNING' | 'FALL_SUSPECTED';
  eventFlags: number;
  isFallDetected: boolean;
  recordedAt: Date;
  isSimulated?: boolean;
  source?: string;
}

export interface BatchMotionInput {
  records: MotionRecordInput[];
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
export class MotionService {
  private readonly logger = new Logger(MotionService.name);

  constructor(
    private prisma: PrismaService,
    @Optional() private gateway?: WebsocketGateway,
  ) {}

  async ingestBatch(input: BatchMotionInput): Promise<BatchResult> {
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
        if (!record.deviceId || !record.bootId || record.sequenceNumber == null) {
          result.rejected++;
          result.rejectedIds.push('missing-required-fields');
          continue;
        }

        const device = await this.prisma.device.findUnique({
          where: { deviceId: record.deviceId },
        });
        if (!device) {
          result.rejected++;
          result.rejectedIds.push(record.deviceId);
          continue;
        }

        const created = await this.prisma.motionRecord.create({
          data: {
            deviceId: record.deviceId,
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
            recordedAt: record.recordedAt,
            isSimulated: record.isSimulated ?? false,
            source: record.source ?? (record.isSimulated ? 'SIMULATED' : 'UNKNOWN'),
            syncStatus: 'SYNCED',
          },
        });

        result.accepted++;
        result.acceptedIds.push(created.id);
        this.gateway?.emitMotionRecordCreated(created);
      } catch (error: any) {
        if (error.code === 'P2002') {
          result.duplicates++;
          result.duplicateIds.push(`${record.deviceId}:${record.bootId}:${record.sequenceNumber}`);
        } else {
          result.rejected++;
          result.rejectedIds.push(record.deviceId);
          this.logger.error(`Motion record error: ${error.message}`);
        }
      }
    }

    return result;
  }

  async findByDevice(deviceId: string, limit = 50) {
    return this.prisma.motionRecord.findMany({
      where: { deviceId },
      orderBy: { recordedAt: 'desc' },
      take: limit,
    });
  }

  async findPending(deviceId: string) {
    return this.prisma.motionRecord.findMany({
      where: { deviceId, syncStatus: 'PENDING' },
      orderBy: { recordedAt: 'asc' },
    });
  }

  async markSynced(recordIds: string[]) {
    return this.prisma.motionRecord.updateMany({
      where: { id: { in: recordIds } },
      data: { syncStatus: 'SYNCED' },
    });
  }
}
