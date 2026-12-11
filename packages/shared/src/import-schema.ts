import { z } from "zod";

const optStr = z
  .string()
  .trim()
  .transform((s) => (s === "" ? null : s))
  .nullable()
  .optional();

/**
 * Question import format v2 (docs/IMPORT-FORMAT.md). Same shape for JSON, CSV and XLSX (CSV/XLSX use
 * columns option_1..option_7, image_1..image_3, `;`-separated tags). Stage 1 files stay valid.
 */
export const importQuestionSchema = z
  .object({
    public_id: optStr.refine(
      (v) => v == null || /^Q-[0-9A-Z]{4,8}$/.test(v),
      "public_id must look like Q-XXXXXX",
    ),
    topic_path: z.string().trim().min(1, "topic_path is required"),
    title: optStr.refine((v) => v == null || v.length <= 200, "title is too long"),
    text: z.string().trim().min(3, "text is too short").max(4000, "text is too long"),
    options: z
      .array(z.string().trim().min(1, "empty option").max(300, "option too long"))
      .min(3, "need at least 3 options")
      .max(7, "at most 7 options"),
    correct_index: z.number().int().min(0),
    explanation: z.string().trim().max(4000).optional().nullable(),
    images: z.array(z.string().trim().min(1)).max(3, "at most 3 images").optional(),
    difficulty: z.number().int().min(1).max(5).optional().nullable(),
    tags: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9][a-z0-9-]{0,47}$/, "tags use a-z, 0-9 and '-' (max 48 chars)"),
      )
      .max(20)
      .optional(),
    source_ref: optStr.refine((v) => v == null || v.length <= 500, "source_ref is too long"),
    status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  })
  .refine((q) => q.correct_index < q.options.length, {
    message: "correct_index out of range",
    path: ["correct_index"],
  })
  .refine((q) => new Set(q.options).size === q.options.length, {
    message: "options must be different",
    path: ["options"],
  });
export type ImportQuestion = z.infer<typeof importQuestionSchema>;

/** Normalizes question text for duplicate detection (lowercase, collapse whitespace, strip punctuation). */
export function normalizeQuestionText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$\\{}^_+\-=*/()]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}
