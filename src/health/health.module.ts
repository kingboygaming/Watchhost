import { Module } from '@nestjs/common';
import { HealthService } from './health.service';
import { HealthController } from './health.controller';
import { PrismaModule } from '../common/prisma/prisma.module';
import { WebsocketModule } from '../websocket/websocket.module';
import { DeviceAccessModule } from '../common/auth/device-access.module';

@Module({
  imports: [PrismaModule, WebsocketModule, DeviceAccessModule],
  providers: [HealthService],
  controllers: [HealthController],
  exports: [HealthService],
})
export class HealthModule {}
