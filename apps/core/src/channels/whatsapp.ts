// Publicador real do grupo de WhatsApp (P14), pela Evolution API v2.3.8.
//
// Travas da conta (a Evolution usa a API não oficial do WhatsApp: risco de bloqueio). Valem para TODO envio,
// inclusive o de teste, e não dependem da agenda:
//   - só envia para o grupo configurado: o de teste (WHATSAPP_GRUPO_TESTE_ID) até o Davi aprovar no Telegram
//     (flag whatsapp_grupo_real), depois o real (WHATSAPP_GRUPO_ID). Destino que não é `...@g.us` é recusado;
//   - nunca manda mensagem privada nem mexe em participantes (o cliente nem tem essas chamadas);
//   - intervalo mínimo entre mensagens, teto por dia e janela de silêncio (config/whatsapp.json);
//   - confere `connectionState` antes de cada envio. Desconectado ou erro no envio → CanalIndisponivel
//     (o despacho marca `failed`, pausa o canal e avisa no Telegram uma vez).
import { readFile } from 'node:fs/promises';
import { basename, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { desc, gte } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { whatsappEnvios } from '../db/schema.js';
import { getFlags } from '../services/flags.js';
import { bahiaInstante, bahiaMinutos } from '../agenda/config.js';
import type { Publisher, PublishPayload } from '../agenda/service.js';
import { bahiaDay } from '../time.js';
import { CanalIndisponivel, EnvioRecusado } from './erros.js';
import { GRUPO_JID, type EvolutionClient } from './evolution.js';

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const schema = z.object({
  fonte: z.string().optional(),
  intervaloMinMin: z.number().int().min(30),
  maxPorDia: z.number().int().min(1).max(6),
  silencio: z.object({ inicio: HHMM, fim: HHMM }),
  verificaConexaoMin: z.number().int().min(1),
});
export type WhatsappConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_WHATSAPP_PATH = fileURLToPath(new URL('../../../../config/whatsapp.json', import.meta.url));

export function loadWhatsappConfig(path: string = DEFAULT_WHATSAPP_PATH): WhatsappConfig {
  const r = schema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!r.success) throw new Error(`config/whatsapp.json inválido: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}

const min = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
export function emSilencioWhatsapp(cfg: WhatsappConfig, at: Date): boolean {
  const m = bahiaMinutos(at);
  const a = min(cfg.silencio.inicio);
  const b = min(cfg.silencio.fim);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}

export type Alvo = 'teste' | 'real';

export interface WhatsappDeps {
  db: Db;
  cfg: WhatsappConfig;
  evo: EvolutionClient | undefined;
  grupos: { teste: string | undefined; real: string | undefined };
  /** MEDIA_ROOT: o caminho da foto no banco é relativo a ele. */
  mediaRoot: string;
  now: () => Date;
  log: (o: Record<string, unknown>) => void;
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

export function createWhatsappPublisher(deps: WhatsappDeps) {
  const { db, cfg } = deps;

  async function alvoAtual(): Promise<Alvo> {
    return (await getFlags(db)).whatsapp_grupo_real ? 'real' : 'teste';
  }

  /** As travas da conta, na ordem. Recusa sem chamar rede. */
  async function travas(p: PublishPayload, alvo: Alvo): Promise<string> {
    const jid = deps.grupos[alvo];
    if (!deps.evo) throw new CanalIndisponivel('evolution_nao_configurada');
    if (!jid) throw new CanalIndisponivel(`grupo_${alvo}_nao_configurado`);
    if (!GRUPO_JID.test(jid)) throw new CanalIndisponivel('destino_nao_e_grupo');
    if (p.midia.tipo !== 'photo') throw new EnvioRecusado('so_foto');
    const links = p.texto.match(/https?:\/\/\S+/g) ?? [];
    if (links.length !== 1 || links[0] !== p.link) throw new EnvioRecusado('um_link_so');
    if (!/#publi\b/.test(p.texto)) throw new EnvioRecusado('sem_publi');
    const now = deps.now();
    if (emSilencioWhatsapp(cfg, now)) throw new EnvioRecusado('janela_silencio');
    // Toda tentativa conta (uma que falhou pode ter chegado ao grupo).
    const doDia = await db.select({ id: whatsappEnvios.id }).from(whatsappEnvios).where(gte(whatsappEnvios.at, bahiaInstante(bahiaDay(now), '00:00')));
    if (doDia.length >= cfg.maxPorDia) throw new EnvioRecusado('teto_diario_whatsapp');
    const [ultimo] = await db.select({ at: whatsappEnvios.at }).from(whatsappEnvios).orderBy(desc(whatsappEnvios.at)).limit(1);
    if (ultimo && now.getTime() - ultimo.at.getTime() < cfg.intervaloMinMin * 60_000) throw new EnvioRecusado('intervalo_minimo');
    return jid;
  }

  async function foto(caminho: string): Promise<{ bytes: Uint8Array; fileName: string; mimeType: string }> {
    const root = resolve(deps.mediaRoot);
    const abs = resolve(root, caminho);
    if (!abs.startsWith(root + sep)) throw new EnvioRecusado('midia_fora_do_disco');
    const mimeType = MIME[extname(abs).toLowerCase()];
    if (!mimeType) throw new EnvioRecusado('midia_nao_e_foto');
    try {
      return { bytes: await readFile(abs), fileName: basename(abs), mimeType };
    } catch {
      throw new EnvioRecusado('midia_sumiu');
    }
  }

  /** Envia 1 foto + texto ao grupo do alvo. `scheduleItemId` null = envio de teste fora da agenda. */
  async function enviar(p: PublishPayload, alvo: Alvo, scheduleItemId: string | null): Promise<{ externalId: string | null; alvo: Alvo }> {
    const jid = await travas(p, alvo);
    const img = await foto(p.midia.caminho);
    let state: string;
    try {
      state = await deps.evo!.connectionState();
    } catch (e) {
      throw new CanalIndisponivel(`evolution_fora: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (state !== 'open') throw new CanalIndisponivel(`desconectado:${state}`);
    const at = deps.now();
    try {
      const r = await deps.evo!.sendImage(jid, img, p.texto);
      await db.insert(whatsappEnvios).values({ at, groupJid: jid, alvo, scheduleItemId, ok: true, externalId: r.externalId });
      deps.log({ type: 'whatsapp.enviado', alvo, scheduleItemId, externalId: r.externalId });
      return { ...r, alvo };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await db.insert(whatsappEnvios).values({ at, groupJid: jid, alvo, scheduleItemId, ok: false, error: msg.slice(0, 500) });
      throw new CanalIndisponivel(`erro_envio: ${msg.slice(0, 200)}`);
    }
  }

  const publisher: Publisher = {
    dryRun: false,
    async publish(p) {
      const r = await enviar(p, await alvoAtual(), p.scheduleItemId);
      return { externalId: r.externalId };
    },
  };

  /** Resumo para o Painel/CLI: alvo, conexão e o que já saiu hoje. */
  async function status() {
    const now = deps.now();
    const hoje = await db.select().from(whatsappEnvios).where(gte(whatsappEnvios.at, bahiaInstante(bahiaDay(now), '00:00'))).orderBy(desc(whatsappEnvios.at));
    let conexao: string;
    try {
      conexao = deps.evo ? await deps.evo.connectionState() : 'nao_configurada';
    } catch (e) {
      conexao = `erro: ${e instanceof Error ? e.message : String(e)}`;
    }
    const alvo = await alvoAtual();
    return {
      alvo,
      grupoConfigurado: { teste: Boolean(deps.grupos.teste), real: Boolean(deps.grupos.real) },
      conexao,
      hoje: { enviados: hoje.filter((e) => e.ok).length, tentativas: hoje.length, max: cfg.maxPorDia },
      ultimo: hoje[0] ? { at: hoje[0].at.toISOString(), ok: hoje[0].ok, alvo: hoje[0].alvo } : null,
      travas: { intervaloMinMin: cfg.intervaloMinMin, maxPorDia: cfg.maxPorDia, silencio: cfg.silencio },
    };
  }

  return { publisher, enviar, alvoAtual, status, conexao: async () => (deps.evo ? deps.evo.connectionState() : 'nao_configurada') };
}

export type WhatsappService = ReturnType<typeof createWhatsappPublisher>;
