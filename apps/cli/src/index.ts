// CLI `fuco`: a porta dos agentes para o Core (Task P04).
// Lê FUCO_URL e FUCO_KEY do ambiente e imprime JSON.
// Exit: 0 sucesso · 2 erro de regra (validação local ou 4xx da API) · 1 uso, ambiente, rede ou 5xx.
import { readFileSync } from 'node:fs';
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

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface CliDeps {
  env: Record<string, string | undefined>;
  fetch?: FetchLike;
  linkRules?: LinkRules;
  stdout: (s: string) => void;
  stderr: (s: string) => void;
}

export const LINK_SOURCES = ['generated', 'manual'] as const;

/** config/link-rules.json na raiz do repo (vale para src/ e dist/). */
const DEFAULT_RULES_PATH = fileURLToPath(new URL('../../../config/link-rules.json', import.meta.url));

const USAGE = `uso:
  fuco produto criar --titulo <t> --categoria <c> --motivo <m>
  fuco produto ver <id>
  fuco link gravar --produto <id> --link <url> --origem generated|manual [--fonte <url do produto>] [--plataforma shopee|ml|tiktok]
  fuco preco gravar --listing <id> --preco "R$ 1.299,90" [--preco-cheio "R$ 1.599,90"]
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

export async function run(argv: string[], deps: CliDeps): Promise<number> {
  const print = (o: unknown) => deps.stdout(`${JSON.stringify(o, null, 2)}\n`);
  try {
    const [cmd, sub, ...rest] = argv;
    if (cmd === undefined || cmd === 'ajuda' || cmd === '--help' || cmd === '-h') {
      deps.stderr(`${USAGE}\n`);
      return cmd === undefined ? 1 : 0;
    }
    if (!['produto', 'link', 'preco'].includes(cmd)) throw usage(`comando desconhecido: ${cmd}`);

    const base = deps.env.FUCO_URL;
    const key = deps.env.FUCO_KEY;
    if (!base || !key) throw usage('defina FUCO_URL e FUCO_KEY');
    const api = new Api(base, key, deps.fetch ?? globalThis.fetch);

    const out =
      cmd === 'produto' ? await produto(api, sub, rest) : cmd === 'link' ? await link(api, deps, sub, rest) : await preco(api, sub, rest);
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
