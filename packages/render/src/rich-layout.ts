import {
  firstStrongDirection,
  hasRtl,
  parseContent,
  type Block,
  type ContentDoc,
  type Inline,
} from "@imat/content";
import { h, img, type El, type Style } from "./h.ts";
import { svgToDataUri, texToSvg } from "./math.ts";
import { shapeRun } from "./shaping.ts";
import { theme } from "./theme.ts";

/** Inter metrics (units per em): ascender 0.96875, descender 0.2421875. */
const ASC = 0.96875;
const DESC = 0.2421875;
/** Pixels per MathJax ex at a given font size. */
const EX_PER_EM = 0.5;
const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-\uFEFF‌‍]/;
const LTR_CHAR = /[A-Za-zÀ-ɏͰ-Ͽ]/;

export interface CardImage {
  dataUri: string;
  width: number;
  height: number;
}

export interface RichOptions {
  fontSize: number;
  lineHeight?: number;
  color?: string;
  weight?: 400 | 600 | 700;
  maxWidth: number;
  /** Images referenced as `![alt](asset:ID)`. */
  assets?: Record<string, CardImage>;
  /** Border colour for tables. */
  lineColor?: string;
  maxImageHeight?: number;
}

type Dir = "ltr" | "rtl";

type Item =
  | { kind: "word"; text: string; bold: boolean; italic: boolean; space: boolean; dir: Dir | null }
  | { kind: "rtl"; uri: string; w: number; space: boolean; dir: "rtl" }
  | { kind: "math"; uri: string; w: number; hgt: number; depth: number; space: boolean; dir: "ltr" }
  | { kind: "break" };

interface Ctx {
  o: Required<Omit<RichOptions, "assets" | "lineColor" | "maxImageHeight">> & RichOptions;
  F: number;
  L: number;
  textDesc: number;
  mathErrors: string[];
}

function makeCtx(o: RichOptions, fontSize = o.fontSize): Ctx {
  const F = fontSize;
  const L = Math.round(F * 1.4);
  return {
    o: { color: theme.fg, weight: 400, lineHeight: L, ...o, fontSize: F },
    F,
    L,
    textDesc: L / 2 - ((ASC - DESC) / 2) * F,
    mathErrors: [],
  };
}

function mathItem(ctx: Ctx, tex: string, display: boolean, maxWidth: number, space: boolean) {
  const m = texToSvg(tex, display, ctx.o.color);
  if (m.error) ctx.mathErrors.push(`${tex}: ${m.error}`);
  const exPx = ctx.F * EX_PER_EM;
  let w = m.widthEx * exPx;
  let hgt = m.heightEx * exPx;
  let depth = -m.valignEx * exPx;
  if (w > maxWidth) {
    const k = maxWidth / w;
    w *= k;
    hgt *= k;
    depth *= k;
  }
  return { kind: "math" as const, uri: svgToDataUri(m.svg), w, hgt, depth, space, dir: "ltr" as const };
}

/** Flattens inline nodes into layout items (words, shaped RTL runs, formulas, breaks). */
function toItems(ctx: Ctx, nodes: Inline[], maxWidth: number): Item[] {
  const items: Item[] = [];
  let pendingSpace = false;
  const walk = (list: Inline[], bold: boolean, italic: boolean) => {
    for (const n of list) {
      if (n.type === "break") {
        items.push({ kind: "break" });
        pendingSpace = false;
      } else if (n.type === "strong") walk(n.children, true, italic);
      else if (n.type === "emphasis") walk(n.children, bold, true);
      else if (n.type === "inlineMath") {
        items.push(mathItem(ctx, n.tex, false, maxWidth, pendingSpace && items.length > 0));
        pendingSpace = false;
      } else {
        const tokens = n.value.split(/(\s+)/);
        for (const tok of tokens) {
          if (tok === "") continue;
          if (/^\s+$/.test(tok)) {
            pendingSpace = true;
            continue;
          }
          // Split a token into Arabic-script segments (shaped) and other segments (Satori text).
          const segs = tok.match(/[֐-ࣿיִ-﷿ﹰ-\uFEFF‌‍]+|[^֐-ࣿיִ-﷿ﹰ-\uFEFF‌‍]+/g) ?? [];
          segs.forEach((seg, i) => {
            const space = i === 0 && pendingSpace && items.length > 0;
            if (RTL_CHAR.test(seg)) {
              const run = shapeRun(seg, ctx.F, ctx.L, ctx.textDesc, ctx.o.color, bold || ctx.o.weight >= 600);
              items.push({ kind: "rtl", uri: svgToDataUri(run.svg), w: run.width, space, dir: "rtl" });
            } else {
              items.push({
                kind: "word",
                text: seg,
                bold,
                italic,
                space,
                dir: LTR_CHAR.test(seg) ? "ltr" : null,
              });
            }
          });
          pendingSpace = false;
        }
      }
    }
  };
  walk(nodes, false, false);
  return items;
}

