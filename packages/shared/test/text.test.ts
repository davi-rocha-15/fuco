import { expect, test } from 'vitest';
import { normalizeTitle } from '../src/text.js';

test('normaliza título (caso do plano)', () =>
  expect(normalizeTitle('  Fone  Bluetooth SEM FIO – Ótimo! ')).toBe('fone bluetooth sem fio otimo'));

test('Review Focus 3: mesmo produto com acento, caixa e espaços diferentes dá a mesma chave', () => {
  const variantes = [
    'Fone Bluetooth Sem Fio Ótimo',
    'fone bluetooth sem fio otimo',
    'FONE   BLUETOOTH\tSEM\nFIO ÓTIMO',
    ' Fone Bluetooth, Sem-Fio: Ótimo!! ',
  ];
  const chaves = new Set(variantes.map(normalizeTitle));
  expect(chaves.size).toBe(1);
});

test.each([
  ['Câmera de Segurança Wi-Fi', 'camera de seguranca wi fi'],
  ['Caneca 350ml (Kit c/ 2)', 'caneca 350ml kit c 2'],
  ['Pão de Açúcar ÇÃÕ', 'pao de acucar cao'],
  ['Tênis “Original” — 42/43', 'tenis original 42 43'],
  ['', ''],
  ['  !!!  ', ''],
])('%j → %j', (s, e) => expect(normalizeTitle(s)).toBe(e));

test('produtos diferentes continuam diferentes', () =>
  expect(normalizeTitle('Fone Bluetooth')).not.toBe(normalizeTitle('Fone com fio')));
