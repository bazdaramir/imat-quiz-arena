import { parseContent } from "./parse.ts";
import type { Block, ContentDoc, Inline } from "./types.ts";

const SUP: Record<string, string> = {
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
  "+": "⁺",
  "-": "⁻",
  "=": "⁼",
  "(": "⁽",
  ")": "⁾",
  n: "ⁿ",
  i: "ⁱ",
  x: "ˣ",
};
const SUB: Record<string, string> = {
  "0": "₀",
  "1": "₁",
  "2": "₂",
  "3": "₃",
  "4": "₄",
  "5": "₅",
  "6": "₆",
  "7": "₇",
  "8": "₈",
  "9": "₉",
  "+": "₊",
  "-": "₋",
  "=": "₌",
  "(": "₍",
  ")": "₎",
  n: "ₙ",
  i: "ᵢ",
  x: "ₓ",
};
const SYMBOLS: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  varepsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  phi: "φ",
  varphi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Pi: "Π",
  Sigma: "Σ",
  Phi: "Φ",
  Omega: "Ω",
  times: "×",
  cdot: "·",
  div: "÷",
  pm: "±",
  mp: "∓",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  neq: "≠",
  ne: "≠",
  approx: "≈",
  sim: "∼",
  equiv: "≡",
  infty: "∞",
  to: "→",
  rightarrow: "→",
  leftarrow: "←",
  Rightarrow: "⇒",
  leftrightarrow: "↔",
  rightleftharpoons: "⇌",
  circ: "°",
  degree: "°",
  partial: "∂",
  nabla: "∇",
  sum: "Σ",
  prod: "Π",
  int: "∫",
  in: "∈",
  notin: "∉",
  subset: "⊂",
  cup: "∪",
  cap: "∩",
  forall: "∀",
  exists: "∃",
  neg: "¬",
  land: "∧",
  lor: "∨",
  ldots: "…",
  cdots: "⋯",
  quad: " ",
  qquad: "  ",
  log: "log",
  ln: "ln",
  sin: "sin",
  cos: "cos",
  tan: "tan",
  lim: "lim",
  min: "min",
  max: "max",
};

function readGroup(s: string, i: number): [string, number] {
  if (s[i] === "{") {
    let depth = 0;
    for (let j = i; j < s.length; j++) {
      if (s[j] === "{") depth++;
      else if (s[j] === "}" && --depth === 0) return [s.slice(i + 1, j), j + 1];
    }
    return [s.slice(i + 1), s.length];
  }
  if (s[i] === "\\") {
    const m = /^\\[A-Za-z]+/.exec(s.slice(i));
    if (m) return [m[0], i + m[0].length];
  }
  return [s[i] ?? "", i + 1];
}

function script(text: string, map: Record<string, string>, mark: string): string {
  const conv = [...text].map((c) => map[c]);
  return conv.every(Boolean) ? conv.join("") : `${mark}(${text})`;
}

/** mhchem-ish: H2O → H₂O, 2H2 → 2H₂, ->/<=> arrows, charges like Fe^{3+}. */
function chemToUnicode(ce: string): string {
  return ce
    .replace(/<=>/g, "⇌")
    .replace(/->/g, "→")
    .replace(/<-/g, "←")
    .replace(/\^\{?([0-9]*[+-])\}?/g, (_m, c: string) => script(c, SUP, "^"))
    .replace(/([A-Za-z)\]])(\d+)/g, (_m, a: string, d: string) => a + script(d, SUB, "_"));
}

/** Best-effort LaTeX → Unicode for places that cannot render math (Telegram text, search, logs). */
export function texToUnicode(tex: string): string {
  let out = "";
  let i = 0;
  const s = tex.trim();
  while (i < s.length) {
    const c = s[i]!;
    if (c === "\\") {
      const m = /^\\([A-Za-z]+|.)/.exec(s.slice(i));
      const name = m?.[1] ?? "";
      i += m?.[0].length ?? 1;
      // TeX swallows the space after a control word; keep it only when it separates two symbols.
      if (/^[A-Za-z]/.test(name) && s[i] === " " && /[A-Za-z0-9]/.test(s[i + 1] ?? "")) i++;
      if (name === "frac" || name === "dfrac" || name === "tfrac") {
        const [a, j] = readGroup(s, i);
        const [b, k] = readGroup(s, j);
        i = k;
        const fa = texToUnicode(a);
        const fb = texToUnicode(b);
        out += `${fa.length > 1 ? `(${fa})` : fa}/${fb.length > 1 ? `(${fb})` : fb}`;
      } else if (name === "sqrt") {
        const [a, j] = readGroup(s, i);
        i = j;
        out += `√(${texToUnicode(a)})`;
      } else if (name === "ce") {
        const [a, j] = readGroup(s, i);
        i = j;
        out += chemToUnicode(a);
      } else if (
        name === "text" ||
        name === "mathrm" ||
        name === "mathbf" ||
        name === "operatorname" ||
        name === "textbf"
      ) {
        const [a, j] = readGroup(s, i);
        i = j;
        out += a;
      } else if (name === "left" || name === "right" || name === "displaystyle" || name === "limits") {
        // drop
      } else if (name === "," || name === ";" || name === " " || name === "!") {
        out += name === "!" ? "" : " ";
      } else if (
        name === "{" ||
        name === "}" ||
        name === "%" ||
        name === "$" ||
        name === "_" ||
        name === "&"
      ) {
        out += name;
      } else {
        out += SYMBOLS[name] ?? name;
      }
      continue;
    }
    if (c === "^" || c === "_") {
      const [g, j] = readGroup(s, i + 1);
      i = j;
      out += script(texToUnicode(g), c === "^" ? SUP : SUB, c);
      continue;
    }
    if (c === "{" || c === "}") {
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out.replace(/\s+/g, " ").trim();
}

function inlineText(list: Inline[]): string {
  return list
    .map((n) => {
      switch (n.type) {
        case "text":
          return n.value;
        case "strong":
        case "emphasis":
          return inlineText(n.children);
        case "inlineMath":
          return texToUnicode(n.tex);
        case "break":
          return "\n";
      }
    })
    .join("");
}

function blockText(b: Block): string {
  switch (b.type) {
    case "paragraph":
      return inlineText(b.children);
    case "displayMath":
      return texToUnicode(b.tex);
    case "list":
      return b.items.map((it, i) => `${b.ordered ? `${b.start + i}.` : "•"} ${inlineText(it)}`).join("\n");
    case "table":
      return [b.header, ...b.rows].map((r) => r.map(inlineText).join(" | ")).join("\n");
    case "image":
      return `[image: ${b.alt || b.assetId}]`;
  }
}

export function docToPlainText(doc: ContentDoc): string {
  return doc.blocks.map(blockText).join("\n\n");
}

/** Plain-text rendering of a source string (used for Telegram text and duplicate detection). */
export function toPlainText(src: string): string {
  return docToPlainText(parseContent(src).doc);
}

/** Normalized text for duplicate detection: plain text, lowercase, punctuation-insensitive. */
export function normalizeForDuplicates(src: string): string {
  return toPlainText(src)
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}+\-=*/()]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Escapes text for Telegram HTML parse mode. */
export function toTelegramHtml(src: string): string {
  return toPlainText(src).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
