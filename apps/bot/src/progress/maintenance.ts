/** Scheduled housekeeping. Safe to run repeatedly: every action is idempotent. */
import { DEFAULT_GLOBAL_SETTINGS, escapeHtml, parseGroupSettings, t } from "@imat/shared";
import { leaderList } from "../play/service.ts";
import type { Repo } from "../repo/types.ts";
import type { Kv } from "../state/kv.ts";

const DAY = 24 * 3600_000;
/** Correct answers typically faster than this over many questions are not human reading speed. */
const FAST_MEDIAN_MS = 1000;
const FAST_MIN_ANSWERS = 20;

export interface MaintenanceResult {
  digests: number;
  expiredDrafts: number;
  newFlags: number;
}

function isSunday(now: number, timeZone: string): boolean {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(now) === "Sun";
  } catch {
    return new Date(now).getUTCDay() === 0;
  }
}

/** R17: weekly top 5 of each group that keeps the digest on (at most once per ISO date). */
export async function weeklyDigest(repo: Repo, kv: Kv, now: number): Promise<number> {
  let sent = 0;
  for (const g of await repo.activeGroups()) {
    const settings = parseGroupSettings(g.settings, g.timezone);
    if (!settings.weeklyDigest || !isSunday(now, settings.timezone)) continue;
    const rows = await repo.groupLeaderboard(g.chatId, now - 7 * DAY, 5);
    if (!rows.length) continue;
    if (!(await kv.once(`digest:${g.chatId}:${new Date(now).toISOString().slice(0, 10)}`, 8 * 24 * 3600)))
      continue;
    await repo.enqueueChatNotification(g.chatId, "digest", {
      html: t("digest.title", { list: leaderList(rows) }),
    });
    sent++;
  }
  return sent;
}

export async function runMaintenance(repo: Repo, kv: Kv, now = Date.now()): Promise<MaintenanceResult> {
  const expiry = DEFAULT_GLOBAL_SETTINGS.contributions.draftExpiryDays * DAY;
  return {
    digests: await weeklyDigest(repo, kv, now),
    expiredDrafts: await repo.expireDrafts(now - expiry),
    newFlags: await repo.flagFastAnswerers(FAST_MIN_ANSWERS, FAST_MEDIAN_MS),
  };
}

/** Announcement text from the dashboard (plain text, escaped). */
export const announcementHtml = (text: string) => `📢 ${escapeHtml(text)}`;
