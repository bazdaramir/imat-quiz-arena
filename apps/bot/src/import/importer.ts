import { createHash } from "node:crypto";
import { hasRtl, mathOf, normalizeForDuplicates, validateContent, type ContentField } from "@imat/content";
import { texToSvg } from "@imat/render";
import { importQuestionSchema, type ImportQuestion } from "@imat/shared";
import { parse as parseCsv } from "csv-parse/sync";
import ExcelJS from "exceljs";
import type { AssetStore } from "../assets/store.ts";
import type { ContentLang, QuestionWrite, QuestionWriteResult, Repo, TopicRow } from "../repo/types.ts";
import { safeFetch } from "./safe-fetch.ts";

export type ImportFormat = "csv" | "json" | "xlsx";

export interface ImportIssue {
  row: number;
  field?: string;
  error: string;
}

export interface ImportReport {
  format: ImportFormat;
  total: number;
  /** Rows that will be written (creates + updates). */
  valid: number;
  creates: number;
  updates: number;
  invalid: ImportIssue[];
  /** Rows skipped because a very similar question already exists (or appears earlier in the file). */
  duplicates: { row: number; matches: string[] }[];
  warnings: ImportIssue[];
}

export interface PrepareOptions {
  store: AssetStore;
  createdByTg: string | null;
  /** pg_trgm similarity above which a row is a duplicate (default 0.8). */
  duplicateThreshold?: number;
  /** Image downloader (default: SSRF-safe HTTPS fetch). */
  fetchImage?: (url: string) => Promise<{ bytes: Buffer; contentType: string }>;
  /** Status for rows without a `status` column (default PUBLISHED). */
  defaultStatus?: QuestionWrite["status"];
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 5000;

function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    const o = v as { richText?: { text: string }[]; text?: string; result?: unknown };
    if (Array.isArray(o.richText)) return o.richText.map((r) => r.text).join("");
    if (typeof o.text === "string") return o.text;
    if (o.result !== undefined) return str(o.result);
  }
  return String(v).trim();
}

