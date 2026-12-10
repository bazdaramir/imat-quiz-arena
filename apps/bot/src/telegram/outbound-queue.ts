import type { Metrics } from "../metrics.ts";

export interface QueueLimits {
  /** Group chats: token bucket capacity (burst) and refill interval. */
  groupBurst: number;
  groupIntervalMs: number;
  /** Group chats: hard cap of calls in any sliding window (Telegram: ~20 msgs+edits/min). */
  groupWindowMax: number;
  windowMs: number;
  /** Private chats: min spacing. */
  privateIntervalMs: number;
  /** Global calls per second across all chats. */
  globalPerSecond: number;
}

export const DEFAULT_LIMITS: QueueLimits = {
  groupBurst: 2,
  groupIntervalMs: 3_000,
  groupWindowMax: 20,
  windowMs: 60_000,
  privateIntervalMs: 1_000,
  globalPerSecond: 25,
};

interface Task {
  fn: () => Promise<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
}

interface ChatState {
  tasks: Task[];
  running: boolean;
  tokens: number;
  lastRefill: number;
  history: number[];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Central outbound queue (N2): FIFO per chat, token bucket + sliding window per chat, global rate.
 * 429 retries are handled below this queue by the auto-retry transformer. The queue never touches
 * game timing: a question's `opened_at` is taken when the send call returns.
 */
export class OutboundQueue {
  private chats = new Map<string, ChatState>();
  private globalHistory: number[] = [];

  constructor(
    private readonly limits: QueueLimits = DEFAULT_LIMITS,
    private readonly metrics?: Metrics,
  ) {}

  run<T>(chatId: string | number, fn: () => Promise<T>): Promise<T> {
    const key = String(chatId);
    let st = this.chats.get(key);
    if (!st) {
      st = {
        tasks: [],
        running: false,
        tokens: this.isGroup(key) ? this.limits.groupBurst : 1,
        lastRefill: Date.now(),
        history: [],
      };
      this.chats.set(key, st);
    }
    return new Promise<T>((resolve, reject) => {
      st!.tasks.push({ fn, resolve: resolve as (v: unknown) => void, reject });
      if (!st!.running) void this.drain(key, st!);
    });
  }

  pending(chatId: string | number): number {
    return this.chats.get(String(chatId))?.tasks.length ?? 0;
  }

  private isGroup(key: string): boolean {
    return key.startsWith("-");
  }

  private async drain(key: string, st: ChatState): Promise<void> {
    st.running = true;
    try {
      while (st.tasks.length > 0) {
        for (;;) {
          const wait = this.waitTime(key, st);
          if (wait <= 0) break;
          this.metrics?.inc("queue_waits_total");
          await sleep(wait);
        }
        this.take(key, st);
        const task = st.tasks.shift()!;
        try {
          task.resolve(await task.fn());
        } catch (e) {
          task.reject(e);
        }
      }
    } finally {
      st.running = false;
      if (st.tasks.length === 0 && st.history.length === 0) this.chats.delete(key);
    }
  }

  private waitTime(key: string, st: ChatState): number {
    const now = Date.now();
    const L = this.limits;
    let wait = 0;
    if (this.isGroup(key)) {
      const refill = Math.floor((now - st.lastRefill) / L.groupIntervalMs);
      if (refill > 0) {
        st.tokens = Math.min(L.groupBurst, st.tokens + refill);
        st.lastRefill += refill * L.groupIntervalMs;
      }
      if (st.tokens <= 0) wait = Math.max(wait, st.lastRefill + L.groupIntervalMs - now);
      st.history = st.history.filter((t) => t > now - L.windowMs);
      if (st.history.length >= L.groupWindowMax) wait = Math.max(wait, st.history[0]! + L.windowMs - now + 1);
    } else {
      const last = st.history[st.history.length - 1];
      st.history = last === undefined ? [] : [last];
      if (last !== undefined) wait = Math.max(wait, last + L.privateIntervalMs - now);
    }
    this.globalHistory = this.globalHistory.filter((t) => t > now - 1_000);
    if (this.globalHistory.length >= L.globalPerSecond)
      wait = Math.max(wait, this.globalHistory[0]! + 1_000 - now + 1);
    return wait;
  }

  private take(key: string, st: ChatState): void {
    const now = Date.now();
    if (this.isGroup(key)) {
      if (st.tokens === this.limits.groupBurst) st.lastRefill = now;
      st.tokens -= 1;
    }
    st.history.push(now);
    this.globalHistory.push(now);
  }
}
