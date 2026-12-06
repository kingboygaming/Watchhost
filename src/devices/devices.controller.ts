import {
  Controller,
  Post,
  Get,
  Param,
  Patch,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { DevicesService } from './devices.service';
import { RegisterDeviceDto, UpdateDeviceStatusDto } from './devices.service';
import { RegisterPhoneDeviceDto } from './dto/register-phone-device.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/auth/roles.guard';
import { Roles } from '../common/auth/roles.decorator';
import { DeviceAccessGuard } from '../common/auth/device-access.guard';

interface AuthRequest {
  user: { id: string; role: string };
}

@Controller('devices')
@UseGuards(JwtAuthGuard, RolesGuard)
export class DevicesController {
  constructor(private devices: DevicesService) {}

  @Post()
  register(@Req() req: AuthRequest, @Body() dto: RegisterDeviceDto) {
    return this.devices.register(req.user.id, dto);
  }

  @Post('phone')
  registerPhone(@Req() req: AuthRequest, @Body() dto: RegisterPhoneDeviceDto) {
    return this.devices.registerPhone(req.user.id, dto);
  }

  @Get()
  @Roles('ADMIN', 'CAREGIVER', 'USER')
  findAll(@Req() req: AuthRequest) {
    return this.devices.findAll(req.user.id, req.user.role);
  }

  @Get(':deviceId')
  @UseGuards(DeviceAccessGuard)
  findById(@Param('deviceId') deviceId: string) {
    return this.devices.findById(deviceId);
  }

  @Patch(':deviceId/status')
  @UseGuards(DeviceAccessGuard)
  updateStatus(
    @Param('deviceId') deviceId: string,
    @Body() dto: UpdateDeviceStatusDto,
  ) {
    return this.devices.updateStatus(deviceId, dto);
  }
}
