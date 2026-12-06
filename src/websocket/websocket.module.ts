import { Module } from '@nestjs/common';
import { WebsocketGateway } from './websocket.gateway';
import { AuthModule } from '../auth/auth.module';
import { DeviceAccessModule } from '../common/auth/device-access.module';

@Module({
  imports: [AuthModule, DeviceAccessModule],
  providers: [WebsocketGateway],
  exports: [WebsocketGateway],
})
export class WebsocketModule {}
