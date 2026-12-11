import { DEFAULT_GLOBAL_SETTINGS } from "@imat/shared";
import type pg from "pg";
import { flattenTopics } from "./seed-data.ts";

/** Idempotent seed: topic tree, global settings defaults, owner admin. */
export async function seed(pool: pg.Pool, ownerTgId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const tp of flattenTopics()) {
      const parentPath = tp.path.includes(".") ? tp.path.slice(0, tp.path.lastIndexOf(".")) : null;
      await client.query(
        `INSERT INTO topics (name, slug, path, sort_order, parent_id)
         VALUES ($1, $2, $3::ltree, $4, (SELECT id FROM topics WHERE path = $5::ltree))
         ON CONFLICT (path) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order`,
        [tp.name, tp.slug, tp.path, tp.sortOrder, parentPath],
      );
    }
    for (const [key, value] of Object.entries(DEFAULT_GLOBAL_SETTINGS)) {
      await client.query(
        "INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING",
        [key, JSON.stringify(value)],
      );
    }
    if (ownerTgId !== "0") {
      await client.query(
        `INSERT INTO users (tg_user_id, first_name) VALUES ($1::bigint, 'Owner') ON CONFLICT (tg_user_id) DO NOTHING`,
        [ownerTgId],
      );
      await client.query(
        `INSERT INTO admins (user_id, role) SELECT id, 'OWNER' FROM users WHERE tg_user_id = $1::bigint
         ON CONFLICT (user_id) DO UPDATE SET role = 'OWNER'`,
        [ownerTgId],
      );
      const hasStaff = await client.query("SELECT to_regclass('public.staff_roles') AS t");
      if (hasStaff.rows[0].t) {
        await client.query(
          `INSERT INTO staff_roles (user_id, role) SELECT id, 'SUPER_ADMIN' FROM users WHERE tg_user_id = $1::bigint
           ON CONFLICT DO NOTHING`,
          [ownerTgId],
        );
      }
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
