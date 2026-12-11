import { mulberry32, shuffle, type Rng } from "./rng.ts";

export interface QuestionCandidate {
  questionId: string;
  questionVersionId: string;
  difficulty: number | null;
}

/**
 * Q4 question selection (pure):
 * - never repeats a question within a game,
 * - prefers questions none of the ready players saw recently (`seen`), falling back to seen ones,
 * - balances difficulty by round-robin over difficulty buckets,
 * - result order is shuffled.
 */
export function selectQuestions(
  candidates: readonly QuestionCandidate[],
  seen: ReadonlySet<string>,
  count: number,
  rng: Rng,
): QuestionCandidate[] {
  const unique = new Map<string, QuestionCandidate>();
  for (const c of candidates) if (!unique.has(c.questionId)) unique.set(c.questionId, c);
  const all = [...unique.values()];
  const fresh = all.filter((c) => !seen.has(c.questionId));
  const stale = all.filter((c) => seen.has(c.questionId));

  const picked: QuestionCandidate[] = [];
  for (const pool of [fresh, stale]) {
    if (picked.length >= count) break;
    picked.push(...balancedTake(pool, count - picked.length, rng));
  }
  return shuffle(picked, rng);
}

function balancedTake(pool: QuestionCandidate[], n: number, rng: Rng): QuestionCandidate[] {
  if (n <= 0 || pool.length === 0) return [];
  const buckets = new Map<number, QuestionCandidate[]>();
  for (const c of shuffle(pool, rng)) {
    const key = c.difficulty ?? 0;
    const bucket = buckets.get(key) ?? [];
    bucket.push(c);
    buckets.set(key, bucket);
  }
  // Visit buckets in a random order each round so no difficulty is systematically favoured.
  const keys = shuffle([...buckets.keys()], rng);
  const out: QuestionCandidate[] = [];
  while (out.length < n) {
    let progressed = false;
    for (const k of keys) {
      const bucket = buckets.get(k)!;
      const next = bucket.shift();
      if (next) {
        out.push(next);
        progressed = true;
        if (out.length >= n) break;
      }
    }
    if (!progressed) break;
  }
  return out;
}

/** Option order shuffled per game (same for everyone in classic mode). */
export function shuffleOptions(optionIds: readonly string[], rng: Rng): string[] {
  return shuffle(optionIds, rng);
}

/** Max distinct option orders per question version (keeps the card cache effective). */
export const MAX_OPTION_PERMUTATIONS = 4;

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The k-th (0 ≤ k < MAX_OPTION_PERMUTATIONS) deterministic option order for a question version.
 * Games pick k at random, so players still see shuffled options, but each version only ever has a few
 * distinct orders — and therefore a few cached cards.
 */
export function optionPermutation(versionId: string, optionIds: readonly string[], k: number): string[] {
  const slot = ((k % MAX_OPTION_PERMUTATIONS) + MAX_OPTION_PERMUTATIONS) % MAX_OPTION_PERMUTATIONS;
  return shuffle(optionIds, mulberry32(fnv1a(`${versionId}:${slot}`)));
}
