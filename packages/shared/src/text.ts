/** Chave de comparação de títulos: minúsculas, sem acento, sem pontuação, espaços colapsados. */
export function normalizeTitle(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}
