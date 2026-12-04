import { expect, test } from 'vitest';
import { modeloAnimado, parseSidecarAnimado, validarVideoAnimado } from '../src/animado.js';

const A = '3a415155-f261-4cc1-bde6-8c79d26b8e2f';
const B = '509db0b9-8b99-4e81-8df6-0f286d716cc5';

test('lê o .txt ao lado do vídeo: modelo, ids (vários) e legenda sugerida', () => {
  const txt = `Modelo: quati-fucou\nIDs: ${A}, ${B}\n\nO quati fuçou: 3 achadinhos\n\n1. Borrifador\n2. Hamburgueira\n\nFuçô? Link na bio.\n\n#publi #achadinhos\n\nFeito com IA.\n`;
  expect(parseSidecarAnimado(txt)).toEqual({
    modelo: 'A',
    productIds: [A, B],
    legenda: 'O quati fuçou: 3 achadinhos\n\n1. Borrifador\n2. Hamburgueira\n\nFuçô? Link na bio.\n\n#publi #achadinhos\n\nFeito com IA.',
  });
});

test('modelo por nome ou letra', () => {
  expect(modeloAnimado('quati-fucou')).toBe('A');
  expect(modeloAnimado('problema-solucao')).toBe('B');
  expect(modeloAnimado('achado-do-dia')).toBe('C');
  expect(modeloAnimado('achados-da-semana')).toBe('D');
  expect(modeloAnimado('d')).toBe('D');
  expect(modeloAnimado('outro')).toBeNull();
});

test('sidecar inválido: sem modelo, id ruim, id repetido, sem legenda', () => {
  expect(() => parseSidecarAnimado(`IDs: ${A}\n\nx`)).toThrow(/modelo/);
  expect(() => parseSidecarAnimado(`Modelo: Z\nIDs: ${A}\n\nx`)).toThrow(/modelo/);
  expect(() => parseSidecarAnimado(`Modelo: A\nIDs: abc\n\nx`)).toThrow(/id/);
  expect(() => parseSidecarAnimado(`Modelo: A\nIDs: ${A}, ${A}\n\nx`)).toThrow(/repetido/);
  expect(() => parseSidecarAnimado(`Modelo: A\nIDs: ${A}\n\n`)).toThrow(/legenda/);
});

const ok = { width: 1080, height: 1920, durationMs: 16_000, videoCodec: 'h264', audioCodec: 'aac' };

test('vídeo bom: 9:16, ≤ 60 s, H.264 + AAC', () => {
  expect(validarVideoAnimado(ok)).toEqual([]);
  expect(validarVideoAnimado({ ...ok, width: 720, height: 1280, durationMs: 60_000 })).toEqual([]);
});

test('vídeo ruim: cada regra diz o motivo', () => {
  expect(validarVideoAnimado({ ...ok, width: 1920, height: 1080 })).toEqual(['nao_9x16']);
  expect(validarVideoAnimado({ ...ok, durationMs: 60_001 })).toEqual(['mais_de_60s']);
  expect(validarVideoAnimado({ ...ok, videoCodec: 'hevc' })).toEqual(['video_nao_h264']);
  expect(validarVideoAnimado({ ...ok, audioCodec: null })).toEqual(['audio_nao_aac']);
  expect(validarVideoAnimado({ ...ok, durationMs: 0 })).toEqual(['sem_duracao']);
});

test('P27d: modelos novos do ~/fuco-videos (E–J) pelo nome', () => {
  expect(['top-3', 'adivinha-o-preco', 'pov', 'sem-vs-com', 'loop', 'cinco-em-15s'].map(modeloAnimado)).toEqual(['E', 'F', 'G', 'H', 'I', 'J']);
  expect(modeloAnimado('nao-existe')).toBeNull();
});
