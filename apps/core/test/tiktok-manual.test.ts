// P24: TikTok assistido. O bot manda ao Telegram o MP4 do Reel e a legenda pronta, com os botões Postei / Pular.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { PublishPayload } from '../src/agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from '../src/channels/erros.js';
import { createTiktokManualPublisher, hashtagsDe, loadTiktokManualConfig, textoTiktok } from '../src/channels/tiktok-manual.js';

const CFG = loadTiktokManualConfig();
const CONF = new Date('2026-12-03T15:25:00Z'); // 12:25 em America/Bahia
const PUB = '11111111-2222-4333-8444-555555555555';
const ROOT = mkdtempSync(join(tmpdir(), 'fuco-tk-'));
mkdirSync(join(ROOT, 'p'), { recursive: true });
writeFileSync(join(ROOT, 'p', 'v2.mp4'), Buffer.from([0, 0, 0, 0x18]));

const tags = (s: string) => (s.match(/#[\p{L}\d_]+/gu) ?? []).filter((t) => t !== '#publi');

describe('textoTiktok', () => {
  const t = textoTiktok({ produto: 'Garrafa térmica inox 500 ml https://shopee.com.br/x', porCents: 3990, deCents: 5990, conferidoEm: CONF, hashtags: hashtagsDe(CFG, 'casa') });

  test('nome, preço, conferido com a hora, Link na bio, #publi e Feito com IA', () => {
    expect(t).toContain('Garrafa');
    expect(t).toContain('De R$ 59,90 por R$ 39,90');
    expect(t).toContain('Conferido hoje às 12:25. Preço pode mudar.');
    expect(t).toContain('Link na bio');
    expect(t).toMatch(/#publi\b/);
    expect(t).toContain('Feito com IA');
    expect(t).not.toContain('http');
  });

  test('3 a 5 hashtags além do #publi, a da categoria primeiro, sem repetir', () => {
    const h = tags(t);
    expect(h.length).toBeGreaterThanOrEqual(3);
    expect(h.length).toBeLessThanOrEqual(5);
    expect(h[0]).toBe('#casa');
    expect(new Set(h).size).toBe(h.length);
  });

  test('categoria desconhecida usa as padrão (3 a 5)', () => {
    const h = hashtagsDe(CFG, 'nao-existe');
    expect(h.length).toBeGreaterThanOrEqual(3);
    expect(h.length).toBeLessThanOrEqual(5);
  });
});

function payload(o: Partial<PublishPayload> = {}): PublishPayload {
  return {
    canal: 'tiktok_manual', rede: 'tiktok', scheduleItemId: 'i1', productId: 'p1', vitrine: 7, produto: 'Garrafa',
    texto: textoTiktok({ produto: 'Garrafa térmica', porCents: 3990, deCents: null, conferidoEm: CONF, hashtags: hashtagsDe(CFG, 'casa') }),
    midia: { tipo: 'video', caminho: 'p/v2.mp4', duracaoMs: 30_000 }, link: 'https://s.shopee.com.br/x', precoCents: 3990, deCents: null,
    conferidoEm: CONF.toISOString(), publicationId: PUB, ...o,
  };
}

function tg() {
  const out = { videos: [] as { path: string; caption: string }[], msgs: [] as { text: string; buttons?: { text: string; data: string }[][] }[] };
  return {
    out,
    notifyVideo: async (path: string, caption: string) => void out.videos.push({ path, caption }),
    notify: async (text: string, buttons?: { text: string; data: string }[][]) => void out.msgs.push({ text, ...(buttons ? { buttons } : {}) }),
  };
}

describe('publicador tiktok_manual', () => {
  test('manda o MP4 e a legenda pronta (só a legenda, para copiar) com os botões Postei e Pular', async () => {
    const t = tg();
    const p = createTiktokManualPublisher({ notifyVideo: () => t.notifyVideo, notify: () => t.notify, mediaRoot: ROOT, log: () => {} });
    const r = await p.publisher.publish(payload());
    expect(r).toEqual({ externalId: null, manual: true });
    expect(t.out.videos).toEqual([{ path: join(ROOT, 'p/v2.mp4'), caption: expect.stringContaining('TikTok') }]);
    expect(t.out.msgs).toHaveLength(1);
    expect(t.out.msgs[0]!.text).toBe(payload().texto);
    expect(t.out.msgs[0]!.buttons).toEqual([[{ text: '✅ Postei', data: `tk:ok:${PUB}` }, { text: '⏭️ Pular', data: `tk:pula:${PUB}` }]]);
  });

  test('sem #publi, sem IA, sem conferido, sem Link na bio ou com hashtags fora de 3–5 → recusa, nada sai', async () => {
    const t = tg();
    const p = createTiktokManualPublisher({ notifyVideo: () => t.notifyVideo, notify: () => t.notify, mediaRoot: ROOT, log: () => {} });
    const base = payload().texto;
    await expect(p.publisher.publish(payload({ texto: base.replace('#publi', '') }))).rejects.toMatchObject({ motivo: 'sem_publi' });
    await expect(p.publisher.publish(payload({ texto: base.replace('Feito com IA', '') }))).rejects.toMatchObject({ motivo: 'sem_rotulo_ia' });
    await expect(p.publisher.publish(payload({ texto: base.replace(/Conferido hoje às \d\d:\d\d/, '') }))).rejects.toMatchObject({ motivo: 'sem_conferido' });
    await expect(p.publisher.publish(payload({ texto: base.replace('Link na bio', '') }))).rejects.toMatchObject({ motivo: 'sem_link_na_bio' });
    await expect(p.publisher.publish(payload({ texto: base.replace(/#(?!publi)[\p{L}\d_]+/gu, '') }))).rejects.toMatchObject({ motivo: 'hashtags' });
    await expect(p.publisher.publish(payload({ publicationId: undefined }))).rejects.toBeInstanceOf(EnvioRecusado);
    await expect(p.publisher.publish(payload({ midia: { tipo: 'video', caminho: '../x.mp4' } }))).rejects.toMatchObject({ motivo: 'midia_fora_do_disco' });
    expect(t.out.videos).toHaveLength(0);
    expect(t.out.msgs).toHaveLength(0);
  });

  test('Telegram não configurado → CanalIndisponivel', async () => {
    const p = createTiktokManualPublisher({ notifyVideo: () => undefined, notify: () => undefined, mediaRoot: ROOT, log: () => {} });
    await expect(p.publisher.publish(payload())).rejects.toBeInstanceOf(CanalIndisponivel);
  });
});
