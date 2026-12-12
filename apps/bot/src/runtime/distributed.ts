import { randomUUID } from "node:crypto";
import type { TimerKind } from "@imat/core";
import type { Redis } from "ioredis";

/** Timers that survive between serverless invocations. */
export interface GameTimer {
  chatId: string;
  gameId: string;
  kind: TimerKind | "lobbyEdit";
  qIndex: number;
  at: number;
}

export interface TimerScheduler {
  schedule(timer: GameTimer): Promise<void>;
}

/** Mutual exclusion per chat across function instances. */
export interface ChatLock {
  acquire(chatId: string): Promise<() => Promise<void>>;
}

export interface Distributed {
  lock: ChatLock;
  scheduler: TimerScheduler;
}

export class MemoryChatLock implements ChatLock {
  private tails = new Map<string, Promise<void>>();
  async acquire(chatId: string): Promise<() => Promise<void>> {
    const prev = this.tails.get(chatId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => (release = r));
    this.tails.set(
      chatId,
      prev.then(() => next),
    );
    await prev;
    return async () => release();
  }
}

const RELEASE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) end return 0`;

export class RedisChatLock implements ChatLock {
  constructor(
    private readonly redis: Redis,
    private readonly ttlMs = 60_000,
    private readonly waitMs = 45_000,
  ) {}

  async acquire(chatId: string): Promise<() => Promise<void>> {
    const key = `imat:lock:${chatId}`;
    const token = randomUUID();
    const deadline = Date.now() + this.waitMs;
    let delay = 40;
    while ((await this.redis.set(key, token, "PX", this.ttlMs, "NX")) !== "OK") {
      if (Date.now() > deadline) throw new Error(`could not lock chat ${chatId}`);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 1.5, 300);
    }
    return async () => {
      await this.redis.eval(RELEASE, 1, key, token);
    };
  }
}
