#!/usr/bin/env node
/**
 * Stage 6 PostgreSQL 16 verification: provision an ephemeral local container,
 * run every *.postgres.integration.test.ts suite in the API host, then remove it.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const apiRoot = path.join(repoRoot, 'apps', 'api');
const containerName = `mw-pg16-verify-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const hostPort = 55_000 + (process.pid % 10_000);
const connectionString = `postgres://postgres:postgres@127.0.0.1:${hostPort}/postgres`;
const image = process.env.PG16_IMAGE ?? 'postgres:16-alpine';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    encoding: 'utf8',
    env: { ...process.env, ...(options.env ?? {}) },
    timeout: options.timeoutSec ? options.timeoutSec * 1000 : undefined,
  });
  if (result.error) throw result.error;
  return { code: result.status ?? 1, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

function docker(args, timeoutSec = 120) {
  return run('docker', args, { timeoutSec });
}

function cleanup() {
  docker(['rm', '-f', containerName], 60);
}

async function waitForPostgres() {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const check = docker(['exec', containerName, 'pg_isready', '-U', 'postgres']);
    if (check.code === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error('PostgreSQL container did not become ready within 90 seconds');
}

function findPostgresSuites() {
  const walk = (directory) => {
    const entries = readdirSync(directory, { withFileTypes: true });
    return entries.flatMap((entry) => {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'dist' ? [] : walk(target);
      return entry.isFile() && entry.name.endsWith('.postgres.integration.test.ts')
        ? [path.relative(repoRoot, target).split(path.sep).join('/')]
        : [];
    });
  };
  const apiSuites = walk(path.join(apiRoot, 'tests'));
  const packageSuites = walk(path.join(repoRoot, 'packages'));
  return [...apiSuites, ...packageSuites]
    .map((suite) => suite.replace(/^apps\/api\//u, ''))
    .sort();
}

async function main() {
  const suites = findPostgresSuites();
  if (suites.length < 6) {
    throw new Error(`Expected at least six PostgreSQL suites, found ${suites.length}: ${suites.join(', ')}`);
  }
  const imageCheck = docker(['image', 'inspect', image], 30);
  if (imageCheck.code !== 0) docker(['pull', image], 300);
  const started = docker([
    'run', '--detach', '--name', containerName,
    '--env', 'POSTGRES_PASSWORD=postgres',
    '--env', 'POSTGRES_USER=postgres',
    '--env', 'POSTGRES_DB=postgres',
    '--publish', `${hostPort}:5432`,
    image,
  ], 120);
  if (started.code !== 0) throw new Error(`Failed to start PostgreSQL container: ${started.output}`);
  try {
    await waitForPostgres();
    const vitest = path.join(repoRoot, 'node_modules', 'vitest', 'vitest.mjs');
    if (!existsSync(vitest)) throw new Error(`Missing vitest runner at ${vitest}`);
    const testArgs = [
      vitest, 'run', '--config', path.join(apiRoot, 'vitest.config.ts'),
      '--maxWorkers=1', ...suites,
    ];
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, testArgs, {
        cwd: apiRoot,
        env: {
          ...process.env,
          POSTGRES_TEST_URL: connectionString,
          REQUIRE_POSTGRES_TESTS: 'true',
        },
        stdio: 'inherit',
      });
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? 1));
    });
    const digest = createHash('sha256').update(suites.join('\n')).digest('hex').slice(0, 12);
    console.log(`PostgreSQL 16 verification ${result === 0 ? 'passed' : 'failed'}: ${suites.length} suites, digest=${digest}, image=${image}`);
    if (result !== 0) process.exitCode = result;
  } finally {
    cleanup();
  }
}

process.on('exit', cleanup);
await main().catch((error) => {
  console.error(error.stack ?? String(error));
  process.exitCode = 1;
});
