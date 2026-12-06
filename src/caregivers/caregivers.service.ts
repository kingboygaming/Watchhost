import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';

export interface AddCaregiverDto {
  caregiverUserId: string;
  permissions?: string;
}

@Injectable()
export class CaregiversService {
  constructor(private prisma: PrismaService) {}

  async addCaregiver(userId: string, dto: AddCaregiverDto) {
    // Verify caregiver user exists
    const caregiver = await this.prisma.user.findUnique({
      where: { id: dto.caregiverUserId },
    });
    if (!caregiver) {
      throw new NotFoundException('Caregiver user not found');
    }

    // Prevent self-assignment
    if (dto.caregiverUserId === userId) {
      throw new ConflictException('Cannot add yourself as caregiver');
    }

    // Check existing relationship
    const existing = await this.prisma.caregiver.findUnique({
      where: {
        userId_caregiverUserId: {
          userId,
          caregiverUserId: dto.caregiverUserId,
        },
      },
    });
    if (existing) {
      throw new ConflictException('Caregiver relationship already exists');
    }

    return this.prisma.caregiver.create({
      data: {
        userId,
        caregiverUserId: dto.caregiverUserId,
        permissions: dto.permissions ?? 'view',
      },
      include: {
        careReceiver: { select: { id: true, email: true, name: true } },
      },
    });
  }

  async removeCaregiver(userId: string, caregiverUserId: string) {
    const caregiver = await this.prisma.caregiver.findUnique({
      where: {
        userId_caregiverUserId: {
          userId,
          caregiverUserId,
        },
      },
    });
    if (!caregiver) {
      throw new NotFoundException('Caregiver relationship not found');
    }

    return this.prisma.caregiver.delete({
      where: {
        userId_caregiverUserId: {
          userId,
          caregiverUserId,
        },
      },
    });
  }

  async findCaregiversForUser(userId: string) {
    return this.prisma.caregiver.findMany({
      where: { userId },
      include: {
        careReceiver: { select: { id: true, email: true, name: true } },
      },
    });
  }

  async findCareReceiversForCaregiver(caregiverUserId: string) {
    return this.prisma.caregiver.findMany({
      where: { caregiverUserId },
      include: {
        user: { select: { id: true, email: true, name: true } },
      },
    });
  }

  async verifyAccess(userId: string, caregiverUserId: string) {
    const relationship = await this.prisma.caregiver.findUnique({
      where: {
        userId_caregiverUserId: {
          userId,
          caregiverUserId,
        },
      },
    });
    return !!relationship;
  }

  async canAccessDevice(userId: string, deviceId: string) {
    // Owner can always access
    const device = await this.prisma.device.findUnique({
      where: { deviceId },
      select: { ownerUserId: true },
    });
    if (!device) return false;
    if (device.ownerUserId === userId) return true;

    // Check if user is a caregiver for the owner
    const relationship = await this.prisma.caregiver.findUnique({
      where: {
        userId_caregiverUserId: {
          userId: device.ownerUserId,
          caregiverUserId: userId,
        },
      },
      select: { permissions: true },
    });
    return !!relationship;
  }
}
