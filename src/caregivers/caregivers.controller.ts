import {
  Controller,
  Post,
  Get,
  Delete,
  Body,
  Param,
  UseGuards,
  Req,
} from '@nestjs/common';
import { CaregiversService } from './caregivers.service';
import { AddCaregiverDto } from './caregivers.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

interface AuthRequest {
  user: { id: string; role: string };
}

@Controller('caregivers')
@UseGuards(JwtAuthGuard)
export class CaregiversController {
  constructor(private caregivers: CaregiversService) {}

  @Post()
  add(@Req() req: AuthRequest, @Body() dto: AddCaregiverDto) {
    return this.caregivers.addCaregiver(req.user.id, dto);
  }

  @Delete(':caregiverUserId')
  remove(@Req() req: AuthRequest, @Param('caregiverUserId') caregiverUserId: string) {
    return this.caregivers.removeCaregiver(req.user.id, caregiverUserId);
  }

  @Get('my-caregivers')
  findMyCaregivers(@Req() req: AuthRequest) {
    return this.caregivers.findCaregiversForUser(req.user.id);
  }

  @Get('my-care-receivers')
  findMyCareReceivers(@Req() req: AuthRequest) {
    return this.caregivers.findCareReceiversForCaregiver(req.user.id);
  }

  @Get('verify-access/:caregiverUserId')
  verifyAccess(
    @Req() req: AuthRequest,
    @Param('caregiverUserId') caregiverUserId: string,
  ) {
    return this.caregivers.verifyAccess(req.user.id, caregiverUserId);
  }

  @Get('can-access-device/:deviceId')
  canAccessDevice(
    @Req() req: AuthRequest,
    @Param('deviceId') deviceId: string,
  ) {
    return this.caregivers.canAccessDevice(req.user.id, deviceId);
  }
}
