import { z } from "zod";

/**
 * Question import format (Q6). Same shape for JSON (array of objects) and CSV
 * (one row per question; options in columns option_1..option_7, see docs/IMPORT-FORMAT.md).
 */
export const importQuestionSchema = z
  .object({
    topic_path: z.string().trim().min(1, "topic_path is required"),
    text: z.string().trim().min(3, "text is too short").max(2000, "text is too long"),
    options: z
      .array(z.string().trim().min(1, "empty option").max(300, "option too long"))
      .min(3, "need at least 3 options")
      .max(7, "at most 7 options"),
    correct_index: z.number().int().min(0),
    explanation: z.string().trim().max(2000).optional().nullable(),
    image: z.string().trim().optional().nullable(),
    difficulty: z.number().int().min(1).max(5).optional().nullable(),
  })
  .refine((q) => q.correct_index < q.options.length, {
    message: "correct_index out of range",
    path: ["correct_index"],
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
