// Segunda opinião do Revisor por LLM (Task P10). SÓ CONSELHO: quem aprova ou reprova são as regras
// determinísticas (rules.ts). O LLM aponta promessa exagerada que a lista fixa não pega.
//
// Toda chamada passa pelo contador do Core antes (canCallLlm / POST /v1/llm/authorize, que já conta 1
// requisição) e as tentativas extras são registradas depois (recordLlmRequests / POST /v1/llm/requests).
// Sem autorização, não chama. Não repete em erro (no plano gratuito, 503 também gasta cota).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';

export interface LlmGate {
  authorize(agent: string, model: string): Promise<{ allowed: boolean; reason?: string }>;
  /** Tentativas além da primeira (a autorização já contou 1). */
  record(agent: string, model: string, count: number, status?: number): Promise<void>;
}

export interface JudgeReply {
  /** Texto devolvido pelo modelo. */
  text: string;
  /** Requisições que o cliente fez de fato (o Gemini CLI pode fazer mais de 1). */
  requests: number;
  /** Status HTTP da última tentativa, quando o cliente sabe. */
  status?: number;
  tokens?: { input: number; output: number };
}

export interface LlmJudge {
  ask(model: string, prompt: string): Promise<JudgeReply>;
}

export interface Advice {
  trecho: string;
  motivo: string;
}

export type SecondOpinion =
  | { status: 'done'; model: string; advice: Advice[]; requests: number; elapsedMs: number; tokens?: { input: number; output: number } }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; reason: 'llm_error' | 'invalid_reply'; requests: number };

export const REVIEW_AGENT = 'revisor';

/** Os textos que vão para o LLM: só legenda, roteiro e gancho (nunca link, chave ou dado de cliente). */
export interface JudgeInput {
  captions: { network: string; text: string }[];
  scripts: string[];
  hooks: string[];
}

const URL_RE = /https?:\/\/\S+/giu;

export function buildJudgePrompt(input: JudgeInput, rules: { promessasProibidas: { texto: string; motivo: string }[] }): string {
  const clean = (s: string) => s.replace(URL_RE, '[link]').slice(0, 3000);
  const blocos = [
    ...input.hooks.map((h) => `GANCHO: ${clean(h)}`),
    ...input.scripts.map((s) => `ROTEIRO FALADO: ${clean(s)}`),
    ...input.captions.map((c) => `LEGENDA (${c.network}): ${clean(c.text)}`),
  ].join('\n');
  const exemplos = rules.promessasProibidas.map((p) => `"${p.texto}" (${p.motivo})`).join('; ');
  return [
    'Você revisa anúncios de achadinhos (afiliado) em português do Brasil.',
    'Aponte SÓ promessas que o anunciante não consegue provar: superlativo ("o melhor", "o mais barato"),',
    'urgência falsa ("últimas unidades"), resultado garantido, promessa de saúde, comparação com concorrente.',
    `Exemplos proibidos: ${exemplos}.`,
    'Não comente preço, #publi, rótulo de IA, emoji nem estilo: isso o sistema já confere.',
    'Responda SÓ com JSON, sem markdown: {"flags":[{"trecho":"<trecho exato>","motivo":"<curto>"}]}. Sem problema: {"flags":[]}.',
    '',
    blocos,
  ].join('\n');
}

const replySchema = z.object({ flags: z.array(z.object({ trecho: z.string().min(1).max(300), motivo: z.string().min(1).max(300) })).max(20) });

/** Aceita JSON puro ou dentro de ```json ... ```. */
export function parseJudgeReply(text: string): Advice[] | null {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) return null;
  try {
    const r = replySchema.safeParse(JSON.parse(m[0]));
    return r.success ? r.data.flags : null;
  } catch {
    return null;
  }
}

