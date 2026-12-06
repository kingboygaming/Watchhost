import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../common/auth/roles.guard';
import { Roles } from '../common/auth/roles.decorator';

interface AuthRequest {
  user: { id: string; role: string };
}

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
export class UsersController {
  constructor(private users: UsersService) {}

  @Get()
  @Roles('ADMIN')
  findAll() {
    return this.users.findAll();
  }

  @Get(':id')
  findOne(@Req() req: AuthRequest, @Param('id') id: string) {
    this.assertSelfOrAdmin(req, id);
    return this.users.findById(id);
  }

  @Patch(':id')
  update(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: { name?: string }) {
    this.assertSelfOrAdmin(req, id);
    return this.users.update(id, body);
  }

  private assertSelfOrAdmin(req: AuthRequest, id: string) {
    if (req.user.role !== 'ADMIN' && req.user.id !== id) {
      throw new ForbiddenException('You can only access your own user record');
    }
  }
}
