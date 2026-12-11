import { mathOf, parseContent } from "./parse.ts";
import {
  LIMITS,
  type ContentDoc,
  type ContentField,
  type ContentIssue,
  type ContentLimits,
} from "./types.ts";

/**
 * TeX commands that could reach outside the formula (links, HTML/CSS hooks, extension loading) or are
 * used for macro bombs. MathJax renders to SVG paths so nothing executes, but we still refuse them.
 */
const FORBIDDEN_TEX = [
  "href",
  "url",
  "require",
  "class",
  "cssId",
  "style",
  "html",
  "unicode",
  "def",
  "let",
  "edef",
  "gdef",
  "newenvironment",
  "renewenvironment",
  "input",
  "include",
];

const FORBIDDEN_RE = new RegExp(`\\\\(${FORBIDDEN_TEX.join("|")})(?![A-Za-z])`);

export interface ValidationResult {
  doc: ContentDoc;
  issues: ContentIssue[];
  ok: boolean;
}

/** Parse + structural limits + TeX safety checks. TeX compilation is checked by the renderer. */
export function validateContent(
  src: string,
  field: ContentField,
  limits: ContentLimits = LIMITS[field],
): ValidationResult {
  const { doc, issues } = parseContent(src);
  const err = (code: string, message: string) => issues.push({ severity: "error", code, message });

  if (src.length > limits.maxChars)
    err("too-long", `Too long: ${src.length} characters (max ${limits.maxChars}).`);
  if (field !== "option" && src.trim().length === 0) err("empty", "This field is empty.");
  if (field === "option" && src.trim().length === 0) err("empty", "Empty option.");

  const math = mathOf(doc);
  if (math.length > limits.maxMath)
    err("too-much-math", `Too many formulas: ${math.length} (max ${limits.maxMath}).`);
  for (const m of math) {
    if (m.tex.length > limits.maxTexLength)
      err("tex-too-long", `Formula too long (${m.tex.length} chars, max ${limits.maxTexLength}).`);
    const bad = FORBIDDEN_RE.exec(m.tex);
    if (bad) err("tex-forbidden", `The command \\${bad[1]} is not allowed in formulas.`);
    if (/\\(newcommand|renewcommand)/.test(m.tex))
      err("tex-macro", "Defining macros (\\newcommand) is not allowed.");
  }

  const images = doc.blocks.filter((b) => b.type === "image");
  if (!limits.allowImages && images.length) err("no-images", "Images are not allowed here.");
  else if (images.length > limits.maxImages)
    err("too-many-images", `Too many images: ${images.length} (max ${limits.maxImages}).`);

  for (const b of doc.blocks) {
    if (b.type === "table") {
      if (!limits.allowTables) err("no-tables", "Tables are not allowed here.");
      const cols = Math.max(b.header.length, ...b.rows.map((r) => r.length));
      if (cols > limits.maxTableColumns)
        err("table-columns", `Table has ${cols} columns (max ${limits.maxTableColumns}).`);
      if (b.rows.length > limits.maxTableRows)
        err("table-rows", `Table has ${b.rows.length} rows (max ${limits.maxTableRows}).`);
    }
    if (b.type === "list" && !limits.allowLists) err("no-lists", "Lists are not allowed here.");
    if (field === "option" && (b.type === "displayMath" || b.type === "table" || b.type === "list")) {
      if (b.type === "displayMath") err("option-display-math", "Use inline math ($…$) in options.");
    }
  }
  if (field === "option" && doc.blocks.length > 1)
    err("option-multiline", "Options must be a single paragraph.");

  return { doc, issues, ok: !issues.some((i) => i.severity === "error") };
}
