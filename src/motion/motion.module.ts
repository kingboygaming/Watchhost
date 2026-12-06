import { Module } from '@nestjs/common';
import { MotionService } from './motion.service';
import { MotionController } from './motion.controller';
import { PrismaModule } from '../common/prisma/prisma.module';
import { WebsocketModule } from '../websocket/websocket.module';
import { DeviceAccessModule } from '../common/auth/device-access.module';

@Module({
  imports: [PrismaModule, WebsocketModule, DeviceAccessModule],
  providers: [MotionService],
  controllers: [MotionController],
  exports: [MotionService],
})
export class MotionModule {}
