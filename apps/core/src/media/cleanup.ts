// Limpeza de mídia (Task P10b). Cada render novo grava um mp4 e uma prévia; o disco enche.
//
// Regra:
// - Render (origin=render): fica só o mais recente de cada (produto, tipo, plataforma do job). Os
//   outros saem: linha em media (FKs do job e do criativo viram null; o criativo vira discarded) e arquivo.
// - Arquivo órfão: em produtos/<id>/{img,audio,video}/, sem linha em media e com mais de 15 min.
// - Produto com job ativo (queued ou running) não é tocado: o worker pode estar escrevendo o mp4
//   (ainda sem linha) e lendo a foto e o áudio.
import { lstat, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { creatives, media, renderJobs } from '../db/schema.js';

export interface CleanupDeps {
  db: Db;
  root: string;
  now?: () => Date;
  /** Arquivo órfão mais novo que isso fica (pode estar no meio de uma gravação). Padrão 15 min. */
  minAgeMs?: number;
}

export interface CleanupReport {
  dryRun: boolean;
  /** Linhas de media que saem (ou sairiam, no dry-run). */
  rows: { id: string; productId: string; kind: string; path: string }[];
  /** Arquivos que saem: os das linhas acima e os órfãos. */
  files: string[];
  bytes: number;
  /** Produtos pulados por terem job ativo. */
  skippedProducts: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIRS = ['img', 'audio', 'video'];
const DEFAULT_MIN_AGE_MS = 15 * 60_000;

export async function cleanMedia(deps: CleanupDeps, opts: { dryRun: boolean }): Promise<CleanupReport> {
  const { db, root } = deps;
  const now = (deps.now?.() ?? new Date()).getTime();
  const minAge = deps.minAgeMs ?? DEFAULT_MIN_AGE_MS;

  const active = new Set(
    (await db.select({ productId: renderJobs.productId }).from(renderJobs).where(inArray(renderJobs.status, ['queued', 'running']))).map((r) => r.productId),
  );

  // Plataforma de cada mídia de render = a do job que a gerou.
  const jobs = await db
    .select({ kind: renderJobs.kind, platform: renderJobs.platform, mediaId: renderJobs.mediaId, previewMediaId: renderJobs.previewMediaId })
    .from(renderJobs)
    .where(eq(renderJobs.status, 'done'));
  const platformOf = new Map<string, string>();
  for (const j of jobs) for (const id of [j.mediaId, j.previewMediaId]) if (id) platformOf.set(id, `${j.kind === 'v2' ? '' : `${j.kind}:`}${j.platform ?? 'all'}`); // P15b: o story não substitui o v2

  const all = await db
    .select({ id: media.id, productId: media.productId, kind: media.kind, path: media.path, origin: media.origin, sizeBytes: media.sizeBytes, createdAt: media.createdAt, deletedAt: media.deletedAt })
    .from(media);
  const renders = all.filter((m) => m.origin === 'render' && !active.has(m.productId));
  const newest = new Map<string, (typeof renders)[number]>();
  for (const m of renders) {
    if (m.deletedAt) continue;
    const key = `${m.productId}|${m.kind}|${platformOf.get(m.id) ?? 'all'}`;
    const cur = newest.get(key);
    if (!cur || m.createdAt > cur.createdAt || (m.createdAt.getTime() === cur.createdAt.getTime() && m.id > cur.id)) newest.set(key, m);
  }
  const keep = new Set([...newest.values()].map((m) => m.id));
  const stale = renders.filter((m) => !keep.has(m.id));
  const staleIds = new Set(stale.map((m) => m.id));

  // Órfãos: caminho que nenhuma linha restante usa.
  const used = new Set(all.filter((m) => !staleIds.has(m.id)).map((m) => m.path));
  const stalePaths = new Set(stale.map((m) => m.path));
  const orphans: { path: string; size: number }[] = [];
  let productDirs: string[] = [];
  try {
    productDirs = await readdir(join(root, 'produtos'));
  } catch {
    productDirs = [];
  }
  for (const pid of productDirs) {
    if (!UUID.test(pid) || active.has(pid)) continue;
    for (const dir of DIRS) {
      let names: string[];
      try {
        names = await readdir(join(root, 'produtos', pid, dir));
      } catch {
        continue;
      }
      for (const name of names) {
        const rel = `produtos/${pid}/${dir}/${name}`;
        if (used.has(rel) || stalePaths.has(rel)) continue;
        const st = await lstat(join(root, rel));
        if (!st.isFile() || now - st.mtimeMs < minAge) continue;
        orphans.push({ path: rel, size: st.size });
      }
    }
  }

  const rows = stale.map((m) => ({ id: m.id, productId: m.productId, kind: m.kind, path: m.path }));
  // Arquivo de linha velha que outra linha (viva) ainda usa não sai.
  const staleFiles = [...new Set(stale.map((m) => m.path))].filter((p) => !used.has(p));
  const files = [...staleFiles, ...orphans.map((o) => o.path)];
  const bytes = stale.reduce((s, m) => s + (staleFiles.includes(m.path) ? (m.sizeBytes ?? 0) : 0), 0) + orphans.reduce((s, o) => s + o.size, 0);
  const skippedProducts = [...active].filter((pid) => all.some((m) => m.productId === pid) || productDirs.includes(pid));
  const report: CleanupReport = { dryRun: opts.dryRun, rows, files, bytes, skippedProducts };
  if (opts.dryRun) return report;

  // Um job pode ter entrado na fila depois da leitura: produto que ficou ativo sai da limpeza.
  const activeNow = async () =>
    new Set((await db.select({ productId: renderJobs.productId }).from(renderJobs).where(inArray(renderJobs.status, ['queued', 'running']))).map((r) => r.productId));
  if (stale.length) {
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('fuco.render_jobs'))`);
      const busy = new Set((await tx.select({ productId: renderJobs.productId }).from(renderJobs).where(inArray(renderJobs.status, ['queued', 'running']))).map((r) => r.productId));
      const ids = stale.filter((m) => !busy.has(m.productId)).map((m) => m.id);
      if (!ids.length) return;
      await tx.update(renderJobs).set({ mediaId: null }).where(inArray(renderJobs.mediaId, ids));
      await tx.update(renderJobs).set({ previewMediaId: null }).where(inArray(renderJobs.previewMediaId, ids));
      await tx.update(creatives).set({ mediaId: null, status: 'discarded' }).where(inArray(creatives.mediaId, ids));
      await tx.delete(media).where(inArray(media.id, ids));
    });
  }
  // Arquivos só depois do commit: se o banco falhar, nada some do disco.
  const busy = await activeNow();
  const rowsLeft = new Set((await db.select({ path: media.path }).from(media)).map((m) => m.path));
  for (const f of files) {
    const pid = f.split('/')[1]!;
    if (busy.has(pid) || rowsLeft.has(f)) continue;
    await rm(join(root, f), { force: true });
  }
  return report;
}
