import ExcelJS from "exceljs";
import type { ExportFilter, ExportRow, Repo } from "../repo/types.ts";
import type { ImportFormat } from "./importer.ts";

/** Same columns the importer reads, so exported files round-trip. */
export const EXPORT_COLUMNS = [
  "public_id",
  "topic_path",
  "title",
  "text",
  "option_1",
  "option_2",
  "option_3",
  "option_4",
  "option_5",
  "option_6",
  "option_7",
  "correct_index",
  "explanation",
  "difficulty",
  "tags",
  "source_ref",
  "status",
] as const;

function flat(r: ExportRow): Record<(typeof EXPORT_COLUMNS)[number], string | number> {
  const o: Record<string, string | number> = {
    public_id: r.publicId,
    topic_path: r.topicPath,
    title: r.title ?? "",
    text: r.text,
    correct_index: r.correctIndex,
    explanation: r.explanation ?? "",
    difficulty: r.difficulty ?? "",
    tags: r.tags.join(";"),
    source_ref: r.sourceRef ?? "",
    status: r.status,
  };
  for (let i = 0; i < 7; i++) o[`option_${i + 1}`] = r.options[i] ?? "";
  return o as Record<(typeof EXPORT_COLUMNS)[number], string | number>;
}

function csvCell(v: string | number): string {
  const s = String(v);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export async function exportQuestions(
  repo: Repo,
  format: ImportFormat,
  filter: ExportFilter = {},
): Promise<{ data: Buffer; fileName: string; count: number }> {
  const rows = await repo.exportQuestions(filter);
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "json") {
    const data = rows.map((r) => ({
      public_id: r.publicId,
      topic_path: r.topicPath,
      title: r.title,
      text: r.text,
      options: r.options,
      correct_index: r.correctIndex,
      explanation: r.explanation,
      difficulty: r.difficulty,
      tags: r.tags,
      source_ref: r.sourceRef,
      status: r.status,
    }));
    return {
      data: Buffer.from(JSON.stringify({ questions: data }, null, 2)),
      fileName: `questions-${stamp}.json`,
      count: rows.length,
    };
  }
  if (format === "csv") {
    const lines = [
      EXPORT_COLUMNS.join(","),
      ...rows.map((r) => EXPORT_COLUMNS.map((c) => csvCell(flat(r)[c])).join(",")),
    ];
    return {
      data: Buffer.from(`\uFEFF${lines.join("\r\n")}\r\n`),
      fileName: `questions-${stamp}.csv`,
      count: rows.length,
    };
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("questions");
  ws.addRow([...EXPORT_COLUMNS]);
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const f = flat(r);
    ws.addRow(EXPORT_COLUMNS.map((c) => f[c]));
  }
  const data = Buffer.from(await wb.xlsx.writeBuffer());
  return { data, fileName: `questions-${stamp}.xlsx`, count: rows.length };
}
