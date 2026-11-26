// Composição Remotion do V2: liga o Video2Frame (puro) ao quadro atual, à foto e à narração.
import { Audio } from '@remotion/media';
import type { CSSProperties } from 'react';
import { AbsoluteFill, Img, Sequence, useCurrentFrame, type CalculateMetadataFunction } from 'remotion';
import { parseVideo2Props, type Video2Props } from './schema.js';
import { durationInFrames, FPS, HEIGHT, LEAD_FRAMES, WIDTH } from './timeline.js';
import { Video2Frame } from './Video2Frame.js';

export const COMPOSITION_ID = 'Video2Produto';

/** <Img> segura o quadro até a foto carregar; se ela falhar, o render falha (não sai vídeo sem foto). */
const Foto = ({ src, style }: { src: string; style: CSSProperties }) => <Img src={src} style={style} />;

export function Video2Produto(props: Video2Props) {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Video2Frame input={props} frame={frame} Image={Foto} />
      {/* Só a voz do TTS: sem trilha musical externa. */}
      <Sequence from={LEAD_FRAMES} layout="none">
        <Audio src={props.audioSrc} />
      </Sequence>
    </AbsoluteFill>
  );
}

/** Valida as props (Zod) e fixa a duração = áudio + 1,5 s. */
export const calculateVideo2Metadata: CalculateMetadataFunction<Video2Props> = ({ props }) => {
  const p = parseVideo2Props(props);
  return { props: p, durationInFrames: durationInFrames(p.audioDurationMs), fps: FPS, width: WIDTH, height: HEIGHT };
};
