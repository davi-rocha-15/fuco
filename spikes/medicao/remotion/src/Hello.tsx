import { AbsoluteFill, useCurrentFrame, interpolate, spring, useVideoConfig, Sequence } from 'remotion';
const Card = ({ title, color }: { title: string; color: string }) => {
  const f = useCurrentFrame(); const { fps } = useVideoConfig();
  const s = spring({ frame: f, fps });
  return (
    <AbsoluteFill style={{ background: color, justifyContent: 'center', alignItems: 'center' }}>
      <div style={{ fontSize: 110, fontFamily: 'sans-serif', fontWeight: 800, color: 'white', textAlign: 'center',
        transform: `scale(${s}) rotate(${interpolate(f, [0, 150], [-4, 4])}deg)`, padding: 60 }}>{title}</div>
      <div style={{ position: 'absolute', bottom: 200, fontSize: 60, color: 'white', fontFamily: 'sans-serif',
        opacity: interpolate(f, [20, 40], [0, 1], { extrapolateRight: 'clamp' }) }}>R$ {(19.9 + f / 100).toFixed(2)}</div>
    </AbsoluteFill>
  );
};
const scenes = ['O problema', 'Cabo quebrando?', 'A solução', 'Cabo reforçado', 'Link na bio', 'Fuçô'];
const colors = ['#e63946', '#f4a261', '#2a9d8f', '#264653', '#8338ec', '#ff006e'];
export const Hello = () => (
  <AbsoluteFill>
    {scenes.map((t, i) => (
      <Sequence key={t} from={i * 150} durationInFrames={150}><Card title={t} color={colors[i]} /></Sequence>
    ))}
  </AbsoluteFill>
);
