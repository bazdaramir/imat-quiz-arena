import { h, img, type El } from "./h.ts";
import { svgToDataUri, texToSvg } from "./math.ts";
import { parseRichText } from "./rich-text.ts";
import { theme } from "./theme.ts";

/** Inter metrics (units per em): ascender 0.96875, descender 0.2421875. */
const ASC = 0.96875;
const DESC = 0.2421875;
/** Pixels per MathJax ex at a given font size (MathJax ex ≈ 0.5em of its own font, scaled to Inter). */
const EX_PER_EM = 0.5;

export interface RichOptions {
  fontSize: number;
  lineHeight?: number;
  color?: string;
  weight?: 400 | 600 | 700;
  maxWidth: number;
}

/**
 * Lays out text with inline/display math as a wrapping flex row.
 * Every item is bottom-aligned and padded so all baselines land at the same height on every line.
 */
export function richText(text: string, o: RichOptions): { el: El; mathErrors: string[] } {
  const color = o.color ?? theme.text;
  const F = o.fontSize;
  const L = o.lineHeight ?? Math.round(F * 1.4);
  const exPx = F * EX_PER_EM;
  const textDesc = L / 2 - ((ASC - DESC) / 2) * F; // baseline distance from the bottom of a text box
  const tokens = parseRichText(text);
  const mathErrors: string[] = [];

  type Item =
    | { kind: "word"; text: string; space: boolean }
    | { kind: "math"; uri: string; w: number; hgt: number; depth: number; space: boolean; display: boolean }
    | { kind: "break" };
  const items: Item[] = [];
  for (const t of tokens) {
    if (t.kind === "break") items.push({ kind: "break" });
    else if (t.kind === "word") items.push({ kind: "word", text: t.text, space: t.spaceBefore });
    else {
      const m = texToSvg(t.tex, t.display, color);
      if (m.error) mathErrors.push(`${t.tex}: ${m.error}`);
      let w = m.widthEx * exPx;
      let hgt = m.heightEx * exPx;
      let depth = -m.valignEx * exPx;
      if (w > o.maxWidth) {
        const k = o.maxWidth / w;
        w *= k;
        hgt *= k;
        depth *= k;
      }
      items.push({
        kind: "math",
        uri: svgToDataUri(m.svg),
        w,
        hgt,
        depth,
        space: t.spaceBefore,
        display: t.display,
      });
    }
  }
  const maxDepth = Math.max(textDesc, ...items.map((i) => (i.kind === "math" && !i.display ? i.depth : 0)));
  const space = Math.round(F * 0.28);

  const children: El[] = [];
  items.forEach((it, idx) => {
    const nx = items[idx + 1];
    const gap = nx && nx.kind !== "break" && nx.space ? space : 0;
    if (it.kind === "break") {
      children.push(h("div", { width: o.maxWidth, height: 0 }));
    } else if (it.kind === "word") {
      children.push(
        h(
          "div",
          {
            fontSize: F,
            lineHeight: `${L}px`,
            color,
            fontWeight: o.weight ?? 400,
            marginRight: gap,
            paddingBottom: Math.round(maxDepth - textDesc),
          },
          it.text,
        ),
      );
    } else if (it.display) {
      children.push(
        h(
          "div",
          { width: o.maxWidth, display: "flex", justifyContent: "center", paddingTop: 8, paddingBottom: 8 },
          img(it.uri, Math.round(it.w), Math.round(it.hgt)),
        ),
      );
    } else {
      children.push(
        h(
          "div",
          { display: "flex", marginRight: gap, paddingBottom: Math.max(0, Math.round(maxDepth - it.depth)) },
          img(it.uri, Math.max(1, Math.round(it.w)), Math.max(1, Math.round(it.hgt))),
        ),
      );
    }
  });
  return {
    el: h(
      "div",
      { display: "flex", flexWrap: "wrap", alignItems: "flex-end", width: o.maxWidth },
      ...children,
    ),
    mathErrors,
  };
}
