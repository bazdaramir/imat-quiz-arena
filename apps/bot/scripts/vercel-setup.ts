/**
 * Runs during the Vercel build (and can be run by hand): migrations, seed, sample questions on an
 * empty bank, then registers the Telegram webhook and command menu.
 */
import { readFileSync } from "node:fs";
import { PgAssetStore } from "../src/assets/store.ts";
import { createDb } from "../src/db/client.ts";
import { runMigrations } from "../src/db/migrate.ts";
import { seed } from "../src/db/seed.ts";
import { importQuestionsFile } from "../src/import/importer.ts";
import { WEBHOOK_PATH } from "../src/http/server.ts";
import { PgRepo } from "../src/repo/pg.ts";
import { BOT_COMMANDS } from "../src/telegram/commands.ts";
import { readServerlessEnv } from "../src/serverless/env.ts";

const env = readServerlessEnv();
const { db, pool } = createDb(env.databaseUrl, 2);

const applied = await runMigrations(pool);
console.log(applied.length ? `migrations applied: ${applied.join(", ")}` : "database is up to date");
await seed(pool, env.ownerTgId);

const store = new PgAssetStore(pool);
const repo = new PgRepo(db, store);
if ((await repo.listCandidates(null)).length === 0) {
  const file = readFileSync(new URL("../../../samples/questions.sample.csv", import.meta.url));
  const res = await importQuestionsFile(repo, file, "questions.sample.csv", { store, createdByTg: null });
  console.log(`imported ${res.imported} sample questions`);
}
await pool.end();

const call = async (method: string, body: unknown) => {
  const res = await fetch(`${env.apiRoot}/bot${env.botToken}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { ok: boolean; description?: string };
  if (!json.ok) throw new Error(`${method} failed: ${json.description}`);
};
await call("setWebhook", {
  url: `${env.appUrl}${WEBHOOK_PATH}`,
  secret_token: env.webhookSecret,
  allowed_updates: ["message", "callback_query", "my_chat_member"],
});
await call("setMyCommands", { commands: BOT_COMMANDS });
console.log(`webhook set to ${env.appUrl}${WEBHOOK_PATH}`);
