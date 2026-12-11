import { Test, TestingModule } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../common/prisma/prisma.service';
import * as bcrypt from 'bcryptjs';

describe('AuthService', () => {
  let service: AuthService;
  let prisma: any;
  let jwt: any;

  const mockUser = {
    id: 'user-1',
    email: 'test@example.com',
    name: 'Test User',
    role: 'USER',
    passwordHash: bcrypt.hashSync('password123', 10),
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
    };
    jwt = {
      sign: jest.fn(() => 'mock-token'),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwt },
      ],
    }).compile();

    service = module.get(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should register a new user', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue(mockUser);

    const result = await service.register({
      email: 'test@example.com',
      password: 'password123',
      name: 'Test User',
    });

    expect(result.token).toBe('mock-token');
    expect(result.user.email).toBe('test@example.com');
    expect(prisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'test@example.com',
          passwordHash: expect.any(String),
        }),
      }),
    );
    expect(prisma.user.create.mock.calls[0][0].data).not.toHaveProperty('id');
  });

  it('trims email and stores only a password hash', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(async ({ data }: any) => ({
      ...mockUser,
      email: data.email,
      passwordHash: data.passwordHash,
    }));

    await service.register({
      email: '  TEST@Example.com ',
      password: 'password123',
    });

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'TEST@Example.com' },
    });
    const data = prisma.user.create.mock.calls[0][0].data;
    expect(data.email).toBe('TEST@Example.com');
    expect(await bcrypt.compare('password123', data.passwordHash)).toBe(true);
    expect(data.passwordHash).not.toBe('password123');
    expect(data).not.toHaveProperty('id');
  });

  it('rejects invalid email and missing registration fields before database access', async () => {
    await expect(
      service.register({ email: 'not-an-email', password: 'password123' }),
    ).rejects.toThrow('A valid email is required');
    await expect(
      service.register({ email: '', password: '' }),
    ).rejects.toThrow('email and password are required');

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('rejects whitespace-only registration passwords', async () => {
    await expect(
      service.register({ email: 'test@example.com', password: '        ' }),
    ).rejects.toThrow('Password must be at least 8 characters');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a non-string optional name', async () => {
    await expect(
      service.register({
        email: 'test@example.com',
        password: 'password123',
        name: 123 as unknown as string,
      }),
    ).rejects.toThrow('name must be a string');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('should throw on duplicate email', async () => {
    prisma.user.findUnique.mockResolvedValue(mockUser);

    await expect(
      service.register({
        email: 'test@example.com',
        password: 'password123',
      }),
    ).rejects.toThrow('Email already registered');
  });

  it('returns the Prisma-generated user ID from registration', async () => {
    const generatedId = 'c5a6f2e8-e3c1-4ab8-b742-bf9ca4a7b5d1';
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ ...mockUser, id: generatedId });

    const result = await service.register({
      email: 'new@example.com',
      password: 'password123',
    });

    expect(result.user.id).toBe(generatedId);
    expect(prisma.user.create.mock.calls[0][0].data).not.toHaveProperty('id');
  });

  it('should login with valid credentials', async () => {
    prisma.user.findUnique.mockResolvedValue(mockUser);

    const result = await service.login({
      email: 'test@example.com',
      password: 'password123',
    });

    expect(result.token).toBe('mock-token');
    expect(jwt.sign).toHaveBeenCalled();
  });

  it('should throw on invalid credentials', async () => {
    prisma.user.findUnique.mockResolvedValue(mockUser);

    await expect(
      service.login({
        email: 'test@example.com',
        password: 'wrong',
      }),
    ).rejects.toThrow('Invalid credentials');
  });

  it('rejects missing login fields before database access', async () => {
    await expect(service.login({ email: ' ', password: 'password123' })).rejects.toThrow(
      'email and password are required',
    );
    await expect(service.login({ email: 'test@example.com', password: '' })).rejects.toThrow(
      'email and password are required',
    );
    await expect(
      service.login({ email: 'test@example.com', password: '   ' }),
    ).rejects.toThrow('email and password are required');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });
});
