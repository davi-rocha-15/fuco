// P29: entrada manual do Mercado Livre pelo Telegram. `/ml <link>` ou só colar links meli.la / mercadolivre.com.br
// (vários por mensagem). Cada link: formato de afiliado → anúncio (MLB) → dados pela fonte do ML → as MESMAS regras da
// Shopee (personalizado, categorias proibidas, foto de host liberado, limite por vendedor) → candidato `selected`.
// Dali em diante é a esteira de sempre: preparo, render, recheck ≤ 60 min, Revisor, pacote, agenda, vitrine.
// O link guardado é o ORIGINAL do Davi (nunca reescrito nem trocado por outro).
import { LINK_REJECTION_MESSAGES, validateAffiliateLink, type LinkRules } from '@fuco/shared';
import { and, count, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { agentCandidates } from '../db/schema.js';
import { brl } from '../channels/texto.js';
import { linksMlNoTexto, MlErro, type IdMl, type LinkResolvido } from '../integrations/ml/link.js';
import { abaDoMl, type MlConfig, type MlSource } from '../integrations/ml/pagina.js';
import { bahiaDay } from '../time.js';
import type { AgentesConfig } from './config.js';
import { imagemPermitida, isPersonalizado, proibidoPelaMarca, proibidoPeloCaminho } from './regras.js';

/** `/ml`, `/ml@bot`, com ou sem links depois. */
const CMD_ML = /^\/ml(?:@\w+)?(?:\s+([\s\S]*))?$/iu;
const ATIVOS = ['proposed', 'selected', 'preparing', 'packaged'] as const;
const STATUS_NOME: Record<string, string> = {
  proposed: 'na fila', selected: 'na fila', preparing: 'em preparo', packaged: 'já virou pacote', skipped: 'recusado antes', failed: 'falhou antes',
};

export interface EntradaMlDeps {
  db: Db;
  cfg: AgentesConfig;
  mlCfg: MlConfig;
  linkRules: LinkRules;
  imageHosts: string[];
  source: MlSource;
  resolver: (link: string) => Promise<LinkResolvido>;
  now: () => Date;
  log: (o: Record<string, unknown>) => void;
  sleep?: (ms: number) => Promise<void>;
  /** P29c: o link resolve um pedido de link do ML pendente? Devolve a resposta, ou null (segue como produto novo). */
  pendentes?: { casar(alvo: IdMl | null, link: string): Promise<string | null> } | undefined;
}

const curto = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function createEntradaMl(deps: EntradaMlDeps) {
  const { db, cfg } = deps;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function doVendedorHoje(shopId: string): Promise<number> {
    const [r] = await db
      .select({ n: count() })
      .from(agentCandidates)
      .where(and(eq(agentCandidates.day, bahiaDay(deps.now())), eq(agentCandidates.shopId, shopId), inArray(agentCandidates.status, [...ATIVOS])));
    return Number(r!.n);
  }

  async function recusar(row: { itemId: string; shopId: string; title: string; aba: string; priceCents: number | null; link: string; sourceUrl: string }, motivo: string) {
    // Fica registrado (o mesmo anúncio colado de novo responde "recusado antes"), como os pulados da busca da Shopee.
    await db
      .insert(agentCandidates)
      .values({ day: bahiaDay(deps.now()), itemId: row.itemId, shopId: row.shopId, title: row.title, aba: row.aba, priceCents: row.priceCents, status: 'skipped', skipReason: motivo, platform: 'ml', affiliateUrl: row.link, sourceUrl: row.sourceUrl })
      .onConflictDoNothing();
  }

  /** Um link → uma linha de resposta. */
  async function receberUm(raw: string): Promise<string> {
    const v = validateAffiliateLink('ml', raw, deps.linkRules);
    if (!v.ok) {
      const dica = v.reason === 'product_url_not_affiliate' ? ' (gere o link de afiliado — meli.la — no Portal de Afiliados do ML)' : '';
      return `❌ ${curto(raw, 50)} – ${LINK_REJECTION_MESSAGES[v.reason]}${dica}`;
    }
    const link = v.url;
    let alvo: LinkResolvido;
    try {
      alvo = await deps.resolver(link);
    } catch (e) {
      deps.log({ type: 'ml.resolver_falhou', link, err: e instanceof Error ? e.message : String(e) });
      const pend = await deps.pendentes?.casar(null, link);
      if (pend) return pend;
      return `❌ ${curto(link, 50)} – ${e instanceof MlErro ? e.message : 'não consegui abrir o link'}`;
    }
    const pend = await deps.pendentes?.casar(alvo.id, link);
    if (pend) return pend;
    const id = alvo.id.id;
    const [ja] = await db.select({ status: agentCandidates.status, title: agentCandidates.title }).from(agentCandidates).where(eq(agentCandidates.itemId, id));
    if (ja) return `↩️ ${id} – ${curto(ja.title)} – já recebido (${STATUS_NOME[ja.status] ?? ja.status})`;

    let item;
    try {
      item = await deps.source.getItem(alvo.url);
    } catch (e) {
      deps.log({ type: 'ml.anuncio_falhou', id, err: e instanceof Error ? e.message : String(e) });
      if (e instanceof MlErro && e.motivo === 'bloqueado') return `❌ ${id} – o Mercado Livre bloqueou a leitura do anúncio (verificação anti-robô); sem a API oficial não consigo conferir o preço`;
      return `❌ ${id} – ${e instanceof MlErro ? e.message : 'não consegui ler o anúncio'}`;
    }
    if (!item) return `❌ ${id} – o anúncio não existe mais`;
    if (!item.disponivel) return `❌ ${id} – ${curto(item.title)} – anúncio sem estoque ou pausado`;

    const aba = abaDoMl(item.categorias, deps.mlCfg) ?? 'achadinhos';
    const shopId = item.sellerId ? `ml:${item.sellerId}` : `ml:anuncio:${id}`;
    const base = { itemId: id, shopId, title: item.title, aba, priceCents: item.priceCents, link, sourceUrl: item.url };
    const cab = `${id} – ${curto(item.title)} – ${brl(item.priceCents)}`;

    if (isPersonalizado(item.title, cfg)) {
      await recusar(base, 'personalizado');
      return `❌ ${cab} – recusado: produto personalizado/sob encomenda`;
    }
    const proibido = proibidoPelaMarca({ aba, title: item.title }, cfg) ?? proibidoPeloCaminho(item.categorias, cfg);
    if (proibido) {
      await recusar(base, proibido);
      const rotulo =
        proibido === 'categoria_proibida'
          ? `categoria proibida (${aba})`
          : proibido === 'sem_registro'
            ? cfg.registro.rotulo.toLowerCase()
            : (cfg.proibidas.find((p) => `proibida:${p.id}` === proibido)?.rotulo ?? proibido);
      return `❌ ${cab} – recusado: ${rotulo}`;
    }
    if (!imagemPermitida(item.imageUrls.slice(0, 3), deps.imageHosts)) {
      await recusar(base, 'host_nao_permitido');
      return `❌ ${cab} – recusado: o anúncio não tem foto de um endereço liberado`;
    }
    const doVendedor = await doVendedorHoje(shopId);
    if (doVendedor >= cfg.maxPorVendedorPorDia) {
      // Não registra: amanhã o mesmo link pode entrar.
      return `⏸️ ${cab} – o vendedor${item.sellerName ? ` ${curto(item.sellerName, 30)}` : ''} já tem ${doVendedor} hoje (limite ${cfg.maxPorVendedorPorDia}); mande de novo amanhã`;
    }
    const [novo] = await db
      .insert(agentCandidates)
      .values({ day: bahiaDay(deps.now()), itemId: id, shopId, title: item.title, aba, sales: null, priceCents: item.priceCents, status: 'selected', platform: 'ml', affiliateUrl: link, sourceUrl: item.url })
      .onConflictDoNothing()
      .returning({ id: agentCandidates.id });
    if (!novo) return `↩️ ${cab} – já recebido`;
    deps.log({ type: 'ml.recebido', id, aba, shopId, priceCents: item.priceCents });
    return `✅ ${cab} – na fila`;
  }

  return {
    /**
     * Texto do Telegram → resposta, ou null se a mensagem não é com o ML (nem /ml, nem link do ML).
     * Links demais na mesma mensagem: só os primeiros `linksPorMensagem`.
     */
    async receber(texto: string): Promise<string | null> {
      const t = texto.trim();
      const cmd = CMD_ML.exec(t);
      const links = linksMlNoTexto(cmd ? (cmd[1] ?? '') : t);
      if (!cmd && links.length === 0) return null;
      if (links.length === 0) return 'Uso: /ml <link> (ou só cole links meli.la / mercadolivre.com.br, vários por mensagem).';
      const max = deps.mlCfg.linksPorMensagem;
      const linhas: string[] = [];
      for (const [i, l] of links.slice(0, max).entries()) {
        if (i > 0 && deps.mlCfg.pausaEntreChamadasMs > 0) await sleep(deps.mlCfg.pausaEntreChamadasMs);
        try {
          linhas.push(await receberUm(l));
        } catch (e) {
          deps.log({ type: 'ml.entrada_falhou', link: l, err: e instanceof Error ? e.message : String(e) });
          linhas.push(`❌ ${curto(l, 50)} – erro interno; tente de novo`);
        }
      }
      if (links.length > max) linhas.push(`(só os ${max} primeiros links desta mensagem; mande o resto em outra)`);
      return linhas.join('\n');
    },
  };
}
export type EntradaMl = ReturnType<typeof createEntradaMl>;
