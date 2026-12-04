import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema.js';

export type Db = PostgresJsDatabase<typeof schema>;

export function createDb(url: string): { db: Db; sql: postgres.Sql } {
  const sql = postgres(url, { max: 10, onnotice: () => {}, connection: { TimeZone: 'America/Bahia' } });
  return { db: drizzle(sql, { schema }), sql };
}

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** Banco ou transação aberta. */
export type Exec = Db | Tx;
