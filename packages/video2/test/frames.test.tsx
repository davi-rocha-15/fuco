// Props → quadros: o Video2Frame é puro (recebe o quadro), então dá para conferir cada quadro sem Chrome.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { parseVideo2Props } from '../src/schema.js';
import { timelineOf } from '../src/timeline.js';
import { LAYOUT, Video2Frame } from '../src/Video2Frame.js';
import { baseProps } from './fixtures.js';

function html(raw: Record<string, unknown>, frame: number): string {
  return renderToStaticMarkup(<Video2Frame input={parseVideo2Props(raw)} frame={frame} />);
}

/** Camadas visíveis (data-layer) no quadro, sem as que estão com opacidade 0. */
function layers(markup: string): string[] {
  return [...markup.matchAll(/data-layer="([a-z-]+)"/g)].map((m) => m[1]!);
}

describe('Video2Frame', () => {
  test('#publi e "Feito com IA" estão em TODOS os quadros, visíveis e por cima', () => {
    const raw = baseProps();
    const { total } = timelineOf(parseVideo2Props(raw));
    for (let f = 0; f < total; f++) {
      const m = html(raw, f);
      expect(m, `quadro ${f}`).toContain('data-layer="etiquetas"');
      expect(m, `quadro ${f}`).toContain('#PUBLI');
      expect(m, `quadro ${f}`).toContain('FEITO COM IA');
      // a camada das etiquetas nunca some nem fica transparente
      const tags = /<div[^>]*data-layer="etiquetas"[^>]*>/.exec(m)![0];
      expect(tags, `quadro ${f}`).not.toMatch(/opacity:\s*0[;"]/);
      expect(tags, `quadro ${f}`).toMatch(/z-index:\s*100/);
    }
  });

  test('DE ausente quando DE ≤ POR (em nenhum quadro)', () => {
    for (const originalPriceCents of [7990, 5000, null]) {
      const raw = baseProps({ originalPriceCents });
      const { total } = timelineOf(parseVideo2Props(raw));
      for (let f = 0; f < total; f += 5) {
        const m = html(raw, f);
        expect(layers(m), `DE=${originalPriceCents} quadro ${f}`).not.toContain('selo-de');
        expect(m).not.toContain('DE R$');
      }
    }
  });

  test('DE presente e riscado quando DE > POR; POR em centavos formatados', () => {
    const raw = baseProps();
    const t = timelineOf(parseVideo2Props(raw));
    const m = html(raw, t.seloIn + 20);
    expect(layers(m)).toContain('selo-de');
    expect(m).toMatch(/<s[^>]*>R\$ 129,90<\/s>/);
    expect(m).toContain('R$ 79,90');
    expect(m).toContain('-38%');
  });

  test('o selo carimba no quadro do selo e mostra o preço', () => {
    const raw = baseProps();
    const t = timelineOf(parseVideo2Props(raw));
    expect(layers(html(raw, t.seloIn - 1))).not.toContain('selo');
    const m = html(raw, t.seloIn + 15);
    expect(layers(m)).toContain('selo');
    expect(m).toContain('R$ 79,90');
  });

  test('P14: nenhum quadro mostra data ou hora (a data vai no texto da publicação)', () => {
    const raw = baseProps();
    const { total } = timelineOf(parseVideo2Props(raw));
    for (let f = 0; f < total; f += 3) {
      const m = html(raw, f);
      expect(m, `quadro ${f}`).not.toContain('Conferido');
      expect(m, `quadro ${f}`).not.toContain('data-layer="conferido"');
      expect(m, `quadro ${f}`).not.toMatch(/\b\d{2}\/\d{2}\b/);
      expect(m, `quadro ${f}`).not.toMatch(/\b\d{2}:\d{2}\b/);
    }
  });

  test('quadros-chave: gancho no início, foto inteira (contain), fecho no final', () => {
    const raw = baseProps();
    const t = timelineOf(parseVideo2Props(raw));
    const first = html(raw, 0);
    expect(layers(first)).toContain('gancho');
    expect(first).toContain('ACHADINHO DO DIA');
    expect(layers(first)).not.toContain('fecho');

    const mid = html(raw, t.hookSettle + 10);
    expect(layers(mid)).toContain('foto');
    expect(mid).toMatch(/object-fit:\s*contain/);
    expect(mid).toContain('src="http://127.0.0.1:4100/t0k3n/img.jpg"');
    expect(mid).toContain('Mini processador de alimentos 3 em 1 elétrico');

    const end = html(raw, t.total - 1);
    expect(layers(end)).toContain('fecho');
    expect(end).toContain('FUÇÔ?');
    expect(end).toContain('LINK NA BIO.');
    expect(end).toContain('nº 12');
    expect(end).toContain('R$ 79,90');
    expect(end).not.toContain('Conferido');
  });

  test('a foto nunca é cortada: o zoom cabe na folga do cartão', () => {
    const raw = baseProps();
    const { total } = timelineOf(parseVideo2Props(raw));
    for (let f = 0; f < total; f += 3) {
      const m = html(raw, f);
      const s = /data-zoom="([0-9.]+)"/.exec(m);
      if (s) expect(Number(s[1]), `quadro ${f}`).toBeLessThanOrEqual(1.08);
    }
  });

  test('benefícios (até 3) aparecem depois do selo', () => {
    const raw = baseProps({ benefits: ['Pica em 5 s', '3 lâminas', 'USB'] });
    const t = timelineOf(parseVideo2Props(raw));
    const m = html(raw, t.seloIn + 60);
    expect(m).toContain('Pica em 5 s');
    expect(m).toContain('USB');
  });

  test('a legenda do roteiro troca de frase com o tempo e some no fecho', () => {
    const raw = baseProps();
    const t = timelineOf(parseVideo2Props(raw));
    expect(html(raw, t.audioFrom + 5)).toContain('Fucei e achei.');
    expect(html(raw, t.fechoIn - 5)).not.toContain('Fucei e achei.');
    expect(layers(html(raw, t.total - 1))).not.toContain('legenda');
  });

  test('com tempo por palavra: destaca a palavra que está sendo falada (P10)', () => {
    const words = [
      { text: 'Fucei', startMs: 0, endMs: 400 },
      { text: 'e', startMs: 450, endMs: 500 },
      { text: 'achei.', startMs: 550, endMs: 1000 },
    ];
    const raw = baseProps({ words });
    const t = timelineOf(parseVideo2Props(raw));
    const at = (ms: number) => html(raw, t.audioFrom + Math.round((ms * 30) / 1000));
    const current = (m: string) => [...m.matchAll(/data-word="atual"[^>]*>([^<]+)</g)].map((x) => x[1]);
    expect(current(at(100))).toEqual(['Fucei']);
    expect(current(at(600))).toEqual(['achei.']);
    // A frase inteira fica na tela; só uma palavra destacada.
    expect(at(600)).toContain('Fucei');
    // Sem words: legenda antiga (frase inteira, sem destaque).
    expect(current(html(baseProps(), t.audioFrom + 5))).toEqual([]);
  });

  test('nenhuma URL externa (Google Fonts etc.) no quadro', () => {
    const raw = baseProps();
    const m = html(raw, 100);
    expect(m).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
  });
});

describe('layout', () => {
  test('a legenda (até 2 linhas) não cobre os benefícios e fica fora dos 320 px de baixo', () => {
    const captionTop = LAYOUT.captionBottom - (LAYOUT.captionMaxLines * LAYOUT.captionFont * LAYOUT.captionLineHeight + 2 * LAYOUT.captionPadY);
    expect(captionTop).toBeGreaterThan(LAYOUT.benefitsTop + LAYOUT.benefitsHeight);
    expect(LAYOUT.captionBottom).toBeLessThanOrEqual(1920 - 320);
  });
});
