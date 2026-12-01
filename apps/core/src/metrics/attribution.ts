// P20: atribuição por publicação pelo subId do link de afiliado da Shopee.
// Chamada real (2026-12-01): generateShortLink aceita `subIds` e o longLink volta com
// utm_content = os subIds unidos por "-" em 5 posições (ex.: "wa-p0f3…---"). Logo, subId sem "-".
// A doc oficial (affiliate.shopee.com.br/open_api) só carrega em JS; a central de ajuda da Shopee fala em até 5 Sub IDs.
// Tamanho máximo e caracteres aceitos: não documentados. Usamos só [A-Za-z0-9], até 50 (o nosso tem 33).

/** subId dos links da vitrine (o link do listing). */
export const SUBID_VITRINE = 'vitrine';
export const SUBID_RE = /^[A-Za-z0-9]{1,50}$/;
export const MAX_SUBIDS = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** id da publicação (uuid) → "p" + 32 hex. */
export function subIdDaPublicacao(publicationId: string): string {
  if (!UUID.test(publicationId)) throw new RangeError('id de publicação inválido');
  return `p${publicationId.replace(/-/g, '')}`;
}

/** utm_content do relatório → id da publicação (ou null). */
export function publicacaoDoUtm(utm: string | null | undefined): string | null {
  for (const s of (utm ?? '').split('-')) {
    const m = /^p([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(s);
    if (m) return m.slice(1).join('-');
  }
  return null;
}

export function subIdsValidos(subIds: readonly string[]): boolean {
  return subIds.length >= 1 && subIds.length <= MAX_SUBIDS && subIds.every((s) => SUBID_RE.test(s));
}
