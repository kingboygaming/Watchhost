# Phase 1 deployment audit

The production database is reachable, but the live authentication API still fails because its runtime cannot find `public."User"`. The repository defines a migration path, but this workspace cannot establish whether the Vercel project uses it or whether it targets the runtime database.

## Repository state

The checkout is on branch `main` at `bd0a762` (`chore: run prisma migrate deploy during Vercel build`). The worktree contains uncommitted authentication, environment, documentation, and deployment changes, including `scripts/vercel-build.js`. No `AGENTS.md` was found in the repository or its source and Prisma directories.

At `HEAD`, `vercel.json` sets a shell build command that runs Prisma generation, `prisma migrate deploy`, and `npm run build`. At `HEAD`, `package.json` defines `vercel-build` as generation plus NestJS compilation, without migrations. The current uncommitted versions instead set Vercel's build command to `npm run vercel-build` and route that script through `scripts/vercel-build.js`, which runs generation, migrations, then the app build. See [`vercel.json`](./vercel.json#L3), [`package.json`](./package.json#L8), and [`scripts/vercel-build.js`](./scripts/vercel-build.js#L1).

The current build script requires either `DATABASE_URL_UNPOOLED` or `POSTGRES_URL_NON_POOLING`. It places that direct URL in `DATABASE_URL` for Prisma migration execution. It does not use a pooled runtime URL as a migration fallback. Runtime Prisma configuration separately prefers `DATABASE_URL_POOLED`, `POSTGRES_PRISMA_URL`, `DATABASE_URL`, then `POSTGRES_URL` in [`prisma.service.ts`](./src/common/prisma/prisma.service.ts#L8).

This checkout has no Vercel project link, Vercel token, or database URL variables. The Vercel dashboard build-command override, Production and Preview variables, deployment logs, database branch identity, and production migration status are inaccessible here. The working-tree build configuration is uncommitted, so it is not evidence that production runs that configuration.

## Production observations

On 2026-12-11, requests to `https://watchhost.vercel.app` returned HTTP 500 for an invalid registration request and a login request for a generated nonexistent email. `/healthz` returned HTTP 200 with `database: connected`. A CORS preflight for `/auth/register` returned HTTP 204 and allowed the production origin. These probes made no database writes.

Vercel logs supplied by the project owner identify `PrismaClientKnownRequestError`: `The table public.User does not exist in the current database.` Registration fails during `user.findUnique()`, before Prisma attempts to create a user. The logs establish that the runtime database or schema lacks the expected table. They do not establish whether Vercel skipped migrations, migrations targeted another database or schema, or migration deployment failed.

The deployed static configuration returns an empty `apiBase`, so the frontend resolves the API to the page origin. The registration bridge posts `{ email, password }` and adds `name` only when present. It does not send an ID. The modal displays the API response message. See [`sv-integration.js`](./public/assets/js/sv-integration.js#L340) and [`sv-integration.js`](./public/assets/js/sv-integration.js#L1098).

## Migration audit

The first migration, [`20261129081121_init`](./prisma/migrations/20261129081121_init/migration.sql#L26), creates `"User"` and the initial application tables. The next migration, [`20261129082716_harden_provenance_idempotency`](./prisma/migrations/20261129082716_harden_provenance_idempotency/migration.sql#L1), adds provenance columns and `SyncReceipt`. The final migration, [`20261129120000_add_alert_lifecycle_audit`](./prisma/migrations/20261129120000_add_alert_lifecycle_audit/migration.sql#L1), adds lifecycle fields and `AlertAuditLog`.

The checked-in migrations contain table and enum creation, index creation, foreign keys, and additive column changes. A search found no `DROP`, `TRUNCATE`, or `DELETE FROM` statements. The initial migration has no `IF NOT EXISTS` guards. Operators must inspect `_prisma_migrations` and existing objects before applying it if the database may be partially initialized.

The Prisma `User.id` field is a UUID with `@default(uuid())` in [`schema.prisma`](./prisma/schema.prisma#L88). The frontend and registration service do not supply the ID. The migration declares the matching PostgreSQL column type as `UUID` in [`migration.sql`](./prisma/migrations/20261129081121_init/migration.sql#L26).

## Deployment decision and remaining checks

The current build script is configured locally to apply pending migrations before the NestJS build. Its URL selection has a regression test that rejects pooled-only URLs. Local build and test results are recorded in [`AUTHENTICATION_PRODUCTION_FIX_REPORT.md`](./AUTHENTICATION_PRODUCTION_FIX_REPORT.md).

Production migration execution is blocked until an operator with Vercel and Neon access confirms that the intended Watchhost project, Production environment, and direct migration URL point to the same Neon branch used by the runtime. The operator must also confirm the Vercel project does not override the repository build command. No production migration or deployment was run from this workspace.
