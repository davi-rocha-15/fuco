// Publicador real do canal instagram_reels (P15), pela Instagram API com login unificado.
//
// Fluxo (docs/integrations/instagram.md): limite → contêiner REELS (upload_type=resumable) → upload do MP4 do disco
// para o rupload.facebook.com (o vídeo nunca fica numa URL pública) → espera `status_code = FINISHED` (1 consulta por
// intervalo, com teto de tentativas) → media_publish.
//
// Travas:
//   - só publica na conta META_IG_USER_ID (o cliente é criado com ela e o publicador confere);
//   - consulta /content_publishing_limit antes de cada Reel. O teto vale o menor entre o da API (quota_total) e o
//     da config (teto compartilhado "instagram" da agenda: Reels + Stories). Atingido → CanalIndisponivel;
//   - legenda com #publi e "Feito com IA" obrigatórios; o contêiner leva is_ai_generated;
//   - erro de token, permissão ou limite → CanalIndisponivel (o despacho marca `failed`, pausa o canal e avisa no
//     Telegram com o botão Retomar). Outro erro (formato, processamento, timeout) falha só o item.
// O token nunca passa por aqui: está só dentro do cliente, e as mensagens de erro já saem limpas.
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { nomeCurto } from '../agentes/aberturas.js';
import type { Publisher, PublishPayload } from '../agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from './erros.js';
import { MetaError, type MetaIgClient } from './meta-ig.js';
import { brl, conferidoHoje } from './texto.js';

const schema = z.object({
  fonte: z.string().optional(),
  graphVersion: z.string().regex(/^v\d+\.\d+$/),
  esperaIntervaloSeg: z.number().int().min(1).max(300),
  esperaMaxTentativas: z.number().int().min(1).max(30),
  tetoDiarioCompartilhado: z.string().min(1),
  aiGenerated: z.literal(true),
  /**
   * P15b: is_ai_generated no contêiner STORIES. A doc (IG User Media, conferida em 2026-12-01) não cita o campo
   * para story; fica false até um teste real mostrar que vale. O vídeo leva a etiqueta "Feito com IA" em todo quadro.
   */
  storiesAiGenerated: z.boolean().default(false),
});
export type InstagramConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_INSTAGRAM_PATH = fileURLToPath(new URL('../../../../config/instagram.json', import.meta.url));

