import { describe, expect, it } from "vitest";
import { renderQuestionCard, sha256, shapeRun } from "../src/index.ts";
import { richReveals, richSamples } from "./samples.ts";

describe("rich content cards (Stage 2)", () => {
  for (const [name, q] of Object.entries(richSamples)) {
    it(`${name}: renders without TeX errors and stays stable`, async () => {
      const card = await renderQuestionCard(q);
      const reveal = await renderQuestionCard({ ...q, reveal: richReveals[name] ?? null });
      expect(card.mathErrors).toEqual([]);
      expect(reveal.mathErrors).toEqual([]);
      expect(card.width).toBe(1080);
      expect(sha256(card.svg)).toMatchSnapshot();
      expect(sha256(reveal.svg)).toMatchSnapshot();
    });
  }

  it("shows a placeholder for a missing asset instead of failing", async () => {
    const card = await renderQuestionCard({ ...richSamples.image!, assets: {} });
    expect(card.svg.length).toBeGreaterThan(1000);
    expect(card.mathErrors).toEqual([]);
  });

  it("collects TeX errors from tables and lists", async () => {
    const card = await renderQuestionCard({
      ...richSamples.table!,
      text: "| a | $\\fracc{1}{2}$ |\n|---|---|\n| 1 | 2 |\n\n* item $\\badmacro$",
    });
    expect(card.mathErrors).toHaveLength(2);
  });

  it("renders markdown safely: raw HTML never reaches the card", async () => {
    const card = await renderQuestionCard({
      ...richSamples.image!,
      text: "<img src=x onerror=alert(1)> **ok**",
    });
    expect(card.svg).not.toContain("onerror");
  });
});

describe("HarfBuzz shaping", () => {
  it("shapes Persian into glyph paths with ligatures and caches runs", () => {
    const run = shapeRun("سلام", 32, 45, 10, "#000");
    expect(run.svg.startsWith("<svg")).toBe(true);
    expect(run.svg).not.toContain("<text");
    // lam-alef ligature: 4 letters → 3 glyphs
    expect(run.svg.match(/<path /g)).toHaveLength(3);
    expect(run.width).toBeGreaterThan(30);
    expect(shapeRun("سلام", 32, 45, 10, "#000")).toBe(run);
    expect(shapeRun("سلام", 32, 45, 10, "#000", true).width).toBeGreaterThanOrEqual(run.width);
  });
});

describe("reencodeImage", () => {
  it("re-encodes and downsizes uploads, dropping trailing data", async () => {
    const { reencodeImage, renderResultsCard } = await import("../src/index.ts");
    const src = (await renderResultsCard({ subtitle: "x", rows: [] })).png;
    const withJunk = Buffer.concat([src, Buffer.from("<script>alert(1)</script>")]);
    const out = reencodeImage(withJunk, "image/png", 1080, 1000, 540);
    expect(out.width).toBe(540);
    expect(out.png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(out.png.includes(Buffer.from("<script>"))).toBe(false);
  });
});
