// Roda no build da imagem: baixa o Chrome Headless Shell e faz o bundle da composição.
// Depois disso o render não precisa de rede (fontes em public/, foto e áudio por 127.0.0.1).
import { ensureBrowser } from '@remotion/renderer';
import { buildBundle, DEFAULT_VIDEO2_DIR } from './render.js';

const out = process.argv[2];
if (!out) throw new Error('uso: node dist/prepare.js <pasta do bundle>');
await ensureBrowser();
console.log(JSON.stringify({ msg: 'bundle', dir: await buildBundle(process.env.VIDEO2_DIR ?? DEFAULT_VIDEO2_DIR, out) }));
