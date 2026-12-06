import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class DeviceAccessService {
  constructor(private prisma: PrismaService) {}

  async canAccess(userId: string, deviceId: string, action: 'view' | 'sos' | 'manage' = 'view'): Promise<boolean> {
    if (!userId || !deviceId) return false;

    const device = await this.prisma.device.findUnique({
      where: { deviceId },
      select: { ownerUserId: true },
    });
    if (!device) return false;
    if (device.ownerUserId === userId) return true;

    const relationship = await this.prisma.caregiver.findUnique({
      where: {
        userId_caregiverUserId: {
          userId: device.ownerUserId,
          caregiverUserId: userId,
        },
      },
      select: { permissions: true },
    });
    if (!relationship) return false;
    const perms = String(relationship.permissions || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (action === 'manage') return perms.includes('manage');
    if (action === 'sos') return perms.includes('sos') || perms.includes('manage');
    return perms.includes('view') || perms.includes('sos') || perms.includes('manage');
  }

  async deviceIdsForAlerts(alertIds: string[]): Promise<string[]> {
    if (!alertIds.length) return [];
    const rows = await this.prisma.alertEvent.findMany({
      where: { id: { in: alertIds } },
      select: { deviceId: true },
    });
    return rows.map((row) => row.deviceId);
  }

  async deviceIdsForRecords(recordIds: string[]): Promise<string[]> {
    if (!recordIds.length) return [];
    const [health, motion] = await Promise.all([
      this.prisma.healthRecord.findMany({
        where: { id: { in: recordIds } },
        select: { deviceId: true },
      }),
      this.prisma.motionRecord.findMany({
        where: { id: { in: recordIds } },
        select: { deviceId: true },
      }),
    ]);
    return [...health, ...motion].map((row) => row.deviceId);
  }
}
