/** Writes sample PNGs to __screens__/ for visual review (also used for PR screenshots). */
import { mkdirSync, writeFileSync } from "node:fs";
import { renderQuestionCard, renderResultsCard } from "../src/index.ts";
import { richReveals, richSamples, samples } from "../test/samples.ts";

const reveals: Record<string, { correctIndex: number; explanation: string }> = {
  biology: {
    correctIndex: 1,
    explanation:
      "Oxidative phosphorylation on the inner mitochondrial membrane produces most of the cell's ATP.",
  },
  chemistry: {
    correctIndex: 2,
    explanation: "5 mol of $\\ce{O2}$ per mol of propane, so $2 \\times 5 = 10$ mol.",
  },
  math: {
    correctIndex: 0,
    explanation:
      "Numerator $\\frac{y-x}{xy}$, denominator $\\frac{(y-x)(y+x)}{x^2y^2}$; dividing gives $\\frac{xy}{x+y}$.",
  },
  physics: {
    correctIndex: 2,
    explanation: "$v = gt = 30\\,\\text{m/s}$, so $E_k = \\tfrac{1}{2}mv^2 = 900\\,\\text{J}$.",
  },
  logic: {
    correctIndex: 2,
    explanation: "Only the first premise is certain; nothing follows about French speakers.",
  },
};

const dir = new URL("../__screens__/", import.meta.url);
mkdirSync(dir, { recursive: true });
for (const [name, q] of Object.entries(samples)) {
  const a = await renderQuestionCard(q);
  writeFileSync(new URL(`${name}.png`, dir), a.png);
  const b = await renderQuestionCard({ ...q, reveal: reveals[name] ?? null });
  writeFileSync(new URL(`${name}-reveal.png`, dir), b.png);
  console.log(name, a.width, a.height, `${a.ms.toFixed(0)}ms`, a.mathErrors);
}
for (const [name, q] of Object.entries(richSamples)) {
  const a = await renderQuestionCard(q);
  writeFileSync(new URL(`${name}.png`, dir), a.png);
  const b = await renderQuestionCard({ ...q, reveal: richReveals[name] ?? null });
  writeFileSync(new URL(`${name}-reveal.png`, dir), b.png);
  console.log(name, a.width, a.height, `${a.ms.toFixed(0)}ms`, a.mathErrors, b.mathErrors);
}
const r = await renderResultsCard({
  subtitle: "Mixed · 10 questions · 6 players",
  rows: [
    { rank: 1, name: "Sara 🔥", points: 8420, correct: 9, total: 10, avgMs: 4200 },
    { rank: 2, name: "امیرحسین", points: 7710, correct: 8, total: 10, avgMs: 5100 },
    { rank: 3, name: "Luca", points: 6900, correct: 8, total: 10, avgMs: 7300 },
    { rank: 4, name: "Niloofar Ahmadi-Rad", points: 5120, correct: 6, total: 10, avgMs: 6100 },
    { rank: 5, name: "Marco", points: 2400, correct: 3, total: 10, avgMs: 9800 },
    { rank: 6, name: "Ali", points: 0, correct: 0, total: 10, avgMs: null },
  ],
});
writeFileSync(new URL(`results.png`, dir), r.png);
console.log("results", r.width, r.height, `${r.ms.toFixed(0)}ms`);
