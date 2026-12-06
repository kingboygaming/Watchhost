import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { HealthService } from './health.service';
import { BatchHealthInput } from './health.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DeviceAccessGuard } from '../common/auth/device-access.guard';

@Controller('health')
@UseGuards(JwtAuthGuard)
export class HealthController {
  constructor(private health: HealthService) {}

  @Post('ingest/batch')
  @UseGuards(DeviceAccessGuard)
  ingestBatch(@Body() input: BatchHealthInput) {
    return this.health.ingestBatch(input);
  }

  @Get('device/:deviceId')
  @UseGuards(DeviceAccessGuard)
  findByDevice(
    @Param('deviceId') deviceId: string,
    @Query('limit') limit?: string,
  ) {
    return this.health.findByDevice(deviceId, limit ? parseInt(limit, 10) : 50);
  }

  @Get('pending/:deviceId')
  @UseGuards(DeviceAccessGuard)
  findPending(@Param('deviceId') deviceId: string) {
    return this.health.findPending(deviceId);
  }

  @Post('mark-synced')
  @UseGuards(DeviceAccessGuard)
  markSynced(@Body() body: { recordIds: string[] }) {
    return this.health.markSynced(body.recordIds);
  }
}
