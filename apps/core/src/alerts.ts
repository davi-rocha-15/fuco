// Aviso com dedupe (o `alert(kind, message, dedupeKey)` da P18, que ainda não existe; P20 traz o mínimo).
// Uma chave manda no máximo 1 aviso, para sempre: quem quer "1 por dia" põe o dia na chave.
import type { Db } from './db/client.js';
import { alerts } from './db/schema.js';

export type Alert = (kind: string, message: string, dedupeKey: string) => Promise<boolean>;

export function createAlert(db: Db, notify: ((text: string) => Promise<void>) | undefined, log?: (o: Record<string, unknown>) => void): Alert {
  return async (kind, message, dedupeKey) => {
    const r = await db.insert(alerts).values({ dedupeKey, kind, message: message.slice(0, 1000) }).onConflictDoNothing().returning({ k: alerts.dedupeKey });
    if (r.length === 0) return false;
    log?.({ type: 'alerta', kind, dedupeKey });
    try {
      await notify?.(`⚠️ ${message}`);
    } catch (e) {
      log?.({ type: 'alerta.falhou', kind, err: e instanceof Error ? e.message : String(e) });
    }
    return true;
  };
}
