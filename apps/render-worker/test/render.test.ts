// Render real (Chrome headless do Remotion): 3 s de vídeo com uma foto e um WAV gerados aqui.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { beforeAll, describe, expect, test } from 'vitest';
import { createRenderer, DEFAULT_VIDEO2_DIR, type RemotionRenderer } from '../src/render.js';

const PID = '22222222-2222-4222-8222-222222222222';

/** PNG RGB sólido (w×h) sem dependência. */
function png(w: number, h: number, rgb: [number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3).map((_, i) => rgb[i % 3]!)]);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** WAV PCM 16-bit mono com um tom baixo (o Remotion exige áudio decodificável). */
function wav(ms: number, rate = 24000): Buffer {
  const n = Math.round((rate * ms) / 1000);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 2000), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

let root: string;
let renderer: RemotionRenderer;
let imageAbs: string;
let audioAbs: string;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fuco-render-'));
  const dir = join(root, 'produtos', PID);
  await mkdir(join(dir, 'img'), { recursive: true });
  await mkdir(join(dir, 'audio'), { recursive: true });
  imageAbs = join(dir, 'img', `${'d'.repeat(64)}.png`);
  audioAbs = join(dir, 'audio', `${'e'.repeat(64)}.wav`);
  await writeFile(imageAbs, png(600, 800, [30, 140, 220]));
  await writeFile(audioAbs, wav(3000));
  renderer = createRenderer({ root, concurrency: 2, bundleDir: join(root, '.bundle') });
});

const props = {
  title: 'Produto de teste do render',
  hook: 'FUCEI E ACHEI',
  benefits: [],
  priceCents: 4990,
  originalPriceCents: 4990,
  checkedAt: '2026-11-26T17:02:00.000Z',
  vitrineNumber: 7,
  script: 'Teste do render. Fuçô? Link na bio.',
  audioDurationMs: 3000,
  // Tempo por palavra (P10): a legenda destaca a palavra atual no render real.
  words: [
    { text: 'Teste', startMs: 0, endMs: 300 },
    { text: 'do', startMs: 350, endMs: 450 },
    { text: 'render.', startMs: 500, endMs: 1000 },
    { text: 'Fuçô?', startMs: 1200, endMs: 1700 },
    { text: 'Link', startMs: 1800, endMs: 2100 },
    { text: 'na', startMs: 2150, endMs: 2250 },
    { text: 'bio.', startMs: 2300, endMs: 2800 },
  ],
};

describe('render real do V2', () => {
  test('3 s de áudio → MP4 de 4,5 s em produtos/<id>/video/<sha256>.mp4', async () => {
    const r = await renderer.render({ productId: PID, props, imageAbs, audioAbs });
    expect(r.path).toMatch(new RegExp(`^produtos/${PID}/video/[0-9a-f]{64}\\.mp4$`));
    const bytes = await readFile(join(root, r.path));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(r.sha256);
    expect(r.sizeBytes).toBe(bytes.length);
    expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
    expect(r.durationMs).toBe(4500);
    // prévia para o Telegram: 720×1280 e < 50 MB
    expect(r.preview.path).toMatch(new RegExp(`^produtos/${PID}/video/[0-9a-f]{64}-720p\\.mp4$`));
    expect(r.preview.sizeBytes).toBeLessThan(50 * 1024 * 1024);
    const dims = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(root, r.preview.path)]);
    expect(dims.toString().trim()).toBe('720,1280');
    // sem arquivo temporário sobrando
    expect((await readdir(join(root, 'produtos', PID, 'video'))).filter((f) => f.startsWith('.'))).toEqual([]);
  }, 240_000);

  test('P15b: story real dentro da especificação de story da Meta (H.264 4:2:0, AAC 48 kHz, 7 s, moov no início)', async () => {
    const r = await renderer.renderStory({ productId: PID, props: { title: 'Lanterna de teste', priceCents: 4990, originalPriceCents: null, vitrineNumber: 7 }, imageAbs });
    const abs = join(root, r.path);
    const probe = (args: string[]) => execFileSync('ffprobe', ['-v', 'error', ...args, '-of', 'json', abs]).toString();
    const v = JSON.parse(probe(['-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt,width,height,r_frame_rate,field_order'])).streams[0];
    expect(v).toMatchObject({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 1080, height: 1920, r_frame_rate: '30/1' });
    const a = JSON.parse(probe(['-select_streams', 'a:0', '-show_entries', 'stream=codec_name,sample_rate,channels,bit_rate'])).streams[0];
    expect(a).toMatchObject({ codec_name: 'aac', sample_rate: '48000' });
    expect(a.channels).toBeLessThanOrEqual(2);
    expect(Number(a.bit_rate)).toBeLessThanOrEqual(130_000);
    const dur = Number(JSON.parse(probe(['-show_entries', 'format=duration'])).format.duration);
    expect(dur).toBeGreaterThanOrEqual(6.9);
    expect(dur).toBeLessThanOrEqual(7.2);
    expect(r.durationMs).toBe(7000);
    expect(r.sizeBytes).toBeLessThan(100 * 1024 * 1024);
    // moov antes do mdat (a doc pede o "moov atom at the front of the file")
    const b = await readFile(abs);
    const boxes: string[] = [];
    for (let off = 0; off < b.length && boxes.length < 10; ) {
      const size = b.readUInt32BE(off);
      boxes.push(b.subarray(off + 4, off + 8).toString());
      if (size < 8) break;
      off += size;
    }
    expect(boxes.indexOf('moov')).toBeGreaterThan(-1);
    expect(boxes.indexOf('moov')).toBeLessThan(boxes.indexOf('mdat'));
  }, 240_000);

  test('renderStill do quadro 45: PNG 1080×1920', async () => {
    const out = join(root, 'still.png');
    await renderer.still({ props, imageAbs, audioAbs, frame: 45, output: out });
    const b = await readFile(out);
    expect(b.readUInt32BE(16)).toBe(1080);
    expect(b.readUInt32BE(20)).toBe(1920);
  }, 120_000);

  test('o bundle não referencia Google Fonts nem outra fonte externa', async () => {
    const dir = await renderer.bundleDir();
    const files = await readdir(dir, { recursive: true });
    for (const f of files.filter((x) => /\.(js|html|css)$/.test(String(x)))) {
      const txt = await readFile(join(dir, String(f)), 'utf8');
      // O chunk da interface do Studio (seletor de fontes do editor) cita o Google Fonts, mas só
      // carrega no Studio, nunca no render. Fora ele, nada pode citar fonte externa.
      if (txt.includes('StudioInternals')) continue;
      expect(txt, String(f)).not.toContain('fonts.googleapis.com');
      expect(txt, String(f)).not.toContain('fonts.gstatic.com');
    }
    expect(files.map(String)).toContain(join('public', 'fonts', 'Anton-Regular.ttf'));
  });
});

test('o código da composição não cita nenhuma URL externa', async () => {
  const src = join(DEFAULT_VIDEO2_DIR, 'src');
  for (const f of await readdir(src)) {
    const txt = await readFile(join(src, f), 'utf8');
    expect(txt.match(/https?:\/\/(?!127\.0\.0\.1)[^\s'"`)]+/g) ?? [], f).toEqual([]);
  }
});
