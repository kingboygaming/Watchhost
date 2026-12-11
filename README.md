# Watchhost

## Neon PostgreSQL on Vercel

The backend uses Prisma/PostgreSQL for accounts, devices, sensor records, alerts,
caregiver relationships, sync receipts and audit logs. No browser-side code
connects to PostgreSQL.

1. In Vercel, open the Watchhost project and add the Neon Postgres integration.
2. Let Neon provision the database and add its environment variables to the project.
3. Configure at least:
   - `DATABASE_URL` — pooled runtime connection
   - `DATABASE_URL_UNPOOLED` — direct migration connection
   - `JWT_SECRET` — at least 24 random characters
   - `JWT_EXPIRES_IN` — optional, defaults to `7d`
   - `CORS_ORIGIN` — exact allowed origin(s), or `*` for development
4. Neon/Vercel integrations may also expose `POSTGRES_PRISMA_URL`,
   `POSTGRES_URL`, or `POSTGRES_URL_NON_POOLING`; the runtime recognizes the
   pooled Neon names. Migrations require the direct `DATABASE_URL_UNPOOLED` or
   `POSTGRES_URL_NON_POOLING` variable; the build does not fall back to a
   pooled runtime URL.
5. Apply migrations from a local shell with the direct connection:

   ```powershell
   Copy-Item .env.example .env
   # Set the required connection strings and JWT secret in .env
   npx prisma generate
   npx prisma migrate deploy
   npm run build
   npm test -- --runInBand
   ```

Do not run migrations or use production credentials until the intended Neon
database is connected to the intended Vercel project. `.env` files are ignored
and must never be committed.

Vercel builds run `prisma generate`, apply pending migrations with the direct
connection (`DATABASE_URL_UNPOOLED` or `POSTGRES_URL_NON_POOLING`), then build
the NestJS app. Ensure that build command is not overridden in Vercel project
settings; migrations are additive and must complete before deployment.