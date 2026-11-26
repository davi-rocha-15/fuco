// Tokens de docs/marca/tokens.json usados no vídeo (tema claro, sempre). Um teste confere que batem.
export const COLORS = {
  amarelo: '#FFD400',
  amareloClaro: '#FFE97A',
  laranja: '#FF6A00',
  preto: '#111111',
  creme: '#FFF8E1',
  inkMuted: '#4A4A4A',
} as const;

/** Famílias locais (public/fonts, carregadas por @remotion/fonts). Nada de Google Fonts no render. */
export const FONT = {
  display: 'Anton, Impact, "Arial Narrow", sans-serif',
  condensed: '"Barlow Condensed", "Arial Narrow", sans-serif',
  sans: 'Barlow, system-ui, sans-serif',
} as const;

/**
 * Os tamanhos de tipo do tokens.json são de tela de celular (px CSS). No quadro de 1080 px de largura
 * eles ficam ×2 (proporção mantida). Margem segura e reserva de baixo são em px de 1080 (MARCA.md).
 */
export const TYPE_SCALE = 2;
export const SAFE = 48; // space-12
export const BOTTOM_RESERVED = 320;
export const STAMP_SHADOW = `8px 8px 0 ${COLORS.preto}`; // carimbo ×2, sombra dura (sem blur)
