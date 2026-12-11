const assert = require('node:assert/strict');
const test = require('node:test');
const { getMigrationDatabaseUrl } = require('./vercel-build');

test('prefers the direct DATABASE_URL_UNPOOLED connection', () => {
  assert.equal(
    getMigrationDatabaseUrl({
      DATABASE_URL: 'pooled-runtime',
      DATABASE_URL_UNPOOLED: 'direct-migration',
      POSTGRES_URL_NON_POOLING: 'other-direct-migration',
    }),
    'direct-migration',
  );
});

test('supports the direct POSTGRES_URL_NON_POOLING connection', () => {
  assert.equal(
    getMigrationDatabaseUrl({
      DATABASE_URL: 'pooled-runtime',
      POSTGRES_URL_NON_POOLING: 'direct-migration',
    }),
    'direct-migration',
  );
});

test('does not use a pooled runtime URL for migrations', () => {
  assert.equal(
    getMigrationDatabaseUrl({
      DATABASE_URL: 'pooled-runtime',
      POSTGRES_PRISMA_URL: 'pooled-prisma',
      POSTGRES_URL: 'pooled-postgres',
    }),
    undefined,
  );
});
