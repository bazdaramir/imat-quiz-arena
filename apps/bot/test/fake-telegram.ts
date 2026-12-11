/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Bot } from "grammy";
import type { Update } from "grammy/types";

export interface RecordedCall {
  method: string;
  payload: any;
  at: number;
}

export const BOT_INFO = {
  id: 999,
  is_bot: true as const,
  first_name: "IMAT Quiz Arena",
  username: "imat_test_bot",
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  supports_guest_queries: false,
  needs_inline_query_location: false,
  has_topic_sidebar: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

export const GROUP = { id: -1001234567890, type: "supergroup" as const, title: "IMAT 1405" };

/** Recorded-transport fake of the Telegram Bot API: no network, deterministic responses. */
export class FakeTelegram {
  calls: RecordedCall[] = [];
  admins = new Set<string>();
  private messageId = 100;
  private fileId = 1;
  failNext: string | null = null;

  install(bot: Bot<any>): void {
    bot.api.config.use(async (_prev, method, payload) => {
      if (this.failNext === method) {
        this.failNext = null;
        return { ok: false, error_code: 400, description: "Bad Request: simulated" } as any;
      }
      this.calls.push({ method, payload, at: Date.now() });
      return { ok: true, result: this.respond(method, payload as any) } as any;
    });
  }

  private message(p: any, extra: Record<string, unknown> = {}) {
    return {
      message_id: p.message_id ?? ++this.messageId,
      date: Math.floor(Date.now() / 1000),
      chat: {
        id: Number(p.chat_id),
        type: Number(p.chat_id) < 0 ? "supergroup" : "private",
        title: GROUP.title,
      },
      ...extra,
    };
  }

  private photo() {
    return [
      { file_id: `file_${this.fileId++}`, file_unique_id: `u${this.fileId}`, width: 1080, height: 1100 },
    ];
  }

  private respond(method: string, p: any): unknown {
    switch (method) {
      case "sendMessage":
        return this.message(p, { text: p.text });
      case "sendPhoto":
        return this.message(p, { photo: this.photo(), caption: p.caption });
      case "sendMediaGroup":
        return (p.media as unknown[]).map(() => this.message(p, { photo: this.photo() }));
      case "sendDocument":
        return this.message(p, { document: { file_id: `doc_${this.fileId++}`, file_unique_id: "d" } });
      case "editMessageText":
        return this.message(p, { text: p.text });
      case "editMessageMedia":
        return this.message(p, { photo: this.photo(), caption: p.media?.caption });
      case "getChatMember":
        return {
          status: this.admins.has(String(p.user_id)) ? "administrator" : "member",
          user: { id: p.user_id, is_bot: false, first_name: "x" },
        };
      default:
        return true;
    }
  }

  byMethod(method: string): RecordedCall[] {
    return this.calls.filter((c) => c.method === method);
  }

  /** Callback data of the answer buttons of the question message for qIndex. */
  answerButtons(qIndex: number): string[] | null {
    for (let i = this.calls.length - 1; i >= 0; i--) {
      const c = this.calls[i]!;
      if (c.method !== "sendPhoto") continue;
      const kb = c.payload.reply_markup?.inline_keyboard as { callback_data?: string }[][] | undefined;
      const data = kb?.[0]?.map((b) => b.callback_data ?? "") ?? [];
      if (data[0]?.startsWith("a:") && data[0].split(":")[2] === String(qIndex)) return data;
    }
    return null;
  }

  lobbyButtons(): Record<"ready" | "leave" | "start" | "cancel", string> {
    const lobby = this.calls.find(
      (c) => c.method === "sendMessage" && c.payload.reply_markup?.inline_keyboard,
    );
    const kb = lobby!.payload.reply_markup.inline_keyboard as { callback_data: string }[][];
    return {
      ready: kb[0]![0]!.callback_data,
      leave: kb[0]![1]!.callback_data,
      start: kb[1]![0]!.callback_data,
      cancel: kb[1]![1]!.callback_data,
    };
  }

  /** Callback data of the most recent button whose text contains `label` (sent to chatId). */
  button(label: string | RegExp, chatId?: number): string {
    for (let i = this.calls.length - 1; i >= 0; i--) {
      const c = this.calls[i]!;
      if (chatId !== undefined && Number(c.payload.chat_id) !== chatId) continue;
      const kb = c.payload.reply_markup?.inline_keyboard as
        { text: string; callback_data?: string }[][] | undefined;
      for (const row of kb ?? [])
        for (const b of row) {
          if (b.callback_data && (typeof label === "string" ? b.text.includes(label) : label.test(b.text)))
            return b.callback_data;
        }
    }
    throw new Error(`no button "${label}"`);
  }

  /** Text of the most recent sendMessage to chatId. */
  lastText(chatId: number): string {
    const c = [...this.calls]
      .reverse()
      .find((x) => x.method === "sendMessage" && Number(x.payload.chat_id) === chatId);
    return c?.payload.text ?? "";
  }

  toasts(): string[] {
    return this.byMethod("answerCallbackQuery").map((c) => c.payload.text ?? "");
  }

  lastToast(): string {
    const t = this.toasts();
    return t[t.length - 1] ?? "";
  }
}

let updateId = 1;

export function user(n: number) {
  return { id: 1000 + n, is_bot: false, first_name: `Player${n}`, username: `player${n}` };
}

export function commandUpdate(
  from: ReturnType<typeof user>,
  text: string,
  chat: { id: number; type: string; title?: string } = GROUP,
): Update {
  const cmd = text.split(" ")[0]!;
  return {
    update_id: updateId++,
    message: {
      message_id: updateId,
      date: Math.floor(Date.now() / 1000),
      chat: chat as any,
      from,
      text,
      entities: [{ type: "bot_command", offset: 0, length: cmd.length }],
    },
  } as Update;
}

export function callbackUpdate(
  from: ReturnType<typeof user>,
  data: string,
  chatId: number = GROUP.id,
): Update {
  return {
    update_id: updateId++,
    callback_query: {
      id: `cb${updateId}`,
      from,
      chat_instance: "ci",
      data,
      message: {
        message_id: 1,
        date: Math.floor(Date.now() / 1000),
        chat:
          chatId < 0
            ? { id: chatId, type: "supergroup", title: GROUP.title }
            : { id: chatId, type: "private", first_name: "x" },
      },
    },
  } as Update;
}

/** Counts group sends+edits in the worst 60 s sliding window. */
export function maxCallsPerMinute(calls: RecordedCall[], chatId: number): number {
  const relevant = calls
    .filter((c) => /^(send|edit)/.test(c.method) && Number(c.payload.chat_id) === chatId)
    .map((c) => c.at)
    .sort((a, b) => a - b);
  let max = 0;
  let j = 0;
  for (let i = 0; i < relevant.length; i++) {
    while (relevant[i]! - relevant[j]! >= 60_000) j++;
    max = Math.max(max, i - j + 1);
  }
  return max;
}
