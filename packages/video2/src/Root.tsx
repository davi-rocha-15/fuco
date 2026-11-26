import { Composition } from 'remotion';
import { loadBrandFonts } from './fonts.js';
import type { Video2Props } from './schema.js';
import { durationInFrames, FPS, HEIGHT, WIDTH } from './timeline.js';
import { calculateVideo2Metadata, COMPOSITION_ID, Video2Produto } from './Video2Produto.js';

void loadBrandFonts();

/** Só para o Studio; no render as props vêm do worker. */
const EXEMPLO: Video2Props = {
  title: 'Produto de exemplo',
  hook: 'ACHADINHO DO DIA',
  benefits: [],
  imageSrc: '/exemplo.png',
  priceCents: 7990,
  originalPriceCents: 12990,
  checkedAt: '2026-11-26T17:02:00.000Z',
  vitrineNumber: 1,
  audioSrc: '/silencio.wav',
  audioDurationMs: 5000,
  script: 'Fucei e achei. Fuçô? Link na bio.',
};

export function RemotionRoot() {
  return (
    <Composition
      id={COMPOSITION_ID}
      component={Video2Produto}
      width={WIDTH}
      height={HEIGHT}
      fps={FPS}
      durationInFrames={durationInFrames(EXEMPLO.audioDurationMs)}
      defaultProps={EXEMPLO}
      calculateMetadata={calculateVideo2Metadata}
    />
  );
}
