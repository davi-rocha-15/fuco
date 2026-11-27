import { describe, expect, it } from 'vitest';
import { esc, html, raw } from '../src/html.ts';

describe('html``', () => {
  it('escapa tudo que vem de interpolação', () => {
    expect(html`<p>${'<script>alert("x")</script>'}</p>`.s).toBe('<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>');
    expect(esc(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;');
  });
  it('não escapa duas vezes o que é raw e junta listas', () => {
    expect(html`<ul>${['a', 'b'].map((x) => html`<li>${x}</li>`)}</ul>`.s).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(html`${raw('<b>ok</b>')}`.s).toBe('<b>ok</b>');
  });
  it('null, undefined e false viram vazio; número vira texto', () => {
    expect(html`[${null}${undefined}${false}${3}]`.s).toBe('[3]');
  });
});
