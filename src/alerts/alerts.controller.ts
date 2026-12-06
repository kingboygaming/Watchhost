import {
  Controller,
  Post,
  Get,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  HttpCode,
} from '@nestjs/common';
import { AlertsService } from './alerts.service';
import { CreateAlertDto } from './dto/create-alert.dto';
import { UpdateDeliveryStateDto } from './dto/update-delivery-state.dto';
import { PhoneSosDto } from './dto/phone-sos.dto';
import { CancelAlertDto } from './dto/cancel-alert.dto';
import { AcknowledgeAlertDto } from './dto/acknowledge-alert.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DeviceAccessGuard } from '../common/auth/device-access.guard';
import { RolesGuard } from '../common/auth/roles.guard';
import { Roles } from '../common/auth/roles.decorator';

interface AuthRequest { user: { id: string; role: string } }

@Controller('alerts')
@UseGuards(JwtAuthGuard)
export class AlertsController {
  constructor(private alerts: AlertsService) {}

  @Post()
  @UseGuards(DeviceAccessGuard)
  createAlert(@Body() input: CreateAlertDto) {
    return this.alerts.createAlert({
      ...input,
      eventTimestamp: new Date(input.eventTimestamp),
    } as any);
  }

  @Post('phone-sos')
  @HttpCode(200)
  @UseGuards(DeviceAccessGuard)
  createPhoneSos(@Body() input: PhoneSosDto, @Req() req: AuthRequest) {
    return this.alerts.createPhoneSos({
      ...input,
      alertType: 'SOS',
      priority: 'EMERGENCY',
      eventTimestamp: new Date(input.eventTimestamp),
    } as any, req.user.id);
  }

  @Patch(':id/caregiver-ack')
  @UseGuards(DeviceAccessGuard, RolesGuard)
  @Roles('CAREGIVER', 'ADMIN')
  acknowledgeByCaregiver(@Param('id') id: string, @Body() _body: AcknowledgeAlertDto, @Req() req: AuthRequest) {
    return this.alerts.acknowledgeByCaregiver(id, req.user);
  }

  @Post(':id/acknowledge')
  @HttpCode(200)
  @UseGuards(DeviceAccessGuard, RolesGuard)
  @Roles('CAREGIVER', 'ADMIN')
  acknowledgeAlert(@Param('id') id: string, @Body() _body: AcknowledgeAlertDto, @Req() req: AuthRequest) {
    return this.alerts.acknowledgeByCaregiver(id, req.user);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @UseGuards(DeviceAccessGuard)
  cancelAlert(@Param('id') id: string, @Body() _body: CancelAlertDto, @Req() req: AuthRequest) {
    return this.alerts.cancelByOwner(id, req.user);
  }

  @Get('device/:deviceId')
  @UseGuards(DeviceAccessGuard)
  getByDevice(
    @Param('deviceId') deviceId: string,
    @Query('limit') limit?: string,
  ) {
    return this.alerts.findByDevice(deviceId, parseInt(limit || '50', 10));
  }

  @Get('pending-sync')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  getPendingSync(@Query('limit') limit?: string) {
    return this.alerts.findPendingSync(parseInt(limit || '50', 10));
  }

  @Post('mark-synced')
  @HttpCode(200)
  @UseGuards(DeviceAccessGuard)
  markSynced(@Body() body: { alertIds: string[] }) {
    return this.alerts.markSynced(body.alertIds);
  }

  @Get('unacknowledged')
  @UseGuards(RolesGuard)
  @Roles('USER', 'CAREGIVER', 'ADMIN')
  getUnacknowledged(@Req() req: AuthRequest, @Query('deviceId') deviceId?: string, @Query('limit') limit?: string) {
    return this.alerts.findAllUnacknowledged(req.user, deviceId, parseInt(limit || '100', 10));
  }

  @Patch(':id/delivery-state')
  @UseGuards(DeviceAccessGuard)
  updateDeliveryState(
    @Param('id') id: string,
    @Body() input: UpdateDeliveryStateDto,
  ) {
    return this.alerts.updateDeliveryState({ ...input, alertId: id } as any);
  }
}