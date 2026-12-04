// Publicador real do canal youtube_shorts (P24), pela YouTube Data API v3 (docs/integrations/youtube.md).
//
// O Short é o mesmo MP4 do Reel (v2 vertical), com até `duracaoMaxSeg`. Título curto com nome e preço; descrição com
// o preço, "Conferido hoje às HH:MM. Preço pode mudar.", o link da vitrine, "Feito com IA", #publi e #shorts.
// O vídeo sobe com status.containsSyntheticMedia (campo oficial de conteúdo alterado/sintético) e, pela config,
// paidProductPlacementDetails.hasPaidProductPlacement (aviso oficial de promoção paga).
//
// Travas:
//   - #publi, "Feito com IA", #shorts, o conferido e o título são obrigatórios; o link tem de ser da vitrine;
//   - cota: no máximo `cotaUploadsDia` uploads em 24 h (o padrão da doc é 100 por dia por projeto). Atingido →
//     CanalIndisponivel (o despacho pausa o canal e avisa no Telegram com o botão Retomar);
//   - erro de token (refresh expirado ou revogado), de cota ou de permissão → CanalIndisponivel. Outro erro falha só o item;
//   - com YOUTUBE_CHANNEL_ID, o vídeo que cair em outro canal pausa o canal (o escopo youtube.upload não deixa
//     conferir o canal antes do upload; a resposta diz onde caiu).
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { nomeCurto } from '../agentes/aberturas.js';
import type { Publisher, PublishPayload } from '../agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from './erros.js';
import { ROTULO_IA } from './instagram.js';
import { brl, conferidoHoje } from './texto.js';
import { YoutubeError, type VideoMeta, type YoutubeClient } from './youtube-api.js';

const schema = z.object({
  fonte: z.string().optional(),
  categoryId: z.string().regex(/^\d+$/),
  privacyStatus: z.enum(['public', 'unlisted', 'private']),
  madeForKids: z.literal(false),
  containsSyntheticMedia: z.literal(true),
  paidProductPlacement: z.boolean(),
  cotaUploadsDia: z.number().int().min(1).max(100),
  duracaoMaxSeg: z.number().int().min(1).max(180),
});
export type YoutubeConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_YOUTUBE_PATH = fileURLToPath(new URL('../../../../config/youtube.json', import.meta.url));

