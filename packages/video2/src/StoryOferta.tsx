// Composição Remotion do Story de oferta (P15b): liga o StoryFrame (puro) ao quadro atual e à foto.
// Sem <Audio>: o render pede uma trilha AAC muda (enforceAudioTrack) só para o MP4 ter o formato de áudio da doc.
import type { CSSProperties } from 'react';
import { AbsoluteFill, Img, useCurrentFrame, type CalculateMetadataFunction } from 'remotion';
import { StoryFrame } from './StoryFrame.js';
import { parseStoryProps, STORY_DURATION_FRAMES, type StoryProps } from './storySchema.js';
import { FPS, HEIGHT, WIDTH } from './timeline.js';

const Foto = ({ src, style }: { src: string; style: CSSProperties }) => <Img src={src} style={style} />;

export function StoryOferta(props: StoryProps) {
  const frame = useCurrentFrame();
  return (
    <AbsoluteFill>
      <StoryFrame input={props} frame={frame} Image={Foto} />
    </AbsoluteFill>
  );
}

export const calculateStoryMetadata: CalculateMetadataFunction<StoryProps> = ({ props }) => ({
  props: parseStoryProps(props),
  durationInFrames: STORY_DURATION_FRAMES,
  fps: FPS,
  width: WIDTH,
  height: HEIGHT,
});
