import type { Video2Input } from '../src/schema.js';

/** Props de exemplo (entrada crua, antes do parse). */
export function baseProps(over: Partial<Record<keyof Video2Input, unknown>> = {}): Record<string, unknown> {
  return {
    title: 'Mini processador de alimentos 3 em 1 elétrico',
    imageSrc: 'http://127.0.0.1:4100/t0k3n/img.jpg',
    priceCents: 7990,
    originalPriceCents: 12990,
    // 26/11 14:02 em America/Bahia (UTC-3)
    checkedAt: '2026-11-26T17:02:00.000Z',
    vitrineNumber: 12,
    audioSrc: 'http://127.0.0.1:4100/t0k3n/audio.wav',
    audioDurationMs: 27_000,
    script: 'Fucei e achei. Esse mini processador pica tudo em segundos. Tá por setenta e nove e noventa. Fuçô? Link na bio.',
    ...over,
  };
}
