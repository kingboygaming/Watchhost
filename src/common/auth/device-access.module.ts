import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { DeviceAccessService } from './device-access.service';
import { DeviceAccessGuard } from './device-access.guard';

@Module({
  imports: [PrismaModule],
  providers: [DeviceAccessService, DeviceAccessGuard],
  exports: [DeviceAccessService, DeviceAccessGuard],
})
export class DeviceAccessModule {}
