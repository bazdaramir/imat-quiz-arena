/**
 * Local demo of the admin dashboard without Telegram, Postgres or Redis:
 *   pnpm --filter @imat/admin build && pnpm --filter @imat/bot demo:admin
 * Prints a one-time login link for a demo moderator.
 */
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { importQuestionsFile } from "../src/import/importer.ts";
import { levelForXp } from "@imat/core";
import { renderQuestionCard, reencodeImage, renderResultsCard } from "@imat/render";
import { Bot } from "grammy";
import { loginLinkFactory } from "../src/api/admin.ts";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { ContributionService, EMPTY_PAYLOAD } from "../src/contrib/service.ts";
import { createServer } from "../src/http/server.ts";
import { createLogger } from "../src/logger.ts";
import { Metrics } from "../src/metrics.ts";
import { MemoryRepo } from "../src/repo/memory.ts";

const port = Number(process.env.PORT ?? 3000);
const origin = `http://localhost:${port}`;
const log = createLogger("info");
const repo = new MemoryRepo();
const store = new MemoryAssetStore();
repo.assetBytes = store.data;
const contrib = new ContributionService({ repo, store, log });

await repo.upsertUser({ tgUserId: "100", firstName: "Mina", username: "mina_mod" });
repo.staff.set("100", ["SUPER_ADMIN"]);
for (const [tg, name, user] of [
  ["200", "Sara", "sara_bio"],
  ["201", "Davide", "davide_chem"],
  ["202", "Luca", null],
] as const) {
  await repo.upsertUser({ tgUserId: tg, firstName: name, username: user });
  await repo.acceptContributionTerms(tg);
}
const topic = (path: string) => repo.topics.find((t) => t.path === path)!.id;
const img = await contrib.storeUpload(
  "200",
  reencodeImage((await renderResultsCard({ subtitle: "diagram", rows: [] })).png, "image/png", 1080, 500, 600)
    .png,
);

const seed = [
  {
    author: "200",
    topicId: topic("biology.genetics"),
    difficulty: 2,
    text: "A cross $Aa \\times Aa$ gives which genotype ratio?\n\n| | **A** | **a** |\n|:-:|:-:|:-:|\n| **A** | AA | Aa |\n| **a** | Aa | aa |",
    options: ["1:2:1", "3:1", "1:1", "all Aa"],
    correctIndex: 0,
    explanation: "Punnett square: **1 AA : 2 Aa : 1 aa**.",
    sourceRef: "own",
  },
  {
    author: "201",
    topicId: topic("chemistry.stoichiometry"),
    difficulty: 3,
    text: "How many moles of $\\ce{O2}$ react with 2 mol of $\\ce{H2}$? $$\\ce{2H2 + O2 -> 2H2O}$$",
    options: ["1", "2", "0.5", "4"],
    correctIndex: 0,
    explanation: "واکنش دو مول هیدروژن با یک مول اکسیژن: $\\ce{2H2 + O2 -> 2H2O}$.",
    sourceRef: "IMAT 2021",
  },
  {
    author: "202",
    topicId: topic("physics.mechanics"),
    difficulty: 1,
    text: "What is the SI unit of force?",
    options: ["Newton", "Joule", "Watt"],
    correctIndex: 0,
    explanation: null,
    sourceRef: null,
    image: true,
  },
];
for (const s of seed) {
  const { author, image, ...rest } = s as typeof s & { image?: boolean };
  const sub = await repo.createSubmission(author, {
    ...EMPTY_PAYLOAD,
    ...rest,
    ...(image && img.ok ? { imageAssetId: img.assetId, imageRef: img.ref } : {}),
  });
  await contrib.act(sub.id, "submit", author);
}

repo.addQuestion({
  topicPath: "chemistry",
  text: "What is the pH of a $0.01\\ \\text{M}$ HCl solution?",
  options: ["1", "2", "7", "12"],
  correctIndex: 1,
});
repo.addQuestion({
  topicPath: "physics.mechanics",
  text: "What is the SI unit of power?",
  options: ["Watt", "Joule", "Newton"],
});

// Demo players, group, reports and audit entries for the overview, users, reports and audit pages.
for (const [tg, name, username, xp] of [
  ["300", "Sofia", "sofia", 1840],
  ["301", "Nora", "nora_med", 1310],
  ["302", "Yusuf", "yusuf", 960],
  ["303", "Marta", null, 420],
] as const) {
  await repo.upsertUser({ tgUserId: tg, firstName: name, username });
  await repo.awardXp(tg, xp, "DEMO", { type: "demo", id: tg }, levelForXp);
}
await repo.upsertGroup({ tgChatId: "-100500", title: "IMAT Prep Group", type: "supergroup" }, "Europe/Rome");
const [ph, power] = repo.questions;
await repo.createReport(ph!.publicId, "300", "Wrong answer key");
await repo.createReport(ph!.publicId, "301", "Typo or unclear");
await repo.createReport(power!.publicId, "302", "Duplicate");
for (const [action, entityId] of [
  ["submission.approve", "S-104"],
  ["question.update", ph!.publicId],
  ["announcement.send", "weekly"],
] as const) {
  await repo.appendAudit({ actorTg: "100", action, entityType: "demo", entityId });
}

const sample = readFileSync(new URL("../../../samples/questions.sample.csv", import.meta.url));
await importQuestionsFile(repo, sample, "questions.sample.csv", { store, createdByTg: null });
// Placeholder finished games so the overview counters are not empty (demo only).
for (let i = 0; i < 14; i++) repo.games.set(`demo-${i}`, {} as never);

const app = createServer({
  bot: new Bot("123:demo", {
    botInfo: { id: 1, is_bot: true, first_name: "demo", username: "demo_bot" } as never,
  }),
  metrics: new Metrics(),
  health: async () => ({ ok: true }),
  gauges: () => ({}),
  admin: {
    repo,
    contrib,
    log,
    renderPreview: async (input) => (await renderQuestionCard(input)).png,
    publicOrigin: origin,
    cookieSecure: false,
    staticDir: fileURLToPath(new URL("../../admin/dist/", import.meta.url)),
  },
});
await app.listen({ host: "127.0.0.1", port });
const link = loginLinkFactory(repo, origin, () => Date.now() + 55 * 60_000); // demo: valid for an hour
console.log(`\nDemo dashboard ready. Log in as super admin @mina_mod:\n${await link("100")}\n`);
