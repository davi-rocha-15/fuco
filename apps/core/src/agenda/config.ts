// Agenda de publicações por canal (Task P13): config/agenda.json na raiz do repo (vale para src/ e dist/).
// Horários em America/Bahia, que não tem horário de verão desde 2012 (UTC-3 fixo): `T..-03:00` é exato.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { ANIMADO_MODELOS, CHANNELS, NETWORKS } from '../db/schema.js';
import { bahiaDay } from '../time.js';

export type Channel = (typeof CHANNELS)[number];

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'horário HH:MM');
const minutos = (h: string): number => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Silêncio [inicio, fim): cruza a meia-noite quando fim ≤ inicio (22:00 → 08:00). */
function dentro(min: number, s: { inicio: string; fim: string }): boolean {
  const a = minutos(s.inicio);
  const b = minutos(s.fim);
  return a <= b ? min >= a && min < b : min >= a || min < b;
}

const canal = z
  .object({
    rede: z.enum(NETWORKS),
    /** P15b: os horários deste canal vêm de outro arquivo (os stories: config/stories.json). */
    slotsEm: z.string().optional(),
    /** P24: os horários deste canal são os de outro canal da agenda (tiktok_manual = tiktok). */
    slotsDe: z.enum(CHANNELS).optional(),
    slots: z.array(HHMM).min(1),
    tetoDiario: z.number().int().min(0),
    silencio: z.object({ inicio: HHMM, fim: HHMM }),
  })
  .superRefine((c, ctx) => {
    for (let i = 1; i < c.slots.length; i++) {
      if (minutos(c.slots[i]!) <= minutos(c.slots[i - 1]!)) ctx.addIssue({ code: 'custom', message: `horários fora de ordem: ${c.slots[i - 1]} e ${c.slots[i]}` });
    }
    for (const s of c.slots) {
      if (dentro(minutos(s), c.silencio)) ctx.addIssue({ code: 'custom', message: `horário ${s} cai na janela de silêncio (${c.silencio.inicio}–${c.silencio.fim})` });
    }
  });

const schema = z.object({
  fonte: z.string().optional(),
  /** O mesmo produto não volta ao mesmo canal antes disso. */
  repeticaoDias: z.number().int().min(1),
  maxPorVendedorPorCanalPorDia: z.number().int().min(1),
  /** P14: dias que um item aprovado espera na fila do canal por um horário livre (FIFO); depois vira `skipped` (expirado). */
  filaDias: z.number().int().min(1).max(14),
  /** Preço conferido há mais que isso → recheck na API antes de publicar. */
  recheckMaxMin: z.number().int().min(1).max(60),
  /** Item vencido há mais que isso (Core parado, fila atrasada) não publica: `skipped`. */
  toleranciaAtrasoMin: z.number().int().min(1),
  /** De quantos em quantos minutos o Core confere os itens vencidos. */
  despachoMin: z.number().int().min(1),
  /** P13c: de quantos em quantos minutos o planejador completa a agenda de cada canal ligado. */
  planejadorMin: z.number().int().min(1).default(60),
  /** P27d: item do slot falhou ou foi barrado → até N próximos da fila tentam o mesmo horário. */
  retentativasSlot: z.number().int().min(0).max(5).default(3),
  /** P27b: hora (America/Bahia) do aviso diário de canal ligado com fila vazia para amanhã. */
  filaVaziaAviso: HHMM.default('19:00'),
  /**
   * P27a: vídeos animados. `canais` = onde podem sair; `porDia[canal]` = quantos do dia são animados enquanto houver
   * animado na fila (o resto fica para o V2; quando um dos dois não tem nada na fila, o outro pega o horário).
   */
  animados: z
    .object({
      canais: z.array(z.enum(CHANNELS)),
      porDia: z.partialRecord(z.enum(CHANNELS), z.number().int().min(0)),
      /** P27e/P27f: modelos com preço NA TELA (preço mudou → descarta e a fábrica refaz). Hoje nenhum: o F não revela. */
      precoNaTela: z.array(z.enum(ANIMADO_MODELOS)).default([]),
    })
    .default({ canais: [], porDia: {}, precoNaTela: [] }),
  canais: z.object(Object.fromEntries(CHANNELS.map((c) => [c, canal])) as Record<Channel, typeof canal>),
  tetosCompartilhados: z.array(z.object({ nome: z.string().min(1), canais: z.array(z.enum(CHANNELS)).min(2), tetoDiario: z.number().int().min(0), nota: z.string().optional() })),
}).superRefine((c, ctx) => {
  for (const [canal, n] of Object.entries(c.animados.porDia) as [Channel, number | undefined][]) {
    if (!c.animados.canais.includes(canal)) ctx.addIssue({ code: 'custom', path: ['animados', 'porDia', canal], message: `canal ${canal} fora de animados.canais` });
    const cap = Math.min(c.canais[canal].tetoDiario, c.canais[canal].slots.length);
    if ((n ?? 0) > cap) ctx.addIssue({ code: 'custom', path: ['animados', 'porDia', canal], message: `${n} animados por dia, mas o canal faz ${cap}` });
  }
  if (c.animados.canais.includes('instagram_stories')) ctx.addIssue({ code: 'custom', path: ['animados', 'canais'], message: 'stories não levam vídeo animado' });
});
export type AgendaConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_AGENDA_PATH = fileURLToPath(new URL('../../../../config/agenda.json', import.meta.url));
export const DEFAULT_STORIES_PATH = fileURLToPath(new URL('../../../../config/stories.json', import.meta.url));

