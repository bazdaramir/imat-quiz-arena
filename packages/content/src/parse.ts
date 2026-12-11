import type { Nodes as MdNode, PhrasingContent, Root, RootContent, Table as MdTable, ListItem } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Block, ContentDoc, ContentIssue, Inline, TableAlign } from "./types.ts";

const processor = unified().use(remarkParse).use(remarkGfm).use(remarkMath);

/**
 * `\(…\)` and `\[…\]` would be eaten by Markdown's backslash escapes, so they are rewritten to
 * dollar math before parsing. Content inside code spans is not special-cased (code is not part of
 * the format).
 */
export function preprocess(src: string): string {
  return src
    .replace(/\r\n?/g, "\n")
    .replace(/\\\[([\s\S]*?)\\\]/g, (_m, tex: string) => `$$${tex}$$`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_m, tex: string) => `$${tex}$`);
}

interface Ctx {
  issues: ContentIssue[];
  source: string;
}

function issue(
  ctx: Ctx,
  severity: ContentIssue["severity"],
  code: string,
  message: string,
  node?: MdNode,
): void {
  const p = node?.position?.start;
  ctx.issues.push(
    p ? { severity, code, message, line: p.line, column: p.column } : { severity, code, message },
  );
}

/** Splits text on `\ce{…}` (outside math) into inline math, and newlines into hard breaks. */
function textToInlines(value: string): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  let buf = "";
  const flush = () => {
    if (!buf) return;
    const parts = buf.split("\n");
    parts.forEach((part, idx) => {
      if (idx > 0) out.push({ type: "break" });
      if (part) out.push({ type: "text", value: part });
    });
    buf = "";
  };
  while (i < value.length) {
    if (value.startsWith("\\ce{", i)) {
      let depth = 0;
      let j = i + 3;
      for (; j < value.length; j++) {
        if (value[j] === "{") depth++;
        else if (value[j] === "}" && --depth === 0) break;
      }
      if (j < value.length) {
        flush();
        out.push({ type: "inlineMath", tex: value.slice(i, j + 1) });
        i = j + 1;
        continue;
      }
    }
    buf += value[i];
    i++;
  }
  flush();
  return out;
}

/** Converts phrasing content. Display math found inline (`$$…$$` inside a line) is returned via `onDisplay`. */
function phrasing(
  ctx: Ctx,
  nodes: PhrasingContent[],
  onDisplay: (tex: string, node: MdNode) => void,
): Inline[] {
  const out: Inline[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out.push(...textToInlines(n.value));
        break;
      case "strong":
        out.push({ type: "strong", children: phrasing(ctx, n.children, onDisplay) });
        break;
      case "emphasis":
        out.push({ type: "emphasis", children: phrasing(ctx, n.children, onDisplay) });
        break;
      case "delete":
        out.push(...phrasing(ctx, n.children, onDisplay));
        break;
      case "inlineCode":
        out.push({ type: "text", value: n.value });
        break;
      case "break":
        out.push({ type: "break" });
        break;
      case "inlineMath": {
        const start = n.position?.start.offset;
        const isDouble = start !== undefined && ctx.source.startsWith("$$", start);
        if (isDouble) onDisplay(n.value, n);
        else out.push({ type: "inlineMath", tex: n.value });
        break;
      }
      case "link":
      case "linkReference":
        issue(ctx, "warning", "link", "Links are shown as plain text.", n);
        out.push(...phrasing(ctx, n.children, onDisplay));
        break;
      case "html":
        issue(ctx, "error", "html", "Raw HTML is not allowed.", n);
        break;
      case "image":
      case "imageReference":
        issue(ctx, "error", "inline-image", "Images must be on their own line: ![description](asset:ID).", n);
        break;
      default:
        issue(ctx, "error", "unsupported", `Unsupported inline element: ${n.type}.`, n);
    }
  }
  return out;
}

function trimInlines(inl: Inline[]): Inline[] {
  const out = [...inl];
  while (out[0]?.type === "break") out.shift();
  while (out[out.length - 1]?.type === "break") out.pop();
  return out;
}

/** Paragraph → one or more blocks (display math found inside a paragraph splits it). */
function paragraphBlocks(ctx: Ctx, children: PhrasingContent[]): Block[] {
  const onlyImage = children.filter((c) => !(c.type === "text" && c.value.trim() === ""));
  if (onlyImage.length === 1 && onlyImage[0]!.type === "image") {
    const img = onlyImage[0]!;
    if (!img.url.startsWith("asset:")) {
      issue(
        ctx,
        "error",
        "image-url",
        "Images must be uploaded assets (asset:ID); external URLs are not allowed.",
        img,
      );
      return [];
    }
    return [{ type: "image", assetId: img.url.slice("asset:".length), alt: img.alt ?? "" }];
  }
  const blocks: Block[] = [];
  let current: Inline[] = [];
  const pushPara = () => {
    const trimmed = trimInlines(current);
    if (trimmed.length) blocks.push({ type: "paragraph", children: trimmed });
    current = [];
  };
  for (const child of children) {
    current.push(
      ...phrasing(ctx, [child], (tex) => {
        pushPara();
        blocks.push({ type: "displayMath", tex });
      }),
    );
  }
  pushPara();
  return blocks;
}

