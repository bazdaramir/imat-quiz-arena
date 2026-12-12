import {
  type RenderPool,
  renderQuestionCard,
  renderResultsCard,
  questionCardKey,
  type QuestionCardInput,
  type ResultsCardInput,
} from "@imat/render";
import { InputFile } from "grammy";
import type { Message } from "grammy/types";
import type { Logger } from "../logger.ts";
import type { Metrics } from "../metrics.ts";
import type { QuestionContent, Repo } from "../repo/types.ts";

export interface Renderer {
  question(input: QuestionCardInput): Promise<{ png: Buffer }>;
  results(input: ResultsCardInput): Promise<{ png: Buffer }>;
}

/** Renders in the bounded worker pool (production): time/heap limits, never blocks the event loop. */
export function poolRenderer(pool: RenderPool): Renderer {
  return {
    question: (i) => pool.renderQuestion(i),
    results: (i) => pool.renderResults(i),
  };
}

/** In-process renderer (tests and scripts). */
export const defaultRenderer: Renderer = {
  question: (i) => renderQuestionCard(i),
  results: (i) => renderResultsCard(i),
};

export interface CardRef {
  versionId: string;
  optionIds: string[];
}

export interface Photo {
  key: string;
  /** Telegram file_id when cached, otherwise an upload. */
  input: string | InputFile;
  uploaded: boolean;
}

/**
 * Question/reveal/results cards. Rendered PNGs are kept in a small in-memory LRU; after the first
 * upload the Telegram file_id is stored in render_cache and reused (no re-upload).
 */
export class CardService {
  private png = new Map<string, Buffer>();
  private inflight = new Map<string, Promise<Buffer>>();
  private contents = new Map<string, QuestionContent>();

  constructor(
    private readonly repo: Repo,
    private readonly renderer: Renderer,
    private readonly log: Logger,
    private readonly metrics: Metrics,
  ) {}

  async loadContents(versionIds: string[]): Promise<Map<string, QuestionContent>> {
    const missing = versionIds.filter((v) => !this.contents.has(v));
    if (missing.length) {
      for (const [k, v] of await this.repo.getQuestionContents(missing)) this.contents.set(k, v);
      if (this.contents.size > 2000) this.contents.clear();
    }
    return new Map(versionIds.flatMap((v) => (this.contents.has(v) ? [[v, this.contents.get(v)!]] : [])));
  }

  key(ref: CardRef, n: number, total: number, variant: "question" | "reveal"): string {
    return questionCardKey(ref.versionId, ref.optionIds, variant, `${n}/${total}`);
  }

  /** Renders question + reveal cards for the given order (used during the lobby/countdown). */
  async prerender(refs: CardRef[], total: number): Promise<void> {
    await this.loadContents(refs.map((r) => r.versionId));
    for (const [i, ref] of refs.entries()) {
      for (const variant of ["question", "reveal"] as const) {
        const key = this.key(ref, i + 1, total, variant);
        if (await this.repo.getRenderCache(key)) continue;
        await this.renderPng(ref, i + 1, total, variant).catch((e) =>
          this.log.warn({ err: e, key }, "prerender failed"),
        );
      }
    }
  }

  async photo(ref: CardRef, n: number, total: number, variant: "question" | "reveal"): Promise<Photo> {
    const key = this.key(ref, n, total, variant);
    const fileId = await this.repo.getRenderCache(key);
    if (fileId) {
      this.metrics.inc("render_cache_hits_total");
      return { key, input: fileId, uploaded: false };
    }
    const png = await this.renderPng(ref, n, total, variant);
    return { key, input: new InputFile(png, `q${n}.png`), uploaded: true };
  }

  async remember(photo: Photo, msg: Message | true | undefined): Promise<void> {
    if (!photo.uploaded || !msg || msg === true || !msg.photo?.length) return;
    const largest = msg.photo[msg.photo.length - 1]!;
    await this.repo.setRenderCache(photo.key, largest.file_id);
    this.png.delete(photo.key);
  }

  async resultsPng(input: ResultsCardInput): Promise<Buffer> {
    const t0 = performance.now();
    const { png } = await this.renderer.results(input);
    this.metrics.observe("render_ms", performance.now() - t0);
    return png;
  }

  private renderPng(ref: CardRef, n: number, total: number, variant: "question" | "reveal"): Promise<Buffer> {
    const key = this.key(ref, n, total, variant);
    const hit = this.png.get(key);
    if (hit) return Promise.resolve(hit);
    const running = this.inflight.get(key);
    if (running) return running;
    const p = (async () => {
      const content = (await this.loadContents([ref.versionId])).get(ref.versionId);
      if (!content) throw new Error(`question version ${ref.versionId} not found`);
      const byId = new Map(content.options.map((o) => [o.id, o.text]));
      const t0 = performance.now();
      const { png } = await this.renderer.question({
        number: n,
        total,
        // total 0 = solo practice (no game counter).
        label: total === 0 ? "Practice" : undefined,
        topic: content.topicLabel,
        text: content.text,
        options: ref.optionIds.map((id) => byId.get(id) ?? "?"),
        assets: content.assets,
        author: content.authorUsername,
        reveal:
          variant === "reveal"
            ? {
                correctIndex: ref.optionIds.indexOf(content.correctOptionId),
                explanation: content.explanation,
              }
            : null,
      });
      this.metrics.observe("render_ms", performance.now() - t0);
      this.png.set(key, png);
      if (this.png.size > 400) this.png.delete(this.png.keys().next().value!);
      return png;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}
