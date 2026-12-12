import type { GameState } from "@imat/core";
import type { Redis } from "ioredis";

/** Adapter-side data stored next to the engine state (message ids, prepared questions, etc.). */
export interface GameMeta {
  groupId: string;
  starterName: string;
  lobbyMessageId: number | null;
  /** Group timezone for lobby texts. */
  tz?: string;
  /** Serverless lobby-edit throttle. */
  lobbyEditedAt?: number;
  lobbyEditPending?: boolean;
  questionMessageIds: Record<number, number>;
  /** Pre-selected questions (lobby phase) with option order, used at start. */
  pool: {
    questionId: string;
    versionId: string;
    optionIds: string[];
    correctOptionId: string;
    topicLabel: string;
  }[];
}

export interface Snapshot {
  state: GameState;
  meta: GameMeta;
  savedAt: number;
}

export interface SnapshotStore {
  save(s: Snapshot): Promise<void>;
  remove(gameId: string): Promise<void>;
  listActive(): Promise<Snapshot[]>;
  /** The unfinished game of a chat, if any. */
  getByChat(chatId: string): Promise<Snapshot | null>;
}

export class MemorySnapshotStore implements SnapshotStore {
  data = new Map<string, string>();
  async save(s: Snapshot): Promise<void> {
    this.data.set(s.state.gameId, JSON.stringify(s));
  }
  async remove(gameId: string): Promise<void> {
    this.data.delete(gameId);
  }
  async listActive(): Promise<Snapshot[]> {
    return [...this.data.values()].map((v) => JSON.parse(v) as Snapshot);
  }
  async getByChat(chatId: string): Promise<Snapshot | null> {
    return (await this.listActive()).find((s) => s.state.chatId === chatId) ?? null;
  }
}

const KEY = (id: string) => `imat:game:${id}`;
const ACTIVE = "imat:games:active";
const CHAT = (chatId: string) => `imat:chat:${chatId}`;

/** Redis-backed live game snapshots for crash recovery (R8). */
export class RedisSnapshotStore implements SnapshotStore {
  constructor(private readonly redis: Redis) {}

  async save(s: Snapshot): Promise<void> {
    await this.redis
      .multi()
      .set(KEY(s.state.gameId), JSON.stringify(s), "EX", 24 * 3600)
      .sadd(ACTIVE, s.state.gameId)
      .set(CHAT(s.state.chatId), s.state.gameId, "EX", 24 * 3600)
      .exec();
  }

  async remove(gameId: string): Promise<void> {
    await this.redis.multi().del(KEY(gameId)).srem(ACTIVE, gameId).exec();
  }

  async getByChat(chatId: string): Promise<Snapshot | null> {
    const id = await this.redis.get(CHAT(chatId));
    const raw = id ? await this.redis.get(KEY(id)) : null;
    return raw ? (JSON.parse(raw) as Snapshot) : null;
  }

  async listActive(): Promise<Snapshot[]> {
    const ids = await this.redis.smembers(ACTIVE);
    const out: Snapshot[] = [];
    for (const id of ids) {
      const raw = await this.redis.get(KEY(id));
      if (raw) out.push(JSON.parse(raw) as Snapshot);
      else await this.redis.srem(ACTIVE, id);
    }
    return out;
  }
}
