import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AgendaService } from '../agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from '../channels/erros.js';
import type { WhatsappService } from '../channels/whatsapp.js';
import type { InstagramService } from '../channels/instagram.js';
import { join } from 'node:path';
import { CHANNELS } from '../db/schema.js';
import type { Db } from '../db/client.js';
import { RuleError } from '../errors.js';
import { getFlags, setFlag } from '../services/flags.js';
import type { Channel } from '../agenda/config.js';

type Notify = (text: string, buttons?: { text: string; data: string }[][]) => Promise<void>;

export interface CanaisDeps {
  db: Db;
  agenda: AgendaService;
  whatsapp: WhatsappService;
  /** WHATSAPP_GRUPO_ID configurado? Sem ele não dá para aprovar o grupo real. */
  grupoRealConfigurado: boolean;
  notify: Notify;
  /** P15: publicador de Reels e a prévia em vídeo no Telegram. */
  instagram: InstagramService;
  notifyVideo: (path: string, caption: string) => Promise<void>;
  mediaRoot: string;
  log: (o: Record<string, unknown>) => void;
}

/**
 * P15: o 1º Reel. A prévia (vídeo + legenda) vai ao Telegram com "Publicar o 1º Reel?". Só o botão publica, e só
 * depois dele a flag `instagram_1o_reel` e o canal `canal_instagram_reels` ligam. A publicação leva minutos
 * (processamento do vídeo na Meta): roda em segundo plano e o resultado chega por aviso no Telegram.
 */
export function createInstagramPrimeiro(d: CanaisDeps) {
  let rodando: Promise<void> | null = null;

  async function previa(productId: string) {
    if (!d.instagram.configurado()) throw new RuleError(503, 'instagram_nao_configurado');
    const p = await d.agenda.payloadDeTeste(productId, 'instagram_reels');
    await d.notifyVideo(join(d.mediaRoot, p.midia.caminho), p.texto);
    await d.notify(`🎬 Prévia do 1º Reel (#${p.vitrine}) acima: vídeo e legenda exatamente como vão sair.
Publicar o 1º Reel?`, [
      [{ text: '✅ Publicar o 1º Reel', data: `ig:1:${productId}` }, { text: '❌ Ainda não', data: 'ig:1:nao' }],
    ]);
    return { texto: p.texto, video: p.midia.caminho };
  }

  async function publicar(productId: string): Promise<void> {
    try {
      const p = await d.agenda.payloadDeTeste(productId, 'instagram_reels'); // confere o preço de novo se passou de 60 min
      const r = await d.instagram.enviar(p);
      await setFlag(d.db, 'instagram_1o_reel', true);
      await setFlag(d.db, 'canal_instagram_reels', true);
      d.log({ type: 'instagram.primeiro_reel', mediaId: r.mediaId, permalink: r.permalink, productId });
      await d.notify(`✅ 1º Reel publicado: ${r.permalink ?? `id ${r.mediaId}`}
Canal de Reels ligado: os próximos saem pela agenda.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      d.log({ type: 'instagram.primeiro_reel_falhou', productId, err: msg });
      await d.notify(`❌ O 1º Reel não saiu: ${msg.slice(0, 300)}
O canal continua desligado.`);
    }
  }

  /** Botões `ig:1:<productId>` e `ig:1:nao`. */
  async function callback(data: string): Promise<string | null> {
    if (data === 'ig:1:nao') return 'Ok: o 1º Reel não sai agora';
    const m = /^ig:1:([0-9a-f-]{36})$/.exec(data);
    if (!m) return null;
    if ((await getFlags(d.db)).instagram_1o_reel) return 'O 1º Reel já foi publicado';
    if (rodando) return 'O 1º Reel já está sendo publicado';
    rodando = publicar(m[1]!).finally(() => {
      rodando = null;
    });
    return 'Publicando o 1º Reel… aviso aqui quando sair (pode levar uns minutos)';
  }

  return { previa, callback, aguardar: async () => void (await rodando) };
}

export type InstagramPrimeiro = ReturnType<typeof createInstagramPrimeiro>;

/**
 * Botões do Telegram dos canais (P14). Devolve o texto da resposta, ou null se o dado não é daqui.
 * - `canal:<canal>:retomar` → retoma o canal pausado
 * - `wa:real:sim` / `wa:real:nao` → aprova (ou não) apontar o WhatsApp para o grupo real, depois do teste
 */
export function canaisCallback(d: CanaisDeps, primeiro?: InstagramPrimeiro): (data: string) => Promise<string | null> {
  return async (data) => {
    if (primeiro && data.startsWith('ig:1:')) return primeiro.callback(data);
    const m = /^canal:([a-z_]+):retomar$/.exec(data);
    if (m) {
      if (!(CHANNELS as readonly string[]).includes(m[1]!)) return 'Canal desconhecido';
      const c = m[1] as Channel;
      if (c === 'whatsapp') {
        const conexao = await d.whatsapp.conexao().catch((e) => `erro: ${e instanceof Error ? e.message : String(e)}`);
        if (conexao !== 'open') return `Ainda desconectado (${conexao}). Reconecte o chip e tente de novo.`;
      }
      if (c === 'instagram_reels' && !(await getFlags(d.db)).instagram_1o_reel) return 'Falta aprovar o 1º Reel no Telegram: nada mudou';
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
 * - GET  /v1/channels/instagram_reels    → configurado, teto e o último limite devolvido pela API (P15)
 * - POST /v1/channels/instagram_reels/previa → manda a prévia do 1º Reel ao Telegram e pergunta (só admin, P15)
 * - POST /v1/channels/:canal/retomar     → retoma um canal pausado (só admin)
 */
export function registerCanaisRoutes(app: FastifyInstance, d: CanaisDeps, primeiro: InstagramPrimeiro): void {
  app.get('/v1/channels/whatsapp', async () => d.whatsapp.status());
  app.get('/v1/channels/instagram_reels', async () => ({ ...d.instagram.status(), primeiroReel: (await getFlags(d.db)).instagram_1o_reel }));

  app.post('/v1/channels/instagram_reels/previa', async (req) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const { productId } = testeBody.parse(req.body);
    return { ok: true, ...(await primeiro.previa(productId)) };
  });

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
    if (canal === 'instagram_reels' && !(await getFlags(d.db)).instagram_1o_reel) throw new RuleError(403, 'primeiro_reel_pelo_telegram');
    return { retomados: await d.agenda.retomarCanal(canal as Channel) };
  });
}
