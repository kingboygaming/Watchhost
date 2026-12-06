import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { DeviceAccessService } from './device-access.service';

@Injectable()
export class DeviceAccessGuard implements CanActivate {
  constructor(private access: DeviceAccessService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<any>();
    const user = request?.user;
    if (!user) throw new UnauthorizedException();
    if (user.role === 'ADMIN') return true;

    const deviceIds = await this.extractDeviceIds(request);
    if (!deviceIds.length) throw new ForbiddenException('Device access denied');

    const path = String(request?.route?.path || request?.path || '');
    const method = String(request?.method || 'GET').toUpperCase();
    const hasAlertWrites = Array.isArray(request?.body?.alertEvents) && request.body.alertEvents.length > 0;
    const action = path.includes('caregiver-ack') ? 'sos'
      : (method !== 'GET' && path.includes('/alerts')) ? 'sos'
      : (method !== 'GET' && hasAlertWrites) ? 'sos'
      : 'view';

    for (const deviceId of deviceIds) {
      if (!(await this.access.canAccess(user.id, deviceId, action as any))) {
        throw new ForbiddenException('Device access denied');
      }
    }
    return true;
  }

  private async extractDeviceIds(request: any): Promise<string[]> {
    const ids = new Set<string>();
    const add = (value: unknown) => {
      if (typeof value === 'string' && value) ids.add(value);
    };

    add(request.params?.deviceId);
    add(request.params?.alertId);
    add(request.query?.deviceId);
    add(request.body?.deviceId);

    if (typeof request.params?.id === 'string' && String(request.route?.path || '').includes('alert')) {
      (await this.access.deviceIdsForAlerts([request.params.id])).forEach(add);
    }

    for (const key of ['records', 'healthRecords', 'motionRecords', 'alertEvents']) {
      const rows = request.body?.[key];
      if (!Array.isArray(rows)) continue;
      rows.forEach((row: any) => add(row?.deviceId || request.body?.deviceId));
    }

    if (Array.isArray(request.body?.alertIds) && request.body.alertIds.length) {
      (await this.access.deviceIdsForAlerts(request.body.alertIds)).forEach(add);
    }
    if (Array.isArray(request.body?.recordIds) && request.body.recordIds.length) {
      (await this.access.deviceIdsForRecords(request.body.recordIds)).forEach(add);
    }
    if (typeof request.body?.alertId === 'string') {
      (await this.access.deviceIdsForAlerts([request.body.alertId])).forEach(add);
    }

    return Array.from(ids);
  }
}
