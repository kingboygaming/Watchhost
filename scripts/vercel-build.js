const { spawnSync } = require('node:child_process');

function getMigrationDatabaseUrl(env = process.env) {
  return env.DATABASE_URL_UNPOOLED || env.POSTGRES_URL_NON_POOLING;
}

function run(command, args, env) {
  const result = spawnSync(command, args, {
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function main() {
  const databaseUrl = getMigrationDatabaseUrl();
  if (!databaseUrl) {
    throw new Error(
      'Vercel build requires a direct migration URL in DATABASE_URL_UNPOOLED or POSTGRES_URL_NON_POOLING.',
    );
  }

  const env = { ...process.env, DATABASE_URL: databaseUrl };
  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  run(npx, ['prisma', 'generate'], env);
  run(npx, ['prisma', 'migrate', 'deploy'], env);
  run(npm, ['run', 'build'], env);
}

if (require.main === module) {
  main();
}

module.exports = { getMigrationDatabaseUrl };
