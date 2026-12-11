import { describe, expect, it } from "vitest";
import {
  firstStrongDirection,
  hasRtl,
  mathOf,
  normalizeForDuplicates,
  parseContent,
  texToUnicode,
  toPlainText,
  toTelegramHtml,
  validateContent,
} from "../src/index.ts";

describe("parseContent", () => {
  it("parses paragraphs, bold/italic, inline and display math, mhchem and hard line breaks", () => {
    const { doc, issues } = parseContent(
      "**Bold** and *it* with $x^2$.\nNext line \\ce{H2O}\n\n$$\\int_0^1 x\\,dx$$",
    );
    expect(issues).toEqual([]);
    expect(doc.blocks).toEqual([
      {
        type: "paragraph",
        children: [
          { type: "strong", children: [{ type: "text", value: "Bold" }] },
          { type: "text", value: " and " },
          { type: "emphasis", children: [{ type: "text", value: "it" }] },
          { type: "text", value: " with " },
          { type: "inlineMath", tex: "x^2" },
          { type: "text", value: "." },
          { type: "break" },
          { type: "text", value: "Next line " },
          { type: "inlineMath", tex: "\\ce{H2O}" },
        ],
      },
      { type: "displayMath", tex: "\\int_0^1 x\\,dx" },
    ]);
  });

  it("is backward compatible with Stage 1 plain text (inline $$…$$ splits the paragraph, \\( \\) and \\[ \\])", () => {
    const { doc } = parseContent("Burn propane: $$\\ce{C3H8 + 5O2 -> 3CO2 + 4H2O}$$ How many moles?");
    expect(doc.blocks.map((b) => b.type)).toEqual(["paragraph", "displayMath", "paragraph"]);
    expect(mathOf(parseContent("a \\(x\\) b \\[y\\] c").doc)).toEqual([
      { tex: "y", display: true },
      { tex: "x", display: false },
    ]);
    expect(toPlainText("Cost \\$5")).toBe("Cost $5");
  });

  it("parses lists, GFM tables and asset images", () => {
    const src = "1. first $a$\n2. second\n\n| x | $x^2$ |\n|:--|--:|\n| 2 | 4 |\n\n![pedigree](asset:Q-1-1)";
    const { doc, issues } = parseContent(src);
    expect(issues).toEqual([]);
    expect(doc.blocks[0]).toMatchObject({ type: "list", ordered: true, start: 1 });
    expect(doc.blocks[1]).toMatchObject({ type: "table", align: ["left", "right"] });
    expect((doc.blocks[1] as { rows: unknown[] }).rows).toHaveLength(1);
    expect(doc.blocks[2]).toEqual({ type: "image", assetId: "Q-1-1", alt: "pedigree" });
  });

  it("rejects raw HTML and external images; downgrades links, headings, quotes and code", () => {
    const { doc, issues } = parseContent(
      "<script>alert(1)</script>\n\n![x](https://evil.example/x.png)\n\n# Title\n\n> quote [link](https://x.y)\n\n```\ncode\n```",
    );
    const codes = issues.map((i) => `${i.severity}:${i.code}`);
    expect(codes).toContain("error:html");
    expect(codes).toContain("error:image-url");
    expect(codes).toContain("warning:heading");
    expect(codes).toContain("warning:blockquote");
    expect(codes).toContain("warning:link");
    expect(codes).toContain("warning:code");
    expect(JSON.stringify(doc)).not.toContain("script");
    expect(issues.find((i) => i.code === "html")?.line).toBe(1);
  });

  it("rejects inline images", () => {
    expect(parseContent("see ![a](asset:1) here").issues[0]?.code).toBe("inline-image");
  });
});

