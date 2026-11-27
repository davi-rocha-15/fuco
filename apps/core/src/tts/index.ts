// Narração (Task P08): texto → normalização pt-BR → serviço `tts` → WAV no MEDIA_ROOT → linha em `media`.
//
// - Principal e reserva vêm do .env (TTS_PRIMARY / TTS_FALLBACK = "engine:voz"), sem código fixo.
// - Se a principal falhar ou passar do timeout (60 s), usa a reserva e registra (`tts.fallback`).
// - Uma síntese por vez (fila em memória no Core; o serviço também só roda uma por vez).
import { createHash, randomBytes } from 'node:crypto';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { media, products } from '../db/schema.js';
import { isUniqueViolation } from '../errors.js';
import { ENGINES, TtsEngineError, type EngineName, type EngineSpec, type TimingSource, type TtsClient, type TtsEngineErrorReason, type WordTiming } from './client.js';
import { displayWordTimings } from './display-words.js';
import { normalizeForSpeech, type Pronuncia } from './normalize.js';
import { prepareSpokenScript, type RoteiroRules, type RoteiroWarning } from './roteiro.js';
import { parseWav, WavError } from './wav.js';

export { ENGINES, type EngineName, type EngineSpec, type TimingSource, type WordTiming } from './client.js';

/** Faixa de ritmo aceita pelo serviço (infra/tts/server.py). */
export const MIN_SPEED = 0.7;
export const MAX_SPEED = 1.4;

/** Limite de caracteres por síntese (P01: ~78 palavras ≈ 23 s de áudio; 5000 dá folga para qualquer roteiro). */
export const MAX_TEXT_CHARS = 5000;
export const DEFAULT_TIMEOUT_MS = 60_000;

export type TtsErrorReason = 'empty_text' | 'text_too_long' | 'product_not_found' | 'tts_failed';

export class TtsError extends Error {
  override readonly name = 'TtsError';
  constructor(
    readonly reason: TtsErrorReason,
    detail?: string,
  ) {
    super(`tts: ${reason}${detail ? ` (${detail})` : ''}`);
  }
}

/** Eventos com campos fechados: nunca o texto da narração. */
export type TtsLogEvent =
  | { type: 'tts.synthesized'; productId: string; engine: EngineName; voice: string; durationMs: number; elapsedMs: number; fallbackUsed: boolean }
  | { type: 'tts.fallback'; productId: string; from: string; to: string; reason: TtsEngineErrorReason; status?: number; elapsedMs: number }
  | { type: 'tts.failed'; productId: string; attempts: { engine: string; reason: TtsEngineErrorReason; status?: number }[] };

const VOICE_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** "kokoro:pf_dora" → {engine, voice}. Recusa engine fora da lista e voz com caractere estranho. */
export function parseEngineSpec(raw: string): EngineSpec {
  const m = /^([a-z]+):(.+)$/.exec(raw.trim());
  if (!m) throw new RangeError(`engine de TTS inválida (use engine:voz): ${JSON.stringify(raw)}`);
  const engine = m[1] as EngineName;
  if (!ENGINES.includes(engine)) throw new RangeError(`engine de TTS desconhecida: ${engine}`);
  if (!VOICE_RE.test(m[2]!)) throw new RangeError(`voz de TTS inválida: ${JSON.stringify(m[2])}`);
  return { engine, voice: m[2]! };
}

const label = (s: EngineSpec) => `${s.engine}:${s.voice}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface TtsDeps {
  db: Db;
  /** MEDIA_ROOT (no container: /midia). */
  root: string;
  client: TtsClient;
  primary: EngineSpec;
  /** null = sem reserva. */
  fallback: EngineSpec | null;
  timeoutMs?: number;
  /** Ritmo da voz (P10): 1 = padrão da engine. Vale para principal e reserva. */
  speed?: number;
  pronuncia: Pronuncia;
  /** Regras do roteiro falado (P10), aplicadas antes da normalização. Sem regras, o texto vai como veio. */
  roteiro?: RoteiroRules;
  log?: (e: TtsLogEvent) => void;
}

export interface SynthesizeInput {
  productId: string;
  text: string;
  /** Troca só a voz da principal (a reserva usa a do .env). */
  voice?: string | undefined;
}

export interface SynthesizeResult {
  mediaId: string;
  durationMs: number;
  /** Relativo ao MEDIA_ROOT: produtos/<productId>/audio/<sha256>.wav. */
  path: string;
  sha256: string;
  engine: EngineName;
  voice: string;
  fallbackUsed: boolean;
  speed: number;
  /**
   * Tempo por palavra para a legenda: o texto ESCRITO ("R$ 10,99") com o tempo das palavras faladas
   * (P10b). Se não der para casar, as palavras faladas. null = o serviço não mandou tempos.
   */
  words: WordTiming[] | null;
  wordTiming: TimingSource | null;
  /** Texto que foi de fato falado (depois do roteiro falado e da normalização). */
  spokenText: string;
  /** O que as regras do roteiro falado não conseguiram arrumar (frase longa, sigla solta...). */
  scriptWarnings: RoteiroWarning[];
}

export interface Tts {
  synthesize(input: SynthesizeInput): Promise<SynthesizeResult>;
  /** Pede ao serviço para soltar a engine carregada (entra na mesma fila das sínteses). */
  unload(): Promise<{ unloaded: string | null }>;
}

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

async function writeAtomic(abs: string, dir: string, bytes: Buffer): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.tmp-${randomBytes(6).toString('hex')}`);
  try {
    await writeFile(tmp, bytes, { flag: 'wx' });
    await rename(tmp, abs);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}