function plainOf(nodes: Inline[]): string {
  return nodes
    .map((n) =>
      n.type === "text"
        ? n.value
        : n.type === "strong" || n.type === "emphasis"
          ? plainOf(n.children)
          : n.type === "inlineMath"
            ? "x"
            : "\n",
    )
    .join("");
}

type Group = { kind: "group"; dir: Dir; items: Item[]; space: boolean };

/** Groups maximal runs of opposite-direction items so they keep their own reading order. */
function groupRuns(items: Item[], dir: Dir): (Item | Group)[] {
  const out: (Item | Group)[] = [];
  const opposite: Dir = dir === "rtl" ? "ltr" : "rtl";
  let i = 0;
  const dirOf = (it: Item) => (it.kind === "break" ? "break" : it.dir);
  while (i < items.length) {
    const it = items[i]!;
    if (dirOf(it) !== opposite) {
      out.push(it);
      i++;
      continue;
    }
    const run: Item[] = [];
    let j = i;
    while (j < items.length) {
      const d = dirOf(items[j]!);
      if (d === opposite) {
        run.push(items[j]!);
        j++;
        continue;
      }
      if (d === null) {
        // Neutral: include only if the run continues with an opposite item after the neutrals.
        let k = j;
        while (k < items.length && dirOf(items[k]!) === null) k++;
        if (k < items.length && dirOf(items[k]!) === opposite) {
          run.push(...items.slice(j, k));
          j = k;
          continue;
        }
      }
      break;
    }
    const first = run[0] as Exclude<Item, { kind: "break" }>;
    out.push(run.length === 1 ? first : { kind: "group", dir: opposite, items: run, space: first.space });
    i = j;
  }
  return out;
}

function renderFlow(ctx: Ctx, nodes: Inline[], maxWidth: number, extra: Style = {}): El {
  const items = toItems(ctx, nodes, maxWidth);
  const dir = firstStrongDirection(plainOf(nodes));
  const maxDepth = Math.max(ctx.textDesc, ...items.map((i) => (i.kind === "math" ? i.depth : 0)));
  const space = Math.round(ctx.F * 0.28);

  const leaf = (it: Exclude<Item, { kind: "break" }>, gapStyle: Style): El => {
    if (it.kind === "word") {
      return h(
        "div",
        {
          fontSize: ctx.F,
          lineHeight: `${ctx.L}px`,
          color: ctx.o.color,
          fontWeight: it.bold ? 700 : ctx.o.weight,
          fontStyle: it.italic ? "italic" : "normal",
          paddingBottom: Math.round(maxDepth - ctx.textDesc),
          ...gapStyle,
        },
        it.text,
      );
    }
    if (it.kind === "rtl") {
      return h(
        "div",
        { display: "flex", paddingBottom: Math.round(maxDepth - ctx.textDesc), ...gapStyle },
        img(it.uri, it.w, ctx.L),
      );
    }
    return h(
      "div",
      { display: "flex", paddingBottom: Math.max(0, Math.round(maxDepth - it.depth)), ...gapStyle },
      img(it.uri, Math.max(1, Math.round(it.w)), Math.max(1, Math.round(it.hgt))),
    );
  };

  /** Lays out a sequence in a container of direction d; gaps go on the trailing side of each item. */
  const layout = (seq: (Item | Group)[], d: Dir): El[] => {
    const trailing = d === "rtl" ? "marginLeft" : "marginRight";
    return seq.map((it, idx) => {
      const next = seq[idx + 1];
      const gap = next && next.kind !== "break" && next.space ? space : 0;
      const gapStyle: Style = gap ? { [trailing]: gap } : {};
      if (it.kind === "break") return h("div", { width: maxWidth, height: 0 });
      if (it.kind === "group") {
        return h(
          "div",
          {
            display: "flex",
            flexDirection: it.dir === "rtl" ? "row-reverse" : "row",
            alignItems: "flex-end",
            ...gapStyle,
          },
          ...layout(it.items, it.dir),
        );
      }
      return leaf(it, gapStyle);
    });
  };

  // Items without a space between them (e.g. a formula followed by "?") must never wrap apart:
  // wrap them in non-wrapping clusters.
  const top = groupRuns(items, dir);
  const laid = layout(top, dir);
  const clusters: El[] = [];
  let cur: El[] = [];
  top.forEach((it, i) => {
    cur.push(laid[i]!);
    const next = top[i + 1];
    const glued = !!next && it.kind !== "break" && next.kind !== "break" && !next.space;
    if (!glued) {
      clusters.push(
        cur.length === 1
          ? cur[0]!
          : h(
              "div",
              {
                display: "flex",
                flexDirection: dir === "rtl" ? "row-reverse" : "row",
                alignItems: "flex-end",
              },
              ...cur,
            ),
      );
      cur = [];
    }
  });

  return h(
    "div",
    {
      display: "flex",
      flexWrap: "wrap",
      flexDirection: dir === "rtl" ? "row-reverse" : "row",
      alignItems: "flex-end",
      width: maxWidth,
      ...extra,
    },
    ...clusters,
  );
}