export function loadYoutubeConfig(path: string = DEFAULT_YOUTUBE_PATH): YoutubeConfig {
  const r = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!r.success) throw new Error(`config/youtube.json inválido: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

/** Tira URL, domínio e os caracteres que a API recusa em título e descrição (< e >). */
const limpo = (s: string): string =>
  s
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/\b[a-z0-9-]+\.(com|com\.br|net|org|br|io|shop|store)\b\S*/gi, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const TITULO_MAX = 100;

/** Título (nome curto + preço, até 100) e descrição do Short. Feitos na hora de publicar, com a hora do recheck. */
export function textoShorts(p: { produto: string; porCents: number; deCents: number | null; conferidoEm: Date; link: string }): { titulo: string; descricao: string } {
  if (!/^https:\/\/\S+$/.test(p.link)) throw new RangeError('link da vitrine inválido');
  const n = nomeCurto(limpo(p.produto)) || limpo(p.produto).slice(0, 60);
  const nome = n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1);
  const sufixo = ` por ${brl(p.porCents)}`;
  const titulo = (nome.length + sufixo.length > TITULO_MAX ? `${nome.slice(0, TITULO_MAX - sufixo.length - 1).trimEnd()}…` : nome) + sufixo;
  const preco = p.deCents !== null && p.deCents > p.porCents ? `De ${brl(p.deCents)} por ${brl(p.porCents)}` : `Por ${brl(p.porCents)}`;
  const descricao = [limpo(p.produto).slice(0, 200), preco, conferidoHoje(p.conferidoEm), `Veja na vitrine: ${p.link}`, ROTULO_IA, '#publi #shorts'].join('\n');
  return { titulo, descricao };
}

export interface YoutubeDeps {
  cfg: YoutubeConfig;
  client: YoutubeClient | undefined;
  /** YOUTUBE_CHANNEL_ID: o canal da Fuçô. Sem ele, só registra onde o vídeo caiu. */
  channelId: string | undefined;
  /** URL pública da vitrine (VITRINE_URL): o link da descrição tem de começar por ela. */
  vitrineUrl: string | undefined;
  /** Uploads reais deste canal nas últimas 24 h (publications). */
  uploadsUltimas24h: () => Promise<number>;
  mediaRoot: string;
  log: (o: Record<string, unknown>) => void;
}

export function createYoutubePublisher(deps: YoutubeDeps) {
  const { cfg } = deps;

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

  function validar(p: PublishPayload): void {
    if (p.midia.tipo !== 'video') throw new EnvioRecusado('so_video');
    if (!p.titulo || p.titulo.trim() === '') throw new EnvioRecusado('sem_titulo');
    if (p.titulo.length > TITULO_MAX || /[<>]/.test(p.titulo)) throw new EnvioRecusado('titulo_invalido');
    if (p.texto.length > 5000 || /[<>]/.test(p.texto)) throw new EnvioRecusado('descricao_invalida');
    if (!/#publi\b/.test(p.texto)) throw new EnvioRecusado('sem_publi');
    if (!p.texto.includes(ROTULO_IA)) throw new EnvioRecusado('sem_rotulo_ia');
    if (!/#shorts\b/i.test(p.texto)) throw new EnvioRecusado('sem_shorts');
    if (!/Conferido hoje às \d{2}:\d{2}\. Preço pode mudar\./.test(p.texto)) throw new EnvioRecusado('sem_conferido');
    const base = deps.vitrineUrl?.replace(/\/$/, '');
    if (!base || !p.link.startsWith(`${base}/`) || !p.texto.includes(p.link)) throw new EnvioRecusado('link_nao_e_da_vitrine');
    if (p.midia.duracaoMs === undefined) throw new EnvioRecusado('sem_duracao');
    if (p.midia.duracaoMs > cfg.duracaoMaxSeg * 1000) throw new EnvioRecusado('video_longo');
  }

  /** Publica 1 Short. Devolve o id do vídeo e o link. */
  async function enviar(p: PublishPayload): Promise<{ videoId: string; url: string; channelId: string | null }> {
    if (!deps.client) throw new CanalIndisponivel('youtube_nao_configurado');
    validar(p);
    const bytes = await video(p.midia.caminho);
    const usados = await deps.uploadsUltimas24h();
    if (usados >= cfg.cotaUploadsDia) throw new CanalIndisponivel(`cota: ${usados}/${cfg.cotaUploadsDia} uploads em 24 h`);
    const meta: VideoMeta = {
      snippet: { title: p.titulo!, description: p.texto, categoryId: cfg.categoryId },
      status: { privacyStatus: cfg.privacyStatus, selfDeclaredMadeForKids: cfg.madeForKids, containsSyntheticMedia: cfg.containsSyntheticMedia },
      ...(cfg.paidProductPlacement ? { paidProductPlacementDetails: { hasPaidProductPlacement: true } } : {}),
    };
    let r: { id: string; channelId: string | null };
    try {
      r = await deps.client.enviarVideo(meta, bytes);
    } catch (e) {
      if (e instanceof YoutubeError) {
        deps.log({ type: 'youtube.erro', op: e.op, tipo: e.tipo, http: e.httpStatus, reason: e.reason, msg: e.message });
        if (e.tipo !== 'outro') throw new CanalIndisponivel(`${e.tipo}: ${e.reason ?? e.message}`.slice(0, 200));
      }
      throw e instanceof Error ? e : new Error(String(e));
    }
    const url = `https://www.youtube.com/shorts/${r.id}`;
    deps.log({ type: 'youtube.publicado', videoId: r.id, channelId: r.channelId, url, scheduleItemId: p.scheduleItemId, bytes: bytes.length });
    if (deps.channelId && r.channelId !== deps.channelId) throw new CanalIndisponivel(`canal_diferente: o vídeo ${r.id} caiu em ${r.channelId ?? '?'}`);
    return { videoId: r.id, url, channelId: r.channelId };
  }

  const publisher: Publisher = {
    dryRun: false,
    async publish(p) {
      const r = await enviar(p);
      return { externalId: r.videoId };
    },
  };

  return {
    publisher,
    enviar,
    configurado: () => Boolean(deps.client),
    status: () => ({ configurado: Boolean(deps.client), canal: deps.channelId ?? null, vitrine: deps.vitrineUrl ?? null, cotaUploadsDia: cfg.cotaUploadsDia, duracaoMaxSeg: cfg.duracaoMaxSeg }),
  };
}

export type YoutubeService = ReturnType<typeof createYoutubePublisher>;
