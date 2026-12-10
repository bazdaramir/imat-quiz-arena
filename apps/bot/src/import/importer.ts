import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { extractMath, texToSvg } from "@imat/render";
import { importQuestionSchema, normalizeQuestionText, type ImportQuestion } from "@imat/shared";
import { parse as parseCsv } from "csv-parse/sync";
import type { ImportItem, Repo, TopicRow } from "../repo/types.ts";

export interface ImportReport {
  total: number;
  imported: number;
  invalid: { row: number; error: string }[];
  duplicates: number[];
}

export interface ImportOptions {
  mediaDir: string;
  createdByTg: string | null;
  /** Similarity threshold for duplicate detection (pg_trgm), default 0.8. */
  duplicateThreshold?: number;
  fetchImpl?: typeof fetch;
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Parses a CSV or JSON import file into raw rows (see docs/IMPORT-FORMAT.md). */
export function parseImportFile(content: Buffer, fileName: string): unknown[] {
  const text = content.toString("utf8").replace(/^\uFEFF/, "");
  const looksJson = fileName.toLowerCase().endsWith(".json") || /^\s*[[{]/.test(text);
  if (looksJson) {
    const data = JSON.parse(text) as unknown;
    const rows = Array.isArray(data) ? data : (data as { questions?: unknown }).questions;
    if (!Array.isArray(rows)) throw new Error('JSON must be an array or {"questions": [...]}');
    return rows;
  }
  const records = parseCsv(text, { columns: true, skip_empty_lines: true, trim: true }) as Record<
    string,
    string
  >[];
  return records.map((r) => {
    const options: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const v = r[`option_${i}`];
      if (v) options.push(v);
    }
    const correctRaw = (r.correct_index ?? r.correct ?? "").trim();
    const correct_index = /^[A-Ga-g]$/.test(correctRaw)
      ? correctRaw.toUpperCase().charCodeAt(0) - 65
      : Number(correctRaw);
    return {
      topic_path: r.topic_path,
      text: r.text,
      options,
      correct_index: Number.isFinite(correct_index) ? correct_index : -1,
      explanation: r.explanation || null,
      image: r.image || r.image_url || null,
      difficulty: r.difficulty ? Number(r.difficulty) : null,
    };
  });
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

function imageSize(buf: Buffer, mime: string): { width: number; height: number } | null {
  if (mime === "image/png" && buf.length > 24)
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (mime === "image/jpeg") {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1]!;
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

async function loadImage(src: string, fetchImpl: typeof fetch): Promise<{ bytes: Buffer; mime: string }> {
  const m = /^data:(image\/(?:png|jpeg));base64,(.+)$/s.exec(src);
  if (m) return { mime: m[1]!, bytes: Buffer.from(m[2]!, "base64") };
  if (!/^https:\/\//.test(src)) throw new Error("image must be a base64 data URI or an https URL");
  const res = await fetchImpl(src, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`image download failed (${res.status})`);
  const mime = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
  if (mime !== "image/png" && mime !== "image/jpeg") throw new Error(`unsupported image type ${mime}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  return { mime, bytes };
}

/** Q6: validates rows, reports errors, skips duplicates, imports the rest as APPROVED questions. */
export async function importQuestionsFile(
  repo: Repo,
  content: Buffer,
  fileName: string,
  opts: ImportOptions,
): Promise<ImportReport> {
  const rows = parseImportFile(content, fileName);
  const topics = await repo.listTopics();
  const report: ImportReport = { total: rows.length, imported: 0, invalid: [], duplicates: [] };
  const items: ImportItem[] = [];
  const seenInFile = new Set<string>();

  for (const [i, raw] of rows.entries()) {
    const rowNo = i + 1;
    const parsed = importQuestionSchema.safeParse(raw);
    if (!parsed.success) {
      report.invalid.push({
        row: rowNo,
        error: parsed.error.issues.map((x) => `${x.path.join(".") || "row"}: ${x.message}`).join("; "),
      });
      continue;
    }
    const q: ImportQuestion = parsed.data;
    const topic = resolveTopicPath(q.topic_path, topics);
    if (!topic) {
      report.invalid.push({ row: rowNo, error: `unknown topic "${q.topic_path}"` });
      continue;
    }
    const texErrors = [q.text, ...q.options, q.explanation ?? ""]
      .flatMap((s) => extractMath(s))
      .map((m) => ({ tex: m.tex, err: texToSvg(m.tex, m.display, "#000").error }))
      .filter((x) => x.err);
    if (texErrors.length) {
      report.invalid.push({ row: rowNo, error: `LaTeX error in ${texErrors[0]!.tex}` });
      continue;
    }
    const normalized = normalizeQuestionText(q.text);
    if (
      seenInFile.has(normalized) ||
      (await repo.findDuplicates(normalized, opts.duplicateThreshold ?? 0.8)).length > 0
    ) {
      report.duplicates.push(rowNo);
      continue;
    }
    seenInFile.add(normalized);
    let imageMediaId: string | null = null;
    if (q.image) {
      try {
        const img = await loadImage(q.image, opts.fetchImpl ?? fetch);
        if (img.bytes.length > MAX_IMAGE_BYTES) throw new Error("image larger than 2 MB");
        const size = imageSize(img.bytes, img.mime);
        if (!size) throw new Error("could not read image size");
        const sha = createHash("sha256").update(img.bytes).digest("hex");
        const key = `${sha}.${img.mime === "image/png" ? "png" : "jpg"}`;
        await mkdir(opts.mediaDir, { recursive: true });
        await writeFile(join(opts.mediaDir, key), img.bytes);
        imageMediaId = await repo.saveMedia({
          sha256: sha,
          mime: img.mime,
          bytes: img.bytes.length,
          ...size,
          storageKey: key,
        });
      } catch (err) {
        report.invalid.push({ row: rowNo, error: `image: ${(err as Error).message}` });
        continue;
      }
    }
    items.push({
      topicId: topic.id,
      text: q.text,
      textNormalized: normalized,
      options: q.options,
      correctIndex: q.correct_index,
      explanation: q.explanation ?? null,
      difficulty: q.difficulty ?? null,
      imageMediaId,
    });
  }
  report.imported = items.length ? await repo.importQuestions(items, opts.createdByTg) : 0;
  return report;
}
