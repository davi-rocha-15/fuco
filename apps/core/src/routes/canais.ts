import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AgendaService } from '../agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from '../channels/erros.js';
import type { WhatsappService } from '../channels/whatsapp.js';
import { CHANNELS } from '../db/schema.js';
import type { Db } from '../db/client.js';
import { RuleError } from '../errors.js';
import { setFlag } from '../services/flags.js';
import type { Channel } from '../agenda/config.js';

type Notify = (text: string, buttons?: { text: string; data: string }[][]) => Promise<void>;

export interface CanaisDeps {
  db: Db;
  agenda: AgendaService;
  whatsapp: WhatsappService;
  /** WHATSAPP_GRUPO_ID configurado? Sem ele não dá para aprovar o grupo real. */
  grupoRealConfigurado: boolean;
  notify: Notify;
}

/**
 * Botões do Telegram dos canais (P14). Devolve o texto da resposta, ou null se o dado não é daqui.
 * - `canal:<canal>:retomar` → retoma o canal pausado
 * - `wa:real:sim` / `wa:real:nao` → aprova (ou não) apontar o WhatsApp para o grupo real, depois do teste
 */
export function canaisCallback(d: CanaisDeps): (data: string) => Promise<string | null> {
  return async (data) => {
    const m = /^canal:([a-z_]+):retomar$/.exec(data);
    if (m) {
      if (!(CHANNELS as readonly string[]).includes(m[1]!)) return 'Canal desconhecido';
      const c = m[1] as Channel;
      if (c === 'whatsapp') {
        const conexao = await d.whatsapp.conexao().catch((e) => `erro: ${e instanceof Error ? e.message : String(e)}`);
        if (conexao !== 'open') return `Ainda desconectado (${conexao}). Reconecte o chip e tente de novo.`;
      }
      const n = await d.agenda.retomarCanal(c);
      return `Retomado ▶️ ${n} item(ns) voltaram para a agenda`;
    }
    if (data === 'wa:real:sim') {
      if (!d.grupoRealConfigurado) return 'Falta WHATSAPP_GRUPO_ID no .env: nada mudou';
      await setFlag(d.db, 'whatsapp_grupo_real', true);
      return 'Pronto ✅ o WhatsApp agora envia ao grupo real';
    }
    if (data === 'wa:real:nao') return 'Ok: continua no grupo de teste';
    return null;
  };
}

const testeBody = z.object({ productId: z.uuid() });

/**
 * Canais (P14).
 * - GET  /v1/channels/whatsapp           → alvo (teste|real), conexão, envios de hoje e travas
 * - POST /v1/channels/whatsapp/teste     → manda o post de um produto aprovado ao GRUPO DE TESTE (só admin) e
 *                                          pergunta no Telegram se pode apontar para o grupo real
 * - POST /v1/channels/:canal/retomar     → retoma um canal pausado (só admin)
 */
export function registerCanaisRoutes(app: FastifyInstance, d: CanaisDeps): void {
  app.get('/v1/channels/whatsapp', async () => d.whatsapp.status());

  app.post('/v1/channels/whatsapp/teste', async (req, reply) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const { productId } = testeBody.parse(req.body);
    const p = await d.agenda.payloadDeTeste(productId);
    try {
      const r = await d.whatsapp.enviar(p, 'teste', null);
      await d.notify(
        `🧪 Post de teste enviado ao grupo de TESTE do WhatsApp (#${p.vitrine}).\nConfira lá: foto, texto, 1 link e #publi. Posso apontar o canal para o grupo real?`,
        [[{ text: '✅ Aprovar grupo real', data: 'wa:real:sim' }, { text: '❌ Ainda não', data: 'wa:real:nao' }]],
      );
      return { ok: true, externalId: r.externalId, alvo: r.alvo, texto: p.texto };
    } catch (e) {
      if (e instanceof EnvioRecusado) return reply.code(409).send({ reason: e.motivo });
      if (e instanceof CanalIndisponivel) return reply.code(503).send({ reason: e.motivo });
      throw e;
    }
  });

  app.post('/v1/channels/:canal/retomar', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const { canal } = req.params as { canal: string };
    if (!(CHANNELS as readonly string[]).includes(canal)) throw new RuleError(404, 'canal_not_found');
    return { retomados: await d.agenda.retomarCanal(canal as Channel) };
  });
}
