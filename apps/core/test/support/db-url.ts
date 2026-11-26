// Banco de teste: Postgres 17 de infra/compose/test.yml, só em 127.0.0.1.
//
// Cada execução do `pnpm test` usa um banco PRÓPRIO (`fuco_test_<pid>_<aleatório>`), criado no
// globalSetup e apagado no fim. Antes era um `fuco_test` fixo, compartilhado entre worktrees: uma
// execução em outro worktree fazia `drop database ... with (force)` no meio da outra, e os testes
// falhavam de vez em quando. O nome vai do globalSetup para os arquivos de teste por `provide`/`inject`.
import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';

export const TEST_ADMIN_URL = process.env.TEST_PG_ADMIN_URL ?? 'postgres://postgres@127.0.0.1:15433/postgres';
export const TEST_DB_PREFIX = 'fuco_test_';

declare module 'vitest' {
  export interface ProvidedContext {
    testDbName: string;
  }
}

/** Nome novo e seguro para SQL (só [a-z0-9_]). */
export function newTestDbName(): string {
  return `${TEST_DB_PREFIX}${process.pid}_${randomBytes(4).toString('hex')}`;
}

export function databaseUrlFor(name: string): string {
  if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`nome de banco de teste inválido: ${name}`);
  const u = new URL(TEST_ADMIN_URL);
  u.pathname = `/${name}`;
  return u.href;
}

/** URL do banco desta execução (dentro dos arquivos de teste). */
export function testDatabaseUrl(): string {
  return databaseUrlFor(inject('testDbName'));
}

/** Trava de segurança: os testes apagam dados, então só rodam contra o loopback. */
export function assertLoopback(url: string): void {
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
    throw new Error(`banco de teste precisa estar em 127.0.0.1 (veio ${host})`);
  }
}
