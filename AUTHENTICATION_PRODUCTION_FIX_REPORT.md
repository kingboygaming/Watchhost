# Authentication production fix report

Production authentication remains unavailable. Vercel logs report that `public."User"` is missing, and live API probes on 2026-12-11 returned HTTP 500 for registration and login. The migration-aware build changes are present only in the local worktree. No production migration or deployment has been verified.

## Root cause

The confirmed runtime failure is a missing application table, not a malformed account ID. The supplied Vercel function logs show `prisma.user.findUnique()` failing with `The table public.User does not exist in the current database.` The call occurs in `AuthService.register` before the insert and in `AuthService.login` before credential verification.

The initial Prisma migration creates `"User"` with an SQL `UUID` primary key. Prisma's `User.id` field uses `@default(uuid())`, and the frontend registration payload contains only email, password, and optional name. Sources: [`schema.prisma`](./prisma/schema.prisma#L88), [`initial migration`](./prisma/migrations/20261129081121_init/migration.sql#L26), [`AuthService`](./src/auth/auth.service.ts#L39), and [`registration bridge`](./public/assets/js/sv-integration.js#L340).

The logs and API responses do not establish why migrations failed to reach the database used by the runtime. The Vercel project build-command override, build logs, environment variable names, database branch, and `_prisma_migrations` contents were unavailable. The project owner reported migration status as pending or failed. The exact set of production migrations pending remains unverified.

## Code and files

