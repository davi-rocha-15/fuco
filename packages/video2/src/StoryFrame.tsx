// Um quadro do Story de oferta (P15b), função pura de (props, quadro), como o Video2Frame.
// Foto INTEIRA (contain) num cartão creme, nome, selo DE/POR (DE só se existir e for maior), fecho
// "Fuçô? Link na bio." com o número da vitrine. Etiquetas #publi e "Feito com IA" em todo quadro.
// Sem data e sem hora: o story pode sair até 40 min depois do render (a data iria no texto, e story não tem).
import type { ComponentType, CSSProperties } from 'react';
import { interpolate, spring } from 'remotion';
import { discountPercent, formatCents } from './format.js';
import { Quati } from './Quati.js';
import { showDe } from './schema.js';
import { STORY_SAFE, storyTimeline, type StoryProps } from './storySchema.js';
import { FPS, HEIGHT, WIDTH } from './timeline.js';
import { COLORS, FONT, STAMP_SHADOW, TYPE_SCALE } from './tokens.js';

export type ImageComponent = ComponentType<{ src: string; style: CSSProperties }>;

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const abs = (s: CSSProperties): CSSProperties => ({ position: 'absolute', ...s });
const pop = (frame: number, from: number, damping = 12) => spring({ frame: frame - from, fps: FPS, config: { damping, stiffness: 160, mass: 0.7 } });

const S = STORY_SAFE;
const LARGURA = WIDTH - 2 * S.side;
/** Blocos (px em 1080×1920). Todos entre a zona de cima (250) e a de baixo (1920 − 340). Um teste confere. */
export const STORY_LAYOUT = {
  etiquetas: { top: S.top, height: 48 },
  foto: { top: S.top + 80, height: 760 },
  nome: { top: S.top + 870, height: 140 },
  selo: { top: S.top + 1030, height: 290 },
  fecho: { top: S.top, height: HEIGHT - S.top - S.bottom },
} as const;
export const STORY_MAX_ZOOM = 1.04;

function Etiquetas() {
  const tag = (bg: string, fg: string): CSSProperties => ({
    fontFamily: FONT.condensed,
    fontWeight: 700,
    fontSize: 15 * TYPE_SCALE,
    lineHeight: 1.25,
    letterSpacing: '0.06em',
    textTransform: 'uppercase',
    padding: '6px 16px',
    borderRadius: 8,
    border: `3px solid ${COLORS.preto}`,
    background: bg,
    color: fg,
    whiteSpace: 'nowrap',
  });
  return (
    <div data-layer="etiquetas" style={{ ...abs({ top: S.top, left: S.side }), zIndex: 100, display: 'flex', gap: 12 }}>
      <span style={tag(COLORS.preto, COLORS.creme)}>#PUBLI</span>
      <span style={tag(COLORS.creme, COLORS.preto)}>FEITO COM IA</span>
    </div>
  );
}

function Listras({ frame }: { frame: number }) {
  return (
    <div
      data-layer="listras"
      style={{
        ...abs({ top: 0, bottom: 0, right: 0, width: 24 }),
        backgroundImage: `repeating-linear-gradient(180deg, ${COLORS.preto} 0 16px, transparent 16px 48px)`,
        backgroundPositionY: `${(frame * 1.5) % 48}px`,
      }}
    />
  );
}

