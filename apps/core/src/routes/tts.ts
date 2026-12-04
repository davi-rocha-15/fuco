import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RuleError } from '../errors.js';
import { TtsError, type Tts } from '../tts/index.js';
import { requireRenderer } from './v1.js';

const body = z.object({
  productId: z.string().min(1),
  text: z.string(),
  voice: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
});

const STATUS = { empty_text: 422, text_too_long: 422, product_not_found: 404, tts_failed: 503 } as const;

/** POST /v1/tts {productId, text, voice?} → 201 {mediaId, durationMs, path, engine, voice, fallbackUsed} (P08). */
export function registerTtsRoutes(app: FastifyInstance, getTts: () => Tts | undefined): void {
  app.post('/v1/tts', async (req, reply) => {
    const input = body.parse(req.body);
    const tts = getTts();
    if (!tts) throw new RuleError(503, 'tts_not_configured');
    try {
      const { spokenText: _s, ...r } = await tts.synthesize(input);
      return reply.code(201).send(r);
    } catch (err) {
      if (err instanceof TtsError) throw new RuleError(STATUS[err.reason], err.reason);
      throw err;
    }
  });

  /** POST /v1/tts/unload → {unloaded}: solta o modelo do TTS (render-worker, antes do render). Admin ou RENDER_WORKER_KEY. */
  app.post('/v1/tts/unload', async (req) => {
    requireRenderer(req.principal);
    const tts = getTts();
    if (!tts) throw new RuleError(503, 'tts_not_configured');
    try {
      return await tts.unload();
    } catch {
      throw new RuleError(503, 'tts_unload_failed');
    }
  });
}
