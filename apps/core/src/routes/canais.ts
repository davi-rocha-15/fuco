import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AgendaService } from '../agenda/service.js';
import { CanalIndisponivel, EnvioRecusado } from '../channels/erros.js';
import type { WhatsappService } from '../channels/whatsapp.js';
import type { InstagramService } from '../channels/instagram.js';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { CHANNELS, media, renderJobs } from '../db/schema.js';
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
 * P15b: o 1º story. A prévia renderiza o StoryOferta (preço conferido há ≤ 60 min) e, pronto, manda o vídeo ao
 * Telegram com "Publicar o 1º story?". Só o botão publica (confere o preço de novo: igual ao do vídeo), e só depois
 * dele a flag `instagram_1o_story` e o canal `canal_instagram_stories` ligam.
 */
export function createStoryPrimeiro(d: CanaisDeps) {
  let rodando: Promise<void> | null = null;

  async function previa(productId: string): Promise<{ jobId: string }> {
    if (!d.instagram.configurado()) throw new RuleError(503, 'instagram_nao_configurado');
    if ((await getFlags(d.db)).instagram_1o_story) throw new RuleError(409, 'primeiro_story_ja_publicado');
    const j = await d.agenda.previaStory(productId);
    d.log({ type: 'instagram.story_previa_render', productId, jobId: j.id });
    return { jobId: j.id };
  }

  /** O render da prévia terminou (chamado pela rota de complete): vídeo + pergunta no Telegram. */
  async function pronta(jobId: string): Promise<void> {
    const [j] = await d.db
      .select({ productId: renderJobs.productId, props: renderJobs.props, path: media.path })
      .from(renderJobs)
      .innerJoin(media, eq(media.id, renderJobs.mediaId))
      .where(and(eq(renderJobs.id, jobId), eq(renderJobs.kind, 'story'), eq(renderJobs.status, 'done')));
    if (!j) return;
    const pr = j.props as { vitrineNumber: number; priceCents: number };
    await d.notifyVideo(join(d.mediaRoot, j.path), `Prévia do 1º story (#${pr.vitrineNumber}): é exatamente o vídeo que vai sair. Story não tem legenda.`);
    await d.notify(`📲 Prévia do 1º story (#${pr.vitrineNumber}) acima.\nNa hora de publicar eu confiro o preço de novo; se mudou, não sai.\nPublicar o 1º story?`, [
      [{ text: '✅ Publicar o 1º story', data: `igs:1:${jobId}` }, { text: '❌ Ainda não', data: 'igs:1:nao' }],
    ]);
  }

  async function publicar(jobId: string): Promise<void> {
    try {
      const [j] = await d.db.select({ productId: renderJobs.productId }).from(renderJobs).where(and(eq(renderJobs.id, jobId), eq(renderJobs.kind, 'story')));
      if (!j) throw new RuleError(404, 'job_not_found');
      const p = await d.agenda.payloadStoryDeTeste(j.productId, jobId); // recheck ≤ 60 min e preço igual ao do vídeo
      const r = await d.instagram.enviarStory(p);
      await setFlag(d.db, 'instagram_1o_story', true);
      await setFlag(d.db, 'canal_instagram_stories', true);
      d.log({ type: 'instagram.primeiro_story', mediaId: r.mediaId, permalink: r.permalink, productId: j.productId });
      await d.notify(`✅ 1º story publicado: ${r.permalink ?? `id ${r.mediaId}`}\nCanal de stories ligado: os próximos saem pela agenda (09:00, 12:30, 18:00, 21:00).`);
    } catch (e) {
      const msg = e instanceof RuleError ? e.reason : e instanceof Error ? e.message : String(e);
      d.log({ type: 'instagram.primeiro_story_falhou', jobId, err: msg });
      await d.notify(`❌ O 1º story não saiu: ${msg.slice(0, 300)}\nO canal de stories continua desligado.`);
    }
  }

  /** Botões `igs:1:<jobId>` e `igs:1:nao`. */
  async function callback(data: string): Promise<string | null> {
    if (data === 'igs:1:nao') return 'Ok: o 1º story não sai agora';
    const m = /^igs:1:([0-9a-f-]{36})$/.exec(data);
    if (!m) return null;
    if ((await getFlags(d.db)).instagram_1o_story) return 'O 1º story já foi publicado';
    if (rodando) return 'O 1º story já está sendo publicado';
    rodando = publicar(m[1]!).finally(() => {
      rodando = null;
    });
    return 'Publicando o 1º story… aviso aqui quando sair (pode levar uns minutos)';
  }

  return { previa, pronta, callback, aguardar: async () => void (await rodando) };
}

export type StoryPrimeiro = ReturnType<typeof createStoryPrimeiro>;

/**
 * Botões do Telegram dos canais (P14). Devolve o texto da resposta, ou null se o dado não é daqui.
 * - `canal:<canal>:retomar` → retoma o canal pausado
 * - `wa:real:sim` / `wa:real:nao` → aprova (ou não) apontar o WhatsApp para o grupo real, depois do teste
 */
export function canaisCallback(d: CanaisDeps, primeiro?: InstagramPrimeiro, story?: StoryPrimeiro): (data: string) => Promise<string | null> {
  return async (data) => {
    if (primeiro && data.startsWith('ig:1:')) return primeiro.callback(data);
    if (story && data.startsWith('igs:1:')) return story.callback(data);
    const m = /^canal:([a-z_]+):retomar$/.exec(data);
    if (m) {
      if (!(CHANNELS as readonly string[]).includes(m[1]!)) return 'Canal desconhecido';
      const c = m[1] as Channel;
      if (c === 'whatsapp') {
        const conexao = await d.whatsapp.conexao().catch((e) => `erro: ${e instanceof Error ? e.message : String(e)}`);
        if (conexao !== 'open') return `Ainda desconectado (${conexao}). Reconecte o chip e tente de novo.`;
      }
      if (c === 'instagram_reels' && !(await getFlags(d.db)).instagram_1o_reel) return 'Falta aprovar o 1º Reel no Telegram: nada mudou';
      if (c === 'instagram_stories' && !(await getFlags(d.db)).instagram_1o_story) return 'Falta aprovar o 1º story no Telegram: nada mudou';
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
 * - GET  /v1/channels/instagram_stories  → configurado, teto, último limite e se o 1º story já saiu (P15b)
 * - POST /v1/channels/instagram_stories/previa → renderiza o 1º story; pronto, vai ao Telegram com a pergunta (P15b)
 * - POST /v1/channels/:canal/retomar     → retoma um canal pausado (só admin)
 */
export function registerCanaisRoutes(app: FastifyInstance, d: CanaisDeps, primeiro: InstagramPrimeiro, story: StoryPrimeiro): void {
  app.get('/v1/channels/instagram_stories', async () => ({ ...d.instagram.status(), primeiroStory: (await getFlags(d.db)).instagram_1o_story }));

  app.post('/v1/channels/instagram_stories/previa', async (req, reply) => {
    if (req.principal.role !== 'admin') throw new RuleError(403, 'admin_only');
    const { productId } = testeBody.parse(req.body);
    return reply.code(202).send({ ok: true, ...(await story.previa(productId)), aviso: 'o vídeo chega no Telegram quando o render terminar' });
  });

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
    if (canal === 'instagram_stories' && !(await getFlags(d.db)).instagram_1o_story) throw new RuleError(403, 'primeiro_story_pelo_telegram');
    return { retomados: await d.agenda.retomarCanal(canal as Channel) };
  });
}