/** P15b: config/stories.json — horários dos stories e antecedência do render. */
const storiesSchema = z
  .object({
    fonte: z.string().optional(),
    slots: z.array(HHMM).min(1),
    /** O story é renderizado (com o preço conferido há ≤ 60 min) até isto antes do horário. Menor que 60: na hora de publicar o recheck ainda vale. */
    renderAntecedenciaMin: z.number().int().min(5).max(55),
  })
  .strict();
export type StoriesConfig = Omit<z.infer<typeof storiesSchema>, 'fonte'>;

export function loadStoriesConfig(path: string = DEFAULT_STORIES_PATH): StoriesConfig {
  const r = storiesSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!r.success) throw new Error(`config/stories.json inválido: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

/** Lê a agenda; os horários de `instagram_stories` vêm de config/stories.json (P15b). Valida tudo junto (ordem, silêncio). */
export function loadAgendaConfig(path: string = DEFAULT_AGENDA_PATH, storiesPath: string = DEFAULT_STORIES_PATH): AgendaConfig {
  const raw = JSON.parse(readFileSync(path, 'utf8')) as { canais?: Record<string, { slots?: unknown; slotsEm?: string; slotsDe?: string }> };
  const st = raw.canais?.instagram_stories;
  if (st && st.slots === undefined) st.slots = loadStoriesConfig(storiesPath).slots;
  for (const [nome, c] of Object.entries(raw.canais ?? {})) {
    if (c.slotsDe === undefined || c.slots !== undefined) continue;
    const origem = raw.canais?.[c.slotsDe];
    if (!origem || !Array.isArray(origem.slots)) throw new Error(`config/agenda.json inválido: canais.${nome}.slotsDe: canal "${c.slotsDe}" sem horários`);
    c.slots = [...(origem.slots as string[])];
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new Error(`config/agenda.json inválido: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

const BAHIA_HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit', hour12: false });

/** Minutos desde a meia-noite em America/Bahia. */
export function bahiaMinutos(d: Date): number {
  const [h, m] = BAHIA_HM.format(d).split(':').map(Number) as [number, number];
  return (h % 24) * 60 + m;
}

export const bahiaHHMM = (d: Date): string => BAHIA_HM.format(d).replace(/^24/, '00');

/** `HH:MM` de um dia `YYYY-MM-DD` em America/Bahia → instante UTC. */
export const bahiaInstante = (day: string, hhmm: string): Date => new Date(`${day}T${hhmm}:00.000-03:00`);

/** Os horários do canal no dia, em ordem. */
export function slotsDoDia(cfg: AgendaConfig, c: Channel, day: string): Date[] {
  return cfg.canais[c].slots.map((s) => bahiaInstante(day, s));
}

export function emSilencio(cfg: AgendaConfig, c: Channel, at: Date): boolean {
  return dentro(bahiaMinutos(at), cfg.canais[c].silencio);
}

export function proximoDia(day: string): string {
  const d = new Date(`${day}T12:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/**
 * Dia em que o canal agenda o que for aprovado agora: hoje, se ainda há horário dele depois de `now`; senão o
 * próximo dia (aprovado depois do último horário, ou na madrugada). Dentro desse dia, sem horário livre → `skipped`:
 * nunca rola para o dia seguinte.
 */
export function diaDaAgenda(cfg: AgendaConfig, c: Channel, now: Date): string {
  const hoje = bahiaDay(now);
  return slotsDoDia(cfg, c, hoje).some((s) => s > now) ? hoje : proximoDia(hoje);
}

/** Quantas publicações o canal faz por dia: o teto, limitado pelo número de horários. */
export const capacidadeDoCanal = (cfg: AgendaConfig, c: Channel): number => Math.min(cfg.canais[c].tetoDiario, cfg.canais[c].slots.length);

/** P14: capacidade diária somada dos canais (a meta dos agentes não passa disso). */
export const capacidadeDiaria = (cfg: AgendaConfig, canais: readonly Channel[]): number => canais.reduce((n, c) => n + capacidadeDoCanal(cfg, c), 0);