export function createTts(deps: TtsDeps): Tts {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const speed = deps.speed ?? 1;
  if (!(speed >= MIN_SPEED && speed <= MAX_SPEED)) throw new RangeError(`ritmo do TTS fora de ${MIN_SPEED}..${MAX_SPEED}: ${speed}`);
  const log = deps.log ?? (() => {});
  // Fila: cada síntese espera a anterior terminar (com sucesso ou não).
  let tail: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
    const run = tail.then(job, job);
    tail = run.catch(() => {});
    return run;
  };

  type Got = { wav: Buffer; durationMs: number; words: WordTiming[] | null; timing: TimingSource | null };
  async function tryEngine(spec: EngineSpec, text: string): Promise<Got> {
    const { wav, words, timing } = await deps.client.synthesize({ ...spec, text, timeoutMs, speed });
    try {
      return { wav, durationMs: parseWav(wav).durationMs, words, timing };
    } catch (err) {
      if (err instanceof WavError) throw new TtsEngineError('invalid_wav', err.message);
      throw err;
    }
  }

  async function run(input: SynthesizeInput, displayText: string, spokenText: string, scriptWarnings: RoteiroWarning[]): Promise<SynthesizeResult> {
    const { productId } = input;
    const primary: EngineSpec = input.voice ? { engine: deps.primary.engine, voice: input.voice } : deps.primary;
    const chain = deps.fallback ? [primary, deps.fallback] : [primary];
    const attempts: { engine: string; reason: TtsEngineErrorReason; status?: number }[] = [];
    let got: ({ spec: EngineSpec } & Got) | null = null;
    const t0 = Date.now();
    for (const [i, spec] of chain.entries()) {
      const ti = Date.now();
      try {
        got = { spec, ...(await tryEngine(spec, spokenText)) };
        break;
      } catch (err) {
        if (!(err instanceof TtsEngineError)) throw err;
        attempts.push({ engine: label(spec), reason: err.reason, ...(err.status ? { status: err.status } : {}) });
        const next = chain[i + 1];
        if (next) {
          log({
            type: 'tts.fallback',
            productId,
            from: label(spec),
            to: label(next),
            reason: err.reason,
            ...(err.status ? { status: err.status } : {}),
            elapsedMs: Date.now() - ti,
          });
        }
      }
    }
    if (!got) {
      log({ type: 'tts.failed', productId, attempts });
      throw new TtsError('tts_failed', attempts.map((a) => `${a.engine}=${a.reason}`).join(', '));
    }

    const sha256 = createHash('sha256').update(got.wav).digest('hex');
    const dir = join(deps.root, 'produtos', productId, 'audio');
    const path = `produtos/${productId}/audio/${sha256}.wav`;
    const abs = join(deps.root, path);
    if (!(await exists(abs))) await writeAtomic(abs, dir, got.wav);

    const fallbackUsed = got.spec !== primary;
    // Legenda com o texto escrito (P10b); se não casar, fica a fala.
    const words = got.words ? (displayWordTimings(displayText, got.words, (t) => normalizeForSpeech(t, deps.pronuncia)) ?? got.words) : null;
    const result = (mediaId: string): SynthesizeResult => ({
      mediaId,
      durationMs: got.durationMs,
      path,
      sha256,
      engine: got.spec.engine,
      voice: got.spec.voice,
      fallbackUsed,
      speed,
      words,
      wordTiming: got.timing,
      spokenText,
      scriptWarnings,
    });
    const live = and(eq(media.productId, productId), isNull(media.deletedAt), eq(media.sha256, sha256));
    const findExisting = async () => (await deps.db.select({ id: media.id }).from(media).where(live))[0];
    let row = await findExisting();
    if (!row) {
      try {
        [row] = await deps.db
          .insert(media)
          .values({
            productId,
            kind: 'audio',
            path,
            sha256,
            origin: 'tts',
            license: `narração gerada (${got.spec.engine})`,
            mimeType: 'audio/wav',
            sizeBytes: got.wav.length,
            ttsEngine: got.spec.engine,
            ttsVoice: got.spec.voice,
            ttsParams: { speed },
            wordTimings: words && got.words && got.timing ? { source: got.timing, words, spoken: got.words } : null,
            durationMs: got.durationMs,
          })
          .returning({ id: media.id });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        row = await findExisting();
      }
    }
    log({
      type: 'tts.synthesized',
      productId,
      engine: got.spec.engine,
      voice: got.spec.voice,
      durationMs: got.durationMs,
      elapsedMs: Date.now() - t0,
      fallbackUsed,
    });
    return result(row!.id);
  }

  return {
    unload() {
      return enqueue(async () => {
        if (!deps.client.unload) return { unloaded: null };
        return deps.client.unload();
      });
    },
    async synthesize(input) {
      // Checagens baratas antes de entrar na fila.
      const script = deps.roteiro ? prepareSpokenScript(input.text ?? '', deps.roteiro) : { text: input.text ?? '', warnings: [] };
      const spokenText = normalizeForSpeech(script.text, deps.pronuncia);
      if (!spokenText) throw new TtsError('empty_text');
      if (spokenText.length > MAX_TEXT_CHARS) throw new TtsError('text_too_long', `${spokenText.length} > ${MAX_TEXT_CHARS}`);
      if (input.voice !== undefined && !VOICE_RE.test(input.voice)) throw new RangeError('voz inválida');
      // O id vira diretório: só uuid de produto existente.
      if (!UUID.test(input.productId)) throw new TtsError('product_not_found');
      const [p] = await deps.db.select({ id: products.id }).from(products).where(eq(products.id, input.productId));
      if (!p) throw new TtsError('product_not_found');
      return enqueue(() => run(input, script.text, spokenText, script.warnings));
    },
  };
}
