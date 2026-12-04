// CLI `fuco`: a porta dos agentes para o Core (Task P04).
// Lê FUCO_URL e FUCO_KEY do ambiente e imprime JSON.
// Exit: 0 sucesso · 2 erro de regra (validação local ou 4xx da API) · 1 uso, ambiente, rede ou 5xx.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  LINK_REJECTION_MESSAGES,
  parseBrlToCents,
  PLATFORMS,
  validateAffiliateLink,
  type LinkRules,
  type Platform,
} from '@fuco/shared';
import { exportarInsumos, fabrica, ffprobe, importarAnimados, renderReal, type Probe, type Render } from './animados.js';

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface CliDeps {
  env: Record<string, string | undefined>;
  fetch?: FetchLike;
  linkRules?: LinkRules;
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  /** P27a: ffprobe (testes trocam por um falso). */
  probe?: Probe;
  /** P27c: render da fábrica (testes trocam por um falso). */
  render?: Render;
}

export const LINK_SOURCES = ['generated', 'manual'] as const;

/** config/link-rules.json na raiz do repo (vale para src/ e dist/). */
const DEFAULT_RULES_PATH = fileURLToPath(new URL('../../../config/link-rules.json', import.meta.url));

const USAGE = `uso:
  fuco produto criar --titulo <t> --categoria <c> --motivo <m>
  fuco produto ver <id>
  fuco link gravar --produto <id> --link <url> --origem generated|manual [--fonte <url do produto>] [--plataforma shopee|ml|tiktok]
  fuco preco gravar --listing <id> --preco "R$ 1.299,90" [--preco-cheio "R$ 1.599,90"]
  fuco orcamento ver
  fuco flags ver | ligar <flag> | desligar <flag>                          (alterar: só admin)
  fuco receita lancar --plataforma <p> --mes AAAA-MM --valor "R$ 12,34" --status pending|confirmed [--origem manual|api] [--id-externo <id>]
  fuco estorno lancar --plataforma <p> --mes AAAA-MM --valor "R$ 12,34" [--origem manual|api] [--id-externo <id>]   (receita/estorno: só admin)
  fuco video <produtoId> [--roteiro <texto> | --roteiro-arquivo <arq>] [--gancho <g>] [--beneficio <b>]…  (máx. 3)
  fuco video ver <jobId>
  fuco agentes status|propostas|buscar|selecionar [itemId...]|despertar <agente>|encerrar <wakeId> <n>|preparar|reserva [--max N]|resumo
                                                    (agentes do Paperclip, P12: busca e preparo de produtos)
  fuco agenda [hoje|amanha|AAAA-MM-DD] | despachar | agora <canal>   (agenda por canal, P13; despachar/agora: só admin)
  fuco metricas [hoje|semana]       (P20: por publicação, conta por dia e comissões pendentes/confirmadas; padrão: semana)
  fuco pedidos [--status open|done|cancelled|all]     (pedidos de novo criativo, do "Pedir outro"; padrão: abertos)
  fuco animados importar [--dir <pasta>] [--midia <MEDIA_ROOT>]
  fuco animados insumos [--dir <pasta>] [--midia <MEDIA_ROOT>]   (P27c: produtos aprovados e vigentes → ~/fuco-videos/insumos)
  fuco animados fabrica [--dir ~/fuco-videos] [--max 20] [--midia <MEDIA_ROOT>]   (P27c: insumos → render → importar)
                                    (P27a, só admin: MP4 + .txt ao lado; padrão ~/fuco-videos/saida e $MEDIA_ROOT)
  fuco ml pedir <productId> <url do produto no ML> | links [--status manual_pending] | processar
  fuco ml link <id ou 8 primeiros> <https://meli.la/...>    (P29: link feito à mão no Gerador de link)
  fuco ml login [--fim]             (P29: abre o navegador do portal por VNC, só na LAN; --fim fecha e confere a sessão)
  fuco midia limpar [--dry-run]     (só admin: fica o último render e prévia por produto; apaga órfãos)
  fuco llm cota | autorizar --agente <a> --modelo <m> | registrar --agente <a> --modelo <m> --qtd <n> [--status 503]
ambiente: FUCO_URL, FUCO_KEY (opcional: FUCO_LINK_RULES)`;

