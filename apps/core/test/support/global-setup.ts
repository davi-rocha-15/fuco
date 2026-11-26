import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { createDb } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/migrate.js';
import type { TestProject } from 'vitest/node';
import { assertLoopback, databaseUrlFor, newTestDbName, TEST_ADMIN_URL, TEST_DB_PREFIX } from './db-url.js';

const composeFile = fileURLToPath(new URL('../../../../infra/compose/test.yml', import.meta.url));

async function canConnect(): Promise<boolean> {
  const sql = postgres(TEST_ADMIN_URL, { max: 1, connect_timeout: 2, onnotice: () => {} });
  try {
    await sql`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await sql.end({ timeout: 1 });
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  assertLoopback(TEST_ADMIN_URL);
  if (!(await canConnect())) {
    execFileSync('docker', ['compose', '-f', composeFile, 'up', '-d', '--wait'], { stdio: 'inherit' });
  }
  const dbName = newTestDbName();
  const admin = postgres(TEST_ADMIN_URL, { max: 1, onnotice: () => {} });
  try {
    const [row] = await admin<{ server_version_num: string }[]>`show server_version_num`;
    const v = Number(row?.server_version_num);
    if (!(v >= 170000 && v < 180000)) {
      throw new Error(`os testes exigem Postgres 17 (veio ${row?.server_version_num})`);
    }
    // Banco só desta execução: nenhuma outra (de outro worktree) usa ou apaga este nome.
    await admin.unsafe(`create database ${dbName}`);
  } finally {
    await admin.end();
  }
  const { db, sql } = createDb(databaseUrlFor(dbName));
  try {
    await runMigrations(db);
  } finally {
    await sql.end();
  }
  project.provide('testDbName', dbName);

  return async () => {
    const a = postgres(TEST_ADMIN_URL, { max: 1, onnotice: () => {} });
    try {
      await a.unsafe(`drop database if exists ${dbName} with (force)`);
      // Sobras de execuções mortas (Ctrl+C, crash): só os bancos cujo processo dono já não existe.
      const rows = await a<{ datname: string }[]>`select datname from pg_database where datname like ${TEST_DB_PREFIX + '%'}`;
      for (const { datname } of rows) {
        const pid = Number(/^fuco_test_(\d+)_/.exec(datname)?.[1]);
        if (pid && !pidAlive(pid)) await a.unsafe(`drop database if exists ${datname} with (force)`);
      }
    } finally {
      await a.end();
    }
  };
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}
