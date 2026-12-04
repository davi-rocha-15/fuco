import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { publicacoesDesde, resumoMetricas } from '../metrics/report.js';

const q = z.object({ periodo: z.enum(['hoje', 'semana']).default('semana') });
const qPub = z.object({ desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });

/**
 * Métricas (P20). Qualquer chave lê.
 * - GET /v1/metricas?periodo=hoje|semana            → {periodo, desde, publicacoes, conta (por dia), comissoes}
 * - GET /v1/metricas/publicacoes?desde=AAAA-MM-DD    → só a tabela por publicação (consumida pela P22/P23/P26)
 */
export function registerMetricasRoutes(app: FastifyInstance, db: Db, now: () => Date): void {
  app.get('/v1/metricas', async (req) => resumoMetricas(db, q.parse(req.query).periodo, now()));
  app.get('/v1/metricas/publicacoes', async (req) => publicacoesDesde(db, qPub.parse(req.query).desde));
}
