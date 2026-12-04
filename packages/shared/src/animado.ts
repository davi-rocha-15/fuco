// Vídeos animados (Task P27a): o .txt que sai ao lado de cada MP4 do ~/fuco-videos e as regras do vídeo.

/** Os modelos do ~/fuco-videos (src/cli.js): letra ↔ nome do arquivo. */
export const MODELOS_ANIMADO = {
  A: 'quati-fucou', B: 'problema-solucao', C: 'achado-do-dia', D: 'achados-da-semana',
  E: 'top-3', F: 'adivinha-o-preco', G: 'pov', H: 'sem-vs-com', I: 'loop', J: 'cinco-em-15s',
} as const;
export type ModeloAnimado = keyof typeof MODELOS_ANIMADO;
export const MODELO_LETRAS = Object.keys(MODELOS_ANIMADO) as ModeloAnimado[];
/** P27e: modelos que mostram o preço na tela (F, "adivinha o preço"). Preço mudou → o vídeo é descartado e refeito. */
export const MODELOS_COM_PRECO_NA_TELA: readonly ModeloAnimado[] = ['F'];

/** Nome ("achado-do-dia") ou letra ("C") → letra. null = desconhecido. */
export function modeloAnimado(s: string): ModeloAnimado | null {
  const t = s.trim();
  const letra = t.toUpperCase();
  if ((MODELO_LETRAS as string[]).includes(letra)) return letra as ModeloAnimado;
  const hit = Object.entries(MODELOS_ANIMADO).find(([, nome]) => nome === t.toLowerCase());
  return hit ? (hit[0] as ModeloAnimado) : null;
}

export interface SidecarAnimado {
  modelo: ModeloAnimado;
  /** O 1º é o produto principal (o link do WhatsApp). */
  productIds: string[];
  legenda: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** "Modelo: x\nIDs: a, b\n\n<legenda sugerida>". Erro com o motivo em português. */
export function parseSidecarAnimado(txt: string): SidecarAnimado {
  const linhas = txt.replace(/\r\n/g, '\n').split('\n');
  let modelo: ModeloAnimado | null = null;
  let ids: string[] | null = null;
  let i = 0;
  for (; i < linhas.length && linhas[i]!.trim() !== ''; i++) {
    const m = /^\s*(modelo|ids?)\s*:\s*(.*)$/i.exec(linhas[i]!);
    if (!m) continue;
    if (m[1]!.toLowerCase() === 'modelo') modelo = modeloAnimado(m[2]!);
    else ids = m[2]!.split(/[\s,]+/).filter(Boolean).map((s) => s.toLowerCase());
  }
  if (!modelo) throw new Error('modelo ausente ou desconhecido (A–J)');
  if (!ids || ids.length === 0) throw new Error('sem id de produto');
  for (const id of ids) if (!UUID.test(id)) throw new Error(`id inválido: ${id.slice(0, 40)}`);
  if (new Set(ids).size !== ids.length) throw new Error('id repetido');
  const legenda = linhas.slice(i).join('\n').trim();
  if (!legenda) throw new Error('sem legenda sugerida');
  return { modelo, productIds: ids, legenda };
}

export interface ProbeAnimado {
  width: number;
  height: number;
  durationMs: number;
  videoCodec: string | null;
  audioCodec: string | null;
}

export const ANIMADO_MAX_MS = 60_000;
export type ProblemaVideoAnimado = 'nao_9x16' | 'sem_duracao' | 'mais_de_60s' | 'video_nao_h264' | 'audio_nao_aac';

/** Reels, Shorts e TikTok: 9:16, até 60 s, H.264 + AAC. Vazio = ok. */
export function validarVideoAnimado(p: ProbeAnimado): ProblemaVideoAnimado[] {
  const out: ProblemaVideoAnimado[] = [];
  if (!(p.width > 0 && p.height > 0 && p.width * 16 === p.height * 9)) out.push('nao_9x16');
  if (!(p.durationMs > 0)) out.push('sem_duracao');
  else if (p.durationMs > ANIMADO_MAX_MS) out.push('mais_de_60s');
  if ((p.videoCodec ?? '').toLowerCase() !== 'h264') out.push('video_nao_h264');
  if ((p.audioCodec ?? '').toLowerCase() !== 'aac') out.push('audio_nao_aac');
  return out;
}
