import { Test, TestingModule } from '@nestjs/testing';
import { DevicesService } from './devices.service';
import { PrismaService } from '../common/prisma/prisma.service';

describe('DevicesService', () => {
  let service: DevicesService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      device: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn(),
      },
      caregiver: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DevicesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get(DevicesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should register a new device', async () => {
    prisma.device.findUnique.mockResolvedValue(null);
    prisma.device.create.mockResolvedValue({
      id: 'dev-1',
      deviceId: 'WATCH_001',
      name: "Lan's watch",
      bootId: 'boot_abc123',
    });

    const result = await service.register('user-1', {
      deviceId: 'WATCH_001',
      name: "Lan's watch",
    });

    expect(result.deviceId).toBe('WATCH_001');
    expect(prisma.device.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          deviceId: 'WATCH_001',
          ownerUserId: 'user-1',
        }),
      }),
    );
  });

  it('should throw on duplicate device', async () => {
    prisma.device.findUnique.mockResolvedValue({ deviceId: 'WATCH_001' });

    await expect(
      service.register('user-1', {
        deviceId: 'WATCH_001',
        name: 'Duplicate',
      }),
    ).rejects.toThrow('Device already registered');
  });

  it('returns owned and caregiver-authorized devices for user', async () => {
    prisma.device.findMany.mockResolvedValue([{ deviceId: 'D1', ownerUserId: 'u1' }]);
    prisma.caregiver.findMany.mockResolvedValue([{ userId: 'u2', permissions: 'view,sos' }]);
    prisma.device.findMany
      .mockResolvedValueOnce([{ deviceId: 'D1', ownerUserId: 'u1', protocolVersion: '1.1' }])
      .mockResolvedValueOnce([{ deviceId: 'D2', ownerUserId: 'u2', protocolVersion: '1.1' }]);

    const result = await service.findAll('u1', 'CAREGIVER');
    expect(result.map((d: any) => d.deviceId)).toEqual(['D1', 'D2']);
  });

  it('registers phone device with server-derived owner and originId', async () => {
    prisma.device.findUnique.mockResolvedValue(null);
    prisma.device.create.mockImplementation(async ({ data }: any) => ({ id: 'p1', ...data, registeredAt: new Date(), createdAt: new Date() }));
    const result = await service.registerPhone('u1', {
      installationId: '8f1c2d9e-7a4b-4c10-9f31-2e6d5a4b8c77',
      name: 'Pixel 8',
      appVersion: '1.0.0',
    });
    expect(result.deviceId).toBe('PHONE_8f1c2d9e-7a4b-4c10-9f31-2e6d5a4b8c77');
    expect(result.kind).toBe('PHONE');
    expect(result.protocolVersion).toBe('PHONE-SOS/1');
    expect(result.originId).toEqual(expect.any(String));
    expect(prisma.device.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ ownerUserId: 'u1', protocolVersion: 'PHONE-SOS/1' }),
    }));
  });
});
