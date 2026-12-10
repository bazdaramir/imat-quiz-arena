/**
 * Splits question text into plain words and math segments.
 * Supported: $…$ and \(…\) inline, $$…$$ and \[…\] display, bare \ce{…} (treated as inline math),
 * \$ for a literal dollar sign, and newlines.
 */
export type RichToken =
  | { kind: "word"; text: string; spaceBefore: boolean }
  | { kind: "math"; tex: string; display: boolean; spaceBefore: boolean }
  | { kind: "break" };

export function parseRichText(input: string): RichToken[] {
  const tokens: RichToken[] = [];
  let i = 0;
  let buf = "";
  let pendingSpace = false;

  const flushWord = () => {
    if (buf.length > 0) {
      tokens.push({ kind: "word", text: buf, spaceBefore: pendingSpace });
      buf = "";
      pendingSpace = false;
    }
  };
  const pushMath = (tex: string, display: boolean) => {
    flushWord();
    const trimmed = tex.trim();
    if (trimmed.length > 0) tokens.push({ kind: "math", tex: trimmed, display, spaceBefore: pendingSpace });
    pendingSpace = false;
  };
  const findClose = (close: string, from: number) => {
    let j = from;
    while (j < input.length) {
      if (input[j] === "\\" && close !== "\\)" && close !== "\\]") {
        j += 2;
        continue;
      }
      if (input.startsWith(close, j)) return j;
      j++;
    }
    return -1;
  };

  while (i < input.length) {
    const ch = input[i]!;
    if (ch === "\\" && input[i + 1] === "$") {
      buf += "$";
      i += 2;
      continue;
    }
    if (input.startsWith("$$", i) || input.startsWith("\\[", i)) {
      const close = input.startsWith("$$", i) ? "$$" : "\\]";
      const end = findClose(close, i + 2);
      if (end !== -1) {
        pushMath(input.slice(i + 2, end), true);
        i = end + 2;
        continue;
      }
    }
    if (ch === "$" || input.startsWith("\\(", i)) {
      const open = ch === "$" ? 1 : 2;
      const close = ch === "$" ? "$" : "\\)";
      const end = findClose(close, i + open);
      if (end !== -1) {
        pushMath(input.slice(i + open, end), false);
        i = end + close.length;
        continue;
      }
    }
    if (input.startsWith("\\ce{", i)) {
      let depth = 0;
      let j = i + 3;
      for (; j < input.length; j++) {
        if (input[j] === "{") depth++;
        else if (input[j] === "}" && --depth === 0) break;
      }
      if (j < input.length) {
        pushMath(input.slice(i, j + 1), false);
        i = j + 1;
        continue;
      }
    }
    if (ch === "\n") {
      flushWord();
      tokens.push({ kind: "break" });
      pendingSpace = false;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      flushWord();
      pendingSpace = tokens.length > 0 && tokens[tokens.length - 1]!.kind !== "break";
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  flushWord();
  return tokens;
}

/** Returns TeX snippets found in a text (for validation/reporting). */
export function extractMath(input: string): { tex: string; display: boolean }[] {
  return parseRichText(input).flatMap((t) => (t.kind === "math" ? [{ tex: t.tex, display: t.display }] : []));
}
