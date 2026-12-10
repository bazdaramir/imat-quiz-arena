import { createDb } from "./client.ts";
import { runMigrations } from "./migrate.ts";

const { pool } = createDb(process.env.DATABASE_URL ?? "");
const applied = await runMigrations(pool);
// eslint-disable-next-line no-console
console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date");
await pool.end();