export function loadInstagramConfig(path: string = DEFAULT_INSTAGRAM_PATH): InstagramConfig {
  const r = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!r.success) throw new Error(`config/instagram.json inválido: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

/** Tira URL e domínio: o Reel não leva link (o link fica na bio). */
const semLinks = (s: string): string =>
  s
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/\b[a-z0-9-]+\.(com|com\.br|net|org|br|io|shop|store)\b\S*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const ROTULO_IA = 'Feito com IA';

/** Legenda do Reel: nome curto, preço (DE só se real), conferido com a hora, "Link na bio", #publi e "Feito com IA". */
export function textoReels(p: { produto: string; porCents: number; deCents: number | null; conferidoEm: Date }): string {
  const n = nomeCurto(semLinks(p.produto)) || semLinks(p.produto).slice(0, 60);
  const nome = n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1);
  const preco = p.deCents !== null && p.deCents > p.porCents ? `De ${brl(p.deCents)} por ${brl(p.porCents)}` : `Por ${brl(p.porCents)}`;
  return [nome, preco, conferidoHoje(p.conferidoEm), 'Link na bio', '#publi', ROTULO_IA].join('\n');
}

export interface InstagramDeps {
  cfg: InstagramConfig;
  meta: MetaIgClient | undefined;
  /** META_IG_USER_ID: a única conta onde o canal publica. */
  igUserId: string | undefined;
  /** Teto diário da config (o teto compartilhado "instagram" da agenda). */
  tetoDiario: number;
  mediaRoot: string;
  now: () => Date;
  sleep?: (ms: number) => Promise<void>;
  log: (o: Record<string, unknown>) => void;
}

const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createInstagramPublisher(deps: InstagramDeps) {
  const { cfg } = deps;
  const sleep = deps.sleep ?? sleepReal;
  let ultimoLimite: { at: string; usado: number; total: number | null; duracaoSeg: number | null } | null = null;

  /** Erro da Meta → desfecho do despacho. Token, permissão e limite pausam o canal. */
  function traduzir(e: unknown): Error {
    if (e instanceof MetaError) {
      deps.log({ type: 'instagram.erro', op: e.op, tipo: e.tipo, code: e.code, subcode: e.subcode, http: e.httpStatus, msg: e.message });
      if (e.tipo !== 'outro') return new CanalIndisponivel(`${e.tipo}: ${e.message}`.slice(0, 200));
      return new Error(`instagram ${e.message}`);
    }
    return e instanceof Error ? e : new Error(String(e));
  }

  function cliente(): MetaIgClient {
    if (!deps.meta || !deps.igUserId) throw new CanalIndisponivel('instagram_nao_configurado');
    if (deps.meta.igUserId !== deps.igUserId) throw new CanalIndisponivel('conta_diferente_da_configurada');
    return deps.meta;
  }

  async function video(caminho: string): Promise<Uint8Array> {
    const root = resolve(deps.mediaRoot);
    const abs = resolve(root, caminho);
    if (!abs.startsWith(root + sep)) throw new EnvioRecusado('midia_fora_do_disco');
    if (!abs.toLowerCase().endsWith('.mp4')) throw new EnvioRecusado('midia_nao_e_mp4');
    try {
      return new Uint8Array(await readFile(abs));
    } catch {
      throw new EnvioRecusado('midia_sumiu');
    }
  }

  /** Consulta o limite e trava se não couber mais um. Devolve o número real que a API mandou. */
  async function checarLimite(meta: MetaIgClient) {
    const now = deps.now();
    // `since` de 24 h exatas volta code 100 ("has to be within 1 days ago", testado em 2026-12-01): 23h55.
    const l = await meta.limitePublicacao(new Date(now.getTime() - 86_400_000 + 5 * 60_000));
    ultimoLimite = { at: now.toISOString(), ...l };
    deps.log({ type: 'instagram.limite', usado: l.usado, total: l.total, duracaoSeg: l.duracaoSeg, tetoConfig: deps.tetoDiario });
    const teto = Math.min(deps.tetoDiario, l.total ?? deps.tetoDiario);
    if (l.usado >= teto) throw new CanalIndisponivel(`limite: ${l.usado}/${teto} publicações em 24 h`);
    return l;
  }

  /** Espera o processamento com teto: FINISHED segue; ERROR/EXPIRED/PUBLISHED ou estourar o teto falha o item. */
  async function esperar(meta: MetaIgClient, containerId: string): Promise<void> {
    for (let i = 1; i <= cfg.esperaMaxTentativas; i++) {
      await sleep(cfg.esperaIntervaloSeg * 1000);
      const s = await meta.statusContainer(containerId);
      if (s.statusCode === 'FINISHED') return;
      if (s.statusCode !== 'IN_PROGRESS') throw new Error(`instagram processamento_${s.statusCode}${s.status ? `: ${s.status}` : ''}`.slice(0, 200));
    }
    throw new Error(`instagram timeout_processamento: não ficou FINISHED em ${cfg.esperaMaxTentativas} consultas`);
  }

  /** Limite → contêiner → upload do MP4 → FINISHED → publica. Comum a Reels e stories. */
  async function publicarVideo(p: PublishPayload, criar: (meta: MetaIgClient) => Promise<{ id: string; uri: string }>, tipo: 'reel' | 'story') {
    const meta = cliente();
    const bytes = await video(p.midia.caminho);
    try {
      await checarLimite(meta);
      const c = await criar(meta);
      deps.log({ type: 'instagram.container', tipo, containerId: c.id, scheduleItemId: p.scheduleItemId, bytes: bytes.length });
      await meta.enviarVideo(c.uri, bytes);
      await esperar(meta, c.id);
      const { mediaId } = await meta.publicar(c.id);
      const permalink = await meta.permalink(mediaId).catch(() => null);
      deps.log({ type: 'instagram.publicado', tipo, mediaId, permalink, containerId: c.id, scheduleItemId: p.scheduleItemId });
      return { mediaId, permalink };
    } catch (e) {
      if (e instanceof CanalIndisponivel || e instanceof EnvioRecusado) throw e;
      throw traduzir(e);
    }
  }

  /** Publica 1 Reel. Devolve o id da mídia e o link permanente (se a API devolver). */
  async function enviar(p: PublishPayload): Promise<{ mediaId: string; permalink: string | null }> {
    cliente();
    if (p.midia.tipo !== 'video') throw new EnvioRecusado('so_video');
    if (!/#publi\b/.test(p.texto)) throw new EnvioRecusado('sem_publi');
    if (!p.texto.includes(ROTULO_IA)) throw new EnvioRecusado('sem_rotulo_ia');
    if (p.texto.length > 2200) throw new EnvioRecusado('legenda_longa');
    return publicarVideo(p, (meta) => meta.criarContainerReels({ caption: p.texto, aiGenerated: cfg.aiGenerated }), 'reel');
  }

  /**
   * P15b: publica 1 story em vídeo (StoryOferta). Story não tem legenda: #publi e "Feito com IA" estão no próprio
   * vídeo, em todo quadro. Mesmo limite (teto compartilhado com os Reels) e mesmas pausas por token/permissão/limite.
   */
  async function enviarStory(p: PublishPayload): Promise<{ mediaId: string; permalink: string | null }> {
    cliente();
    if (p.canal !== 'instagram_stories') throw new EnvioRecusado('canal_errado');
    if (p.midia.tipo !== 'video') throw new EnvioRecusado('so_video');
    return publicarVideo(p, (meta) => meta.criarContainerStory({ aiGenerated: cfg.storiesAiGenerated }), 'story');
  }

  const publisher: Publisher = {
    dryRun: false,
    async publish(p) {
      const r = await enviar(p);
      return { externalId: r.mediaId };
    },
  };

  const storiesPublisher: Publisher = {
    dryRun: false,
    async publish(p) {
      const r = await enviarStory(p);
      return { externalId: r.mediaId };
    },
  };

  return {
    publisher,
    storiesPublisher,
    enviar,
    enviarStory,
    configurado: () => Boolean(deps.meta && deps.igUserId),
    status: () => ({ configurado: Boolean(deps.meta && deps.igUserId), versao: cfg.graphVersion, tetoConfig: deps.tetoDiario, ultimoLimite }),
  };
}

export type InstagramService = ReturnType<typeof createInstagramPublisher>;
