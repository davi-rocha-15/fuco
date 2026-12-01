// Pacote de aprovação (Task P11). Estados: pending → approved | rejected | expired | regenerate.
//
// - Abrir só com o Revisor (P10) sem problemas e com prévia 720p pronta. Prazo: `ttlMs` (24 h por padrão).
// - Decidir vale UMA vez: a troca de estado é um UPDATE ... WHERE status = 'pending' (clique duplo e
//   cliques simultâneos não duplicam; o segundo recebe `already`).
// - Aprovar não pula o Revisor nem o recheck (price_stale, ≤ 60 min) e recusa se o preço mudou desde que
//   o pacote abriu ("preço mudou, reaprove"). Esses casos não gastam a decisão: o pacote segue pendente.
import { and, desc, eq, isNull, lte, sql } from 'drizzle-orm';
import type { Db, Exec } from '../db/client.js';
import { approvalPackages, creativeRequests, listings, media, products, renderJobs, type CREATIVE_REQUEST_STATUSES } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { reviewPackage, type Problem } from '../review/index.js';
import type { ReviewRules } from '../review/rules.js';

export const DEFAULT_TTL_MS = 24 * 3_600_000;
export const DECISIONS = ['approve', 'reject', 'regenerate'] as const;
export type Decision = (typeof DECISIONS)[number];
export type PackageRow = typeof approvalPackages.$inferSelect;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FINAL: Record<Decision, 'approved' | 'rejected' | 'regenerate'> = { approve: 'approved', reject: 'rejected', regenerate: 'regenerate' };

export interface CreativeRequestView {
  id: string;
  productId: string;
  productTitle: string;
  sourcePackageId: string;
  sourceVersion: number;
  status: (typeof CREATIVE_REQUEST_STATUSES)[number];
  createdAt: string;
}

export interface Snapshot {
  listings: { id: string; platform: string; priceCents: number | null; priceCheckedAt: string | null }[];
}

export type DecideOutcome =
  | { outcome: 'applied'; status: PackageRow['status']; pkg: PackageRow }
  | { outcome: 'already'; status: PackageRow['status']; pkg: PackageRow }
  | { outcome: 'stale'; status: PackageRow['status']; pkg: PackageRow }
  | { outcome: 'expired'; status: 'expired'; pkg: PackageRow }
  | { outcome: 'price_changed'; status: 'pending'; pkg: PackageRow; changes: { platform: string; fromCents: number | null; toCents: number | null }[] }
  | { outcome: 'review_failed'; status: 'pending'; pkg: PackageRow; problems: Problem[] };

export interface DecideInput {
  /** Versão que quem clicou estava vendo. Opcional só para o Telegram, que carrega o id do pacote. */
  version?: number | undefined;
  decision: Decision;
  comment?: string | undefined;
  /** 'auto' = aprovação automática dos agentes (P12): só vale para `approve`. */
  via: 'telegram' | 'api' | 'auto';
}

export interface ApprovalDeps {
  db: Db;
  rules: ReviewRules;
  now: () => Date;
  ttlMs?: number;
  /** P13: pacote aprovado (manual ou automático) → agenda. Erro aqui não desfaz a aprovação. */
  onApproved?: ((pkg: PackageRow) => Promise<void>) | undefined;
  /** P13: aprovado reprovado depois → o que ainda não saiu sai da agenda. */
  onRevoked?: ((pkg: PackageRow) => Promise<void>) | undefined;
}

export interface ApprovalService {
  open(productId: string): Promise<{ id: string; version: number; status: 'pending'; expiresAt: Date }>;
  get(id: string): Promise<PackageRow>;
  decide(id: string, input: DecideInput): Promise<DecideOutcome>;
  /** Pedidos de novo criativo ("Pedir outro"), do mais antigo ao mais novo. Sem `status`: todos. */
  listRequests(status?: (typeof CREATIVE_REQUEST_STATUSES)[number]): Promise<CreativeRequestView[]>;
  /**
   * Reprova depois um pacote aprovado AUTOMATICAMENTE (botão do resumo diário, P12). Vira `rejected`, que pela regra
   * da P11b tira o produto da vitrine na próxima sincronização. null = não era automático ou já mudou.
   */
  revertAuto(id: string, via: 'telegram' | 'api'): Promise<PackageRow | null>;
  /**
   * P15b (pendência da P11b): reprova depois QUALQUER pacote aprovado (manual ou automático), com o mesmo efeito do
   * revertAuto: sai da vitrine na próxima sincronização e o que não saiu da agenda é cancelado. null = nada a fazer.
   */
  reprovarDepois(id: string, via: 'telegram' | 'api'): Promise<PackageRow | null>;
  /** Idem, pelo número da vitrine: o pacote aprovado mais recente do produto. */
  reprovarPorVitrine(n: number, via: 'telegram' | 'api'): Promise<PackageRow | null>;
  /** Pendentes vencidos viram `expired`; devolve quais (o bot avisa no chat). */
  sweepExpired(): Promise<PackageRow[]>;
}