export async function secondOpinion(deps: { gate: LlmGate; judge: LlmJudge; model: string; now?: () => number }, input: JudgeInput, rules: Parameters<typeof buildJudgePrompt>[1]): Promise<SecondOpinion> {
  if (!input.captions.length && !input.scripts.length && !input.hooks.length) return { status: 'skipped', reason: 'nothing_to_review' };
  const now = deps.now ?? Date.now;
  const auth = await deps.gate.authorize(REVIEW_AGENT, deps.model);
  if (!auth.allowed) return { status: 'skipped', reason: auth.reason ?? 'not_allowed' };
  const t0 = now();
  let reply: JudgeReply;
  try {
    reply = await deps.judge.ask(deps.model, buildJudgePrompt(input, rules));
  } catch (err) {
    const e = err as { requests?: number; status?: number };
    const requests = e.requests ?? 1;
    if (requests > 1) await deps.gate.record(REVIEW_AGENT, deps.model, requests - 1, e.status);
    return { status: 'failed', reason: 'llm_error', requests };
  }
  if (reply.requests > 1) await deps.gate.record(REVIEW_AGENT, deps.model, reply.requests - 1, reply.status);
  const advice = parseJudgeReply(reply.text);
  if (!advice) return { status: 'failed', reason: 'invalid_reply', requests: reply.requests };
  return { status: 'done', model: deps.model, advice, requests: reply.requests, elapsedMs: now() - t0, ...(reply.tokens ? { tokens: reply.tokens } : {}) };
}

// ---------------------------------------------------------------------------------------------
// Juiz pelo Gemini CLI headless (docs/integrations/gemini.md: `gemini -p "..." --output-format json`,
// auth por GEMINI_API_KEY). Só onde o CLI existe (host, Paperclip); o container do Core não tem.

// Formato do `-o stream-json` visto no CLI 0.68.0 (P10): uma linha JSON por evento; "message" com
// role=assistant traz pedaços da resposta (delta) e "result" traz status e stats de tokens. O CLI não
// informa quantas tentativas fez (ele repete sozinho em 503): contamos 1.
const streamLine = z.union([
  z.object({ type: z.literal('message'), role: z.string(), content: z.string() }),
  z.object({ type: z.literal('result'), status: z.string(), stats: z.object({ input_tokens: z.number(), output_tokens: z.number() }).partial().optional() }),
  z.object({ type: z.string() }),
]);

/** Saída do `gemini -o stream-json` → resposta e tokens; null se não terminou com sucesso. */
export function parseGeminiStream(out: string): { text: string; tokens: { input: number; output: number } } | null {
  let text = '';
  let done: { input: number; output: number } | null = null;
  for (const line of out.split('\n')) {
    if (!line.startsWith('{')) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const ev = streamLine.safeParse(raw);
    if (!ev.success) continue;
    const e = ev.data;
    if ('role' in e && e.type === 'message' && e.role === 'assistant') text += e.content;
    if ('status' in e && e.type === 'result') {
      if (e.status !== 'success') return null;
      done = { input: e.stats?.input_tokens ?? 0, output: e.stats?.output_tokens ?? 0 };
    }
  }
  return done ? { text, tokens: done } : null;
}

export function createGeminiCliJudge(opts: { bin?: string; timeoutMs?: number } = {}): LlmJudge {
  return {
    ask(model, prompt) {
      return new Promise((resolve, reject) => {
        // Prompt pelo stdin (não aparece na lista de processos) e pasta vazia: o CLI não lê nenhum arquivo.
        // --skip-trust: sem ele o CLI 0.68 recusa rodar headless fora de pasta confiável (mensagem do próprio CLI).
        const cwd = mkdtempSync(join(tmpdir(), 'fuco-revisor-'));
        const p = spawn(opts.bin ?? 'gemini', ['-m', model, '-o', 'stream-json', '--skip-trust', '-p', ' '], { cwd, stdio: ['pipe', 'pipe', 'pipe'], timeout: opts.timeoutMs ?? 120_000 });
        let out = '';
        p.stdout.on('data', (d: Buffer) => (out += d.toString()));
        p.stderr.resume();
        p.on('error', (err) => reject(Object.assign(err, { requests: 1 })));
        p.on('close', (code) => {
          rmSync(cwd, { recursive: true, force: true });
          const r = code === 0 ? parseGeminiStream(out) : null;
          if (!r) return reject(Object.assign(new Error(`gemini saiu com ${code}`), { requests: 1 }));
          resolve({ text: r.text, requests: 1, tokens: r.tokens });
        });
        p.stdin.end(prompt);
      });
    },
  };
}
