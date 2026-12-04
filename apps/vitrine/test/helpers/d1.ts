import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

/** D1 de mentira sobre node:sqlite, aplicando a migração real. Só o que o Worker usa. */
export function makeDb(): D1Database & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON');
  for (const m of ['0000_init.sql', '0001_cliques.sql']) raw.exec(readFileSync(new URL(`../../migrations/${m}`, import.meta.url), 'utf8'));
  const stmt = (sql: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    all: async () => ({ results: raw.prepare(sql).all(...(args as never[])), success: true }),
    first: async () => raw.prepare(sql).get(...(args as never[])) ?? null,
    run: async () => { raw.prepare(sql).run(...(args as never[])); return { success: true }; },
  });
  const db = {
    raw,
    prepare: (sql: string) => stmt(sql),
    batch: async (list: { all: () => Promise<unknown> }[]) => Promise.all(list.map((s) => s.all())),
  };
  return db as unknown as D1Database & { raw: DatabaseSync };
}
