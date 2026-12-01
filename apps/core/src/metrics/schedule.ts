// P20: quando coletar. Reel: horas da config depois de publicar. Story: a cada 2 h e a última antes de 24 h;
// depois de 24 h nenhuma chamada ("Story media metrics are only available for 24 hours"): a coleta vira `perdida`.
import type { MetricasConfig } from './config.js';

export type MidiaKind = 'reel' | 'story';
const H = 3_600_000;
export const STORY_VIDA_MS = 24 * H;

const horas = (kind: MidiaKind, cfg: MetricasConfig) => (kind === 'reel' ? cfg.reels.coletasHoras : cfg.stories.coletasHoras);

export function planCollections(publishedAt: Date, kind: MidiaKind, cfg: MetricasConfig): Date[] {
  return horas(kind, cfg)
    .filter((h) => kind !== 'story' || h * H < STORY_VIDA_MS)
    .map((h) => new Date(publishedAt.getTime() + h * H));
}

export type Acao = { acao: 'nada' } | { acao: 'coletar'; slotH: number } | { acao: 'perdida'; slotH: number };

/**
 * O que fazer agora. `ultimoSlotH` = o maior slot já gravado (ok, perdida ou erro). Várias coletas vencidas
 * (servidor parado) viram uma só, a mais recente.
 */
export function proximaAcao(publishedAt: Date, kind: MidiaKind, ultimoSlotH: number | null, now: Date, cfg: MetricasConfig): Acao {
  const idade = now.getTime() - publishedAt.getTime();
  const pendentes = horas(kind, cfg).filter((h) => ultimoSlotH === null || h > ultimoSlotH);
  if (pendentes.length === 0) return { acao: 'nada' };
  if (kind === 'story' && idade >= STORY_VIDA_MS) return { acao: 'perdida', slotH: pendentes.at(-1)! };
  const vencidas = pendentes.filter((h) => h * H <= idade);
  return vencidas.length === 0 ? { acao: 'nada' } : { acao: 'coletar', slotH: vencidas.at(-1)! };
}
