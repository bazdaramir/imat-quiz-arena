import type { GameState, RankedPlayer, RevealSummary } from "@imat/core";
import { escapeHtml, t } from "@imat/shared";
import { InlineKeyboard } from "grammy";
import type { XpUpdate } from "../repo/types.ts";
import { signCallback } from "./callback.ts";

export const LETTERS = ["A", "B", "C", "D", "E", "F", "G"] as const;

export function displayName(u: { first_name: string; last_name?: string | undefined }): string {
  const full = [u.first_name, u.last_name].filter(Boolean).join(" ").trim();
  return (full || "Player").slice(0, 40);
}

function clock(ms: number, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(11, 19);
  }
}

export function lobbyText(s: GameState, starterName: string, tz: string): string {
  const players = s.players.map((p, i) => `${i + 1}. ${escapeHtml(p.name)}`).join("\n");
  return [
    t("lobby.title"),
    t("lobby.settings", {
      topic: escapeHtml(s.settings.topicLabel),
      count: s.settings.questionCount,
      seconds: Math.round(s.settings.questionTimeMs / 1000),
    }),
    "",
    t("lobby.players", { n: s.players.length, max: s.settings.maxPlayers }),
    players || t("lobby.noPlayers"),
    "",
    t("lobby.autostart", { time: clock(s.lobbyDeadline, tz), min: s.settings.minPlayers }),
    `<i>${t("lobby.startedBy", { name: escapeHtml(starterName) })}</i>`,
  ].join("\n");
}

export function lobbyKeyboard(secret: string, shortId: string): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("lobby.btn.ready"), signCallback(secret, { kind: "r", shortId }))
    .text(t("lobby.btn.leave"), signCallback(secret, { kind: "l", shortId }))
    .row()
    .text(t("lobby.btn.start"), signCallback(secret, { kind: "s", shortId }))
    .text(t("lobby.btn.cancel"), signCallback(secret, { kind: "c", shortId }));
}

export function questionCaption(n: number, total: number, topic: string, seconds: number): string {
  return t("q.caption", { n, total, topic: escapeHtml(topic), seconds });
}

export function answerKeyboard(
  secret: string,
  shortId: string,
  qIndex: number,
  optionCount: number,
): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (let i = 0; i < optionCount; i++) {
    kb.text(LETTERS[i]!, signCallback(secret, { kind: "a", shortId, qIndex, optionIndex: i }));
  }
  return kb;
}

export function revealCaption(r: RevealSummary, n: number, total: number, topic: string): string {
  const lines = [
    `<b>Q${n}/${total}</b> · ${escapeHtml(topic)}`,
    t("reveal.correct", { letter: LETTERS[r.correctLetterIndex] ?? "?" }) +
      " · " +
      t("reveal.stats", { correct: r.correctCount, players: r.playerCount }),
    r.fastest
      ? t("reveal.fastest", {
          name: escapeHtml(r.fastest.name),
          seconds: (r.fastest.latencyMs / 1000).toFixed(1),
        })
      : t("reveal.noneCorrect"),
    t("reveal.top", { list: r.top.map((p, i) => `${i + 1}. ${escapeHtml(p.name)} ${p.points}`).join(" · ") }),
  ];
  return lines.join("\n");
}

const MEDALS = ["🥇", "🥈", "🥉"];

export function resultsText(ranking: RankedPlayer[], xp: XpUpdate[], notes?: Map<string, string>): string {
  const byUser = new Map(xp.map((x) => [x.tgUserId, x]));
  const lines = ranking.map((r) => {
    const u = byUser.get(r.userId);
    const level = u?.level ?? 1;
    const up = u && u.level > u.prevLevel ? t("results.levelUp") : "";
    return (
      t("results.line", {
        medal: MEDALS[r.rank - 1] ?? `${r.rank}.`,
        name: escapeHtml(r.name),
        points: r.points,
        correct: r.correct,
        total: r.totalQuestions,
        xp: r.xpGained,
        level,
      }) +
      up +
      (notes?.get(r.userId) ? `\n   ↳ ${escapeHtml(notes.get(r.userId)!)}` : "")
    );
  });
  return [t("results.title"), ...lines].join("\n");
}

export function resultsKeyboard(secret: string, shortId: string, botUsername: string): InlineKeyboard {
  return new InlineKeyboard()
    .text(t("results.btn.again"), signCallback(secret, { kind: "p", shortId }))
    .url(t("results.btn.stats"), `https://t.me/${botUsername}?start=me`)
    .url(t("results.btn.report"), `https://t.me/${botUsername}?start=report_${shortId}`);
}