export function StoryFrame({ input, frame, Image = 'img' as unknown as ImageComponent }: { input: StoryProps; frame: number; Image?: ImageComponent }) {
  const t = storyTimeline;
  const de = showDe(input);
  const off = discountPercent(input.priceCents, input.originalPriceCents);
  const inFecho = frame >= t.fechoIn;
  const fotoIn = pop(frame, t.fotoIn, 14);
  const zoom = interpolate(frame, [0, t.fechoIn], [1, STORY_MAX_ZOOM], clamp);
  const nomeIn = interpolate(frame, [t.nomeIn, t.nomeIn + 12], [0, 1], clamp);
  const seloIn = pop(frame, t.seloIn, 9);
  const fechoIn = pop(frame, t.fechoIn, 16);
  const L = STORY_LAYOUT;

  return (
    <div style={{ position: 'relative', width: WIDTH, height: HEIGHT, overflow: 'hidden', background: COLORS.amarelo, color: COLORS.preto, fontFamily: FONT.sans }}>
      <Listras frame={frame} />

      {!inFecho && (
        <>
          <div
            data-layer="foto"
            style={{
              ...abs({ top: L.foto.top, left: S.side, width: LARGURA, height: L.foto.height }),
              boxSizing: 'border-box',
              background: COLORS.creme,
              border: `6px solid ${COLORS.preto}`,
              borderRadius: 20,
              boxShadow: STAMP_SHADOW,
              padding: 36,
              overflow: 'hidden',
              opacity: interpolate(fotoIn, [0, 0.4], [0, 1], clamp),
              transform: `translateY(${interpolate(fotoIn, [0, 1], [120, 0])}px)`,
            }}
          >
            {/* Zoom ≤ 1,04 dentro da folga do cartão: o produto nunca é cortado. */}
            <div style={{ width: '100%', height: '100%', transform: `scale(${zoom})` }}>
              <Image src={input.imageSrc} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
            </div>
          </div>

          <div
            data-layer="nome"
            style={{
              ...abs({ top: L.nome.top, left: S.side, width: LARGURA, height: L.nome.height }),
              fontFamily: FONT.condensed,
              fontWeight: 800,
              fontSize: 30 * TYPE_SCALE,
              lineHeight: 1.08,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              opacity: nomeIn,
              transform: `translateX(${interpolate(nomeIn, [0, 1], [-40, 0])}px)`,
            }}
          >
            {input.title}
          </div>

          {frame >= t.seloIn && (
            <div
              data-layer="selo"
              style={{
                ...abs({ top: L.selo.top + 20, left: S.side + 20 }),
                zIndex: 10,
                minWidth: 460,
                display: 'flex',
                flexDirection: 'column',
                background: COLORS.creme,
                border: `6px solid ${COLORS.preto}`,
                boxShadow: STAMP_SHADOW,
                transform: `rotate(-3deg) scale(${interpolate(seloIn, [0, 1], [1.8, 1])})`,
                opacity: interpolate(seloIn, [0, 0.25], [0, 1], clamp),
              }}
            >
              {de && (
                <div
                  data-layer="selo-de"
                  style={{ fontFamily: FONT.condensed, fontWeight: 600, fontSize: 22 * TYPE_SCALE, lineHeight: 1.2, color: COLORS.inkMuted, padding: '10px 28px 4px', textTransform: 'uppercase' }}
                >
                  DE <s style={{ textDecorationThickness: 4 }}>{formatCents(input.originalPriceCents!)}</s>
                </div>
              )}
              <div data-layer="selo-por" style={{ background: COLORS.laranja, color: COLORS.preto, padding: '10px 28px 16px', borderTop: de ? `6px solid ${COLORS.preto}` : undefined }}>
                <small style={{ display: 'block', fontFamily: FONT.condensed, fontWeight: 800, fontSize: 30, letterSpacing: '0.06em' }}>POR</small>
                <strong style={{ display: 'block', fontFamily: FONT.display, fontWeight: 400, fontSize: 60 * TYPE_SCALE, lineHeight: 0.9 }}>{formatCents(input.priceCents)}</strong>
              </div>
              {off !== null && (
                <span
                  data-layer="desconto"
                  style={{ ...abs({ top: -34, right: -40 }), fontFamily: FONT.condensed, fontWeight: 800, fontSize: 40, padding: '4px 14px', background: COLORS.laranja, border: `4px solid ${COLORS.preto}`, borderRadius: 8, transform: 'rotate(4deg)' }}
                >
                  -{off}%
                </span>
              )}
            </div>
          )}
        </>
      )}

      {inFecho && (
        <div
          data-layer="fecho"
          style={{
            ...abs({ top: L.fecho.top + 80, left: S.side, right: S.side, height: L.fecho.height - 80 }),
            transform: `translateY(${interpolate(fechoIn, [0, 1], [HEIGHT, 0])}px)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            justifyContent: 'center',
            gap: 28,
          }}
        >
          <Quati size={240} />
          <div style={{ fontFamily: FONT.display, textTransform: 'uppercase', lineHeight: 0.92 }}>
            <span style={{ display: 'block', fontSize: 110 * TYPE_SCALE, marginBottom: 60 }}>FUÇÔ?</span>
            <span style={{ display: 'block', fontSize: 68 * TYPE_SCALE }}>LINK NA BIO.</span>
          </div>
          <div style={{ fontFamily: FONT.condensed, fontWeight: 800, fontSize: 52, textTransform: 'uppercase' }}>procura o nº {input.vitrineNumber} na vitrine</div>
          <strong style={{ fontFamily: FONT.display, fontWeight: 400, fontSize: 96, background: COLORS.laranja, border: `6px solid ${COLORS.preto}`, padding: '4px 20px', boxShadow: STAMP_SHADOW }}>
            {formatCents(input.priceCents)}
          </strong>
        </div>
      )}

      <Etiquetas />
    </div>
  );
}