/** Flat row (CSV/XLSX columns) → the JSON shape. */
function fromColumns(r: Record<string, unknown>): Record<string, unknown> {
  const get = (k: string) => str(r[k]);
  const options: string[] = [];
  for (let i = 1; i <= 7; i++) {
    const v = get(`option_${i}`);
    if (v) options.push(v);
  }
  const images: string[] = [];
  for (const k of ["image", "image_url", "image_1", "image_2", "image_3"]) {
    const v = get(k);
    if (v) images.push(v);
  }
  const correctRaw = get("correct_index") || get("correct");
  const correct = /^[A-Ga-g]$/.test(correctRaw)
    ? correctRaw.toUpperCase().charCodeAt(0) - 65
    : Number(correctRaw || NaN);
  const tags = get("tags");
  return {
    public_id: get("public_id") || null,
    topic_path: get("topic_path"),
    title: get("title") || null,
    text: get("text"),
    options,
    correct_index: Number.isFinite(correct) ? correct : -1,
    explanation: get("explanation") || null,
    images,
    difficulty: get("difficulty") ? Number(get("difficulty")) : null,
    tags: tags
      ? tags
          .split(/[;,]/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [],
    source_ref: get("source_ref") || null,
    status: get("status") ? get("status").toUpperCase() : undefined,
  };
}

/** Parses CSV, JSON or XLSX into raw rows (validated later). */
export async function parseImportFile(
  content: Buffer,
  fileName: string,
): Promise<{ format: ImportFormat; rows: unknown[] }> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx") || content.subarray(0, 2).toString("latin1") === "PK") {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(content as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new Error("the workbook has no sheets");
    const header: string[] = [];
    ws.getRow(1).eachCell((cell, col) => (header[col] = str(cell.value).toLowerCase()));
    const rows: unknown[] = [];
    ws.eachRow((row, n) => {
      if (n === 1) return;
      const rec: Record<string, unknown> = {};
      row.eachCell({ includeEmpty: false }, (cell, col) => {
        const key = header[col];
        if (key) rec[key] = cell.value;
      });
      if (Object.keys(rec).length) rows.push(fromColumns(rec));
    });
    return { format: "xlsx", rows };
  }
  const text = content.toString("utf8").replace(/^\uFEFF/, "");
  if (lower.endsWith(".json") || /^\s*[[{]/.test(text)) {
    const data = JSON.parse(text) as unknown;
    const rows = Array.isArray(data) ? data : (data as { questions?: unknown }).questions;
    if (!Array.isArray(rows)) throw new Error('JSON must be an array or {"questions": [...]}');
    return {
      format: "json",
      rows: rows.map((r) => {
        if (typeof r !== "object" || r === null) return r;
        const o = { ...(r as Record<string, unknown>) };
        if (o.image && !o.images) o.images = [o.image];
        delete o.image;
        if (typeof o.tags === "string")
          o.tags = o.tags
            .split(/[;,]/)
            .map((t) => t.trim())
            .filter(Boolean);
        return o;
      }),
    };
  }
  const records = parseCsv(text, { columns: true, skip_empty_lines: true, trim: true }) as Record<
    string,
    string
  >[];
  return { format: "csv", rows: records.map(fromColumns) };
}

export function resolveTopicPath(raw: string, topics: TopicRow[]): TopicRow | undefined {
  const s = raw.trim();
  const byPath = topics.find((t) => t.path === s.toLowerCase());
  if (byPath) return byPath;
  const names = s.split(/\s*(?:>|›|\/)\s*/).map((x) => x.toLowerCase());
  return topics.find((t) => {
    const parts = t.path.split(".");
    if (parts.length !== names.length) return false;
    return parts.every((_, i) => {
      const node = topics.find((x) => x.path === parts.slice(0, i + 1).join("."));
      return node && (node.name.toLowerCase() === names[i] || node.slug === names[i]);
    });
  });
}

export function sniffImage(
  buf: Buffer,
): { mime: "image/png" | "image/jpeg"; width: number; height: number } | null {
  if (buf.length > 24 && buf.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    return { mime: "image/png", width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1]!;
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { mime: "image/jpeg", height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

async function loadImageBytes(
  src: string,
  fetchImage: NonNullable<PrepareOptions["fetchImage"]>,
): Promise<Buffer> {
  const m = /^data:image\/(?:png|jpeg);base64,(.+)$/s.exec(src);
  if (m) return Buffer.from(m[1]!, "base64");
  const res = await fetchImage(src);
  return res.bytes;
}

function contentHash(q: {
  text: string;
  options: string[];
  correctIndex: number;
  explanation: string | null;
}): string {
  return createHash("md5")
    .update(JSON.stringify([q.text, q.options, q.correctIndex, q.explanation ?? ""]))
    .digest("hex");
}

/** Validates the content of one field: structure (content package) + TeX compilation (MathJax). */
function checkField(
  src: string,
  field: ContentField,
  fieldName: string,
  row: number,
  out: ImportIssue[],
  warn: ImportIssue[],
): void {
  const v = validateContent(src, field);
  for (const i of v.issues)
    (i.severity === "error" ? out : warn).push({ row, field: fieldName, error: i.message });
  for (const m of mathOf(v.doc)) {
    const r = texToSvg(m.tex, m.display, "#000");
    if (r.error) out.push({ row, field: fieldName, error: `LaTeX error in ${m.tex}: ${r.error}` });
  }
}

/**
 * Validates every row, ingests images, detects duplicates and returns the writes that would be made.
 * Nothing is written to questions here (images are stored, deduplicated by hash).
 */
export async function prepareImport(
  repo: Repo,
  content: Buffer,
  fileName: string,
  opts: PrepareOptions,
): Promise<{ report: ImportReport; items: QuestionWrite[] }> {
  const { format, rows } = await parseImportFile(content, fileName);
  if (rows.length > MAX_ROWS) throw new Error(`too many rows (${rows.length}, max ${MAX_ROWS})`);
  const topics = await repo.listTopics();
  const fetchImage = opts.fetchImage ?? ((url: string) => safeFetch(url, { maxBytes: MAX_IMAGE_BYTES }));
  const report: ImportReport = {
    format,
    total: rows.length,
    valid: 0,
    creates: 0,
    updates: 0,
    invalid: [],
    duplicates: [],
    warnings: [],
  };
  const items: QuestionWrite[] = [];
  const seenInFile = new Map<string, number>();
  const seenIds = new Set<string>();

  for (const [i, raw] of rows.entries()) {
    const rowNo = i + 1;
    const parsed = importQuestionSchema.safeParse(raw);
    if (!parsed.success) {
      for (const x of parsed.error.issues)
        report.invalid.push({ row: rowNo, field: x.path.join(".") || undefined, error: x.message });
      continue;
    }
    const q: ImportQuestion = parsed.data;
    const errors: ImportIssue[] = [];
    const topic = resolveTopicPath(q.topic_path, topics);
    if (!topic) errors.push({ row: rowNo, field: "topic_path", error: `unknown topic "${q.topic_path}"` });
    if (q.public_id) {
      if (seenIds.has(q.public_id))
        errors.push({ row: rowNo, field: "public_id", error: `${q.public_id} appears twice in the file` });
      seenIds.add(q.public_id);
      if (!(await repo.findQuestionByPublicId(q.public_id)))
        errors.push({ row: rowNo, field: "public_id", error: `${q.public_id} does not exist` });
    }

    // Images → assets, referenced from the text.
    let text = q.text;
    const assetIds: string[] = [];
    for (const [k, src] of (q.images ?? []).entries()) {
      try {
        const bytes = await loadImageBytes(src, fetchImage);
        if (bytes.length > MAX_IMAGE_BYTES) throw new Error("image larger than 2 MB");
        const info = sniffImage(bytes);
        if (!info) throw new Error("only PNG and JPEG images are supported");
        if (info.width > 6000 || info.height > 6000) throw new Error("image dimensions too large");
        const sha = createHash("sha256").update(bytes).digest("hex");
        const key = `${sha}.${info.mime === "image/png" ? "png" : "jpg"}`;
        await opts.store.put(key, bytes, info.mime);
        const asset = await repo.saveAsset({
          sha256: sha,
          mime: info.mime,
          bytes: bytes.length,
          width: info.width,
          height: info.height,
          storageKey: key,
          storage: opts.store.kind,
          uploadedByTg: opts.createdByTg,
        });
        assetIds.push(asset.id);
        if (!text.includes(`asset:${asset.ref}`)) text += `\n\n![](asset:${asset.ref})`;
      } catch (err) {
        errors.push({ row: rowNo, field: `images.${k}`, error: (err as Error).message });
      }
    }
    // Asset references already in the text (e.g. from an export) must exist.
    const refs = [...text.matchAll(/\(asset:([A-Za-z0-9-]+)\)/g)].map((m) => m[1]!);
    const known = await repo.getAssetsByRef(refs);
    for (const ref of refs) {
      const a = known.get(ref);
      if (!a) errors.push({ row: rowNo, field: "text", error: `unknown image asset:${ref}` });
      else if (!assetIds.includes(a.id)) assetIds.push(a.id);
    }

    checkField(text, "body", "text", rowNo, errors, report.warnings);
    q.options.forEach((o, k) => checkField(o, "option", `options.${k}`, rowNo, errors, report.warnings));
    if (q.explanation)
      checkField(q.explanation, "explanation", "explanation", rowNo, errors, report.warnings);

    if (errors.length) {
      report.invalid.push(...errors);
      continue;
    }

    const normalized = normalizeForDuplicates(text);
    const earlier = seenInFile.get(normalized);
    const matches = earlier
      ? [`row ${earlier}`]
      : await repo.findDuplicates(normalized, opts.duplicateThreshold ?? 0.8, q.public_id ?? null);
    if (matches.length) {
      report.duplicates.push({ row: rowNo, matches });
      continue;
    }
    seenInFile.set(normalized, rowNo);

    const all = [text, ...q.options, q.explanation ?? ""].join(" ");
    const lang: ContentLang = hasRtl(all) ? (/[A-Za-z]{3,}/.test(all) ? "mixed" : "fa") : "en";
    const item: QuestionWrite = {
      publicId: q.public_id ?? null,
      topicId: topic!.id,
      title: q.title ?? null,
      text,
      options: q.options,
      correctIndex: q.correct_index,
      explanation: q.explanation ?? null,
      difficulty: q.difficulty ?? null,
      tags: [...new Set(q.tags ?? [])],
      sourceRef: q.source_ref ?? null,
      status: q.status ?? opts.defaultStatus ?? "PUBLISHED",
      source: "IMPORT",
      lang,
      assetIds,
      textNormalized: normalized,
      contentHash: contentHash({
        text,
        options: q.options,
        correctIndex: q.correct_index,
        explanation: q.explanation ?? null,
      }),
      changeNote: q.public_id ? `import ${fileName}` : null,
    };
    items.push(item);
    if (item.publicId) report.updates++;
    else report.creates++;
  }
  report.valid = items.length;
  return { report, items };
}

/** Step 1 of the admin workflow: validate + store a preview. Returns the preview id. */
export async function previewImport(repo: Repo, content: Buffer, fileName: string, opts: PrepareOptions) {
  const { report, items } = await prepareImport(repo, content, fileName, opts);
  const importId = await repo.createImport({
    fileName,
    format: report.format,
    report,
    items,
    uploadedByTg: opts.createdByTg,
  });
  return { importId, report };
}

/** Step 2: write a previewed import (only once). */
export async function commitImport(
  repo: Repo,
  importId: string,
  actorTg: string | null,
): Promise<QuestionWriteResult[]> {
  const rec = await repo.getImport(importId);
  if (!rec) throw new Error("import not found");
  if (rec.status !== "PREVIEW") throw new Error(`import already ${rec.status.toLowerCase()}`);
  const results = await repo.saveQuestions(rec.items, actorTg);
  await repo.setImportStatus(importId, "COMMITTED");
  await repo.appendAudit({
    actorTg,
    action: "import.commit",
    entityType: "import",
    entityId: importId,
    after: { fileName: rec.fileName, written: results.length },
  });
  return results;
}

/** One-shot validate + write (scripts and tests). */
export async function importQuestionsFile(
  repo: Repo,
  content: Buffer,
  fileName: string,
  opts: PrepareOptions,
) {
  const { report, items } = await prepareImport(repo, content, fileName, opts);
  const results = items.length ? await repo.saveQuestions(items, opts.createdByTg) : [];
  return { report, results, imported: results.length };
}
