import { afterAll, describe, expect, it } from "vitest";
import { RenderPool, RenderQueueFullError, RenderTimeoutError } from "../src/index.ts";
import { samples } from "./samples.ts";

describe("RenderPool", () => {
  const pool = new RenderPool({ size: 2, timeoutMs: 4000 });
  afterAll(() => pool.close());

  it("renders cards in worker threads", async () => {
    await pool.warmup();
    const [a, b] = await Promise.all([
      pool.renderQuestion(samples.math!),
      pool.renderQuestion(samples.chemistry!),
    ]);
    expect(a.png.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect(a.width).toBe(1080);
    expect(b.mathErrors).toEqual([]);
    const r = await pool.renderResults({
      subtitle: "x",
      rows: [{ rank: 1, name: "A", points: 1, correct: 1, total: 1, avgMs: 1 }],
    });
    expect(r.height).toBeGreaterThan(500);
  });

  it("kills a runaway job at the timeout and keeps serving other jobs", async () => {
    const small = new RenderPool({ size: 1, timeoutMs: 300 });
    await expect(small.spin(5_000)).rejects.toBeInstanceOf(RenderTimeoutError);
    expect(small.stats.timeouts).toBe(1);
    expect(small.stats.restarts).toBe(1);
    const ok = await small.spin(10);
    expect(ok).toBeDefined();
    await small.close();
  });

  it("rejects when the queue is full and after close", async () => {
    const tiny = new RenderPool({ size: 1, timeoutMs: 5000, maxQueue: 1 });
    await tiny.warmup();
    const busy = tiny.spin(200);
    const queued = tiny.spin(10);
    await expect(tiny.spin(10)).rejects.toBeInstanceOf(RenderQueueFullError);
    await busy;
    await queued;
    await tiny.close();
    await expect(tiny.spin(1)).rejects.toThrow("closed");
  });
});
