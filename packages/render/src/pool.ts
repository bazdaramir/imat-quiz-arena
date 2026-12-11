import { Worker } from "node:worker_threads";
import type { QuestionCardInput } from "./question-card.ts";
import type { ResultsCardInput } from "./results-card.ts";

export interface PoolOptions {
  /** Number of worker threads (default 2). */
  size?: number;
  /** Per-job time limit in ms (default 3000). The worker is killed and replaced on timeout. */
  timeoutMs?: number;
  /** V8 old-generation heap limit per worker in MB (default 256). */
  maxOldGenerationSizeMb?: number;
  /** Max queued jobs before new jobs are rejected (default 200). */
  maxQueue?: number;
}

export interface PoolResult {
  png: Buffer;
  width: number;
  height: number;
  mathErrors: string[];
  ms: number;
}

export class RenderTimeoutError extends Error {
  constructor(ms: number) {
    super(`render timed out after ${ms} ms`);
    this.name = "RenderTimeoutError";
  }
}

export class RenderQueueFullError extends Error {
  constructor() {
    super("render queue is full");
    this.name = "RenderQueueFullError";
  }
}

type Job =
  | { kind: "question"; input: QuestionCardInput }
  | { kind: "results"; input: ResultsCardInput }
  | { kind: "warmup" }
  | { kind: "spin"; ms: number };

interface Pending {
  id: number;
  job: Job;
  resolve: (r: PoolResult) => void;
  reject: (e: Error) => void;
}

interface Slot {
  worker: Worker;
  ready: boolean;
  busy: Pending | null;
  timer: ReturnType<typeof setTimeout> | null;
}

const ENTRY = new URL("./worker-entry.mjs", import.meta.url);

/**
 * Bounded pool of render worker threads. Isolates CPU-heavy and untrusted rendering (MathJax/Satori/
 * resvg) from the bot's event loop, with a hard time limit and heap limit per job.
 */
export class RenderPool {
  private slots: Slot[] = [];
  private queue: Pending[] = [];
  private seq = 0;
  private closed = false;
  readonly timeoutMs: number;
  stats = { completed: 0, failed: 0, timeouts: 0, restarts: 0 };

  constructor(private readonly opts: PoolOptions = {}) {
    this.timeoutMs = opts.timeoutMs ?? 3000;
    for (let i = 0; i < (opts.size ?? 2); i++) this.slots.push(this.spawn());
  }

  private spawn(): Slot {
    const worker = new Worker(ENTRY, {
      resourceLimits: { maxOldGenerationSizeMb: this.opts.maxOldGenerationSizeMb ?? 256 },
    });
    const slot: Slot = { worker, ready: false, busy: null, timer: null };
    worker.on(
      "message",
      (
        msg: { id: number; ok: boolean; error?: string; ready?: boolean } & Partial<PoolResult> & {
            png?: Uint8Array;
          },
      ) => {
        if (msg.ready) {
          slot.ready = true;
          this.pump();
          return;
        }
        const p = slot.busy;
        if (!p || p.id !== msg.id) return;
        this.finish(slot);
        if (msg.ok) {
          this.stats.completed++;
          p.resolve({
            png: Buffer.from(msg.png ?? new Uint8Array()),
            width: msg.width ?? 0,
            height: msg.height ?? 0,
            mathErrors: msg.mathErrors ?? [],
            ms: msg.ms ?? 0,
          });
        } else {
          this.stats.failed++;
          p.reject(new Error(msg.error ?? "render failed"));
        }
        this.pump();
      },
    );
    const onDeath = (err: Error) => {
      const p = slot.busy;
      this.finish(slot);
      this.replace(slot);
      if (p) {
        this.stats.failed++;
        p.reject(err);
      }
    };
    worker.on("error", onDeath);
    worker.on("exit", (code) => {
      if (!this.closed && this.slots.includes(slot)) onDeath(new Error(`render worker exited (${code})`));
    });
    return slot;
  }

  private finish(slot: Slot): void {
    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = null;
    slot.busy = null;
  }

  private replace(slot: Slot): void {
    const idx = this.slots.indexOf(slot);
    if (idx === -1 || this.closed) return;
    this.stats.restarts++;
    this.slots[idx] = this.spawn();
    void slot.worker.terminate().catch(() => undefined);
    this.pump();
  }

  private pump(): void {
    for (const slot of this.slots) {
      if (!slot.ready || slot.busy || this.queue.length === 0) continue;
      const p = this.queue.shift()!;
      slot.busy = p;
      slot.timer = setTimeout(() => {
        if (slot.busy !== p) return;
        this.stats.timeouts++;
        this.finish(slot);
        p.reject(new RenderTimeoutError(this.timeoutMs));
        this.replace(slot);
      }, this.timeoutMs);
      slot.worker.postMessage({ id: p.id, ...p.job });
    }
  }

  private run(job: Job): Promise<PoolResult> {
    if (this.closed) return Promise.reject(new Error("render pool is closed"));
    if (this.queue.length >= (this.opts.maxQueue ?? 200)) return Promise.reject(new RenderQueueFullError());
    return new Promise((resolve, reject) => {
      this.queue.push({ id: ++this.seq, job, resolve, reject });
      this.pump();
    });
  }

  renderQuestion(input: QuestionCardInput): Promise<PoolResult> {
    return this.run({ kind: "question", input });
  }

  renderResults(input: ResultsCardInput): Promise<PoolResult> {
    return this.run({ kind: "results", input });
  }

  /** Loads fonts and MathJax in every worker (first render is otherwise ~0.5 s slower). */
  async warmup(): Promise<void> {
    await Promise.all(this.slots.map(() => this.run({ kind: "warmup" })));
  }

  /** Test hook: occupies a worker for `ms` of busy CPU. */
  spin(ms: number): Promise<PoolResult> {
    return this.run({ kind: "spin", ms });
  }

  get queueLength(): number {
    return this.queue.length;
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const p of this.queue.splice(0)) p.reject(new Error("render pool closed"));
    await Promise.all(this.slots.map((s) => s.worker.terminate()));
  }
}
