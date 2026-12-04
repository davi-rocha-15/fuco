// Fontes da marca servidas da pasta public (OFL, baixadas uma vez do repositório google/fonts).
// O loadFont segura o render até a fonte carregar e falha o render se ela faltar (doc do @remotion/fonts).
import { loadFont } from '@remotion/fonts';
import { staticFile } from 'remotion';

export const FONT_FILES = [
  { family: 'Anton', file: 'Anton-Regular.ttf', weight: '400' },
  { family: 'Barlow Condensed', file: 'BarlowCondensed-SemiBold.ttf', weight: '600' },
  { family: 'Barlow Condensed', file: 'BarlowCondensed-Bold.ttf', weight: '700' },
  { family: 'Barlow Condensed', file: 'BarlowCondensed-ExtraBold.ttf', weight: '800' },
  { family: 'Barlow', file: 'Barlow-Regular.ttf', weight: '400' },
  { family: 'Barlow', file: 'Barlow-SemiBold.ttf', weight: '600' },
] as const;

export function loadBrandFonts(): Promise<unknown> {
  return Promise.all(FONT_FILES.map((f) => loadFont({ family: f.family, url: staticFile(`fonts/${f.file}`), weight: f.weight })));
}
