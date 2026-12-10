import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseQuizArgs, resolveTopic } from "../src/bot/handlers.ts";
import { loadConfig } from "../src/config.ts";
import { flattenTopics } from "../src/db/seed-data.ts";
import { importQuestionsFile, parseImportFile, resolveTopicPath } from "../src/import/importer.ts";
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

describe("question import (Q6)", () => {
  const csv = [
    "topic_path,text,option_1,option_2,option_3,option_4,option_5,correct_index,explanation,difficulty",
    'Biology > Genetics,"What is the probability of $aa$ from $Aa \\times Aa$?",1/4,1/2,3/4,0,1,0,Punnett square,2',
    "chemistry,Which gas is \\ce{CO2}?,carbon dioxide,water,oxygen,,,A,,",
    "chemistry,Too few options?,a,b,,,,0,,",
    "astrology,Unknown topic?,a,b,c,,,0,,",
    "physics,Bad latex $\\frac{1}{$?,a,b,c,,,0,,",
    'Biology > Genetics,"What is the probability of $aa$ from $Aa \\times Aa$?",1/4,1/2,3/4,0,1,0,dup,2',
  ].join("\n");

  it("parses CSV with letter or index answers", () => {
    const rows = parseImportFile(Buffer.from(csv), "q.csv") as { options: string[]; correct_index: number }[];
    expect(rows).toHaveLength(6);
    expect(rows[0]!.options).toHaveLength(5);
    expect(rows[1]!.correct_index).toBe(0);
  });

  it("validates, reports and imports", async () => {
    const repo = new MemoryRepo();
    const report = await importQuestionsFile(repo, Buffer.from(csv), "q.csv", {
      mediaDir: "./data/test-media",
      createdByTg: null,
    });
    expect(report.total).toBe(6);
    expect(report.imported).toBe(2);
    expect(report.duplicates).toEqual([6]);
    expect(report.invalid.map((x) => x.row)).toEqual([3, 4, 5]);
    expect(report.invalid[1]!.error).toContain("unknown topic");
    expect(report.invalid[2]!.error).toContain("LaTeX");
    expect(repo.questions).toHaveLength(2);
    expect(repo.questions[1]!.correctOptionId).toBe("o1");
  });

  it("accepts JSON (array or {questions}) and data-URI images", async () => {
    const png = Buffer.from(
      "89504e470d0a1a0a0000000d49484452000000020000000308060000009b7b2a6c0000000d4944415478da6360000002000105fbe0ff0000000049454e44ae426082",
      "hex",
    );
    const json = JSON.stringify({
      questions: [
        {
          topic_path: "physics.mechanics",
          text: "Unit of force?",
          options: ["N", "J", "W"],
          correct_index: 0,
          image: `data:image/png;base64,${png.toString("base64")}`,
        },
        {
          topic_path: "physics",
          text: "Bad image?",
          options: ["a", "b", "c"],
          correct_index: 0,
          image: "ftp://x",
        },
      ],
    });
    const repo = new MemoryRepo();
    const report = await importQuestionsFile(repo, Buffer.from(json), "q.json", {
      mediaDir: "./data/test-media",
      createdByTg: "1",
    });
    expect(report.imported).toBe(1);
    expect(report.invalid[0]!.error).toContain("image");
    expect(repo.media[0]).toMatchObject({ width: 2, height: 3, mime: "image/png" });
    expect(() => parseImportFile(Buffer.from('{"x":1}'), "q.json")).toThrow();
  });

  it("resolves topic paths by ltree path or name chain", () => {
    const repo = new MemoryRepo();
    expect(resolveTopicPath("biology.genetics", repo.topics)!.name).toBe("Genetics");
    expect(resolveTopicPath("Biology / Genetics / Mendelian Inheritance", repo.topics)!.slug).toBe(
      "mendelian",
    );
    expect(resolveTopicPath("Biology > Nope", repo.topics)).toBeUndefined();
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

describe("sample question bank", () => {
  it("samples/questions.sample.csv imports cleanly", async () => {
    const { readFileSync } = await import("node:fs");
    const file = readFileSync(new URL("../../../samples/questions.sample.csv", import.meta.url));
    const report = await importQuestionsFile(new MemoryRepo(), file, "questions.sample.csv", {
      mediaDir: "./data/test-media",
      createdByTg: null,
    });
    expect(report.invalid).toEqual([]);
    expect(report.duplicates).toEqual([]);
    expect(report.imported).toBe(25);
  });
});
