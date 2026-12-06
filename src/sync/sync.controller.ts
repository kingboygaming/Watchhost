import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncRequestDto } from './dto/sync-request.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DeviceAccessGuard } from '../common/auth/device-access.guard';

interface AuthRequest {
  user: { id: string; role: string };
}

@Controller('sync')
@UseGuards(JwtAuthGuard)
export class SyncController {
  constructor(private syncService: SyncService) {}

  @Post()
  @UseGuards(DeviceAccessGuard)
  performSync(@Req() req: AuthRequest, @Body() input: SyncRequestDto) {
    return this.syncService.sync(req.user.id, input as any);
  }

  @Get('status/:deviceId')
  @UseGuards(DeviceAccessGuard)
  getSyncStatus(
    @Param('deviceId') deviceId: string,
    @Query('deviceId') queryDeviceId?: string,
  ) {
    return this.syncService.getSyncStatus(deviceId || queryDeviceId || '');
  }
}
