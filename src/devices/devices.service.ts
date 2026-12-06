import {
  Injectable,
  NotFoundException,
  ConflictException,
  Optional,
  BadRequestException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { WebsocketGateway } from '../websocket/websocket.gateway';
import { CloudSyncState, DeviceConnectionState } from '@prisma/client';

export interface RegisterDeviceDto {
  deviceId: string;
  name: string;
  firmwareVersion?: string;
  protocolVersion?: string;
}

export interface UpdateDeviceStatusDto {
  batteryPercent?: number;
  connectionState?: DeviceConnectionState;
  cloudSyncState?: CloudSyncState;
  lastSeen?: Date;
}

@Injectable()
export class DevicesService {
  constructor(
    private prisma: PrismaService,
    @Optional() private gateway?: WebsocketGateway,
  ) {}

  async register(userId: string, dto: RegisterDeviceDto) {
    if (String(dto.deviceId || '').startsWith('PHONE_')) {
      throw new BadRequestException('Use /devices/phone to register phone devices');
    }
    const existing = await this.prisma.device.findUnique({
      where: { deviceId: dto.deviceId },
    });
    if (existing) {
      throw new ConflictException('Device already registered');
    }

    return this.prisma.device.create({
      data: {
        deviceId: dto.deviceId,
        name: dto.name,
        firmwareVersion: dto.firmwareVersion,
        protocolVersion: dto.protocolVersion,
        ownerUserId: userId,
        bootId: this.generateBootId(),
        connectionState: 'BLE_DISCONNECTED',
        cloudSyncState: 'UNKNOWN',
      },
      select: {
        id: true,
        deviceId: true,
        name: true,
        firmwareVersion: true,
        protocolVersion: true,
        bootId: true,
        connectionState: true,
        cloudSyncState: true,
        createdAt: true,
      },
    });
  }

  async registerPhone(userId: string, dto: { installationId: string; name: string; appVersion?: string }) {
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(String(dto.installationId || ''))) throw new BadRequestException('installationId must be a UUID');
    const deviceId = `PHONE_${dto.installationId}`;
    const existing = await this.prisma.device.findUnique({ where: { deviceId } });
    if (existing) {
      if (existing.ownerUserId !== userId) throw new ConflictException('Device already registered');
      return {
        ...existing,
        kind: 'PHONE' as const,
        originId: existing.bootId,
      };
    }
    const originId = randomUUID();
    const created = await this.prisma.device.create({
      data: {
        deviceId,
        name: dto.name,
        firmwareVersion: dto.appVersion,
        protocolVersion: 'PHONE-SOS/1',
        ownerUserId: userId,
        bootId: originId,
        connectionState: 'UNKNOWN',
        cloudSyncState: 'UNKNOWN',
      },
    });
    return { ...created, kind: 'PHONE' as const, originId };
  }

  private deviceKind(device: any): 'PHONE' | 'WEARABLE' {
    const id = String(device?.deviceId || '');
    const proto = String(device?.protocolVersion || '');
    return id.startsWith('PHONE_') && proto === 'PHONE-SOS/1' ? 'PHONE' : 'WEARABLE';
  }

  async findAll(userId: string, role: string) {
    if (role === 'ADMIN') {
      const all = await this.prisma.device.findMany();
      return all.map((d: any) => ({ ...d, kind: this.deviceKind(d), relationship: 'ADMIN', permissions: [] }));
    }

    const owned = await this.prisma.device.findMany({ where: { ownerUserId: userId } });
    const grants = await this.prisma.caregiver.findMany({
      where: { caregiverUserId: userId },
      select: { userId: true, permissions: true },
    });
    const ownerIds = grants.map((g: any) => g.userId);
    const shared = ownerIds.length
      ? await this.prisma.device.findMany({ where: { ownerUserId: { in: ownerIds } } })
      : [];
    const permByOwner = new Map(grants.map((g: any) => [g.userId, String(g.permissions || '').split(',').map((s: string) => s.trim()).filter(Boolean)]));

    const byId = new Map<string, any>();
    for (const d of owned) byId.set(d.deviceId, { ...d, kind: this.deviceKind(d), relationship: 'OWNED', permissions: [] });
    for (const d of shared) {
      if (byId.has(d.deviceId)) continue;
      byId.set(d.deviceId, { ...d, kind: this.deviceKind(d), relationship: 'CAREGIVER', permissions: permByOwner.get(d.ownerUserId) || [] });
    }
    return Array.from(byId.values());
  }

  async findById(deviceId: string) {
    const device = await this.prisma.device.findUnique({
      where: { deviceId },
      include: {
        healthRecords: { take: 5, orderBy: { recordedAt: 'desc' } },
        alertEvents: { take: 5, orderBy: { eventTimestamp: 'desc' } },
      },
    });
    if (!device) throw new NotFoundException('Device not found');
    return device;
  }

  async updateStatus(deviceId: string, dto: UpdateDeviceStatusDto) {
    const device = await this.prisma.device.findUnique({
      where: { deviceId },
    });
    if (!device) throw new NotFoundException('Device not found');

    const updated = await this.prisma.device.update({
      where: { deviceId },
      data: {
        ...(dto.batteryPercent !== undefined && { batteryPercent: dto.batteryPercent }),
        ...(dto.connectionState !== undefined && {
          connectionState: dto.connectionState,
        }),
        ...(dto.cloudSyncState !== undefined && {
          cloudSyncState: dto.cloudSyncState,
        }),
        ...(dto.lastSeen !== undefined && { lastSeen: dto.lastSeen }),
        updatedAt: new Date(),
      },
    });

    this.gateway?.emitDeviceStatusUpdated(deviceId, updated);
    if (updated.connectionState === 'BLE_DISCONNECTED') {
      this.gateway?.emitDeviceDisconnected(deviceId);
    }
    return updated;
  }

  async incrementPendingCount(deviceId: string) {
    return this.prisma.device.update({
      where: { deviceId },
      data: { pendingCount: { increment: 1 } },
    });
  }

  async decrementPendingCount(deviceId: string) {
    return this.prisma.device.update({
      where: { deviceId },
      data: { pendingCount: { decrement: 1 } },
    });
  }

  async markSynced(deviceId: string) {
    return this.prisma.device.update({
      where: { deviceId },
      data: {
        cloudSyncState: 'CLOUD_SYNCED',
        lastSync: new Date(),
        pendingCount: 0,
      },
    });
  }

  private generateBootId(): string {
    return Math.random().toString(36).substring(2, 15);
  }
}
