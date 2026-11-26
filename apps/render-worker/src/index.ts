// render-worker (Task P09): pega jobs de vídeo 2 no Core, um por vez, e renderiza com o Remotion.
// Sem porta publicada: o /health só serve ao healthcheck do Docker. Rodar com `nice -n 10` (Dockerfile).
import { createServer } from 'node:http';
import { loadConfig } from './config.js';
import { createCoreClient } from './core-client.js';
import { createWorker } from './queue.js';
import { createRenderer } from './render.js';

const log = (e: Record<string, unknown>) => console.log(JSON.stringify({ time: new Date().toISOString(), service: 'render-worker', ...e }));

const config = loadConfig();
const renderer = createRenderer({
  root: config.MEDIA_ROOT,
  concurrency: config.RENDER_CONCURRENCY,
  timeoutMs: config.RENDER_TIMEOUT_MS,
  x264Preset: config.RENDER_X264_PRESET,
  ...(config.REMOTION_BUNDLE_DIR ? { bundleDir: config.REMOTION_BUNDLE_DIR } : {}),
  ...(config.VIDEO2_DIR ? { video2Dir: config.VIDEO2_DIR } : {}),
  log,
});

const state = { busy: false, lastJobAt: null as string | null, lastError: null as string | null };

createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', enabled: Boolean(config.FUCO_KEY), ...state }));
    return;
  }
  res.writeHead(404).end();
}).listen(config.PORT, '0.0.0.0', () => log({ msg: `ouvindo na ${config.PORT}` }));

if (!config.FUCO_KEY) {
  log({ level: 'warn', msg: 'FUCO_KEY vazia: worker parado (defina ADMIN_KEY no .env)' });
} else {
  const worker = createWorker({
    core: createCoreClient({ baseUrl: config.FUCO_CORE_URL, key: config.FUCO_KEY }),
    renderer,
    root: config.MEDIA_ROOT,
    unloadTtsBeforeRender: config.RENDER_UNLOAD_TTS,
    log,
  });
  const loop = async () => {
    try {
      state.busy = true;
      while (await worker.tick()) state.lastJobAt = new Date().toISOString();
      state.lastError = null;
    } catch (err) {
      // Core fora do ar etc.: tenta de novo no próximo ciclo.
      state.lastError = err instanceof Error ? err.message.slice(0, 200) : 'erro';
      log({ level: 'warn', type: 'render.poll_failed', error: state.lastError });
    } finally {
      state.busy = false;
      setTimeout(loop, config.RENDER_POLL_MS);
    }
  };
  void loop();
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => process.exit(0));
