import { createHash } from "node:crypto";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";
import { getResvgFontFiles, getSatoriFonts } from "./fonts.ts";
import { questionCardTree, type QuestionCardInput } from "./question-card.ts";
import { resultsCardSvg, type ResultsCardInput } from "./results-card.ts";
import { CARD_WIDTH } from "./theme.ts";

export interface RenderedCard {
  png: Buffer;
  svg: string;
  width: number;
  height: number;
  ms: number;
  mathErrors: string[];
}

function toPng(svg: string, withSystemText: boolean): { png: Buffer; width: number; height: number } {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: CARD_WIDTH },
    font: withSystemText
      ? { fontFiles: getResvgFontFiles(), loadSystemFonts: false, defaultFontFamily: "Inter" }
      : { loadSystemFonts: false },
  });
  const out = resvg.render();
  return { png: out.asPng(), width: out.width, height: out.height };
}

export async function renderQuestionCard(input: QuestionCardInput): Promise<RenderedCard> {
  const t0 = performance.now();
  const { el, mathErrors } = questionCardTree(input);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const svg = await satori(el as any, { width: CARD_WIDTH, fonts: getSatoriFonts() });
  const { png, width, height } = toPng(svg, false);
  return { png, svg, width, height, ms: performance.now() - t0, mathErrors };
}

export async function renderResultsCard(input: ResultsCardInput): Promise<RenderedCard> {
  const t0 = performance.now();
  const svg = resultsCardSvg(input);
  const { png, width, height } = toPng(svg, true);
  return { png, svg, width, height, ms: performance.now() - t0, mathErrors: [] };
}

/** Cache key for a rendered question card: hash(question_version, option_order, variant, theme). */
export function questionCardKey(
  questionVersionId: string,
  optionOrder: string[],
  variant: "question" | "reveal",
  extra = "",
): string {
  return createHash("sha256")
    .update(JSON.stringify([questionVersionId, optionOrder, variant, "dark-v1", extra]))
    .digest("hex")
    .slice(0, 40);
}

export function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Re-encodes an uploaded PNG/JPEG to a fresh PNG (drops EXIF/GPS and any trailing data such as
 * polyglot payloads) and downsizes it so the longest side is at most `maxDim` px.
 */
export function reencodeImage(
  bytes: Buffer,
  mime: "image/png" | "image/jpeg",
  width: number,
  height: number,
  maxDim = 2000,
): { png: Buffer; width: number; height: number } {
  const k = Math.min(1, maxDim / Math.max(width, height));
  const w = Math.max(1, Math.round(width * k));
  const h = Math.max(1, Math.round(height * k));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image width="${w}" height="${h}" preserveAspectRatio="none" xlink:href="data:${mime};base64,${bytes.toString("base64")}"/></svg>`;
  const out = new Resvg(svg, { fitTo: { mode: "original" }, font: { loadSystemFonts: false } }).render();
  return { png: out.asPng(), width: out.width, height: out.height };
}
