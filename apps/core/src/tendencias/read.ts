// Tendências semanais (P21): o job do host grava docs/tendencias/AAAA-SS.md; o core lê o mais recente.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_TENDENCIAS_DIR = 'docs/tendencias';
/** Mais velho que isso, o arquivo não serve para os agentes (P22/P23). */
export const IDADE_MAX_DIAS = 14;
const NOME = /^(\d{4})-(\d{2})\.md$/;
const DIA_MS = 86_400_000;

/** Semana ISO 8601 (`%G-%V`), no calendário UTC. */
export function semanaIso(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow); // a quinta-feira da semana decide o ano
  const ano = t.getUTCFullYear();
  const semana = Math.ceil(((t.getTime() - Date.UTC(ano, 0, 1)) / DIA_MS + 1) / 7);
  return `${ano}-${String(semana).padStart(2, '0')}`;
}

/** Domingo (fim) da semana ISO `ano`-`semana`, 00:00 UTC. */
function domingoDaSemana(ano: number, semana: number): number {
  const jan4 = Date.UTC(ano, 0, 4);
  const dowJan4 = new Date(jan4).getUTCDay() || 7;
  const segundaSemana1 = jan4 - (dowJan4 - 1) * DIA_MS;
  return segundaSemana1 + ((semana - 1) * 7 + 6) * DIA_MS;
}

/**
 * O arquivo de semana mais recente de `dir`, ou null se não houver ou se tiver mais de 14 dias
 * (contados do domingo que fecha a semana).
 */
export function readLatestTrends(now: Date, dir = DEFAULT_TENDENCIAS_DIR): { semana: string; markdown: string } | null {
  let nomes: string[];
  try {
    nomes = readdirSync(dir).filter((n) => NOME.test(n));
  } catch {
    return null;
  }
  const nome = nomes.sort().at(-1);
  if (!nome) return null;
  const [, ano, sem] = NOME.exec(nome)!;
  if (now.getTime() - domingoDaSemana(Number(ano), Number(sem)) > IDADE_MAX_DIAS * DIA_MS) return null;
  return { semana: nome.slice(0, -3), markdown: readFileSync(join(dir, nome), 'utf8') };
}
