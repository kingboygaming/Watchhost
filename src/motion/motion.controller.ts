import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { MotionService } from './motion.service';
import { BatchMotionInput } from './motion.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DeviceAccessGuard } from '../common/auth/device-access.guard';

@Controller('motion')
@UseGuards(JwtAuthGuard)
export class MotionController {
  constructor(private motion: MotionService) {}

  @Post('ingest/batch')
  @UseGuards(DeviceAccessGuard)
  ingestBatch(@Body() input: BatchMotionInput) {
    return this.motion.ingestBatch(input);
  }

  @Get('device/:deviceId')
  @UseGuards(DeviceAccessGuard)
  findByDevice(
    @Param('deviceId') deviceId: string,
    @Query('limit') limit?: string,
  ) {
    return this.motion.findByDevice(deviceId, limit ? parseInt(limit, 10) : 50);
  }

  @Get('pending/:deviceId')
  @UseGuards(DeviceAccessGuard)
  findPending(@Param('deviceId') deviceId: string) {
    return this.motion.findPending(deviceId);
  }

  @Post('mark-synced')
  @UseGuards(DeviceAccessGuard)
  markSynced(@Body() body: { recordIds: string[] }) {
    return this.motion.markSynced(body.recordIds);
  }
}
