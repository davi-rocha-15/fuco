// StoryOferta (P15b): quadro puro (props, quadro) → dá para conferir cada quadro sem Chrome.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { parseStoryProps, STORY_DURATION_FRAMES, STORY_SAFE, storyTimeline } from '../src/storySchema.js';
import { STORY_LAYOUT, StoryFrame } from '../src/StoryFrame.js';
import { FPS, HEIGHT } from '../src/timeline.js';

function props(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Mini processador de alimentos 3 em 1 elétrico',
    imageSrc: 'http://127.0.0.1:4100/t0k3n/img.jpg',
    priceCents: 7990,
    originalPriceCents: 12990,
    vitrineNumber: 12,
    ...over,
  };
}

const html = (raw: Record<string, unknown>, frame: number) => renderToStaticMarkup(<StoryFrame input={parseStoryProps(raw)} frame={frame} />);
const layers = (m: string) => [...m.matchAll(/data-layer="([a-z-]+)"/g)].map((x) => x[1]!);

describe('StoryOferta', () => {
  test('dura entre 6 e 8 s', () => {
    expect(STORY_DURATION_FRAMES / FPS).toBeGreaterThanOrEqual(6);
    expect(STORY_DURATION_FRAMES / FPS).toBeLessThanOrEqual(8);
  });

  test('#publi e "Feito com IA" em TODOS os quadros, visíveis, por cima e abaixo da zona da barra do Instagram', () => {
    for (let f = 0; f < STORY_DURATION_FRAMES; f++) {
      const m = html(props(), f);
      expect(m, `quadro ${f}`).toContain('#PUBLI');
      expect(m, `quadro ${f}`).toContain('FEITO COM IA');
      const tags = /<div[^>]*data-layer="etiquetas"[^>]*>/.exec(m)![0];
      expect(tags, `quadro ${f}`).not.toMatch(/opacity:\s*0[;"]/);
      expect(tags, `quadro ${f}`).toMatch(/z-index:\s*100/);
      expect(tags, `quadro ${f}`).toContain(`top:${STORY_SAFE.top}px`);
    }
  });

  test('DE ausente em todos os quadros quando não existe (null) ou não é maior que o POR', () => {
    for (const originalPriceCents of [null, 7990, 5000]) {
      for (let f = 0; f < STORY_DURATION_FRAMES; f += 3) {
        const m = html(props({ originalPriceCents }), f);
        expect(layers(m), `DE=${originalPriceCents} quadro ${f}`).not.toContain('selo-de');
        expect(m).not.toContain('DE R$');
        expect(m).not.toMatch(/-\d+%/);
      }
    }
  });

  test('DE riscado e desconto quando DE > POR; POR formatado', () => {
    const m = html(props(), storyTimeline.seloIn + 15);
    expect(layers(m)).toContain('selo-de');
    expect(m).toMatch(/<s[^>]*>R\$ 129,90<\/s>/);
    expect(m).toContain('R$ 79,90');
    expect(m).toContain('-38%');
  });

  test('sem data nem hora em nenhum quadro', () => {
    for (let f = 0; f < STORY_DURATION_FRAMES; f += 2) {
      const m = html(props(), f);
      expect(m, `quadro ${f}`).not.toMatch(/\b\d{2}\/\d{2}\b/);
      expect(m, `quadro ${f}`).not.toMatch(/\b\d{2}:\d{2}\b/);
      expect(m, `quadro ${f}`).not.toContain('Conferido');
    }
  });

  test('foto inteira (contain), nome e fecho "Fuçô? Link na bio." com o número da vitrine', () => {
    const meio = html(props(), storyTimeline.seloIn + 10);
    expect(meio).toMatch(/object-fit:\s*contain/);
    expect(layers(meio)).toEqual(expect.arrayContaining(['foto', 'nome', 'selo']));
    expect(meio).toContain('Mini processador de alimentos');
    const fim = html(props(), STORY_DURATION_FRAMES - 1);
    expect(layers(fim)).toContain('fecho');
    expect(fim).toContain('FUÇÔ?');
    expect(fim).toContain('LINK NA BIO.');
    expect(fim).toContain('nº 12');
    expect(fim).toContain('R$ 79,90');
  });

  test('blocos dentro das zonas seguras do story (barra de cima e campo de resposta embaixo)', () => {
    for (const b of Object.values(STORY_LAYOUT)) {
      expect(b.top).toBeGreaterThanOrEqual(STORY_SAFE.top);
      expect(b.top + b.height).toBeLessThanOrEqual(HEIGHT - STORY_SAFE.bottom);
    }
  });

  test('props: só arquivo local, preço em centavos', () => {
    expect(() => parseStoryProps(props({ imageSrc: 'https://cf.shopee.com.br/x.jpg' }))).toThrow();
    expect(() => parseStoryProps(props({ priceCents: 79.9 }))).toThrow();
  });
});
