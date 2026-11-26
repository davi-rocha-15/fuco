// Um quadro do V2, função pura de (props, quadro). O Video2Produto só liga isto ao useCurrentFrame,
// ao <Img> e ao <Audio> do Remotion. Assim os testes conferem cada quadro sem abrir o Chrome.
//
// Com 1 imagem só (a Shopee dá 1 por produto): a foto fica INTEIRA (object-fit: contain) num cartão
// creme, e o movimento é um zoom lento ≤ 1,06 + deriva de poucos px que cabem na folga do cartão
// (nunca corta o produto). O resto do movimento vem das camadas de texto, do selo e das listras.
import { Fragment, type ComponentType, type CSSProperties } from 'react';
import { Easing, interpolate, spring } from 'remotion';
import { conferidoLabel, discountPercent, formatCents } from './format.js';
import { Quati } from './Quati.js';
import { showDe, type Video2Props } from './schema.js';
import { FPS, HEIGHT as HEIGHT_PX, WIDTH as WIDTH_PX, phrasesFromWords, phrasesOf, timelineOf, type Phrase, type WordPhrase } from './timeline.js';
import { BOTTOM_RESERVED, COLORS, FONT, SAFE, STAMP_SHADOW, TYPE_SCALE } from './tokens.js';

export type ImageComponent = ComponentType<{ src: string; style: CSSProperties }>;

export interface Video2FrameProps {
  input: Video2Props;
  frame: number;
  /** <Img> do Remotion no render (espera a imagem carregar); <img> nos testes. */
  Image?: ImageComponent;
}

const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;
const abs = (s: CSSProperties): CSSProperties => ({ position: 'absolute', ...s });
const pop = (frame: number, from: number, damping = 12) =>
  spring({ frame: frame - from, fps: FPS, config: { damping, stiffness: 160, mass: 0.7 } });

/** Card da foto (px no quadro de 1080×1920). */
const CARD = { top: 470, left: SAFE, width: WIDTH_PX - 2 * SAFE, height: 720, border: 6, pad: 40 } as const;
export const MAX_ZOOM = 1.06;
/** Blocos de baixo: título, benefícios e legenda (até 2 linhas) sem se cobrirem. */
export const LAYOUT = {
  titleTop: 1205,
  benefitsTop: 1432,
  benefitsHeight: 48,
  captionBottom: HEIGHT_PX - BOTTOM_RESERVED,
  captionMaxLines: 2,
  captionFont: 42,
  captionLineHeight: 1.1,
  captionPadY: 10,
} as const;
const DRIFT_PX = 8;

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
  // Por cima de tudo (z-index 100), em todo quadro, sem animação de opacidade.
  return (
    <div data-layer="etiquetas" style={{ ...abs({ top: SAFE, left: SAFE }), zIndex: 100, display: 'flex', gap: 12 }}>
      <span style={tag(COLORS.preto, COLORS.creme)}>#PUBLI</span>
      <span style={tag(COLORS.creme, COLORS.preto)}>FEITO COM IA</span>
    </div>
  );
}

function Listras({ frame }: { frame: number }) {
  // Anéis do rabo: listras pretas de 16 px a cada 48 px (space-2/space-6 ×2), descendo devagar.
  return (
    <div
      data-layer="listras"
      style={{
        ...abs({ top: 0, bottom: 0, right: 0, width: SAFE / 2 }),
        backgroundImage: `repeating-linear-gradient(180deg, ${COLORS.preto} 0 16px, transparent 16px 48px)`,
        backgroundPositionY: `${(frame * 1.5) % 48}px`,
      }}
    />
  );
}

