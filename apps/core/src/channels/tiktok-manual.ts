// TikTok assistido (P24), até o app do TikTok ser aprovado. Nos horários do canal tiktok_manual (os mesmos do
// TikTok), o despacho confere o preço (recheck ≤ 60 min, como em todo canal) e este "publicador" manda ao Telegram:
//   1. o MP4 do Reel (o mesmo v2), com uma linha de contexto;
//   2. a legenda pronta para copiar (só a legenda, nada mais na mensagem), com os botões "✅ Postei" e "⏭️ Pular".
// A publicação fica gravada como `manual_status = enviado`; "Postei" vira `postado` e "Pular" vira `pulado` (métricas
// manuais futuras). Nada vai ao TikTok por aqui.
import { stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { nomeCurto } from '../agentes/aberturas.js';
import type { Publisher, PublishPayload } from '../agenda/service.js';
import { bahiaHHMM } from '../agenda/config.js';
import { CanalIndisponivel, EnvioRecusado } from './erros.js';
import { ROTULO_IA } from './instagram.js';
import { brl, conferidoHoje } from './texto.js';

const TAG = z.string().regex(/^#[\p{L}\d_]+$/u, 'hashtag #palavra');
const schema = z.object({
  fonte: z.string().optional(),
  hashtagsPadrao: z.array(TAG).min(3),
  hashtagsPorCategoria: z.record(z.string(), z.array(TAG)),
  maxHashtags: z.number().int().min(3).max(5),
});
export type TiktokManualConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_TIKTOK_MANUAL_PATH = fileURLToPath(new URL('../../../../config/tiktok-manual.json', import.meta.url));

export function loadTiktokManualConfig(path: string = DEFAULT_TIKTOK_MANUAL_PATH): TiktokManualConfig {
  const r = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!r.success) throw new Error(`config/tiktok-manual.json inválido: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

/** 3 a `maxHashtags` hashtags: as da categoria primeiro, depois as padrão, sem repetir e nunca o #publi. */
export function hashtagsDe(cfg: TiktokManualConfig, categoria: string | null | undefined, plataforma: string | null = 'shopee'): string[] {
  // P29: produto do Mercado Livre não leva #shopee (e vice-versa).
  const loja = (h: string) => (plataforma === 'ml' && h.toLocaleLowerCase('pt-BR') === '#shopee' ? '#mercadolivre' : h);
  const todas = [...(categoria ? (cfg.hashtagsPorCategoria[categoria] ?? []) : []), ...cfg.hashtagsPadrao].map(loja);
  const vistas = new Set<string>();
  const out: string[] = [];
  for (const h of todas) {
    const k = h.toLocaleLowerCase('pt-BR');
    if (k === '#publi' || vistas.has(k)) continue;
    vistas.add(k);
    out.push(h);
    if (out.length >= cfg.maxHashtags) break;
  }
  return out;
}

const semLinks = (s: string): string =>
  s
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/\b[a-z0-9-]+\.(com|com\.br|net|org|br|io|shop|store)\b\S*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Legenda pronta: nome, preço (DE só se real), conferido com a hora, "Link na bio", #publi, "Feito com IA" e hashtags. */
export function textoTiktok(p: { produto: string; porCents: number; deCents: number | null; conferidoEm: Date; hashtags: string[] }): string {
  const n = nomeCurto(semLinks(p.produto)) || semLinks(p.produto).slice(0, 60);
  const nome = n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1);
  const preco = p.deCents !== null && p.deCents > p.porCents ? `De ${brl(p.deCents)} por ${brl(p.porCents)}` : `Por ${brl(p.porCents)}`;
  return [nome, preco, conferidoHoje(p.conferidoEm), 'Link na bio', '#publi', ROTULO_IA, p.hashtags.join(' ')].join('\n');
}

/** Limite de upload do bot do Telegram (docs/integrations/telegram.md). */
const TG_MAX_BYTES = 50 * 1024 * 1024;
const hashtags = (s: string) => (s.match(/#[\p{L}\d_]+/gu) ?? []).filter((t) => t.toLowerCase() !== '#publi');

type Notify = (text: string, buttons?: { text: string; data: string }[][]) => Promise<void>;

export interface TiktokManualDeps {
  notifyVideo: () => ((path: string, caption: string) => Promise<void>) | undefined;
  notify: () => Notify | undefined;
  mediaRoot: string;
  log: (o: Record<string, unknown>) => void;
}

export function createTiktokManualPublisher(deps: TiktokManualDeps) {
  function validar(p: PublishPayload): void {
    if (p.midia.tipo !== 'video') throw new EnvioRecusado('so_video');
    if (!p.publicationId) throw new EnvioRecusado('sem_id_da_publicacao');
    if (!/#publi\b/.test(p.texto)) throw new EnvioRecusado('sem_publi');
    if (!p.texto.includes(ROTULO_IA)) throw new EnvioRecusado('sem_rotulo_ia');
    if (!/Conferido hoje às \d{2}:\d{2}\. Preço pode mudar\./.test(p.texto)) throw new EnvioRecusado('sem_conferido');
    if (!p.texto.includes('Link na bio')) throw new EnvioRecusado('sem_link_na_bio');
    const n = hashtags(p.texto).length;
    if (n < 3 || n > 5) throw new EnvioRecusado('hashtags');
    if (p.texto.length > 2200) throw new EnvioRecusado('legenda_longa');
  }

  async function arquivo(caminho: string): Promise<string> {
    const root = resolve(deps.mediaRoot);
    const abs = resolve(root, caminho);
    if (!abs.startsWith(root + sep)) throw new EnvioRecusado('midia_fora_do_disco');
    if (!abs.toLowerCase().endsWith('.mp4')) throw new EnvioRecusado('midia_nao_e_mp4');
    let size: number;
    try {
      size = (await stat(abs)).size;
    } catch {
      throw new EnvioRecusado('midia_sumiu');
    }
    if (size >= TG_MAX_BYTES) throw new EnvioRecusado('video_grande_para_telegram');
    return join(root, caminho);
  }

  const publisher: Publisher = {
    dryRun: false,
    async publish(p) {
      validar(p);
      const path = await arquivo(p.midia.caminho);
      const video = deps.notifyVideo();
      const notify = deps.notify();
      if (!video || !notify) throw new CanalIndisponivel('telegram_nao_configurado');
      await video(path, `🎵 TikTok de agora (#${p.vitrine}, ${bahiaHHMM(new Date(p.conferidoEm))} conferido). Baixe o vídeo, poste no TikTok com a legenda da próxima mensagem e toque em Postei.`);
      await notify(p.texto, [[{ text: '✅ Postei', data: `tk:ok:${p.publicationId}` }, { text: '⏭️ Pular', data: `tk:pula:${p.publicationId}` }]]);
      deps.log({ type: 'tiktok_manual.enviado', publicationId: p.publicationId, scheduleItemId: p.scheduleItemId, vitrine: p.vitrine });
      return { externalId: null, manual: true };
    },
  };

  return { publisher };
}
