import { Module } from '@nestjs/common';
import { CaregiversService } from './caregivers.service';
import { CaregiversController } from './caregivers.controller';
import { PrismaModule } from '../common/prisma/prisma.module';

@Module({
  imports: [PrismaModule],
  providers: [CaregiversService],
  controllers: [CaregiversController],
  exports: [CaregiversService],
})
export class CaregiversModule {}
