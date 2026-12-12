import type { Redis } from "ioredis";

/** Small expiring key-value store for per-user session state (practice, daily challenge). */
export interface Kv {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
  /** Sets the key only if absent; true when this call created it. */
  once(key: string, ttlSec: number): Promise<boolean>;
}

export class MemoryKv implements Kv {
  private data = new Map<string, { v: string; until: number }>();
  async get<T>(key: string): Promise<T | null> {
    const e = this.data.get(key);
    if (!e || e.until < Date.now()) return null;
    return JSON.parse(e.v) as T;
  }
  async set(key: string, value: unknown, ttlSec: number): Promise<void> {
    this.data.set(key, { v: JSON.stringify(value), until: Date.now() + ttlSec * 1000 });
  }
  async del(key: string): Promise<void> {
    this.data.delete(key);
  }
  async once(key: string, ttlSec: number): Promise<boolean> {
    if ((await this.get(key)) !== null) return false;
    await this.set(key, 1, ttlSec);
    return true;
  }
}

export class RedisKv implements Kv {
  constructor(private readonly redis: Redis) {}
  async get<T>(key: string): Promise<T | null> {
    const raw = await this.redis.get(`imat:kv:${key}`);
    return raw === null ? null : (JSON.parse(raw) as T);
  }
  async set(key: string, value: unknown, ttlSec: number): Promise<void> {
    await this.redis.set(`imat:kv:${key}`, JSON.stringify(value), "EX", ttlSec);
  }
  async del(key: string): Promise<void> {
    await this.redis.del(`imat:kv:${key}`);
  }
  async once(key: string, ttlSec: number): Promise<boolean> {
    return (await this.redis.set(`imat:kv:${key}`, "1", "EX", ttlSec, "NX")) === "OK";
  }
}
