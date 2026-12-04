// Agentes que buscam e preparam produtos sozinhos (Task P12).
//
// O Core faz o trabalho determinístico (busca na Shopee, filtros, link validado, recheck, roteiro por modelo,
// Revisor, render, pacote no Telegram). O agente do Paperclip (Gemini) só ESCOLHE entre as propostas e REVISA; se o
// Gemini não puder (cota, falha), o próprio Core decide pelo gateway (Groq de reserva) ou pelas regras.
//
// Estados do candidato: proposed → selected → preparing → packaged (skipped/failed saem).
// Limites (config/agentes.json): produtos novos por dia, produtos por vendedor por dia, 1 render por vez,
// pacotes pendentes no Telegram, despertares por agente. Nenhum gasta reais.
import { and, asc, count, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { agentCandidates, agentOpenings, agentWakes, approvalPackages, captions, creativeRequests, listings, products, renderJobs } from '../db/schema.js';
import { RuleError } from '../errors.js';
import type { ApprovalService } from '../approval/service.js';
import type { BudgetController } from '../budget/guard.js';
import type { LlmGateway } from '../llm/gateway.js';
import type { Categorias } from '../integrations/shopee/categorias.js';
import type { Offer, ShopeeAdapter } from '../integrations/shopee/index.js';
import { brl } from '../channels/texto.js';
import { reviewPackage, saveCaption } from '../review/index.js';
import type { ReviewRules } from '../review/rules.js';
import { getFlags } from '../services/flags.js';
import { bahiaDay } from '../time.js';
import { legendas, montarRoteiro, nomeCurtoFinal, sortearAbertura, type Aberturas } from './aberturas.js';
import type { AgentesConfig } from './config.js';
import { isPersonalizado, proibidoPelaMarca, selecionar, type Candidato } from './regras.js';

export type CandidateRow = typeof agentCandidates.$inferSelect;

/** Os passos que mexem fora do banco do agente (Shopee, disco, fila de render). Em teste, trocados por dublês. */
export interface PassosDePreparo {
  /** Produto + link de afiliado validado + preço conferido + foto. null = já existia (produto repetido). */
  prepararProduto(c: CandidateRow): Promise<{ productId: string; priceCents: number; affiliateUrl: string } | null>;
  /** Nova conferência do preço na API (atualiza o listing e a hora do recheck). */
  recheck(productId: string): Promise<void>;
  /** Enfileira o render com o roteiro dado. */
  enfileirar(productId: string, o: { script: string }): Promise<void>;
}

export interface AgentesDeps {
  db: Db;
  cfg: AgentesConfig;
  aberturas: Aberturas;
  now: () => Date;
  random: () => number;
  approval: ApprovalService;
  budget: Pick<BudgetController, 'recordLlmRequests' | 'llmQuota'>;
  rules: ReviewRules;
  categorias: Categorias;
  imageHosts: string[];
  shopee?: ShopeeAdapter | undefined;
  passos: PassosDePreparo;
  /** Gateway de LLM (Gemini pelo contador, Groq de reserva). Sem ele, o Core decide pelas regras. */
  gateway?: LlmGateway | undefined;
  /** Texto para o Telegram (resumo diário). */
  notify?: ((text: string, buttons?: { text: string; data: string }[][]) => Promise<void>) | undefined;
  /** P14: capacidade diária somada dos canais ligados (null = nenhum ligado). Limita a meta do dia. */
  capacidadeCanais?: (() => Promise<number | null>) | undefined;
  /** P13: agenda do dia seguinte em texto (vai no resumo das 20h). */
  agendaAmanha?: (() => Promise<string>) | undefined;
  /** P20: alcance do dia e comissões pendentes/confirmadas (1 linha, no topo do resumo das 20h). */
  linhaMetricas?: (() => Promise<string>) | undefined;
  log: (o: Record<string, unknown>) => void;
}

const ACTIVE = ['proposed', 'selected', 'preparing', 'packaged'] as const;

export function createAgentesService(deps: AgentesDeps) {
  const { db, cfg } = deps;
  const today = () => bahiaDay(deps.now());

  /** Quantos produtos cada vendedor já teve hoje (qualquer estado ativo). */
  async function doVendedorHoje(): Promise<Map<string, number>> {
    const rows = await db
      .select({ shopId: agentCandidates.shopId, n: count() })
      .from(agentCandidates)
      .where(and(eq(agentCandidates.day, today()), inArray(agentCandidates.status, [...ACTIVE])))
      .groupBy(agentCandidates.shopId);
    return new Map(rows.map((r) => [r.shopId, Number(r.n)]));
  }

  const ativosHoje = async (): Promise<number> =>
    Number((await db.select({ n: count() }).from(agentCandidates).where(and(eq(agentCandidates.day, today()), inArray(agentCandidates.status, [...ACTIVE]))))[0]!.n);

  /** Meta de produtos novos do dia: a da config, limitada pela capacidade dos canais ligados (P14). */
  async function metaHoje(): Promise<number> {
    if (!cfg.metaPelaCapacidadeDosCanais || !deps.capacidadeCanais) return cfg.produtosNovosPorDia;
    const cap = await deps.capacidadeCanais();
    const minimo = Math.min(cfg.metaMinimaPorDia, cfg.produtosNovosPorDia);
    return Math.max(minimo, cap === null ? cfg.produtosNovosPorDia : Math.min(cfg.produtosNovosPorDia, cap));
  }

  // ---------------------------------------------------------------- 1. busca e seleção
  async function buscar() {
    if (!deps.shopee) throw new RuleError(503, 'shopee_not_configured');
    const restante = (await metaHoje()) - (await ativosHoje());
    if (restante <= 0) return { day: today(), proposed: 0, skipped: 0, remaining: 0 };

    const abas = deps.categorias.abas.filter((a) => a.shopee.productCatId !== null && !cfg.abasProibidas.includes(a.slug));
    const conhecidos = new Set((await db.select({ i: agentCandidates.itemId }).from(agentCandidates)).map((r) => r.i));
    const urls = (await db.select({ u: listings.sourceUrl }).from(listings)).map((r) => r.u ?? '');
    const lista: Candidato[] = [];
    const preco = new Map<string, number>();
    let falhas = 0;
    let ultimoErro: unknown;
    let primeira = true;
    for (const aba of abas) {
      if (!primeira && cfg.pausaEntreAbasMs > 0) await new Promise((r) => setTimeout(r, cfg.pausaEntreAbasMs));
      primeira = false;
      let ofertas: Offer[];
      try {
        ofertas = await deps.shopee.searchOffers({ productCatId: aba.shopee.productCatId!, sortBy: 'sales', limit: cfg.candidatosPorAba });
      } catch (e) {
        // A Shopee às vezes devolve "System Error" numa aba só: segue com as outras.
        falhas++;
        ultimoErro = e;
        deps.log({ type: 'agentes.aba_falhou', aba: aba.slug, err: e instanceof Error ? e.message : String(e) });
        continue;
      }
      for (const o of ofertas) {
        if (conhecidos.has(o.itemId) || urls.some((u) => u.endsWith(`/${o.itemId}`))) continue;
        conhecidos.add(o.itemId);
        preco.set(o.itemId, o.priceCents);
        lista.push({ itemId: o.itemId, shopId: o.shopId, title: o.title, aba: aba.slug, sales: o.sales, imageUrls: o.imageUrls });
      }
    }
    if (falhas === abas.length && falhas > 0) throw ultimoErro;
    const r = selecionar(lista, { limit: restante, hosts: deps.imageHosts, doVendedorHoje: await doVendedorHoje(), cfg });
    const day = today();
    const row = (c: Candidato) => ({ day, itemId: c.itemId, shopId: c.shopId, title: c.title, aba: c.aba, sales: c.sales, priceCents: preco.get(c.itemId) ?? null });
    if (r.escolhidos.length > 0) await db.insert(agentCandidates).values(r.escolhidos.map((c) => ({ ...row(c), status: 'proposed' as const }))).onConflictDoNothing();
    const porId = new Map(lista.map((c) => [c.itemId, c]));
    const pulos = r.pulados.filter((p) => p.motivo !== 'vendedor_no_limite'); // limite do vendedor é do dia: amanhã pode entrar
    if (pulos.length > 0) {
      await db.insert(agentCandidates).values(pulos.map((p) => ({ ...row(porId.get(p.itemId)!), status: 'skipped' as const, skipReason: p.motivo }))).onConflictDoNothing();
    }
    deps.log({ type: 'agentes.busca', day, candidatos: lista.length, propostos: r.escolhidos.length, pulados: r.pulados.length });
    return { day, proposed: r.escolhidos.length, skipped: r.pulados.length, remaining: restante - r.escolhidos.length };
  }

  /**
   * P13c: a busca agendada pelo próprio Core (sem Paperclip): o mesmo fluxo de POST /v1/agentes/buscar, com todas as
   * regras, e a confirmação pelo gateway (Groq). Só roda com folga na cota do dia do Groq (`cotaMinimaGroq`).
   */
  async function buscaAgendada() {
    const q = (await deps.budget.llmQuota()).models.find((m) => m.model === cfg.reserva.modelo);
    const sobra = q?.remaining ?? 0;
    if (sobra < cfg.buscaAgendada.cotaMinimaGroq) {
      deps.log({ type: 'agentes.busca_agendada_sem_cota', modelo: cfg.reserva.modelo, sobra, minimo: cfg.buscaAgendada.cotaMinimaGroq });
      return { status: 'sem_cota' as const, sobra };
    }
    const busca = await buscar();
    const confirmacao = await confirmarPelaReserva();
    deps.log({ type: 'agentes.busca_agendada', propostos: busca.proposed, confirmados: confirmacao.selected, via: confirmacao.via });
    return { status: 'ok' as const, busca, confirmacao };
  }

  async function propostas(): Promise<CandidateRow[]> {
    return db.select().from(agentCandidates).where(eq(agentCandidates.status, 'proposed')).orderBy(asc(agentCandidates.createdAt), asc(agentCandidates.id));
  }

  /** O agente confirma (todas ou um subconjunto). As que ele não citar viram `skipped` (agente_dispensou). */
  async function selecionarPropostas(itemIds?: string[]) {
    const lista = await propostas();
    const manter = new Set(itemIds ?? lista.map((c) => c.itemId));
    for (const id of manter) if (!lista.some((c) => c.itemId === id)) throw new RuleError(422, 'not_a_proposal', `${id} não está entre as propostas`);
    const sim = lista.filter((c) => manter.has(c.itemId)).map((c) => c.id);
    const nao = lista.filter((c) => !manter.has(c.itemId)).map((c) => c.id);
    if (sim.length > 0) await db.update(agentCandidates).set({ status: 'selected', updatedAt: deps.now() }).where(inArray(agentCandidates.id, sim));
    if (nao.length > 0) await db.update(agentCandidates).set({ status: 'skipped', skipReason: 'agente_dispensou', updatedAt: deps.now() }).where(inArray(agentCandidates.id, nao));
    return { selected: sim.length, dismissed: nao.length };
  }

  // ---------------------------------------------------------------- despertares (cota do Gemini)
  async function despertar(agent: string) {
    const day = today();
    const model = cfg.modeloAgentes;
    if (!(await getFlags(db)).llm_gemini) return { allowed: false as const, reason: 'llm_gemini_off' as const };
    const [{ n }] = (await db.select({ n: count() }).from(agentWakes).where(and(eq(agentWakes.day, day), eq(agentWakes.agent, agent)))) as [{ n: number }];
    if (Number(n) >= cfg.maxDespertaresPorDia) return { allowed: false as const, reason: 'max_wakes_per_day' as const };
    const q = (await deps.budget.llmQuota()).models.find((m) => m.model === model);
    if ((q?.used ?? 0) + cfg.requisicoesPorDespertar > cfg.tetoLlmPorModelo) return { allowed: false as const, reason: 'llm_soft_cap' as const };
    await deps.budget.recordLlmRequests(agent, model, cfg.requisicoesPorDespertar);
    const [w] = await db.insert(agentWakes).values({ day, agent, model, requests: cfg.requisicoesPorDespertar }).returning({ id: agentWakes.id });
    return { allowed: true as const, wakeId: w!.id, model, reserved: cfg.requisicoesPorDespertar };
  }

  /** O agente diz quantas requisições gastou de fato; o que passou da reserva entra no contador. */
  async function encerrar(wakeId: string, requests: number) {
    const [w] = await db.select().from(agentWakes).where(eq(agentWakes.id, wakeId));
    if (!w) throw new RuleError(404, 'wake_not_found');
    const extra = requests - w.requests;
    if (extra > 0) await deps.budget.recordLlmRequests(w.agent, w.model, extra);
    await db.update(agentWakes).set({ requests: Math.max(requests, w.requests) }).where(eq(agentWakes.id, wakeId));
    return { wakeId, requests, extraRecorded: Math.max(0, extra) };
  }

  /** Reserva: se o agente não confirmou, o Core pede ao gateway (Gemini pelo contador; Groq se falhar). Sem LLM, vale a regra. */
  async function confirmarPelaReserva(max?: number) {
    const lista = await propostas();
    if (lista.length === 0) return { selected: 0, dismissed: 0, via: 'none' as const };
    if (deps.gateway) {
      const prompt = [
        'Você escolhe achadinhos para um vídeo curto de afiliado (português do Brasil).',
        'Mantenha produtos úteis, comuns e sem risco. Descarte o que for estranho, perigoso ou duvidoso.',
        ...(max ? [`Mantenha NO MÁXIMO ${max} produtos, de categorias diferentes.`] : []),
        'Responda SÓ com JSON: {"manter":["<itemId>",...]}.',
        ...lista.map((c) => `- ${c.itemId} | ${c.aba} | ${c.title.slice(0, 80)}`),
      ].join('\n');
      const r = await deps.gateway.complete({ agent: 'pesquisador', prompt });
      if (r.ok) {
        const m = /\{[\s\S]*\}/.exec(r.text);
        try {
          const manter = (JSON.parse(m?.[0] ?? '{}') as { manter?: unknown }).manter;
          if (Array.isArray(manter)) {
            const ids = manter.map(String).filter((id) => lista.some((c) => c.itemId === id)).slice(0, max ?? lista.length);
            return { ...(await selecionarPropostas(ids)), via: r.provider };
          }
        } catch {
          /* resposta fora do formato: cai na regra */
        }
      }
    }
    return { ...(await selecionarPropostas(max ? lista.slice(0, max).map((c) => c.itemId) : undefined)), via: 'regras' as const };
  }

  /** Para o tick: propostas esquecidas pelo agente (despertar recusado ou falho) são confirmadas pela reserva. */
  async function confirmarSeParado() {
    const lista = await propostas();
    // Gemini desligado: não há agente para esperar, o Core decide já (Groq pelo gateway, ou a regra).
    if ((await getFlags(db)).llm_gemini === false) return lista.length > 0 ? confirmarPelaReserva() : null;
    const [velha] = lista.filter((c) => c.createdAt.getTime() <= deps.now().getTime() - cfg.reservaAposMin * 60_000);
    return velha ? confirmarPelaReserva() : null;
  }

  // ---------------------------------------------------------------- 2. preparação
  async function aberturasUsadasHoje(): Promise<string[]> {
    return (await db.select({ t: agentOpenings.text }).from(agentOpenings).where(eq(agentOpenings.day, today()))).map((r) => r.t);
  }

  /** Nome curto por regra; sobrando menos de 2 palavras, o gateway (Groq) escolhe entre as palavras do título. */
  const nomeDoProduto = (title: string) =>
    nomeCurtoFinal(
      title,
      deps.gateway
        ? async (prompt) => {
            const r = await deps.gateway!.complete({ agent: 'preparador', prompt });
            return r.ok ? r.text : null;
          }
        : undefined,
    );

  /** P29: abertura que cita a outra loja ("fuçando a Shopee") não serve para o produto desta. */
  const daOutraLoja = (platform: string): string[] =>
    [...deps.aberturas.aberturas, ...Object.values(deps.aberturas.por_categoria).flat()].filter((t) => (platform === 'ml' ? /shopee/iu.test(t) : /mercado\s*livre/iu.test(t)));

  async function novaAbertura(productId: string, aba: string, evitar: string[], platform = 'shopee'): Promise<string> {
    const t = sortearAbertura(deps.aberturas, { aba, usadasHoje: await aberturasUsadasHoje(), evitar: [...evitar, ...daOutraLoja(platform)], random: deps.random });
    await db.insert(agentOpenings).values({ day: today(), productId, text: t });
    return t;
  }

  const pendentes = async () => Number((await db.select({ n: count() }).from(approvalPackages).where(eq(approvalPackages.status, 'pending')))[0]!.n);
  const rendersEmAndamento = async () => Number((await db.select({ n: count() }).from(renderJobs).where(inArray(renderJobs.status, ['queued', 'running'])))[0]!.n);
  const preparando = async () => Number((await db.select({ n: count() }).from(agentCandidates).where(eq(agentCandidates.status, 'preparing')))[0]!.n);

  async function precoAtual(productId: string): Promise<number | null> {
    const [l] = await db.select({ p: listings.priceCents }).from(listings).where(eq(listings.productId, productId)).limit(1);
    return l?.p ?? null;
  }

  /** P29: o link do ML foi colado à mão; se ele cair depois do "na fila", o Davi fica sabendo (a Shopee não avisa). */
  async function avisarMl(c: CandidateRow, motivo: string) {
    if (c.platform !== 'ml') return;
    await deps
      .notify?.(`❌ ${c.itemId} – ${c.title.slice(0, 60)} – saiu da fila: ${motivo}`)
      .catch((err) => deps.log({ type: 'agentes.aviso_falhou', err: err instanceof Error ? err.message : String(err) }));
  }

  async function iniciar(c: CandidateRow) {
    if (isPersonalizado(c.title, cfg)) {
      await db.update(agentCandidates).set({ status: 'skipped', skipReason: 'personalizado', updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
      await avisarMl(c, 'personalizado');
      return;
    }
    const proibido = proibidoPelaMarca({ aba: c.aba, title: c.title }, cfg);
    if (proibido) {
      await db.update(agentCandidates).set({ status: 'skipped', skipReason: proibido, updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
      await avisarMl(c, proibido);
      return;
    }
    try {
      const p = await deps.passos.prepararProduto(c);
      if (!p) {
        await db.update(agentCandidates).set({ status: 'skipped', skipReason: 'produto_repetido', updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
        await avisarMl(c, 'produto repetido (o mesmo título já foi trabalhado nos últimos 30 dias)');
        return;
      }
      const abertura = await novaAbertura(p.productId, c.aba, [], c.platform);
      const produto = await nomeDoProduto(c.title);
      const l = legendas({ produto, priceCents: p.priceCents, affiliateUrl: p.affiliateUrl });
      const rd = { db, rules: deps.rules, now: deps.now };
      await saveCaption(rd, { productId: p.productId, network: 'instagram', text: l.instagram }, 'all');
      await saveCaption(rd, { productId: p.productId, network: 'whatsapp', text: l.whatsapp }, 'all');
      await deps.passos.enfileirar(p.productId, { script: montarRoteiro({ abertura, produto, priceCents: p.priceCents }) });
      await db.update(agentCandidates).set({ status: 'preparing', productId: p.productId, opening: abertura, updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
    } catch (e) {
      const reason = e instanceof RuleError ? e.reason : 'erro_preparo';
      deps.log({ type: 'agentes.preparo_falhou', itemId: c.itemId, reason });
      await db.update(agentCandidates).set({ status: 'failed', skipReason: reason, updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
      await avisarMl(c, e instanceof RuleError && e.detail ? `${reason}: ${e.detail}` : reason);
    }
  }

  /** Dá um passo no que estiver parado: embala o que já renderizou e começa o próximo, dentro dos limites. */
  async function preparar() {
    const out = { packaged: 0, started: 0, failed: 0, autoApproved: 0 };
    // a) renders prontos → recheck → Revisor → pacote (e aprovação automática, se ligada e elegível)
    for (const c of await db.select().from(agentCandidates).where(eq(agentCandidates.status, 'preparing')).orderBy(asc(agentCandidates.createdAt))) {
      const [job] = await db.select({ status: renderJobs.status }).from(renderJobs).where(and(eq(renderJobs.productId, c.productId!), eq(renderJobs.kind, 'v2'))).orderBy(sql`${renderJobs.createdAt} desc`).limit(1);
      if (job?.status === 'failed') {
        await db.update(agentCandidates).set({ status: 'failed', skipReason: 'render_falhou', updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
        await avisarMl(c, 'o render do vídeo falhou');
        out.failed++;
      } else if (job?.status === 'done') {
        try {
          await deps.passos.recheck(c.productId!);
          const pkg = await deps.approval.open(c.productId!);
          await db.update(agentCandidates).set({ status: 'packaged', updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
          out.packaged++;
          if (await podeAprovarSozinho(c, pkg.id)) {
            const d = await deps.approval.decide(pkg.id, { decision: 'approve', via: 'auto' });
            if (d.outcome === 'applied') out.autoApproved++;
          }
        } catch (e) {
          const reason = e instanceof RuleError ? e.reason : 'erro_embalar';
          deps.log({ type: 'agentes.embalar_falhou', itemId: c.itemId, reason });
          await db.update(agentCandidates).set({ status: 'failed', skipReason: reason, updatedAt: deps.now() }).where(eq(agentCandidates.id, c.id));
          await avisarMl(c, e instanceof RuleError && e.detail ? `${reason}: ${e.detail}` : reason);
          out.failed++;
        }
      }
    }
    // b) começa os selecionados, respeitando: 1 render por vez e no máximo N pacotes pendentes (inclui os em preparo)
    for (const c of await db.select().from(agentCandidates).where(eq(agentCandidates.status, 'selected')).orderBy(asc(agentCandidates.createdAt), asc(agentCandidates.id))) {
      if ((await rendersEmAndamento()) >= cfg.maxRendersSimultaneos) break;
      if ((await pendentes()) + (await preparando()) >= cfg.maxPacotesPendentes) break;
      await iniciar(c);
      out.started++;
    }
    return out;
  }

  // ---------------------------------------------------------------- 3. "Pedir outro"
  /**
   * P13c: uma tentativa de embalar o pedido falhou (revisão, recheck). Conta; na `maxTentativasPedido`-ésima o pedido
   * vira `failed`, para de tentar e sai 1 aviso no Telegram com o motivo. Devolve se o pedido parou agora.
   */
  async function pedidoFalhou(r: { id: string; productId: string }, e: unknown): Promise<boolean> {
    const reason = e instanceof RuleError ? e.reason : 'erro';
    const detalhe = e instanceof RuleError ? e.detail : e instanceof Error ? e.message : String(e);
    const erro = (detalhe ? `${reason}: ${detalhe}` : reason).slice(0, 500);
    const [row] = await db
      .update(creativeRequests)
      .set({ attempts: sql`${creativeRequests.attempts} + 1`, lastError: erro })
      .where(and(eq(creativeRequests.id, r.id), eq(creativeRequests.status, 'open')))
      .returning({ attempts: creativeRequests.attempts });
    deps.log({ type: 'agentes.pedido_falhou', requestId: r.id, reason, attempts: row?.attempts ?? null });
    if (!row || row.attempts < cfg.maxTentativasPedido) return false;
    const parou = await db
      .update(creativeRequests)
      .set({ status: 'failed' })
      .where(and(eq(creativeRequests.id, r.id), eq(creativeRequests.status, 'open')))
      .returning({ id: creativeRequests.id });
    if (parou.length === 0) return false;
    deps.log({ type: 'agentes.pedido_parado', requestId: r.id, reason, attempts: row.attempts });
    const [p] = await db.select({ n: products.vitrineNumber, t: products.title }).from(products).where(eq(products.id, r.productId));
    await deps
      .notify?.(`⛔ Pedido de novo criativo parou depois de ${row.attempts} falhas: #${p?.n} ${p?.t.slice(0, 70)}\nMotivo: ${erro}\nNão tento mais sozinho; o produto fica fora da agenda até um pacote novo ser aprovado.`)
      .catch((err) => deps.log({ type: 'agentes.aviso_falhou', err: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  /**
   * P27e: o vídeo refeito só pelo preço já passou no Revisor ao abrir; aprova sozinho (o conteúdo é o que eu aprovei)
   * e a agenda devolve os itens à fila no mesmo lugar. Se a decisão não passar (Revisor, preço mudou de novo), o
   * pacote fica pendente e vai ao Telegram como qualquer outro.
   */
  /** P27e: as legendas guardadas têm o preço velho; refeitas pelo modelo fixo (sem LLM) com o preço conferido agora. */
  async function legendasDeAgora(productId: string, precoVelho: number | null) {
    const [l] = await db.select({ price: listings.priceCents, url: listings.affiliateUrl }).from(listings).where(eq(listings.productId, productId)).orderBy(asc(listings.platform)).limit(1);
    const [prod] = await db.select({ title: products.title }).from(products).where(eq(products.id, productId));
    if (!l || l.price === null || !prod) return;
    const lg = legendas({ produto: await nomeDoProduto(prod.title), priceCents: l.price, affiliateUrl: l.url });
    const rd = { db, rules: deps.rules, now: deps.now };
    await saveCaption(rd, { productId, network: 'instagram', text: lg.instagram }, 'all');
    await saveCaption(rd, { productId, network: 'whatsapp', text: lg.whatsapp }, 'all');
    // as outras redes (YouTube, TikTok...) mantêm o texto delas, com o preço velho trocado pelo de agora
    const velhos = await db.select({ network: captions.network, text: captions.text }).from(captions).where(eq(captions.productId, productId)).orderBy(sql`${captions.createdAt} desc`, sql`${captions.id} desc`);
    const ultima = new Map<string, string>();
    for (const c of velhos) if (!ultima.has(c.network)) ultima.set(c.network, c.text);
    for (const [network, text] of ultima) {
      if (network === 'instagram' || network === 'whatsapp') continue;
      if (precoVelho === null) continue;
      const novo = text.split(brl(precoVelho)).join(brl(l.price));
      if (novo !== text) await saveCaption(rd, { productId, network: network as (typeof captions.$inferInsert)['network'], text: novo }, 'all');
    }
  }

  async function reaprovarPorPreco(productId: string, packageId: string) {
    const d = await deps.approval.decide(packageId, { decision: 'approve', via: 'auto' });
    deps.log({ type: 'agentes.refeito_por_preco', productId, packageId, outcome: d.outcome });
    if (d.outcome !== 'applied') return;
    const [p] = await db.select({ n: products.vitrineNumber, t: products.title }).from(products).where(eq(products.id, productId));
    const preco = await precoAtual(productId);
    await deps
      .notify?.(`♻️ Vídeo refeito com o preço novo (${brl(preco)}): #${p?.n} ${p?.t.slice(0, 70)}\nPassou no Revisor e voltou à fila no mesmo lugar.`)
      .catch((err) => deps.log({ type: 'agentes.aviso_falhou', err: err instanceof Error ? err.message : String(err) }));
  }

  async function processarPedidos() {
    const out = { started: 0, packaged: 0, failed: 0 };
    for (const r of await deps.approval.listRequests('open')) {
      const [open] = await db.select({ n: count() }).from(renderJobs).where(and(eq(renderJobs.productId, r.productId), eq(renderJobs.kind, 'v2'), inArray(renderJobs.status, ['queued', 'running'])));
      if (Number(open!.n) > 0) continue; // já está renderizando o novo criativo
      const [latest] = await db.select().from(approvalPackages).where(eq(approvalPackages.productId, r.productId)).orderBy(sql`${approvalPackages.version} desc`).limit(1);
      const [lastJob] = await db.select({ status: renderJobs.status, finishedAt: renderJobs.finishedAt }).from(renderJobs).where(and(eq(renderJobs.productId, r.productId), eq(renderJobs.kind, 'v2'))).orderBy(sql`${renderJobs.createdAt} desc`).limit(1);
      const [src] = await db.select({ at: approvalPackages.decidedAt, status: approvalPackages.status }).from(approvalPackages).where(eq(approvalPackages.id, r.sourcePackageId));
      // P27e: pedido nascido de "preço mudou" (o pacote de origem segue aprovado; "Pedir outro" o deixa `regenerate`).
      // Só o preço muda: mesma abertura, sem LLM; passando no Revisor, aprova sozinho e volta à fila no mesmo lugar.
      const porPreco = src?.status === 'approved';
      const novoRenderPronto = lastJob?.status === 'done' && lastJob.finishedAt !== null && src?.at != null && lastJob.finishedAt > src.at;
      if (novoRenderPronto && latest && latest.version === r.sourceVersion) {
        try {
          await deps.passos.recheck(r.productId);
          if (porPreco) {
            const [sp] = await db.select({ snap: approvalPackages.snapshot }).from(approvalPackages).where(eq(approvalPackages.id, r.sourcePackageId));
            const velho = ((sp?.snap ?? { listings: [] }) as { listings: { priceCents: number | null }[] }).listings[0]?.priceCents ?? null;
            await legendasDeAgora(r.productId, velho);
          }
          const novo = await deps.approval.open(r.productId);
          await db.update(creativeRequests).set({ status: 'done' }).where(eq(creativeRequests.id, r.id));
          out.packaged++;
          if (porPreco) await reaprovarPorPreco(r.productId, novo.id);
        } catch (e) {
          if (await pedidoFalhou(r, e)) out.failed++;
        }
        continue;
      }
      if (novoRenderPronto) continue;
      if ((await rendersEmAndamento()) >= cfg.maxRendersSimultaneos) continue;
      const [cand] = await db.select().from(agentCandidates).where(eq(agentCandidates.productId, r.productId)).limit(1);
      const [prod] = await db.select({ title: products.title, category: products.category }).from(products).where(eq(products.id, r.productId));
      const antes = (await db.select({ t: agentOpenings.text, at: agentOpenings.createdAt }).from(agentOpenings).where(eq(agentOpenings.productId, r.productId)).orderBy(asc(agentOpenings.createdAt))).map((x) => x.t);
      const preco = await precoAtual(r.productId);
      if (preco === null || !prod) continue;
      const abertura = porPreco && antes.length > 0 ? antes.at(-1)! : await novaAbertura(r.productId, cand?.aba ?? prod.category, antes, cand?.platform ?? 'shopee');
      await deps.passos.recheck(r.productId);
      await deps.passos.enfileirar(r.productId, { script: montarRoteiro({ abertura, produto: await nomeDoProduto(prod.title), priceCents: (await precoAtual(r.productId)) ?? preco }) });
      out.started++;
    }
    return out;
  }

  // ---------------------------------------------------------------- aprovação automática
  /** Todos os critérios, sem exceção. Cada um que falha manda o pacote para o Telegram como qualquer outro. */
  async function podeAprovarSozinho(c: CandidateRow, packageId: string): Promise<boolean> {
    if (!(await getFlags(db)).aprovacao_automatica) return false;
    if (isPersonalizado(c.title, cfg)) return false;
    const productId = c.productId!;
    const review = await reviewPackage({ db, rules: deps.rules, now: deps.now }, productId);
    if (!review.ok) return false;
    const ls = await db.select({ at: listings.priceCheckedAt }).from(listings).where(eq(listings.productId, productId));
    const limite = deps.now().getTime() - cfg.recheckMaxMin * 60_000;
    if (ls.length === 0 || ls.some((l) => !l.at || l.at.getTime() < limite)) return false;
    return (await jaAprovadoPorMim({ shopId: c.shopId }, packageId)) && (await jaAprovadoPorMim({ categoria: c.aba }, packageId));
  }

  /** "Já aprovado por mim": pacote aprovado por Telegram ou Painel (a aprovação automática nunca conta). */
  async function jaAprovadoPorMim(o: { shopId: string } | { categoria: string }, excluirPacote: string): Promise<boolean> {
    const match = 'shopId' in o ? eq(agentCandidates.shopId, o.shopId) : eq(products.category, o.categoria);
    const [r] = await db
      .select({ n: count() })
      .from(approvalPackages)
      .innerJoin(products, eq(products.id, approvalPackages.productId))
      .innerJoin(agentCandidates, eq(agentCandidates.productId, approvalPackages.productId))
      .where(and(eq(approvalPackages.status, 'approved'), eq(approvalPackages.autoApproved, false), ne(approvalPackages.id, excluirPacote), inArray(approvalPackages.decidedVia, ['telegram', 'api']), match));
    return Number(r!.n) > 0;
  }

  /**
   * Resumo diário (20h): os aprovados automáticos ainda não avisados, cada um com botão para reprovar depois, e (P13)
   * a agenda do dia seguinte. `sent` = quantos automáticos foram avisados.
   */
  async function resumoDiario(): Promise<{ sent: number }> {
    if (!deps.notify) return { sent: 0 };
    const rows = await db
      .select({ id: approvalPackages.id, title: products.title, n: products.vitrineNumber })
      .from(approvalPackages)
      .innerJoin(products, eq(products.id, approvalPackages.productId))
      .where(and(eq(approvalPackages.autoApproved, true), eq(approvalPackages.status, 'approved'), isNull(approvalPackages.autoNotifiedAt)))
      .orderBy(asc(approvalPackages.decidedAt));
    // P15b: os aprovados por mim (Telegram ou Painel) nas últimas 24 h também vêm, com Reprovar (rp:).
    const manuais = await db
      .select({ id: approvalPackages.id, title: products.title, n: products.vitrineNumber })
      .from(approvalPackages)
      .innerJoin(products, eq(products.id, approvalPackages.productId))
      .where(and(eq(approvalPackages.autoApproved, false), eq(approvalPackages.status, 'approved'), inArray(approvalPackages.decidedVia, ['telegram', 'api']), gt(approvalPackages.decidedAt, new Date(deps.now().getTime() - 86_400_000))))
      .orderBy(asc(approvalPackages.decidedAt));
    let agenda: string | null = null;
    try {
      agenda = (await deps.agendaAmanha?.()) ?? null;
    } catch (e) {
      deps.log({ type: 'agentes.resumo_agenda_falhou', err: e instanceof Error ? e.message : String(e) });
    }
    let metricas: string | null = null;
    try {
      metricas = (await deps.linhaMetricas?.()) ?? null;
    } catch (e) {
      deps.log({ type: 'agentes.resumo_metricas_falhou', err: e instanceof Error ? e.message : String(e) });
    }
    if (rows.length === 0 && manuais.length === 0) {
      const so = [metricas, agenda].filter(Boolean).join('\n\n');
      if (so) await deps.notify(so);
      return { sent: 0 };
    }
    const text = [
      ...(metricas ? [metricas, ''] : []),
      ...(rows.length > 0 ? [`🤖 Aprovados automaticamente hoje (${rows.length}):`, ...rows.map((r) => `• #${r.n} ${r.title.slice(0, 70)}`), ''] : []),
      ...(manuais.length > 0 ? [`👤 Aprovados por você nas últimas 24 h (${manuais.length}):`, ...manuais.map((r) => `• #${r.n} ${r.title.slice(0, 70)}`), ''] : []),
      'Se algum não deveria ter entrado, toque em Reprovar (ou mande /reprovar <nº>): ele sai da vitrine na próxima sincronização.',
      ...(agenda ? ['', agenda] : []),
    ].join('\n');
    await deps.notify(text, [...rows.map((r) => [{ text: `❌ Reprovar #${r.n}`, data: `au:${r.id}:r` }]), ...manuais.map((r) => [{ text: `❌ Reprovar #${r.n}`, data: `rp:${r.id}` }])]);
    if (rows.length === 0) return { sent: 0 };
    await db.update(approvalPackages).set({ autoNotifiedAt: deps.now() }).where(inArray(approvalPackages.id, rows.map((r) => r.id)));
    return { sent: rows.length };
  }

  async function status() {
    const day = today();
    const porStatus = await db.select({ s: agentCandidates.status, n: count() }).from(agentCandidates).where(eq(agentCandidates.day, day)).groupBy(agentCandidates.status);
    const wakes = await db.select({ agent: agentWakes.agent, n: count(), req: sql<number>`coalesce(sum(${agentWakes.requests}), 0)::int` }).from(agentWakes).where(eq(agentWakes.day, day)).groupBy(agentWakes.agent);
    return {
      day,
      limits: { produtosNovosPorDia: cfg.produtosNovosPorDia, metaHoje: await metaHoje(), maxPorVendedorPorDia: cfg.maxPorVendedorPorDia, maxPacotesPendentes: cfg.maxPacotesPendentes },
      candidates: Object.fromEntries(porStatus.map((r) => [r.s, Number(r.n)])),
      wakes: wakes.map((w) => ({ agent: w.agent, wakes: Number(w.n), requests: Number(w.req) })),
      pendingPackages: await pendentes(),
    };
  }

  return { buscar, buscaAgendada, propostas, selecionarPropostas, despertar, encerrar, confirmarPelaReserva, confirmarSeParado, preparar, processarPedidos, resumoDiario, status };
}
export type AgentesService = ReturnType<typeof createAgentesService>;
