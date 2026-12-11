import { parentPort } from "node:worker_threads";
import { renderQuestionCard, renderResultsCard } from "./render.ts";
import type { QuestionCardInput } from "./question-card.ts";
import type { ResultsCardInput } from "./results-card.ts";

export type RenderJob =
  | { id: number; kind: "question"; input: QuestionCardInput }
  | { id: number; kind: "results"; input: ResultsCardInput }
  | { id: number; kind: "warmup" }
  | { id: number; kind: "spin"; ms: number };

const port = parentPort!;
port.postMessage({ ready: true });

port.on("message", async (job: RenderJob) => {
  try {
    if (job.kind === "warmup") {
      await renderQuestionCard({
        number: 1,
        total: 1,
        topic: "Warm-up",
        text: "$x^2$ and \\ce{H2O}",
        options: ["a", "b", "c"],
      });
      port.postMessage({ id: job.id, ok: true });
      return;
    }
    if (job.kind === "spin") {
      // Test hook: simulates a runaway render (busy loop) to exercise the timeout.
      const end = Date.now() + job.ms;
      while (Date.now() < end) {
        /* busy */
      }
      port.postMessage({ id: job.id, ok: true });
      return;
    }
    const out =
      job.kind === "question" ? await renderQuestionCard(job.input) : await renderResultsCard(job.input);
    const png = new Uint8Array(out.png);
    port.postMessage(
      {
        id: job.id,
        ok: true,
        png,
        width: out.width,
        height: out.height,
        mathErrors: out.mathErrors,
        ms: out.ms,
      },
      [png.buffer],
    );
  } catch (err) {
    port.postMessage({ id: job.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