export function Video2Frame({ input, frame, Image = 'img' as unknown as ImageComponent }: Video2FrameProps) {
  const t = timelineOf(input);
  const de = showDe(input);
  const off = discountPercent(input.priceCents, input.originalPriceCents);
  const conferido = conferidoLabel(input.checkedAt);
  const inFecho = frame >= t.fechoIn;

  // Gancho: entra grande e torto, depois encolhe para o topo.
  const hookIn = pop(frame, 0, 10);
  const hookShrink = interpolate(frame, [t.hookSettle - 10, t.hookSettle], [1, 0.72], { ...clamp, easing: Easing.out(Easing.cubic) });
  const hookScale = interpolate(hookIn, [0, 1], [1.35, 1]) * hookShrink;

  // Cartão da foto: sobe e aparece; depois zoom lento + deriva (Ken Burns sem corte).
  const cardIn = pop(frame, t.photoIn, 14);
  const zoom = interpolate(frame, [t.photoIn, t.fechoIn], [1, MAX_ZOOM], clamp);
  const driftX = interpolate(frame, [t.photoIn, t.fechoIn], [-DRIFT_PX, DRIFT_PX], clamp);
  const driftY = interpolate(frame, [t.photoIn, t.fechoIn], [DRIFT_PX, -DRIFT_PX], clamp);

  const titleIn = interpolate(frame, [t.hookSettle - 5, t.hookSettle + 10], [0, 1], clamp);
  const seloIn = pop(frame, t.seloIn, 9);
  const fechoIn = pop(frame, t.fechoIn, 16);

  // Com tempo por palavra (P10), a legenda segue a voz e destaca a palavra atual; sem, frase por tamanho.
  const phrases: (Phrase | WordPhrase)[] = input.words?.length ? phrasesFromWords(input.words, t) : phrasesOf(input.script, t);
  const phrase = phrases.find((p) => frame >= p.from && frame < p.to);

  return (
    <div
      style={{
        position: 'relative',
        width: WIDTH_PX,
        height: HEIGHT_PX,
        overflow: 'hidden',
        background: COLORS.amarelo,
        color: COLORS.preto,
        fontFamily: FONT.sans,
      }}
    >
      <Listras frame={frame} />

      {!inFecho && (
        <>
          <div
            data-layer="gancho"
            style={{
              ...abs({ top: 120, left: SAFE, right: SAFE + 24 }),
              fontFamily: FONT.display,
              fontSize: 72 * TYPE_SCALE,
              lineHeight: 0.92,
              textTransform: 'uppercase',
              transformOrigin: 'top left',
              transform: `scale(${hookScale}) rotate(-3deg)`,
              opacity: interpolate(hookIn, [0, 0.3], [0, 1], clamp),
            }}
          >
            {input.hook}
          </div>

          {frame >= t.photoIn && (
            <div
              data-layer="foto"
              style={{
                ...abs({ top: CARD.top, left: CARD.left, width: CARD.width, height: CARD.height }),
                boxSizing: 'border-box',
                background: COLORS.creme,
                border: `${CARD.border}px solid ${COLORS.preto}`,
                borderRadius: 20,
                boxShadow: STAMP_SHADOW,
                padding: CARD.pad,
                overflow: 'hidden',
                opacity: interpolate(cardIn, [0, 0.4], [0, 1], clamp),
                transform: `translateY(${interpolate(cardIn, [0, 1], [180, 0])}px)`,
              }}
            >
              <div
                data-zoom={zoom.toFixed(4)}
                style={{ width: '100%', height: '100%', transform: `translate(${driftX}px, ${driftY}px) scale(${zoom})` }}
              >
                <Image src={input.imageSrc} style={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }} />
              </div>
            </div>
          )}

          <div
            data-layer="titulo"
            style={{
              ...abs({ top: LAYOUT.titleTop, left: SAFE, width: 480 }),
              fontFamily: FONT.condensed,
              fontWeight: 800,
              fontSize: 28 * TYPE_SCALE,
              lineHeight: 1.05,
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              opacity: titleIn,
              transform: `translateX(${interpolate(titleIn, [0, 1], [-40, 0])}px)`,
            }}
          >
            {input.title}
          </div>

          {input.benefits.length > 0 && (
            <div
              data-layer="beneficios"
              style={{
                ...abs({ top: LAYOUT.benefitsTop, left: SAFE, right: SAFE + 24, height: LAYOUT.benefitsHeight }),
                display: 'flex',
                flexWrap: 'nowrap',
                overflow: 'hidden',
                gap: 12,
              }}
            >
              {input.benefits.map((b, i) => {
                const k = interpolate(frame, [t.seloIn + 20 + i * 10, t.seloIn + 30 + i * 10], [0, 1], clamp);
                return (
                  <span
                    key={b}
                    style={{
                      fontFamily: FONT.condensed,
                      fontWeight: 700,
                      fontSize: 28,
                      lineHeight: 1.2,
                      whiteSpace: 'nowrap',
                      textTransform: 'uppercase',
                      padding: '4px 14px',
                      background: COLORS.creme,
                      border: `3px solid ${COLORS.preto}`,
                      borderRadius: 8,
                      opacity: k,
                      transform: `scale(${interpolate(k, [0, 1], [0.6, 1])})`,
                    }}
                  >
                    {b}
                  </span>
                );
              })}
            </div>
          )}

          {frame >= t.seloIn && (
            <>
              <div
                data-layer="selo"
                style={{
                  ...abs({ top: 1085, right: SAFE + 24 }),
                  zIndex: 10,
                  minWidth: 400,
                  display: 'flex',
                  flexDirection: 'column',
                  background: COLORS.creme,
                  border: `6px solid ${COLORS.preto}`,
                  boxShadow: STAMP_SHADOW,
                  transformOrigin: 'center',
                  transform: `rotate(-3deg) scale(${interpolate(seloIn, [0, 1], [1.8, 1])})`,
                  opacity: interpolate(seloIn, [0, 0.25], [0, 1], clamp),
                }}
              >
                {de && (
                  <div
                    data-layer="selo-de"
                    style={{
                      fontFamily: FONT.condensed,
                      fontWeight: 600,
                      fontSize: 22 * TYPE_SCALE,
                      lineHeight: 1.2,
                      color: COLORS.inkMuted,
                      padding: '12px 28px 6px',
                      textTransform: 'uppercase',
                    }}
                  >
                    DE <s style={{ textDecorationThickness: 4 }}>{formatCents(input.originalPriceCents!)}</s>
                  </div>
                )}
                <div
                  data-layer="selo-por"
                  style={{
                    background: COLORS.laranja,
                    color: COLORS.preto,
                    padding: '12px 28px 18px',
                    borderTop: de ? `6px solid ${COLORS.preto}` : undefined,
                  }}
                >
                  <small style={{ display: 'block', fontFamily: FONT.condensed, fontWeight: 800, fontSize: 30, letterSpacing: '0.06em' }}>
                    POR
                  </small>
                  <strong style={{ display: 'block', fontFamily: FONT.display, fontWeight: 400, fontSize: 64 * TYPE_SCALE, lineHeight: 0.9 }}>
                    {formatCents(input.priceCents)}
                  </strong>
                </div>
                {off !== null && (
                  <span
                    data-layer="desconto"
                    style={{
                      ...abs({ top: -34, left: -26 }),
                      fontFamily: FONT.condensed,
                      fontWeight: 800,
                      fontSize: 36,
                      padding: '4px 14px',
                      background: COLORS.laranja,
                      border: `4px solid ${COLORS.preto}`,
                      borderRadius: 8,
                      transform: 'rotate(4deg)',
                    }}
                  >
                    -{off}%
                  </span>
                )}
              </div>
              <div
                data-layer="conferido"
                style={{
                  ...abs({ top: 1360, right: SAFE + 24, width: 480 }),
                  textAlign: 'right',
                  fontFamily: FONT.sans,
                  fontWeight: 600,
                  fontSize: 26,
                  lineHeight: 1.35,
                  color: COLORS.inkMuted,
                  opacity: interpolate(frame, [t.seloIn + 8, t.seloIn + 18], [0, 1], clamp),
                }}
              >
                {conferido}
              </div>
            </>
          )}

          {phrase && (
            <div
              data-layer="legenda"
              style={{
                ...abs({ left: SAFE, right: SAFE + 24, bottom: HEIGHT_PX - LAYOUT.captionBottom }),
                display: 'flex',
                justifyContent: 'center',
              }}
            >
              <span
                style={{
                  fontFamily: FONT.condensed,
                  fontWeight: 800,
                  fontSize: LAYOUT.captionFont,
                  lineHeight: LAYOUT.captionLineHeight,
                  display: '-webkit-box',
                  WebkitLineClamp: LAYOUT.captionMaxLines,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  textAlign: 'center',
                  background: COLORS.preto,
                  color: COLORS.creme,
                  padding: `${LAYOUT.captionPadY}px 22px`,
                  borderRadius: 8,
                  opacity: interpolate(frame, [phrase.from, phrase.from + 4], [0, 1], clamp),
                  transform: `translateY(${interpolate(frame, [phrase.from, phrase.from + 6], [16, 0], clamp)}px)`,
                }}
              >
                {'words' in phrase
                  ? phrase.words.map((w, i) => {
                      const now = frame >= w.from && frame < w.to;
                      return (
                        <Fragment key={i}>
                          {i > 0 ? ' ' : ''}
                          <span data-word={now ? 'atual' : undefined} style={{ color: now ? COLORS.amarelo : undefined }}>
                            {w.text}
                          </span>
                        </Fragment>
                      );
                    })
                  : phrase.text}
              </span>
            </div>
          )}
        </>
      )}

      {inFecho && (
        <div
          data-layer="fecho"
          style={{
            ...abs({ inset: 0 }),
            background: COLORS.amarelo,
            transform: `translateY(${interpolate(fechoIn, [0, 1], [HEIGHT_PX, 0])}px)`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            justifyContent: 'center',
            padding: `0 ${SAFE + 24}px ${BOTTOM_RESERVED}px ${SAFE}px`,
            boxSizing: 'border-box',
            gap: 28,
          }}
        >
          <Listras frame={frame} />
          <Quati size={260} />
          <div style={{ fontFamily: FONT.display, textTransform: 'uppercase', lineHeight: 0.92 }}>
            <span style={{ display: 'block', fontSize: 120 * TYPE_SCALE, marginBottom: 80 }}>FUÇÔ?</span>
            <span style={{ display: 'block', fontSize: 72 * TYPE_SCALE }}>LINK NA BIO.</span>
          </div>
          <div style={{ fontFamily: FONT.condensed, fontWeight: 800, fontSize: 52, textTransform: 'uppercase' }}>
            procura o nº {input.vitrineNumber} na vitrine
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
            <strong
              style={{
                fontFamily: FONT.display,
                fontWeight: 400,
                fontSize: 96,
                background: COLORS.laranja,
                border: `6px solid ${COLORS.preto}`,
                padding: '4px 20px',
                boxShadow: STAMP_SHADOW,
              }}
            >
              {formatCents(input.priceCents)}
            </strong>
          </div>
          <div style={{ fontFamily: FONT.sans, fontWeight: 600, fontSize: 28, color: COLORS.inkMuted }}>{conferido}</div>
        </div>
      )}

      <Etiquetas />
    </div>
  );
}
