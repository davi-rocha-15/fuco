// Legenda na tela (Task P10b): o TTS dá o tempo das palavras FALADAS ("dez reais e noventa e nove
// centavos"); a tela mostra o texto ESCRITO ("R$ 10,99"). Aqui cada palavra escrita ganha o tempo das
// faladas que saem dela.
//
// Como: normaliza prefixos do texto escrito (1 palavra, 2, 3...) com a MESMA função que gerou a fala.
// A palavra k fica com as faladas entre o prefixo k-1 e o prefixo k. Se a palavra nova muda a fala de
// antes (ex.: "R$" sozinho fica "R$", com "10,99" vira "dez reais..."; "2" vira "dois" e, com
// "garrafas", "duas"), as palavras escritas se juntam num grupo só ("R$ 10,99", "2 garrafas").
// Se no fim a contagem não bater com a do TTS, devolve null e a legenda fica com o texto falado.
import type { WordTiming } from './client.js';

const HAS_WORD = /[\p{L}\p{N}]/u;
const words = (s: string) => s.split(/\s+/).filter((w) => HAS_WORD.test(w));
const key = (w: string) => w.toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]/gu, '');

interface Group {
  tokens: string[];
  start: number;
  end: number;
}

export function displayWordTimings(displayText: string, spoken: WordTiming[], speak: (text: string) => string): WordTiming[] | null {
  const tokens = displayText.split(/\s+/).filter(Boolean);
  if (!tokens.length || !spoken.length) return null;

  const groups: Group[] = [];
  let prev: string[] = [];
  let pending: string[] = []; // pedaço sem letra nem número (emoji, travessão): vai junto da próxima
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k]!;
    if (!HAS_WORD.test(tok)) {
      pending.push(tok);
      continue;
    }
    const cur = words(speak(tokens.slice(0, k + 1).join(' '))).map(key);
    // Desfaz grupos até o que já foi dito continuar igual no começo da fala nova.
    const merged = [...pending, tok];
    pending = [];
    let start = groups.length ? groups.at(-1)!.end : 0;
    while (groups.length) {
      const g = groups.at(-1)!;
      const same = cur.length >= g.end && prev.slice(0, g.end).every((w, i) => w === cur[i]);
      if (same) break;
      groups.pop();
      merged.unshift(...g.tokens);
      start = g.start;
    }
    if (!groups.length) start = 0;
    if (cur.length <= start) {
      // A palavra não virou fala nenhuma: gruda na anterior.
      if (groups.length) groups.at(-1)!.tokens.push(...merged);
      else pending = merged;
    } else {
      groups.push({ tokens: merged, start, end: cur.length });
    }
    prev = cur;
  }
  if (pending.length && groups.length) groups.at(-1)!.tokens.push(...pending);

  if (!groups.length || groups.at(-1)!.end !== spoken.length) return null;
  return groups.map((g) => ({ text: g.tokens.join(' '), startMs: spoken[g.start]!.startMs, endMs: spoken[g.end - 1]!.endMs }));
}