describe("validateContent", () => {
  it("accepts a normal body and option", () => {
    expect(validateContent("What is $\\frac{1}{2}$?", "body").ok).toBe(true);
    expect(validateContent("$\\frac{1}{2}$", "option").ok).toBe(true);
  });

  it("enforces limits and forbidden TeX", () => {
    const codes = (src: string, f: "body" | "option" | "explanation" = "body") =>
      validateContent(src, f).issues.map((i) => i.code);
    expect(codes("x".repeat(4001))).toContain("too-long");
    expect(codes("")).toContain("empty");
    expect(codes(Array.from({ length: 41 }, (_, i) => `$x_${i}$`).join(" "))).toContain("too-much-math");
    expect(codes("$\\href{http://x}{y}$")).toContain("tex-forbidden");
    expect(codes("$\\def\\a{\\a\\a}\\a$")).toContain("tex-forbidden");
    expect(codes("$\\newcommand{\\x}{1}$")).toContain("tex-macro");
    expect(codes("$\\hrefx$")).not.toContain("tex-forbidden");
    expect(codes("![a](asset:1)", "option")).toContain("no-images");
    expect(codes("a\n\nb", "option")).toContain("option-multiline");
    expect(codes("$$x$$", "option")).toContain("option-display-math");
    expect(codes("* a\n* b", "option")).toContain("no-lists");
    expect(codes("| a |\n|---|\n| b |", "option")).toContain("no-tables");
    const wide = `| ${Array(7).fill("c").join(" | ")} |\n|${Array(7).fill("---").join("|")}|\n`;
    expect(codes(wide)).toContain("table-columns");
    const tall = `| a |\n|---|\n${Array(13).fill("| r |").join("\n")}`;
    expect(codes(tall)).toContain("table-rows");
    expect(
      codes(["![a](asset:1)", "![b](asset:2)", "![c](asset:3)", "![d](asset:4)"].join("\n\n")),
    ).toContain("too-many-images");
    expect(codes(`$${"x".repeat(1001)}$`)).toContain("tex-too-long");
  });
});

describe("plain text and Unicode fallback", () => {
  it("converts common TeX to Unicode", () => {
    expect(texToUnicode("x^2 + y_1 = r^{2}")).toBe("x² + y₁ = r²");
    expect(texToUnicode("\\frac{1}{x} \\times \\sqrt{2}")).toBe("1/x × √(2)");
    expect(texToUnicode("\\frac{a+b}{c}")).toBe("(a+b)/c");
    expect(texToUnicode("\\ce{2H2 + O2 -> 2H2O}")).toBe("2H₂ + O₂ → 2H₂O");
    expect(texToUnicode("\\ce{Fe^{3+}}")).toBe("Fe³⁺");
    expect(texToUnicode("\\Delta G < 0,\\ \\alpha \\le \\beta")).toBe("ΔG < 0, α ≤ β");
    expect(texToUnicode("x^{ab}")).toBe("x^(ab)");
    expect(texToUnicode("10\\,\\text{m/s} \\left( a \\right) \\{x\\}")).toBe("10 m/s ( a ) {x}");
  });

  it("renders whole documents to text and Telegram-safe HTML", () => {
    expect(toPlainText("* one $x^2$\n* two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n![p](asset:7)")).toBe(
      "• one x²\n• two\n\na | b\n1 | 2\n\n[image: p]",
    );
    expect(toPlainText("1. a\n2. b")).toBe("1. a\n2. b");
    expect(toTelegramHtml("a < b & **c**")).toBe("a &lt; b &amp; c");
  });

  it("normalizes for duplicate detection", () => {
    expect(normalizeForDuplicates("What is  $x^2$ ?")).toBe(normalizeForDuplicates("what is x²?"));
  });
});

describe("direction", () => {
  it("detects RTL text", () => {
    expect(hasRtl("سلام")).toBe(true);
    expect(hasRtl("hello")).toBe(false);
    expect(firstStrongDirection("123 سلام world")).toBe("rtl");
    expect(firstStrongDirection("123 hello سلام")).toBe("ltr");
    expect(firstStrongDirection("123")).toBe("ltr");
  });
});
