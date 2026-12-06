import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { DeviceAccessGuard } from './device-access.guard';

describe('DeviceAccessGuard', () => {
  const access = {
    canAccess: jest.fn(),
    deviceIdsForAlerts: jest.fn(),
    deviceIdsForRecords: jest.fn(),
  };
  const guard = new DeviceAccessGuard(access as any);

  const contextFor = (request: any): ExecutionContext =>
    ({ switchToHttp: () => ({ getRequest: () => request }) } as any);

  beforeEach(() => {
    access.canAccess.mockReset();
    access.deviceIdsForAlerts.mockReset();
    access.deviceIdsForRecords.mockReset();
  });

  it('allows an authenticated user to access their own device', async () => {
    access.canAccess.mockResolvedValue(true);
    await expect(
      guard.canActivate(
        contextFor({ user: { id: 'u1', role: 'USER' }, params: { deviceId: 'D1' } }),
      ),
    ).resolves.toBe(true);
    expect(access.canAccess).toHaveBeenCalledWith('u1', 'D1', 'view');
  });

  it('allows an admin without a device lookup', async () => {
    await expect(
      guard.canActivate(
        contextFor({ user: { id: 'admin', role: 'ADMIN' }, params: { deviceId: 'D1' } }),
      ),
    ).resolves.toBe(true);
    expect(access.canAccess).not.toHaveBeenCalled();
  });

  it('denies a device owned by another user', async () => {
    access.canAccess.mockResolvedValue(false);
    await expect(
      guard.canActivate(
        contextFor({ user: { id: 'u2', role: 'USER' }, params: { deviceId: 'D1' } }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('denies requests without an authenticated user', async () => {
    await expect(guard.canActivate(contextFor({ params: { deviceId: 'D1' } }))).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('checks every device in a batch ingest request', async () => {
    access.canAccess.mockResolvedValue(true);
    await guard.canActivate(
      contextFor({
        user: { id: 'u1', role: 'USER' },
        body: { records: [{ deviceId: 'D1' }, { deviceId: 'D2' }] },
      }),
    );
    expect(access.canAccess).toHaveBeenCalledWith('u1', 'D1', 'view');
    expect(access.canAccess).toHaveBeenCalledWith('u1', 'D2', 'view');
  });

  it('resolves alert ids to their devices before authorizing', async () => {
    access.deviceIdsForAlerts.mockResolvedValue(['D1']);
    access.canAccess.mockResolvedValue(true);
    await guard.canActivate(
      contextFor({ user: { id: 'u1', role: 'USER' }, body: { alertIds: ['a1'] } }),
    );
    expect(access.deviceIdsForAlerts).toHaveBeenCalledWith(['a1']);
    expect(access.canAccess).toHaveBeenCalledWith('u1', 'D1', 'view');
  });

  it('rejects a mismatched query device id even when the path device is owned', async () => {
    access.canAccess.mockImplementation(async (_userId: string, deviceId: string) => deviceId === 'D1');
    await expect(
      guard.canActivate(
        contextFor({
          user: { id: 'u1', role: 'USER' },
          params: { deviceId: 'D1' },
          query: { deviceId: 'D2' },
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