async function snapshotOf(db: Db, productId: string): Promise<Snapshot> {
  const ls = await db.select().from(listings).where(eq(listings.productId, productId)).orderBy(listings.platform);
  return { listings: ls.map((l) => ({ id: l.id, platform: l.platform, priceCents: l.priceCents, priceCheckedAt: l.priceCheckedAt?.toISOString() ?? null })) };
}

export function createApprovalService(deps: ApprovalDeps): ApprovalService {
  const { db, now } = deps;
  const ttl = deps.ttlMs ?? DEFAULT_TTL_MS;
  const reviewDeps = { db, rules: deps.rules, now };

  async function load(id: string): Promise<PackageRow> {
    if (!UUID.test(id)) throw new RuleError(404, 'package_not_found');
    const [row] = await db.select().from(approvalPackages).where(eq(approvalPackages.id, id));
    if (!row) throw new RuleError(404, 'package_not_found');
    return row;
  }

  async function latestVersion(productId: string): Promise<number> {
    const [r] = await db
      .select({ v: sql<number>`coalesce(max(${approvalPackages.version}), 0)::int` })
      .from(approvalPackages)
      .where(eq(approvalPackages.productId, productId));
    return r!.v;
  }

  /** Estado final (ou `expired`) só se ainda estiver pendente. null = outro clique chegou antes. */
  async function settle(id: string, status: PackageRow['status'], via: string | null, comment?: string, exec: Exec = db): Promise<PackageRow | null> {
    const [row] = await exec
      .update(approvalPackages)
      .set({ status, decidedAt: now(), decidedVia: via, ...(via === 'auto' ? { autoApproved: true } : {}), ...(comment !== undefined ? { comment } : {}) })
      .where(and(eq(approvalPackages.id, id), eq(approvalPackages.status, 'pending')))
      .returning();
    return row ?? null;
  }

  async function reprovarDepois(id: string, via: 'telegram' | 'api'): Promise<PackageRow | null> {
    await load(id);
    const [row] = await db
      .update(approvalPackages)
      .set({ status: 'rejected', decidedAt: now(), decidedVia: via, comment: 'reprovado depois da aprovação' })
      .where(and(eq(approvalPackages.id, id), eq(approvalPackages.status, 'approved')))
      .returning();
    if (row) await deps.onRevoked?.(row);
    return row ?? null;
  }

  return {
    async open(productId) {
      const review = await reviewPackage(reviewDeps, productId);
      if (!review.ok) throw new RuleError(422, 'review_failed', review.problems.map((p) => p.message).join('; '));
      const [job] = await db
        .select({ previewMediaId: renderJobs.previewMediaId })
        .from(renderJobs)
        .innerJoin(media, eq(media.id, renderJobs.previewMediaId))
        .where(and(eq(renderJobs.productId, productId), eq(renderJobs.kind, 'v2'), eq(renderJobs.status, 'done'), isNull(media.deletedAt)))
        .orderBy(desc(renderJobs.finishedAt), desc(renderJobs.createdAt))
        .limit(1);
      if (!job?.previewMediaId) throw new RuleError(422, 'no_preview');
      const snapshot = await snapshotOf(db, productId);
      const at = now();
      // A versão é única por produto: duas aberturas simultâneas não geram a mesma versão (índice único).
      for (let attempt = 0; ; attempt++) {
        try {
          const [row] = await db
            .insert(approvalPackages)
            .values({
              productId,
              version: (await latestVersion(productId)) + 1,
              previewMediaId: job.previewMediaId,
              snapshot,
              expiresAt: new Date(at.getTime() + ttl),
              nextSendAt: at,
            })
            .returning();
          return { id: row!.id, version: row!.version, status: 'pending', expiresAt: row!.expiresAt! };
        } catch (e) {
          if (attempt >= 3 || !(e instanceof Error && JSON.stringify((e as any).cause?.code ?? (e as any).code) === '"23505"')) throw e;
        }
      }
    },

    get: load,

    async decide(id, input) {
      const pkg = await load(id);
      const stale = (input.version !== undefined && input.version !== pkg.version) || pkg.version < (await latestVersion(pkg.productId));
      if (stale) return { outcome: 'stale', status: pkg.status, pkg };
      if (pkg.status !== 'pending') return { outcome: 'already', status: pkg.status, pkg };
      if (pkg.expiresAt && now() >= pkg.expiresAt) {
        const row = await settle(id, 'expired', null);
        return row ? { outcome: 'expired', status: 'expired', pkg: row } : { outcome: 'already', status: (await load(id)).status, pkg: await load(id) };
      }

      if (input.decision === 'approve') {
        // 1) preço diferente do que o Davi viu → volta pedindo nova aprovação.
        const snap = (pkg.snapshot ?? { listings: [] }) as Snapshot;
        const current = await snapshotOf(db, pkg.productId);
        const changes = current.listings.flatMap((c) => {
          const old = snap.listings.find((s) => s.id === c.id);
          return old && old.priceCents !== c.priceCents ? [{ platform: c.platform, fromCents: old.priceCents, toCents: c.priceCents }] : [];
        });
        if (changes.length > 0) {
          const [row] = await db
            .update(approvalPackages)
            .set({ snapshot: current })
            .where(and(eq(approvalPackages.id, id), eq(approvalPackages.status, 'pending')))
            .returning();
          return { outcome: 'price_changed', status: 'pending', pkg: row ?? pkg, changes };
        }
        // 2) Revisor e recheck (≤ 60 min) de novo, agora.
        const review = await reviewPackage(reviewDeps, pkg.productId);
        if (!review.ok) return { outcome: 'review_failed', status: 'pending', pkg, problems: review.problems };
      }

      // "Pedir outro" vira um pedido de novo criativo (P12/P13 consomem), na mesma transação da decisão: não se perde.
      // Único por pacote: repetir não duplica.
      const row = await db.transaction(async (tx) => {
        const r = await settle(id, FINAL[input.decision], input.via, input.comment, tx);
        if (r && r.status === 'regenerate') {
          await tx.insert(creativeRequests).values({ productId: r.productId, sourcePackageId: r.id, createdAt: now() }).onConflictDoNothing({ target: creativeRequests.sourcePackageId });
        }
        return r;
      });
      if (!row) {
        const cur = await load(id);
        return { outcome: 'already', status: cur.status, pkg: cur };
      }
      if (row.status === 'approved') await deps.onApproved?.(row);
      return { outcome: 'applied', status: row.status, pkg: row };
    },

    async listRequests(status) {
      const rows = await db
        .select({ r: creativeRequests, title: products.title, version: approvalPackages.version })
        .from(creativeRequests)
        .innerJoin(products, eq(products.id, creativeRequests.productId))
        .innerJoin(approvalPackages, eq(approvalPackages.id, creativeRequests.sourcePackageId))
        .where(status ? eq(creativeRequests.status, status) : undefined)
        .orderBy(creativeRequests.createdAt, creativeRequests.id);
      return rows.map((x) => ({
        id: x.r.id, productId: x.r.productId, productTitle: x.title, sourcePackageId: x.r.sourcePackageId,
        sourceVersion: x.version, status: x.r.status, createdAt: x.r.createdAt.toISOString(),
      }));
    },

    async revertAuto(id, via) {
      await load(id);
      const [row] = await db
        .update(approvalPackages)
        .set({ status: 'rejected', decidedAt: now(), decidedVia: via, comment: 'reprovado depois da aprovação automática' })
        .where(and(eq(approvalPackages.id, id), eq(approvalPackages.status, 'approved'), eq(approvalPackages.autoApproved, true)))
        .returning();
      if (row) await deps.onRevoked?.(row);
      return row ?? null;
    },

    reprovarDepois,

    async reprovarPorVitrine(n, via) {
      const [r] = await db
        .select({ id: approvalPackages.id })
        .from(approvalPackages)
        .innerJoin(products, eq(products.id, approvalPackages.productId))
        .where(and(eq(products.vitrineNumber, n), eq(approvalPackages.status, 'approved')))
        .orderBy(desc(approvalPackages.version))
        .limit(1);
      return r ? reprovarDepois(r.id, via) : null;
    },

    async sweepExpired() {
      return db
        .update(approvalPackages)
        .set({ status: 'expired', decidedAt: now() })
        .where(and(eq(approvalPackages.status, 'pending'), lte(approvalPackages.expiresAt, now())))
        .returning();
    },
  };
}