function listItemInlines(ctx: Ctx, item: ListItem): Inline[] {
  const out: Inline[] = [];
  item.children.forEach((child, i) => {
    if (i > 0) out.push({ type: "break" });
    if (child.type === "paragraph") {
      for (const b of paragraphBlocks(ctx, child.children)) {
        if (b.type === "paragraph") out.push(...b.children);
        else if (b.type === "displayMath") out.push({ type: "inlineMath", tex: b.tex });
        else
          issue(ctx, "error", "list-content", "Only text and formulas are allowed inside list items.", child);
      }
    } else {
      issue(
        ctx,
        "error",
        "list-content",
        "Nested lists and other blocks are not allowed inside list items.",
        child,
      );
    }
  });
  return out;
}

function tableBlock(ctx: Ctx, t: MdTable): Block {
  const cell = (c: MdTable["children"][number]["children"][number]) =>
    trimInlines(
      phrasing(ctx, c.children, (tex) =>
        issue(ctx, "error", "table-display", `Use inline math ($…$) in tables: ${tex}`, c),
      ),
    );
  const [head, ...body] = t.children;
  return {
    type: "table",
    align: (t.align ?? []).map((a) => (a ?? null) as TableAlign),
    header: head ? head.children.map(cell) : [],
    rows: body.map((r) => r.children.map(cell)),
  };
}

function blocksOf(ctx: Ctx, nodes: RootContent[]): Block[] {
  const out: Block[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "paragraph":
        out.push(...paragraphBlocks(ctx, n.children));
        break;
      case "math":
        out.push({ type: "displayMath", tex: n.value });
        break;
      case "list":
        out.push({
          type: "list",
          ordered: !!n.ordered,
          start: n.start ?? 1,
          items: n.children.map((li) => listItemInlines(ctx, li)),
        });
        break;
      case "table":
        out.push(tableBlock(ctx, n));
        break;
      case "heading":
        issue(ctx, "warning", "heading", "Headings are shown as bold text.", n);
        out.push({
          type: "paragraph",
          children: [{ type: "strong", children: phrasing(ctx, n.children, () => undefined) }],
        });
        break;
      case "blockquote":
        issue(ctx, "warning", "blockquote", "Quotes are shown as normal text.", n);
        out.push(...blocksOf(ctx, n.children));
        break;
      case "code":
        issue(ctx, "warning", "code", "Code blocks are shown as plain text.", n);
        out.push({ type: "paragraph", children: textToInlines(n.value) });
        break;
      case "thematicBreak":
        break;
      case "html":
        issue(ctx, "error", "html", "Raw HTML is not allowed.", n);
        break;
      default:
        issue(ctx, "error", "unsupported", `Unsupported element: ${n.type}.`, n);
    }
  }
  return out;
}

/** Parses editable source into the content AST and collects issues. Never throws on user input. */
export function parseContent(src: string): { doc: ContentDoc; issues: ContentIssue[] } {
  const source = preprocess(src ?? "");
  const ctx: Ctx = { issues: [], source };
  const tree = processor.parse(source) as Root;
  return { doc: { blocks: blocksOf(ctx, tree.children) }, issues: ctx.issues };
}

/** Walks every inline node of a document. */
export function* inlines(doc: ContentDoc): Generator<Inline> {
  function* walk(list: Inline[]): Generator<Inline> {
    for (const n of list) {
      yield n;
      if (n.type === "strong" || n.type === "emphasis") yield* walk(n.children);
    }
  }
  for (const b of doc.blocks) {
    if (b.type === "paragraph") yield* walk(b.children);
    else if (b.type === "list") for (const it of b.items) yield* walk(it);
    else if (b.type === "table") for (const row of [b.header, ...b.rows]) for (const c of row) yield* walk(c);
  }
}

/** All TeX snippets: display blocks first, then inline math (order within each kind is document order). */
export function mathOf(doc: ContentDoc): { tex: string; display: boolean }[] {
  const out: { tex: string; display: boolean }[] = [];
  for (const b of doc.blocks) {
    if (b.type === "displayMath") out.push({ tex: b.tex, display: true });
  }
  for (const n of inlines(doc)) if (n.type === "inlineMath") out.push({ tex: n.tex, display: false });
  return out;
}
