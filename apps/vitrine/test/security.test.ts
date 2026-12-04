import { describe, expect, it } from 'vitest';
import { isAffiliateUrl, safeImage, securityHeaders, csp, IMAGE_HOSTS } from '../src/security.ts';

describe('isAffiliateUrl (só link validado vai para o botão)', () => {
  it.each([
    'https://s.shopee.com.br/EXEMPLO01',
    'https://meli.la/EXEMPLO',
    'https://www.mercadolivre.com.br/social/fuco?matt_tool=123&matt_word=fuco',
    'https://produto.mercadolivre.com.br/MLB-123456789-x-_JM?matt_tool=9',
  ])('aceita %s', (u) => expect(isAffiliateUrl(u, u.includes('meli') || u.includes('mercadolivre') ? 'ml' : 'shopee')).toBe(true));

  it.each([
    ['http://s.shopee.com.br/ABC123', 'shopee'],
    ['https://s.shopee.com.br/ABC/123', 'shopee'],
    ['https://s.shopee.com.br.evil.com/ABC', 'shopee'],
    ['https://evil.com/ABC', 'shopee'],
    ['https://meli.la/ABC', 'shopee'],
    ['https://user:pw@s.shopee.com.br/ABC', 'shopee'],
    ['javascript:alert(1)', 'shopee'],
    ['//s.shopee.com.br/ABC', 'shopee'],
    ['', 'shopee'],
    ['https://meli.la/ABC?x=1', 'ml'],
    ['https://www.mercadolivre.com.br/p/MLB123456', 'ml'],
    ['https://www.mercadolivre.com.br/p/MLB123456?matt_word=x', 'ml'],
    ['https://www.mercadolivre.com.br.evil.com/x?matt_tool=1', 'ml'],
    ['https://www.mercadolivre.com.br/x?matt_tool=1', 'shopee'],
  ] as const)('recusa %s', (u, p) => expect(isAffiliateUrl(u, p)).toBe(false));
});

describe('safeImage', () => {
  it('aceita só https em host permitido', () => {
    expect(safeImage('https://cf.shopee.com.br/file/abc')).toBe('https://cf.shopee.com.br/file/abc');
    expect(safeImage('http://cf.shopee.com.br/file/abc')).toBeNull();
    expect(safeImage('https://evil.com/x.jpg')).toBeNull();
    expect(safeImage('https://cf.shopee.com.br.evil.com/x')).toBeNull();
    expect(safeImage('javascript:alert(1)')).toBeNull();
    expect(safeImage(null)).toBeNull();
  });
  it('lista de hosts vem da config e inclui a Shopee', () => {
    expect(IMAGE_HOSTS).toContain('cf.shopee.com.br');
  });
});

describe('headers', () => {
  const h = securityHeaders();
  it('CSP estrita', () => {
    const c = csp();
    expect(c).toContain("default-src 'self'");
    expect(c).toContain("img-src 'self' https://cf.shopee.com.br");
    expect(c).toContain("script-src 'none'");
    expect(c).toContain("frame-ancestors 'none'");
    expect(c).not.toContain('unsafe');
    expect(h['Content-Security-Policy']).toBe(c);
  });
  it('demais headers', () => {
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Permissions-Policy']).toContain('camera=()');
    expect(h['Permissions-Policy']).toContain('geolocation=()');
  });
});
