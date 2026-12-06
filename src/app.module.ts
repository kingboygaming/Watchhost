import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './common/prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { DevicesModule } from './devices/devices.module';
import { HealthModule } from './health/health.module';
import { MotionModule } from './motion/motion.module';
import { AlertsModule } from './alerts/alerts.module';
import { CaregiversModule } from './caregivers/caregivers.module';
import { SyncModule } from './sync/sync.module';
import { WebsocketModule } from './websocket/websocket.module';
import { StatusController } from './status.controller';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    PrismaModule,
    AuthModule,
    UsersModule,
    DevicesModule,
    HealthModule,
    MotionModule,
    AlertsModule,
    CaregiversModule,
    SyncModule,
    WebsocketModule,
  ],
  controllers: [StatusController],
})
export class AppModule {}
