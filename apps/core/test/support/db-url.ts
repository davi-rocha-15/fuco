// Banco de teste: Postgres 17 de infra/compose/test.yml, só em 127.0.0.1.
export const TEST_ADMIN_URL = process.env.TEST_PG_ADMIN_URL ?? 'postgres://postgres@127.0.0.1:15433/postgres';
export const TEST_DB_NAME = 'fuco_test';

export function testDatabaseUrl(): string {
  const u = new URL(TEST_ADMIN_URL);
  u.pathname = `/${TEST_DB_NAME}`;
  return u.href;
}

/** Trava de segurança: os testes apagam dados, então só rodam contra o loopback. */
export function assertLoopback(url: string): void {
  const host = new URL(url).hostname;
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
    throw new Error(`banco de teste precisa estar em 127.0.0.1 (veio ${host})`);
  }
}