function renderBlock(ctx: Ctx, b: Block, maxWidth: number): El {
  switch (b.type) {
    case "paragraph":
      return renderFlow(ctx, b.children, maxWidth);
    case "displayMath": {
      const m = mathItem(ctx, b.tex, true, maxWidth, false);
      return h(
        "div",
        { width: maxWidth, display: "flex", justifyContent: "center", paddingTop: 6, paddingBottom: 6 },
        img(m.uri, Math.max(1, Math.round(m.w)), Math.max(1, Math.round(m.hgt))),
      );
    }
    case "list": {
      const markerW = Math.round(ctx.F * 1.5);
      return h(
        "div",
        { display: "flex", flexDirection: "column", width: maxWidth },
        ...b.items.map((item, i) => {
          const rtl = firstStrongDirection(plainOf(item)) === "rtl";
          return h(
            "div",
            {
              display: "flex",
              flexDirection: rtl ? "row-reverse" : "row",
              alignItems: "flex-start",
              width: maxWidth,
              marginTop: i ? 6 : 0,
            },
            h(
              "div",
              {
                display: "flex",
                justifyContent: rtl ? "flex-start" : "flex-end",
                width: markerW,
                minWidth: markerW,
                paddingRight: rtl ? 0 : 10,
                paddingLeft: rtl ? 10 : 0,
                fontSize: ctx.F,
                lineHeight: `${ctx.L}px`,
                color: ctx.o.color,
                fontWeight: 600,
              },
              b.ordered ? `${b.start + i}.` : "•",
            ),
            renderFlow(ctx, item, maxWidth - markerW - 10),
          );
        }),
      );
    }
    case "table": {
      const cols = Math.max(1, b.header.length, ...b.rows.map((r) => r.length));
      const padX = 14;
      const border = 1;
      const colW = Math.floor((maxWidth - 4 - cols * padX * 2 - (cols - 1) * border) / cols);
      const cellCtx = makeCtx(ctx.o, Math.round(ctx.F * 0.82));
      const line = ctx.o.lineColor ?? "rgba(20, 32, 27, 0.18)";
      const row = (cells: Inline[][], head: boolean, last: boolean) =>
        h(
          "div",
          {
            display: "flex",
            width: maxWidth - 4,
            backgroundColor: head ? "rgba(20, 32, 27, 0.06)" : "transparent",
            borderBottom: last ? "none" : `${border}px solid ${line}`,
          },
          ...Array.from({ length: cols }, (_, c) => {
            const align = b.align[c] ?? null;
            const content = cells[c] ?? [];
            const nodes: Inline[] = head ? [{ type: "strong", children: content }] : content;
            return h(
              "div",
              {
                display: "flex",
                width: colW,
                padding: `8px ${padX}px`,
                borderLeft: c ? `${border}px solid ${line}` : "none",
              },
              renderFlow(cellCtx, nodes, colW, {
                justifyContent: align === "center" ? "center" : align === "right" ? "flex-end" : "flex-start",
              }),
            );
          }),
        );
      const all = [
        ...(b.header.length ? [row(b.header, true, b.rows.length === 0)] : []),
        ...b.rows.map((r, i) => row(r, false, i === b.rows.length - 1)),
      ];
      ctx.mathErrors.push(...cellCtx.mathErrors);
      return h(
        "div",
        {
          display: "flex",
          flexDirection: "column",
          width: maxWidth - 4,
          border: `2px solid ${line}`,
          borderRadius: 14,
        },
        ...all,
      );
    }
    case "image": {
      const a = ctx.o.assets?.[b.assetId];
      if (!a) {
        return h(
          "div",
          {
            display: "flex",
            width: maxWidth - 4,
            padding: "24px 0",
            justifyContent: "center",
            border: "2px dashed rgba(20, 32, 27, 0.3)",
            borderRadius: 14,
            color: ctx.o.color,
            fontSize: Math.round(ctx.F * 0.7),
          },
          `[image ${b.assetId} missing]`,
        );
      }
      const maxH = ctx.o.maxImageHeight ?? 420;
      const scale = Math.min(1, maxWidth / a.width, maxH / a.height);
      return h(
        "div",
        { display: "flex", justifyContent: "center", width: maxWidth },
        img(a.dataUri, Math.round(a.width * scale), Math.round(a.height * scale), { borderRadius: 14 }),
      );
    }
  }
}

/** Lays out a parsed document as a column of blocks. */
export function richDoc(doc: ContentDoc, o: RichOptions): { el: El; mathErrors: string[] } {
  const ctx = makeCtx(o);
  const gap = Math.round(ctx.F * 0.45);
  const children = doc.blocks.map((b, i) => {
    const el = renderBlock(ctx, b, o.maxWidth);
    return i === 0 ? el : h("div", { display: "flex", marginTop: gap, width: o.maxWidth }, el);
  });
  return {
    el: h("div", { display: "flex", flexDirection: "column", width: o.maxWidth }, ...children),
    mathErrors: ctx.mathErrors,
  };
}

/** Parses and lays out source text (Markdown + LaTeX). */
export function richText(src: string, o: RichOptions): { el: El; mathErrors: string[] } {
  return richDoc(parseContent(src).doc, o);
}

export { hasRtl };
