import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { createDb } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/migrate.js';
import { assertLoopback, TEST_ADMIN_URL, TEST_DB_NAME, testDatabaseUrl } from './db-url.js';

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

export default async function setup(): Promise<void> {
  assertLoopback(TEST_ADMIN_URL);
  if (!(await canConnect())) {
    execFileSync('docker', ['compose', '-f', composeFile, 'up', '-d', '--wait'], { stdio: 'inherit' });
  }
  const admin = postgres(TEST_ADMIN_URL, { max: 1, onnotice: () => {} });
  try {
    const [row] = await admin<{ server_version_num: string }[]>`show server_version_num`;
    const v = Number(row?.server_version_num);
    if (!(v >= 170000 && v < 180000)) {
      throw new Error(`os testes exigem Postgres 17 (veio ${row?.server_version_num})`);
    }
    await admin.unsafe(`drop database if exists ${TEST_DB_NAME} with (force)`);
    await admin.unsafe(`create database ${TEST_DB_NAME}`);
  } finally {
    await admin.end();
  }
  const { db, sql } = createDb(testDatabaseUrl());
  try {
    await runMigrations(db);
  } finally {
    await sql.end();
  }
}
