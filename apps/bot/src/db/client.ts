import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(url: string, maxConnections = 10): { db: Db; pool: pg.Pool } {
  // BIGINT (int8) ids fit comfortably in JS numbers for our scale; parse them as numbers.
  pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));
  const pool = new pg.Pool({ connectionString: url, max: maxConnections });
  return { db: drizzle(pool, { schema }), pool };
}
