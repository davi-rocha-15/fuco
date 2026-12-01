// Cliente mínimo da Evolution API v2.3.8 (P14). Só o que a doc oficial documenta e o canal precisa
// (docs/integrations/evolution.md, conferido em 2026-12-01 em docs.evolutionfoundation.com.br):
//   GET  /instance/connectionState/{instance} → {"instance": {"instanceName", "state": "open|close|connecting"}}
//   POST /message/sendMedia/{instance}       multipart: number, mediatype=image, file (binário), caption, fileName
//   (a spec da doc chama o binário de `media`; a 2.3.8 usa multer.single("file"): com `media` responde
//    500 "Unexpected field". Conferido no código da imagem em 2026-12-01.)
// De propósito NÃO existe aqui: criar grupo, adicionar/remover participante, mandar texto avulso ou mensagem privada.
// Sem retry no envio: repetir pode duplicar a mensagem no grupo.

/** JID de grupo do WhatsApp. Qualquer outra coisa (número, @s.whatsapp.net) é recusada antes de chamar a rede. */
export const GRUPO_JID = /^\d{5,}(-\d+)?@g\.us$/;

export class EvolutionError extends Error {
  constructor(
    readonly op: 'connectionState' | 'sendMedia',
    readonly status: number | null,
    message: string,
  ) {
    super(message);
    this.name = 'EvolutionError';
  }
}

export interface EvolutionClient {
  connectionState(): Promise<string>;
  sendImage(groupJid: string, img: { bytes: Uint8Array; fileName: string; mimeType: string }, caption: string): Promise<{ externalId: string | null }>;
}

export function createEvolutionClient(o: { baseUrl: string; apiKey: string; instance: string; timeoutMs?: number; fetch?: typeof fetch }): EvolutionClient {
  const f = o.fetch ?? fetch;
  const base = o.baseUrl.replace(/\/+$/, '');
  const inst = encodeURIComponent(o.instance);
  const timeout = o.timeoutMs ?? 30_000;

  async function call(op: EvolutionError['op'], path: string, init: RequestInit): Promise<unknown> {
    let res: Response;
    try {
      res = await f(`${base}${path}`, { ...init, headers: { apikey: o.apiKey, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      throw new EvolutionError(op, null, `rede: ${e instanceof Error ? e.message : String(e)}`);
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = (body as { error?: { message?: string }; response?: { message?: unknown } } | null)?.error?.message ?? JSON.stringify((body as { response?: unknown } | null)?.response ?? '').slice(0, 200);
      throw new EvolutionError(op, res.status, `HTTP ${res.status}: ${msg}`);
    }
    return body;
  }

  return {
    async connectionState() {
      const b = (await call('connectionState', `/instance/connectionState/${inst}`, { method: 'GET' })) as { instance?: { state?: string } } | null;
      return b?.instance?.state ?? 'desconhecido';
    },

    async sendImage(groupJid, img, caption) {
      if (!GRUPO_JID.test(groupJid)) throw new EvolutionError('sendMedia', null, 'destino não é um grupo (@g.us): recusado');
      const form = new FormData();
      form.set('number', groupJid);
      form.set('mediatype', 'image');
      form.set('caption', caption);
      form.set('fileName', img.fileName);
      form.set('file', new Blob([img.bytes], { type: img.mimeType }), img.fileName);
      const b = (await call('sendMedia', `/message/sendMedia/${inst}`, { method: 'POST', body: form })) as { key?: { id?: unknown } } | null;
      return { externalId: typeof b?.key?.id === 'string' ? b.key.id : null };
    },
  };
}
