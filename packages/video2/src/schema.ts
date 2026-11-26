// Entrada da composição Video2Produto (Task P09). Validada no calculateMetadata e no render-worker.
//
// - Preço sempre em centavos inteiros (BRL).
// - DE só aparece se for MAIOR que o POR (MARCA.md, regra 4): `showDe`.
// - Imagem e áudio só de http://127.0.0.1:<porta>/ (servidor de arquivos do próprio worker, só no
//   loopback) ou de um caminho da pasta public (staticFile). Assim o render não busca nada na rede.
import { z } from 'zod';

const LOCAL_SRC = /^(http:\/\/127\.0\.0\.1:\d{2,5}\/[A-Za-z0-9._~/-]+|\/[A-Za-z0-9._~/-]+)$/;
const localSrc = z.string().regex(LOCAL_SRC, 'só arquivo local (127.0.0.1 do worker ou pasta public)');
const cents = z.number().int().nonnegative().max(100_000_000_00);

export const DEFAULT_HOOK = 'ACHADINHO DO DIA';
export const MAX_BENEFITS = 3;
/** Áudio entre 3 s e 90 s (a meta é ~30 s). */
export const MIN_AUDIO_MS = 3000;
export const MAX_AUDIO_MS = 90_000;

export const video2PropsSchema = z.object({
  title: z.string().trim().min(1).max(140),
  hook: z.string().trim().min(1).max(40).default(DEFAULT_HOOK),
  benefits: z.array(z.string().trim().min(1).max(40)).max(MAX_BENEFITS).default([]),
  imageSrc: localSrc,
  priceCents: cents,
  originalPriceCents: cents.nullable(),
  /** Hora do último recheck do preço (listing.price_checked_at). */
  checkedAt: z.iso.datetime({ offset: true }),
  vitrineNumber: z.number().int().positive(),
  audioSrc: localSrc,
  audioDurationMs: z.number().int().min(MIN_AUDIO_MS).max(MAX_AUDIO_MS),
  /** Texto do roteiro (o que a voz fala). Vira a legenda em frases. */
  script: z.string().trim().min(1).max(5000),
  /** Tempo por palavra do TTS (P10), em ms desde o começo do áudio. Com ele, a legenda destaca a palavra atual. */
  words: z
    .array(z.object({ text: z.string().min(1).max(64), startMs: z.number().int().min(0), endMs: z.number().int().min(0) }))
    .max(5000)
    .optional(),
});

export type Video2Input = z.input<typeof video2PropsSchema>;
export type Video2Props = z.output<typeof video2PropsSchema>;

export function parseVideo2Props(raw: unknown): Video2Props {
  return video2PropsSchema.parse(raw);
}

export function showDe(p: { priceCents: number; originalPriceCents: number | null }): boolean {
  return p.originalPriceCents !== null && p.originalPriceCents > p.priceCents;
}