class Exit extends Error {
  constructor(
    readonly code: 1 | 2,
    readonly payload: Record<string, unknown>,
  ) {
    super(String(payload.reason ?? payload.error ?? 'erro'));
  }
}

const usage = (message: string) => new Exit(1, { ok: false, reason: 'usage', message });
const rule = (payload: Record<string, unknown>) => new Exit(2, { ok: false, ...payload });

function need(v: string | undefined, flag: string): string {
  if (v === undefined) throw usage(`falta --${flag}`);
  return v;
}

class Api {
  constructor(
    private readonly base: string,
    private readonly key: string,
    private readonly fetch: FetchLike,
  ) {}

  async call(method: string, path: string, body?: unknown): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetch(new URL(path, this.base), {
        method,
        headers: {
          authorization: `Bearer ${this.key}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (err) {
      // Nunca repassa o objeto do erro inteiro: só a mensagem (sem headers, sem chave).
      throw new Exit(1, { ok: false, reason: 'network', message: err instanceof Error ? err.message : String(err) });
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.ok) return data;
    const extra = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
    if (res.status === 401) throw new Exit(1, { ok: false, status: 401, reason: 'unauthorized', message: 'FUCO_KEY inválida ou revogada' });
    if (res.status >= 400 && res.status < 500) throw rule({ status: res.status, ...extra });
    throw new Exit(1, { ok: false, status: res.status, ...extra });
  }
}

function loadRules(deps: CliDeps): LinkRules {
  if (deps.linkRules) return deps.linkRules;
  return JSON.parse(readFileSync(deps.env.FUCO_LINK_RULES ?? DEFAULT_RULES_PATH, 'utf8')) as LinkRules;
}

async function produto(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub === 'criar') {
    const { values } = parseArgs({ args, options: { titulo: { type: 'string' }, categoria: { type: 'string' }, motivo: { type: 'string' } } });
    return api.call('POST', '/v1/products', {
      title: need(values.titulo, 'titulo'),
      category: need(values.categoria, 'categoria'),
      researchReason: need(values.motivo, 'motivo'),
    });
  }
  if (sub === 'ver') {
    const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
    const id = positionals[0];
    if (!id) throw usage('falta o id do produto');
    return api.call('GET', `/v1/products/${encodeURIComponent(id)}`);
  }
  throw usage(`subcomando desconhecido: produto ${sub ?? ''}`);
}

async function link(api: Api, deps: CliDeps, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub !== 'gravar') throw usage(`subcomando desconhecido: link ${sub ?? ''}`);
  const { values } = parseArgs({
    args,
    options: {
      produto: { type: 'string' },
      link: { type: 'string' },
      origem: { type: 'string' },
      fonte: { type: 'string' },
      plataforma: { type: 'string' },
    },
  });
  const productId = need(values.produto, 'produto');
  const raw = need(values.link, 'link');
  const origem = values.origem;
  if (!LINK_SOURCES.includes(origem as never)) {
    throw rule({ reason: 'invalid_link_source', message: 'use --origem generated ou --origem manual' });
  }

  let platform: Platform;
  if (values.plataforma !== undefined) {
    if (!PLATFORMS.includes(values.plataforma as Platform)) throw usage(`plataforma inválida: ${values.plataforma}`);
    platform = values.plataforma as Platform;
  } else {
    const me = (await api.call('GET', '/v1/me')) as { role: string; platform?: Platform };
    if (!me.platform) throw usage('chave de admin: informe --plataforma');
    platform = me.platform;
  }

  // Mesma validação do Core, antes de enviar (o Core valida de novo).
  const v = validateAffiliateLink(platform, raw, loadRules(deps));
  if (!v.ok) throw rule({ reason: v.reason, message: LINK_REJECTION_MESSAGES[v.reason] });

  return api.call('POST', '/v1/listings', {
    productId,
    platform,
    affiliateUrl: v.url,
    linkSource: origem,
    sourceUrl: values.fonte ?? null,
  });
}

function cents(raw: string, field: string): number {
  const r = parseBrlToCents(raw);
  if (!r.ok) throw rule({ field, error: r.error, message: `preço inválido em --${field}: ${JSON.stringify(raw)}` });
  return r.cents;
}

async function preco(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub !== 'gravar') throw usage(`subcomando desconhecido: preco ${sub ?? ''}`);
  const { values } = parseArgs({ args, options: { listing: { type: 'string' }, preco: { type: 'string' }, 'preco-cheio': { type: 'string' } } });
  const id = need(values.listing, 'listing');
  const priceCents = cents(need(values.preco, 'preco'), 'preco');
  const cheio = values['preco-cheio'];
  const originalPriceCents = cheio === undefined ? null : cents(cheio, 'preco-cheio');
  return api.call('PATCH', `/v1/listings/${encodeURIComponent(id)}/price`, { priceCents, originalPriceCents });
}

async function orcamento(api: Api, sub: string | undefined): Promise<unknown> {
  if (sub !== 'ver') throw usage(`subcomando desconhecido: orcamento ${sub ?? ''}`);
  return api.call('GET', '/v1/budget/today');
}

async function flags(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub === 'ver') return api.call('GET', '/v1/flags');
  if (sub === 'ligar' || sub === 'desligar') {
    const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
    const key = positionals[0];
    if (!key) throw usage(`falta a flag: fuco flags ${sub} <flag>`);
    return api.call('PUT', `/v1/flags/${encodeURIComponent(key)}`, { enabled: sub === 'ligar' });
  }
  throw usage(`subcomando desconhecido: flags ${sub ?? ''}`);
}

const REVENUE_SOURCES = ['manual', 'api'] as const;

/** Receita (`pending`/`confirmed`) ou estorno (`reversed`). Valor em formato brasileiro, sempre > 0. */
async function lancamento(api: Api, kind: 'receita' | 'estorno', sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub !== 'lancar') throw usage(`subcomando desconhecido: ${kind} ${sub ?? ''}`);
  const { values } = parseArgs({
    args,
    options: {
      plataforma: { type: 'string' },
      mes: { type: 'string' },
      valor: { type: 'string' },
      status: { type: 'string' },
      origem: { type: 'string' },
      'id-externo': { type: 'string' },
    },
  });
  const platform = need(values.plataforma, 'plataforma');
  if (!PLATFORMS.includes(platform as Platform)) throw usage(`plataforma inválida: ${platform}`);
  const month = need(values.mes, 'mes');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw usage('use --mes AAAA-MM');
  let status = 'reversed';
  if (kind === 'receita') {
    status = need(values.status, 'status');
    if (status !== 'pending' && status !== 'confirmed') {
      throw rule({ reason: 'invalid_status', message: 'receita: --status pending ou confirmed (estorno: fuco estorno lancar)' });
    }
  }
  const source = values.origem ?? 'manual';
  if (!REVENUE_SOURCES.includes(source as never)) throw usage('use --origem manual ou --origem api');
  const amountCents = cents(need(values.valor, 'valor'), 'valor');
  if (amountCents < 1) throw rule({ field: 'valor', reason: 'invalid_amount', message: 'o valor precisa ser maior que zero' });
  return api.call('POST', '/v1/revenue', { platform, month, amountCents, status, source, externalId: values['id-externo'] ?? null });
}

async function llm(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub === 'cota') return api.call('GET', '/v1/llm/quota');
  const { values } = parseArgs({
    args,
    options: { agente: { type: 'string' }, modelo: { type: 'string' }, qtd: { type: 'string' }, status: { type: 'string' } },
  });
  if (sub === 'autorizar') {
    const r = (await api.call('POST', '/v1/llm/authorize', { agent: need(values.agente, 'agente'), model: need(values.modelo, 'modelo') })) as {
      allowed: boolean;
    };
    if (!r.allowed) throw rule({ ...r });
    return r;
  }
  if (sub === 'registrar') {
    const agent = need(values.agente, 'agente');
    const model = need(values.modelo, 'modelo');
    const count = Number(need(values.qtd, 'qtd'));
    if (!/^\d+$/.test(values.qtd ?? '') || !Number.isSafeInteger(count) || count < 1) throw usage('--qtd precisa ser inteiro ≥ 1');
    const body: Record<string, unknown> = { agent, model, count };
    if (values.status !== undefined) {
      const st = Number(values.status);
      if (!/^\d{3}$/.test(values.status)) throw usage('--status precisa ser um código HTTP (ex.: 503)');
      body.status = st;
    }
    return api.call('POST', '/v1/llm/requests', body);
  }
  throw usage(`subcomando desconhecido: llm ${sub ?? ''}`);
}

/** Vídeo 2 (P09): enfileira no Core; o render-worker faz TTS + render, um por vez. */
async function pedidos(api: Api, args: string[]): Promise<unknown> {
  const { values } = parseArgs({ args, options: { status: { type: 'string' } } });
  return api.call('GET', `/v1/creative-requests${values.status === undefined ? '' : `?status=${encodeURIComponent(values.status)}`}`);
}

async function video(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub === 'ver') {
    const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
    const id = positionals[0];
    if (!id) throw usage('falta o id do job: fuco video ver <jobId>');
    return api.call('GET', `/v1/render-jobs/${encodeURIComponent(id)}`);
  }
  const rest = sub === 'criar' ? args : [sub ?? '', ...args];
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      roteiro: { type: 'string' },
      'roteiro-arquivo': { type: 'string' },
      gancho: { type: 'string' },
      beneficio: { type: 'string', multiple: true },
    },
  });
  const productId = positionals[0];
  if (!productId) throw usage('falta o id do produto: fuco video <produtoId>');
  if (values.roteiro !== undefined && values['roteiro-arquivo'] !== undefined) throw usage('use --roteiro ou --roteiro-arquivo, não os dois');
  const script = values['roteiro-arquivo'] !== undefined ? readFileSync(values['roteiro-arquivo'], 'utf8') : values.roteiro;
  const benefits = values.beneficio ?? [];
  if (benefits.length > 3) throw rule({ reason: 'too_many_benefits', message: 'no máximo 3 --beneficio' });
  return api.call('POST', '/v1/render-jobs', {
    productId,
    ...(script !== undefined ? { script } : {}),
    ...(values.gancho !== undefined ? { hook: values.gancho } : {}),
    ...(benefits.length ? { benefits } : {}),
  });
}

async function midia(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub !== 'limpar') throw usage(`subcomando desconhecido: midia ${sub ?? ''}`);
  const { values } = parseArgs({ args, options: { 'dry-run': { type: 'boolean' } } });
  return api.call('POST', '/v1/media/cleanup', { dryRun: values['dry-run'] === true });
}

/** fuco ml … (P29): link de afiliado do ML pelo portal (ml-linker) com fallback manual. */
async function ml(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub === 'pedir') {
    const [productId, sourceUrl] = args;
    if (!productId || !sourceUrl) throw usage('use: fuco ml pedir <productId> <url do produto no ML>');
    return api.call('POST', '/v1/ml/links', { productId, sourceUrl });
  }
  if (sub === 'links') {
    const { values } = parseArgs({ args, options: { status: { type: 'string' } } });
    return api.call('GET', `/v1/ml/links${values.status ? `?status=${encodeURIComponent(values.status)}` : ''}`);
  }
  if (sub === 'processar') return api.call('POST', '/v1/ml/links/processar', {});
  if (sub === 'link') {
    const [id, url] = args;
    if (!id || !url) throw usage('use: fuco ml link <id ou 8 primeiros> <https://meli.la/...>');
    return api.call('POST', `/v1/ml/links/${encodeURIComponent(id)}/manual`, { url });
  }
  if (sub === 'login') {
    if (args.includes('--fim')) return api.call('POST', '/v1/ml/login/fim', {});
    const r = (await api.call('POST', '/v1/ml/login/iniciar', {})) as { vncPorta?: number; senha?: string; jaAberto?: boolean };
    return { ...r, passo: `Conecte um cliente VNC (só na LAN) em <IP da LAN do servidor>:${r.vncPorta ?? 5900}${r.senha ? ` com a senha ${r.senha}` : ''}, entre no Mercado Livre e rode \`fuco ml login --fim\`.` };
  }
  throw usage(`subcomando desconhecido: ml ${sub ?? ''}`);
}

/** fuco agenda [hoje|amanha|AAAA-MM-DD] | despachar (P13). */
async function agenda(api: Api, sub: string | undefined, canal?: string): Promise<unknown> {
  if (sub === 'despachar') return api.call('POST', '/v1/agenda/despachar', {});
  if (sub === 'agora') {
    if (!canal) throw usage('use: fuco agenda agora <canal> (ex.: tiktok_manual)');
    return api.call('POST', '/v1/agenda/agora', { canal });
  }
  const dia = sub === undefined ? 'hoje' : sub === 'amanhã' ? 'amanha' : sub;
  if (dia !== 'hoje' && dia !== 'amanha' && !/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw usage('use: fuco agenda [hoje|amanha|AAAA-MM-DD]');
  return api.call('GET', `/v1/agenda?dia=${dia}`);
}

/** fuco metricas [hoje|semana] (P20). */
async function metricas(api: Api, sub: string | undefined): Promise<unknown> {
  const periodo = sub ?? 'semana';
  if (periodo !== 'hoje' && periodo !== 'semana') throw usage('use: fuco metricas [hoje|semana]');
  return api.call('GET', `/v1/metricas?periodo=${periodo}`);
}

/** fuco agentes <status|buscar|propostas|selecionar|despertar|encerrar|preparar|reserva|resumo>: os agentes do Paperclip (P12). */
async function agentes(api: Api, sub: string | undefined, args: string[]): Promise<unknown> {
  const { positionals } = parseArgs({ args, allowPositionals: true, options: {} });
  switch (sub) {
    case 'status':
      return api.call('GET', '/v1/agentes/status');
    case 'propostas':
      return api.call('GET', '/v1/agentes/propostas');
    case 'reserva': {
      const { values } = parseArgs({ args, options: { max: { type: 'string' } } });
      return api.call('POST', '/v1/agentes/reserva', values.max !== undefined ? { max: Number(values.max) } : {});
    }
    case 'buscar':
    case 'preparar':
    case 'resumo':
      return api.call('POST', `/v1/agentes/${sub}`, {});
    case 'selecionar':
      return api.call('POST', '/v1/agentes/selecionar', positionals.length > 0 ? { itemIds: positionals } : {});
    case 'despertar': {
      if (!positionals[0]) throw usage('falta o agente: fuco agentes despertar <pesquisador|preparador>');
      return api.call('POST', '/v1/agentes/despertar', { agent: positionals[0] });
    }
    case 'encerrar': {
      const [wakeId, n] = positionals;
      if (!wakeId || n === undefined || !/^\d+$/.test(n)) throw usage('use: fuco agentes encerrar <wakeId> <requisições gastas>');
      return api.call('POST', '/v1/agentes/encerrar', { wakeId, requests: Number(n) });
    }
    default:
      throw usage('use: fuco agentes status|propostas|buscar|selecionar [itemId...]|despertar <agente>|encerrar <wakeId> <n>|preparar|reserva|resumo');
  }
}

/** fuco animados importar (P27a). */
async function animados(api: Api, deps: CliDeps, sub: string | undefined, args: string[]): Promise<unknown> {
  if (sub !== 'importar' && sub !== 'insumos' && sub !== 'fabrica') throw usage(`subcomando desconhecido: animados ${sub ?? ''}`);
  const { values } = parseArgs({ args, options: { dir: { type: 'string' }, midia: { type: 'string' }, max: { type: 'string' } } });
  const midia = values.midia ?? deps.env.MEDIA_ROOT;
  if (!midia) throw usage('defina --midia ou MEDIA_ROOT (a pasta de mídia do Core)');
  const videos = join(deps.env.HOME ?? homedir(), 'fuco-videos');
  const regra = (e: unknown) => (e instanceof Exit && e.code === 2 ? { reason: String(e.payload.reason ?? 'recusado'), ...(e.payload.message ? { message: String(e.payload.message) } : {}) } : null);
  if (sub === 'insumos') return exportarInsumos(api, { dest: values.dir ?? join(videos, 'insumos'), midia });
  if (sub === 'fabrica') {
    const max = values.max === undefined ? 20 : Number(values.max);
    if (!Number.isInteger(max) || max < 0) throw usage('--max inteiro ≥ 0');
    return fabrica(api, { videos: values.dir ?? videos, midia, max, env: deps.env, render: deps.render ?? renderReal, probe: deps.probe ?? ffprobe, regra });
  }
  return importarAnimados(api, { dir: values.dir ?? join(videos, 'saida'), midia, probe: deps.probe ?? ffprobe, regra });
}

const COMMANDS = ['produto', 'link', 'preco', 'orcamento', 'flags', 'receita', 'estorno', 'llm', 'video', 'midia', 'pedidos', 'agentes', 'agenda', 'metricas', 'animados', 'ml'];

export async function run(argv: string[], deps: CliDeps): Promise<number> {
  const print = (o: unknown) => deps.stdout(`${JSON.stringify(o, null, 2)}\n`);
  try {
    const [cmd, sub, ...rest] = argv;
    if (cmd === undefined || cmd === 'ajuda' || cmd === '--help' || cmd === '-h') {
      deps.stderr(`${USAGE}\n`);
      return cmd === undefined ? 1 : 0;
    }
    if (!COMMANDS.includes(cmd)) throw usage(`comando desconhecido: ${cmd}`);

    const base = deps.env.FUCO_URL;
    const key = deps.env.FUCO_KEY;
    if (!base || !key) throw usage('defina FUCO_URL e FUCO_KEY');
    const api = new Api(base, key, deps.fetch ?? globalThis.fetch);

    const out =
      cmd === 'produto'
        ? await produto(api, sub, rest)
        : cmd === 'link'
          ? await link(api, deps, sub, rest)
          : cmd === 'preco'
            ? await preco(api, sub, rest)
            : cmd === 'orcamento'
              ? await orcamento(api, sub)
              : cmd === 'flags'
                ? await flags(api, sub, rest)
                : cmd === 'receita' || cmd === 'estorno'
                  ? await lancamento(api, cmd, sub, rest)
                  : cmd === 'video'
                    ? await video(api, sub, rest)
                    : cmd === 'agentes'
                      ? await agentes(api, sub, rest)
                    : cmd === 'agenda'
                      ? await agenda(api, sub, rest[0])
                    : cmd === 'animados'
                      ? await animados(api, deps, sub, rest)
                    : cmd === 'ml'
                      ? await ml(api, sub, rest)
                    : cmd === 'metricas'
                      ? await metricas(api, sub)
                    : cmd === 'pedidos'
                      ? await pedidos(api, sub === undefined ? [] : [sub, ...rest])
                      : cmd === 'midia'
                        ? await midia(api, sub, rest)
                      : await llm(api, sub, rest);
    print(out);
    return 0;
  } catch (err) {
    if (err instanceof Exit) {
      print(err.payload);
      if (err.payload.reason === 'usage') deps.stderr(`${USAGE}\n`);
      return err.code;
    }
    // parseArgs (opção desconhecida etc.)
    print({ ok: false, reason: 'usage', message: err instanceof Error ? err.message : String(err) });
    return 1;
  }
}
