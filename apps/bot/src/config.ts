import { z } from "zod";

const schema = z.object({
  BOT_TOKEN: z.string().min(10),
  BOT_USERNAME: z.string().default("imat_quiz_arena_bot"),
  WEBHOOK_URL: z
    .string()
    .url()
    .optional()
    .or(z.literal("").transform(() => undefined)),
  WEBHOOK_SECRET: z
    .string()
    .min(16)
    .optional()
    .or(z.literal("").transform(() => undefined)),
  CALLBACK_HMAC_SECRET: z.string().min(16),
  OWNER_TG_ID: z.string().regex(/^\d+$/).default("0"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  DEFAULT_TZ: z.string().default("Asia/Tehran"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  PORT: z.coerce.number().int().default(3000),
  MEDIA_DIR: z.string().default("./data/media"),
  /** Public origin of the admin dashboard (default: WEBHOOK_URL's origin, or http://localhost:PORT). */
  ADMIN_ORIGIN: z
    .string()
    .url()
    .optional()
    .or(z.literal("").transform(() => undefined)),
  RENDER_THREADS: z.coerce.number().int().min(1).max(16).default(2),
  RENDER_TIMEOUT_MS: z.coerce.number().int().min(500).max(30_000).default(3000),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  if (parsed.data.WEBHOOK_URL && !parsed.data.WEBHOOK_SECRET) {
    throw new Error("WEBHOOK_SECRET is required when WEBHOOK_URL is set");
  }
  return parsed.data;
}
