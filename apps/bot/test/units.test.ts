import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseQuizArgs, resolveTopic } from "../src/bot/handlers.ts";
import { loadConfig } from "../src/config.ts";
import { flattenTopics } from "../src/db/seed-data.ts";
import { Metrics } from "../src/metrics.ts";
import { MemoryRepo } from "../src/repo/memory.ts";
import { messageLink } from "../src/runtime/game-runtime.ts";
import { signCallback, verifyCallback } from "../src/telegram/callback.ts";
import { OutboundQueue } from "../src/telegram/outbound-queue.ts";

const S = "secret-secret-secret";

describe("signed callback data (A2)", () => {
  it("round-trips and stays ≤ 64 bytes", () => {
    const raw = signCallback(S, { kind: "a", shortId: "AbCd1234", qIndex: 19, optionIndex: 6 });
    expect(Buffer.byteLength(raw)).toBeLessThanOrEqual(64);
    expect(verifyCallback(S, raw)).toEqual({ kind: "a", shortId: "AbCd1234", qIndex: 19, optionIndex: 6 });
    for (const kind of ["r", "l", "s", "c", "p"] as const) {
      expect(verifyCallback(S, signCallback(S, { kind, shortId: "AbCd1234" }))).toEqual({
        kind,
        shortId: "AbCd1234",
      });
    }
  });
  it("rejects tampering, other secrets and malformed data", () => {
    const raw = signCallback(S, { kind: "a", shortId: "AbCd1234", qIndex: 1, optionIndex: 2 });
    expect(verifyCallback(S, raw.replace(":2:", ":3:"))).toBeNull();
    expect(verifyCallback("other-secret-xxxxxxx", raw)).toBeNull();
    expect(verifyCallback(S, "nonsense")).toBeNull();
    expect(verifyCallback(S, "a:AbCd1234:1:2")).toBeNull();
    expect(verifyCallback(S, "x".repeat(70))).toBeNull();
    const badKind = "z:AbCd1234";
    expect(
      verifyCallback(S, `${badKind}:${signCallback(S, { kind: "r", shortId: "AbCd1234" }).split(":")[2]}`),
    ).toBeNull();
    expect(() => signCallback(S, { kind: "r", shortId: "x".repeat(60) })).toThrow();
  });
});

describe("outbound queue (N2)", () => {
  beforeEach(() => vi.useFakeTimers({ now: 0 }));
  afterEach(() => vi.useRealTimers());

  it("keeps group calls within burst 2 / 3 s spacing and 20 per minute", async () => {
    const q = new OutboundQueue(undefined, new Metrics());
    const at: number[] = [];
    const jobs = Array.from({ length: 30 }, () => q.run(-100, async () => at.push(Date.now())));
    await vi.advanceTimersByTimeAsync(200_000);
    await Promise.all(jobs);
    expect(at).toHaveLength(30);
    expect(at.slice(0, 3)).toEqual([0, 0, 3000]);
    for (let i = 0; i < at.length; i++) {
      expect(at.filter((x) => x >= at[i]! && x < at[i]! + 60_000).length).toBeLessThanOrEqual(20);
    }
  });

  it("spaces private chats by 1 s and propagates errors", async () => {
    const q = new OutboundQueue();
    const at: number[] = [];
    const a = q.run(42, async () => at.push(Date.now()));
    const b = q
      .run(42, async () => {
        throw new Error("boom");
      })
      .catch((e: Error) => e);
    const c = q.run(42, async () => at.push(Date.now()));
    expect(q.pending(42)).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(5_000);
    await a;
    expect((await b).message).toBe("boom");
    await c;
    expect(at).toEqual([0, 2000]);
  });

  it("caps the global rate", async () => {
    const q = new OutboundQueue({
      groupBurst: 2,
      groupIntervalMs: 3000,
      groupWindowMax: 20,
      windowMs: 60000,
      privateIntervalMs: 1000,
      globalPerSecond: 3,
    });
    const at: number[] = [];
    const jobs = [1, 2, 3, 4, 5].map((chat) => q.run(chat, async () => at.push(Date.now())));
    await vi.advanceTimersByTimeAsync(3_000);
    await Promise.all(jobs);
    expect(at.filter((x) => x < 1000)).toHaveLength(3);
  });
});

describe("command parsing & topics", () => {
  const repo = new MemoryRepo();
  it("parses /quiz arguments", () => {
    expect(parseQuizArgs("10 bio")).toEqual({ count: 10, topic: "bio", badCount: false });
    expect(parseQuizArgs("")).toEqual({ count: undefined, topic: "", badCount: false });
    expect(parseQuizArgs("7 chem")).toMatchObject({ badCount: true, topic: "chem" });
    expect(parseQuizArgs("mendelian inheritance")).toMatchObject({ topic: "mendelian inheritance" });
  });
  it("resolves topic aliases, names and mixed", () => {
    expect(resolveTopic("", repo.topics)).toBeNull();
    expect(resolveTopic("mixed", repo.topics)).toBeNull();
    expect(resolveTopic("bio", repo.topics)!.path).toBe("biology");
    expect(resolveTopic("Genetics", repo.topics)!.path).toBe("biology.genetics");
    expect(resolveTopic("mendel", repo.topics)!.path).toBe("biology.genetics.mendelian");
    expect(resolveTopic("astrology", repo.topics)).toBeUndefined();
    expect(flattenTopics().filter((t) => !t.path.includes("."))).toHaveLength(6);
  });
  it("builds message links", () => {
    expect(messageLink("-1001234567890", 55)).toBe("https://t.me/c/1234567890/55");
  });
});

describe("config", () => {
  it("validates env", () => {
    const base = {
      BOT_TOKEN: "123:abcdefghij",
      CALLBACK_HMAC_SECRET: "x".repeat(20),
      DATABASE_URL: "postgres://x",
      REDIS_URL: "redis://x",
    };
    expect(loadConfig(base).PORT).toBe(3000);
    expect(() => loadConfig({ ...base, BOT_TOKEN: "" })).toThrow(/BOT_TOKEN/);
    expect(() => loadConfig({ ...base, WEBHOOK_URL: "https://bot.example.com" })).toThrow(/WEBHOOK_SECRET/);
  });
});
