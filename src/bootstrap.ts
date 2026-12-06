import { INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { json, urlencoded } from 'express';

export function parseOrigins(raw: string): string[] | string | boolean {
  const v = (raw || '').trim();
  if (!v || v === '*') return true; // dev fallback; credentials handled below
  const parts = v.split(',').map((s) => s.trim()).filter(Boolean);
  return parts.length === 1 ? parts[0] : parts;
}

export function configureNestApp(app: INestApplication): { port: number } {
  const configService = app.get(ConfigService);
  const port = configService.get<number>('PORT', 3000);
  const nodeEnv = configService.get<string>('NODE_ENV', 'development');
  const isProd = nodeEnv === 'production' || process.env.VERCEL === '1';
  const jwtSecret = configService.get<string>('JWT_SECRET', '');
  const weakSecret =
    !jwtSecret || /dev-secret|change-in-production/i.test(jwtSecret) || jwtSecret.length < 24;

  if (weakSecret) {
    if (isProd) {
      throw new Error('JWT_SECRET must be set to a strong value in production');
    }
    // eslint-disable-next-line no-console
    console.warn('[security] JWT_SECRET missing/weak; set a strong secret before production.');
  }

  const expressApp = app.getHttpAdapter().getInstance();
  if (expressApp && typeof expressApp.set === 'function') {
    expressApp.set('trust proxy', 1);
  }

  const corsOriginRaw = configService.get<string>('CORS_ORIGIN', '*');
  const corsOrigin = parseOrigins(corsOriginRaw);
  app.enableCors({
    origin: corsOrigin,
    credentials: corsOrigin !== true,
  });

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(json({ limit: '256kb' }));
  app.use(urlencoded({ extended: true, limit: '256kb' }));

  // Minimal in-memory per-instance rate limit.
  const hits = new Map<string, { count: number; resetAt: number }>();
  app.use((req: any, res: any, next: any) => {
    if (nodeEnv === 'test') return next();
    const now = Date.now();
    if (hits.size > 5000) {
      for (const [k, v] of hits.entries()) {
        if (now > v.resetAt) hits.delete(k);
      }
    }
    const key = String(req.ip || req.socket?.remoteAddress || 'unknown');
    const winMs = 60_000;
    const max = 300;
    const cur = hits.get(key);
    if (!cur || now > cur.resetAt) {
      hits.set(key, { count: 1, resetAt: now + winMs });
      return next();
    }
    cur.count += 1;
    if (cur.count > max) return res.status(429).json({ message: 'Too many requests' });
    return next();
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  return { port };
}
