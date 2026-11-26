import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Platform } from '@fuco/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { esteiraKeys } from '../db/schema.js';

export const hashKey = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');

/** Compara em tempo constante (pelos hashes, que têm o mesmo tamanho). */
export function sameKey(a: string, b: string): boolean {
  return timingSafeEqual(Buffer.from(hashKey(a), 'hex'), Buffer.from(hashKey(b), 'hex'));
}

/** Cria uma chave de esteira. A chave em claro só existe no retorno; o banco guarda o sha256. */
export async function createEsteiraKey(db: Db, platform: Platform, name: string) {
  const key = `fuco_${platform}_${randomBytes(32).toString('base64url')}`;
  const [row] = await db
    .insert(esteiraKeys)
    .values({ platform, name, keyHash: hashKey(key) })
    .returning({ id: esteiraKeys.id, platform: esteiraKeys.platform, name: esteiraKeys.name, createdAt: esteiraKeys.createdAt });
  return { ...row!, key };
}

export async function findActiveEsteiraKey(db: Db, key: string) {
  const [row] = await db
    .select({ id: esteiraKeys.id, platform: esteiraKeys.platform })
    .from(esteiraKeys)
    .where(and(eq(esteiraKeys.keyHash, hashKey(key)), isNull(esteiraKeys.revokedAt)));
  return row ?? null;
}

export async function listEsteiraKeys(db: Db) {
  return db
    .select({
      id: esteiraKeys.id,
      platform: esteiraKeys.platform,
      name: esteiraKeys.name,
      createdAt: esteiraKeys.createdAt,
      revokedAt: esteiraKeys.revokedAt,
    })
    .from(esteiraKeys)
    .orderBy(asc(esteiraKeys.createdAt));
}

export async function revokeEsteiraKey(db: Db, id: string): Promise<boolean> {
  const rows = await db
    .update(esteiraKeys)
    .set({ revokedAt: new Date() })
    .where(and(eq(esteiraKeys.id, id), isNull(esteiraKeys.revokedAt)))
    .returning({ id: esteiraKeys.id });
  return rows.length > 0;
}
