// Story de oferta (P15b): entrada, duração e zonas seguras. Sem áudio de voz, sem data (MARCA.md, "Story de oferta").
import { z } from 'zod';
import { FPS } from './timeline.js';

const LOCAL_SRC = /^(http:\/\/127\.0\.0\.1:\d{2,5}\/[A-Za-z0-9._~/-]+|\/[A-Za-z0-9._~/-]+)$/;
const cents = z.number().int().nonnegative().max(100_000_000_00);

export const STORY_COMPOSITION_ID = 'StoryOferta';
/** 7 s (a task pede 6–8 s; a doc da Meta aceita story de vídeo de 3 a 60 s). */
export const STORY_DURATION_FRAMES = 7 * FPS;

/**
 * Zonas seguras do story em 1080×1920: em cima a barra de progresso e o perfil, embaixo o campo de resposta.
 * Valores da MARCA.md ("Story de oferta"); nada de texto, preço ou etiqueta fora delas.
 */
export const STORY_SAFE = { top: 250, bottom: 340, side: 64 } as const;

export const storyPropsSchema = z.object({
  title: z.string().trim().min(1).max(140),
  imageSrc: z.string().regex(LOCAL_SRC, 'só arquivo local (127.0.0.1 do worker ou pasta public)'),
  priceCents: cents,
  originalPriceCents: cents.nullable(),
  vitrineNumber: z.number().int().positive(),
});

export type StoryInput = z.input<typeof storyPropsSchema>;
export type StoryProps = z.output<typeof storyPropsSchema>;

export const parseStoryProps = (raw: unknown): StoryProps => storyPropsSchema.parse(raw);

/** Quadros-chave: foto e nome entram juntos, o selo carimba em 0,8 s, o fecho entra nos 2 s finais. */
export const storyTimeline = {
  total: STORY_DURATION_FRAMES,
  fotoIn: 0,
  nomeIn: 8,
  seloIn: 24,
  fechoIn: STORY_DURATION_FRAMES - 2 * FPS,
} as const;