The current worktree configures Vercel to run `npm run vercel-build`. That script generates Prisma Client, applies migrations using a direct URL, and builds NestJS. It requires `DATABASE_URL_UNPOOLED` or `POSTGRES_URL_NON_POOLING` and refuses to fall back to a pooled URL. See [`vercel.json`](./vercel.json#L3), [`package.json`](./package.json#L8), [`migration build script`](./scripts/vercel-build.js#L1), and [`build URL tests`](./scripts/vercel-build.test.cjs#L1).

The auth service trims email without changing its case, validates required fields and email format, rejects blank passwords and non-string optional names, hashes passwords, and maps Prisma unique violations to HTTP 409. It returns a safe selected user shape that excludes `passwordHash`. Focused regression tests cover trimming, hashing, malformed fields, duplicate email, and server-generated IDs in [`auth.service.spec.ts`](./src/auth/auth.service.spec.ts#L47).

The workspace also contains earlier uncommitted edits to `.env.example`, `README.md`, `src/auth/auth.controller.ts`, `src/auth/auth.service.ts`, `src/common/prisma/prisma.service.ts`, and `public/assets/js/sv-integration.js`. `git status` additionally reports changes to `package.json` and `vercel.json`, plus untracked `scripts/`. These files are not proof of deployed changes.

## Migration files

The repository contains three ordered PostgreSQL migrations:

1. `20261129081121_init` creates `User`, device, telemetry, alert, sync, connection, and caregiver tables, enums, indexes, and foreign keys.
2. `20261129082716_harden_provenance_idempotency` adds provenance columns and `SyncReceipt`.
3. `20261129120000_add_alert_lifecycle_audit` adds alert lifecycle fields and `AlertAuditLog`.

The migration SQL contains no table drops, truncations, or row deletes. The initial migration is not guarded against pre-existing objects. Production `_prisma_migrations` status and table contents were not queried. Do not apply a migration manually or mark it applied until the operator checks the existing schema and migration history.

## Verification results

Local checks on the current worktree:

```powershell
npm run build
npm test -- --runInBand src/auth/auth.service.spec.ts
npm test -- --runInBand
npm run test:web
npm run test:vercel-build
$env:DATABASE_URL='postgresql://placeholder:placeholder@localhost:5432/placeholder?schema=public'; npx prisma validate
```

| Check | Result |
| --- | --- |
| `npm run build` | PASS |
| Auth service Jest suite | PASS, 11 tests |
| Full Jest suite | PASS, 87 tests across 8 suites |
| `npm run test:web` | PASS, 1 test |
| `npm run test:vercel-build` | PASS, 3 direct-URL selection tests |
| `npx prisma validate` with a placeholder URL | PASS |
| `npm run vercel-build` without a direct database URL | Expected failure before Prisma migration |

The placeholder URL only allowed Prisma schema validation; it did not connect to a database. The `vercel-build` command's expected failure confirms its direct-URL guard. The complete Vercel build pipeline was not run against a database.

Production observations on 2026-12-11:

| Request | Result |
| --- | --- |
| `GET /healthz` | HTTP 200, reports database connected |
| `POST /auth/register` with invalid email | HTTP 500, generic internal server error |
| `POST /auth/login` with a generated nonexistent email | HTTP 500, generic internal server error |
| `OPTIONS /auth/register` from the production origin | HTTP 204, origin allowed |

An earlier authorized registration attempt with a unique random test email also returned HTTP 500. The supplied Vercel stack trace shows the failure at `user.findUnique()`, before the create operation. No test account was created.

The static production config uses same-origin API routing. The frontend shows the returned error message, which is currently generic. No successful registration, duplicate account, login, `/auth/me`, UUID insert, or persisted-session test ran against production because the `User` table is unavailable. The browser clears its local JWT on logout; the API does not revoke already issued JWTs, which remain valid until expiry.

## Deployment evidence

The local branch is `main` at `bd0a762` (`chore: run prisma migrate deploy during Vercel build`). The current migration-aware changes are uncommitted. No deployment commit exists for these changes, and no deployment logs or project-level Vercel settings were accessible. The live production app therefore has not been verified to use this build configuration.

The current worktree build command applies migrations on each build; Prisma applies pending migrations according to its migration history. This does not prove a deployment ran successfully or that the migration URL targets the runtime database. Vercel and Neon credentials, a `.vercel` project link, and direct database environment variables are absent from this workspace.

## Required operator steps

1. In Vercel, open the project serving `watchhost.vercel.app`. Confirm the project and Production environment are the intended Watchhost deployment.
2. Confirm the Vercel Build Command uses the repository configuration, `npm run vercel-build`, and that no project setting overrides it.
3. Confirm `DATABASE_URL_UNPOOLED` or `POSTGRES_URL_NON_POOLING` is configured for Production. Verify privately that it targets the same Neon branch and database as the runtime URL. Do not paste either value into source control, logs, or this report.
4. Before applying migrations, inspect the Production database's `_prisma_migrations`, current schema, and `public."User"` existence. If the initial migration is already recorded but the table is absent, stop and investigate the branch or schema mismatch.
5. After confirming the target and reviewing migration history, deploy the current migration-aware code. Read the Vercel build log and require `prisma migrate deploy` to finish successfully before accepting the deployment.
6. With the same direct connection, run `npx prisma migrate status` and verify `public."User"` exists. Do not run `prisma migrate reset`, use `db push`, create tables manually, or edit applied migration files.
7. Once the table exists, use a unique test email and randomly generated password for the registration and login checks. Verify duplicate registration returns HTTP 409, `/auth/me` returns the same UUID without a password hash, and a second login still retrieves the same account.
8. Re-test the public registration form in a browser and confirm the API response, token handling, and subsequent authenticated requests.

## Status

| Status | Result |
| --- | --- |
| `CODE_FIXED` | PASS locally: migration-aware build and direct-URL guard are present in the worktree |
| `BUILD_VERIFIED` | PASS locally: Nest build and focused regression suites pass |
| `MIGRATION_VERIFIED` | NOT VERIFIED: no access to Production migration history or direct database connection |
| `PRODUCTION_DEPLOYED` | NOT VERIFIED: current changes are uncommitted and no Vercel deployment access is available |
| `REGISTRATION_E2E_VERIFIED` | NOT VERIFIED: production table is missing |
| `LOGIN_E2E_VERIFIED` | NOT VERIFIED: production table is missing |

The production fix remains blocked on authorized Vercel and Neon access. A successful `/healthz` response proves connectivity only; it does not prove the schema or authentication flow.

The independent reviewer found no remaining actionable issues in the final worktree. The reviewer confirmed that case-sensitive email matching predates this repair and that changing it requires checking production data for case-variant duplicates. Review performed on 2026-12-11; production migration and authentication remain outside the review evidence.
