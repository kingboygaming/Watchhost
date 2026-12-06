import { Module } from '@nestjs/common';
import { DevicesService } from './devices.service';
import { DevicesController } from './devices.controller';
import { PrismaModule } from '../common/prisma/prisma.module';
import { WebsocketModule } from '../websocket/websocket.module';
import { DeviceAccessModule } from '../common/auth/device-access.module';

@Module({
  imports: [PrismaModule, WebsocketModule, DeviceAccessModule],
  providers: [DevicesService],
  controllers: [DevicesController],
  exports: [DevicesService],
})
export class DevicesModule {}
