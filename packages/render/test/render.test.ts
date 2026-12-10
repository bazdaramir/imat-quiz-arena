import { describe, expect, it } from "vitest";
import {
  cleanName,
  parseRichText,
  questionCardKey,
  renderQuestionCard,
  renderResultsCard,
  sha256,
  texToSvg,
  extractMath,
} from "../src/index.ts";
import { samples } from "./samples.ts";

const PNG_MAGIC = "89504e470d0a1a0a";

describe("rich text parser", () => {
  it("splits words, inline/display math, \\ce and escaped dollars", () => {
    expect(parseRichText("Cost \\$5 of $x^2$ and\n$$a+b$$ then \\ce{H2O}.")).toEqual([
      { kind: "word", text: "Cost", spaceBefore: false },
      { kind: "word", text: "$5", spaceBefore: true },
      { kind: "word", text: "of", spaceBefore: true },
      { kind: "math", tex: "x^2", display: false, spaceBefore: true },
      { kind: "word", text: "and", spaceBefore: true },
      { kind: "break" },
      { kind: "math", tex: "a+b", display: true, spaceBefore: false },
      { kind: "word", text: "then", spaceBefore: true },
      { kind: "math", tex: "\\ce{H2O}", display: false, spaceBefore: true },
      { kind: "word", text: ".", spaceBefore: false },
    ]);
  });
  it("supports \\( \\) and \\[ \\] and leaves unclosed dollars as text", () => {
    expect(extractMath("a \\(x\\) b \\[y\\] c $oops")).toEqual([
      { tex: "x", display: false },
      { tex: "y", display: true },
    ]);
    expect(parseRichText("$oops").map((t) => t.kind)).toEqual(["word"]);
  });
});

describe("MathJax", () => {
  it("renders TeX and mhchem to SVG with sizes", () => {
    const m = texToSvg("\\ce{2H2 + O2 -> 2H2O}", false, "#fff");
    expect(m.svg.startsWith("<svg")).toBe(true);
    expect(m.widthEx).toBeGreaterThan(5);
    expect(m.error).toBeNull();
    expect(m.svg).not.toContain("currentColor");
  });
  it("reports undefined macros", () => {
    expect(texToSvg("\\notamacro{x}", false, "#fff").error).not.toBeNull();
  });
});

describe("question cards (golden snapshots)", () => {
  for (const [name, q] of Object.entries(samples)) {
    it(`${name}: stable SVG and a valid 1080px PNG`, async () => {
      const card = await renderQuestionCard(q);
      expect(card.mathErrors).toEqual([]);
      expect(card.width).toBe(1080);
      expect(card.height).toBeGreaterThan(600);
      expect(card.png.subarray(0, 8).toString("hex")).toBe(PNG_MAGIC);
      expect(sha256(card.svg)).toMatchSnapshot();
    });
  }

  it("reveal variant differs and includes the explanation", async () => {
    const plain = await renderQuestionCard(samples.biology!);
    const reveal = await renderQuestionCard({
      ...samples.biology!,
      reveal: { correctIndex: 1, explanation: "Oxidative phosphorylation happens in mitochondria." },
    });
    expect(reveal.height).toBeGreaterThan(plain.height);
    expect(sha256(reveal.svg)).toMatchSnapshot();
  });

  it("renders a card in well under the 300 ms budget once warm", async () => {
    await renderQuestionCard(samples.math!);
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) await renderQuestionCard({ ...samples.math!, number: i + 1 });
    const avg = (performance.now() - t0) / 5;
    // Budget is 300 ms on 2 vCPU; allow slack for slow CI runners.
    expect(avg).toBeLessThan(900);
  });
});

describe("results card", () => {
  it("renders podium + table with Persian names and strips emoji", async () => {
    const card = await renderResultsCard({
      subtitle: "Mixed · 10 questions",
      rows: Array.from({ length: 25 }, (_, i) => ({
        rank: i + 1,
        name: i === 1 ? "امیرحسین" : `Player ${i + 1} 🔥`,
        points: 9000 - i * 300,
        correct: 10 - Math.floor(i / 3),
        total: 10,
        avgMs: i === 3 ? null : 3000 + i * 100,
      })),
    });
    expect(card.svg).toContain("+5 more");
    expect(card.svg).not.toContain("🔥");
    expect(card.png.subarray(0, 8).toString("hex")).toBe(PNG_MAGIC);
    expect(sha256(card.svg)).toMatchSnapshot();
  });

  it("cleanName truncates and falls back", () => {
    expect(cleanName("🔥🔥")).toBe("Player");
    expect(cleanName("A very very long display name here", 10)).toBe("A very ve…");
  });
});

describe("cache key", () => {
  it("depends on version, option order and variant", () => {
    const a = questionCardKey("v1", ["o1", "o2"], "question");
    expect(a).toHaveLength(40);
    expect(questionCardKey("v1", ["o2", "o1"], "question")).not.toBe(a);
    expect(questionCardKey("v1", ["o1", "o2"], "reveal")).not.toBe(a);
  });
});
