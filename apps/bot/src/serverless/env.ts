import { createHmac } from "node:crypto";

export interface ServerlessEnv {
  botToken: string;
  apiRoot: string;
  ownerTgId: string;
  databaseUrl: string;
  redisUrl: string;
  qstashToken: string;
  qstashUrl: string;
  qstashCurrentKey: string;
  qstashNextKey: string;
  webhookSecret: string;
  callbackSecret: string;
  /** Public origin of the deployment, no trailing slash. */
  appUrl: string;
  defaultTz: string;
  logLevel: string;
}

/** Secrets not given explicitly are derived from the bot token, so setup needs fewer variables. */
const derive = (token: string, label: string) =>
  createHmac("sha256", token).update(`imat:${label}`).digest("hex").slice(0, 48);

export function readServerlessEnv(env: NodeJS.ProcessEnv = process.env): ServerlessEnv {
  const missing: string[] = [];
  const need = (name: string) => {
    const v = env[name]?.trim();
    if (!v) missing.push(name);
    return v ?? "";
  };
  const botToken = need("BOT_TOKEN");
  const databaseUrl = need("DATABASE_URL");
  const redisUrl = need("REDIS_URL");
  const qstashToken = need("QSTASH_TOKEN");
  const qstashCurrentKey = need("QSTASH_CURRENT_SIGNING_KEY");
  const qstashNextKey = need("QSTASH_NEXT_SIGNING_KEY");
  const host = env.VERCEL_PROJECT_PRODUCTION_URL ?? env.VERCEL_URL;
  const appUrl = (env.APP_URL || (host ? `https://${host}` : "")).replace(/\/+$/, "");
  if (!appUrl) missing.push("APP_URL");
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  return {
    botToken,
    apiRoot: (env.TELEGRAM_API_ROOT || "https://api.telegram.org").replace(/\/+$/, ""),
    ownerTgId: env.OWNER_TG_ID?.trim() || "0",
    databaseUrl,
    redisUrl,
    qstashToken,
    qstashUrl: env.QSTASH_URL || "https://qstash.upstash.io",
    qstashCurrentKey,
    qstashNextKey,
    webhookSecret: env.WEBHOOK_SECRET || derive(botToken, "webhook"),
    callbackSecret: env.CALLBACK_HMAC_SECRET || derive(botToken, "callback"),
    appUrl,
    defaultTz: env.DEFAULT_TZ || "Asia/Tehran",
    logLevel: env.LOG_LEVEL || "info",
  };
}
