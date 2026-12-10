import { createDb } from "./client.ts";
import { seed } from "./seed.ts";

const { pool } = createDb(process.env.DATABASE_URL ?? "");
await seed(pool, process.env.OWNER_TG_ID ?? "0");
// eslint-disable-next-line no-console
console.log("Seed complete");
await pool.end();
