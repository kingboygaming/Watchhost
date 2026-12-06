import { Module } from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncController } from './sync.controller';
import { PrismaModule } from '../common/prisma/prisma.module';
import { DeviceAccessModule } from '../common/auth/device-access.module';
import { AlertsModule } from '../alerts/alerts.module';

@Module({
  imports: [PrismaModule, DeviceAccessModule, AlertsModule],
  providers: [SyncService],
  controllers: [SyncController],
  exports: [SyncService],
})
export class SyncModule {}
