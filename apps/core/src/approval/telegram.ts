// Cliente mínimo da Telegram Bot API (P11). Só saída: a Fuçô chama api.telegram.org, nunca é chamada.
// Métodos conferidos em https://core.telegram.org/bots/api (docs/integrations/telegram.md).
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';

export interface InlineKeyboard {
  inline_keyboard: { text: string; callback_data: string }[][];
}

export interface TgUser {
  id: number;
}
export interface TgChat {
  id: number;
}
export interface TgMessage {
  message_id: number;
  chat: TgChat;
  from?: TgUser;
  text?: string;
}
export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}
export interface TgUpdate {
  update_id: number;
  callback_query?: TgCallbackQuery;
  message?: TgMessage;
}

/** `network` = não chegou (queda, timeout); `api` = o Telegram respondeu erro. */
export class TelegramError extends Error {
  constructor(
    readonly kind: 'network' | 'api',
    message: string,
    readonly code?: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'TelegramError';
  }
}

export interface TelegramOptions {
  token: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Tentativas por chamada (rede, 5xx e 429). Padrão 4. */
  maxAttempts?: number;
  baseDelayMs?: number;
  /** Tempo máximo de uma chamada comum (getUpdates soma o timeout do long polling). */
  requestTimeoutMs?: number;
}

export interface TelegramClient {
  sendMessage(chatId: number, text: string, markup?: InlineKeyboard): Promise<TgMessage>;
  sendVideo(chatId: number, filePath: string, opts: { caption?: string }): Promise<TgMessage>;
  editMessageText(chatId: number, messageId: number, text: string, markup?: InlineKeyboard): Promise<unknown>;
  answerCallbackQuery(id: string, text?: string): Promise<true>;
  getUpdates(opts: { offset?: number; timeoutSec: number }): Promise<TgUpdate[]>;
  deleteWebhook(): Promise<true>;
}

const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createTelegramClient(opts: TelegramOptions): TelegramClient {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? sleepReal;
  const maxAttempts = opts.maxAttempts ?? 4;
  const baseDelay = opts.baseDelayMs ?? 500;
  const timeoutMs = opts.requestTimeoutMs ?? 60_000;
  // O token vai na URL: qualquer texto de erro passa por aqui antes de sair.
  const scrub = (s: string) => s.split(opts.token).join('[token]').replace(/bot\d+:[\w-]+/g, 'bot[token]');

  async function call<T>(method: string, body: () => string | FormData, headers: Record<string, string>, extraTimeoutMs = 0): Promise<T> {
    let last: TelegramError | undefined;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let wait = baseDelay * 2 ** (attempt - 1);
      try {
        const res = await doFetch(`https://api.telegram.org/bot${opts.token}/${method}`, {
          method: 'POST',
          headers,
          body: body(),
          signal: AbortSignal.timeout(timeoutMs + extraTimeoutMs),
        });
        const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number } } | null;
        if (json?.ok) return json.result as T;
        const code = json?.error_code ?? res.status;
        const retryAfter = json?.parameters?.retry_after;
        last = new TelegramError('api', scrub(`${method}: ${code} ${json?.description ?? 'erro'}`), code, retryAfter);
        if (code === 429) wait = Math.max(wait, (retryAfter ?? 1) * 1000);
        else if (code < 500) throw last; // 4xx: repetir não adianta
      } catch (e) {
        if (e instanceof TelegramError && e.kind === 'api' && (e.code ?? 0) < 500 && e.code !== 429) throw e;
        if (!(e instanceof TelegramError)) last = new TelegramError('network', scrub(`${method}: ${e instanceof Error ? e.message : String(e)}`));
      }
      if (attempt < maxAttempts) await sleep(wait);
    }
    throw last!;
  }

  const json = <T>(method: string, params: object, extraTimeoutMs = 0) =>
    call<T>(method, () => JSON.stringify(params), { 'content-type': 'application/json' }, extraTimeoutMs);

  return {
    sendMessage: (chatId, text, markup) =>
      json('sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true }, ...(markup ? { reply_markup: markup } : {}) }),
    async sendVideo(chatId, filePath, o) {
      const bytes = await readFile(filePath);
      return call<TgMessage>(
        'sendVideo',
        () => {
          const fd = new FormData();
          fd.set('chat_id', String(chatId));
          if (o.caption) fd.set('caption', o.caption);
          fd.set('supports_streaming', 'true');
          fd.set('video', new File([new Uint8Array(bytes)], basename(filePath), { type: 'video/mp4' }));
          return fd;
        },
        {},
        120_000, // upload de até 50 MB
      );
    },
    editMessageText: (chatId, messageId, text, markup) =>
      json('editMessageText', { chat_id: chatId, message_id: messageId, text, link_preview_options: { is_disabled: true }, reply_markup: markup ?? { inline_keyboard: [] } }),
    answerCallbackQuery: (id, text) => json('answerCallbackQuery', { callback_query_id: id, ...(text ? { text: text.slice(0, 200) } : {}) }),
    getUpdates: ({ offset, timeoutSec }) =>
      json('getUpdates', { ...(offset !== undefined ? { offset } : {}), timeout: timeoutSec, allowed_updates: ['callback_query', 'message'] }, timeoutSec * 1000),
    deleteWebhook: () => json('deleteWebhook', {}),
  };
}
