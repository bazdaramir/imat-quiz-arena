import { randomBytes, randomInt } from "node:crypto";
import {
  createGame,
  DEFAULT_XP_SETTINGS,
  levelForXp,
  mulberry32,
  reduce,
  selectQuestions,
  MAX_OPTION_PERMUTATIONS,
  optionPermutation,
  TERMINAL_STATUSES,
  type GameEffect,
  type GameEvent,
  type GameSettings,
  type GameState,
  type PreparedQuestion,
  type QuestionCandidate,
  type RankedPlayer,
  type RejectReason,
  type Rng,
  type TimerKind,
  type XpSettings,
} from "@imat/core";
import { DEFAULT_GLOBAL_SETTINGS, t, type GroupSettings, type I18nKey } from "@imat/shared";
import { InputFile, InputMediaBuilder, type Api } from "grammy";
import type { Logger } from "../logger.ts";
import type { Metrics } from "../metrics.ts";
import type { DbGameStatus, Repo, XpUpdate } from "../repo/types.ts";
import type { GameMeta, Snapshot, SnapshotStore } from "../state/snapshot.ts";
import type { CallbackData } from "../telegram/callback.ts";
import type { OutboundQueue } from "../telegram/outbound-queue.ts";
import {
  answerKeyboard,
  LETTERS,
  lobbyKeyboard,
  lobbyText,
  questionCaption,
  resultsKeyboard,
  resultsText,
  revealCaption,
} from "../telegram/texts.ts";
import type { CardRef, CardService } from "./cards.ts";
import type { ProgressService } from "../progress/service.ts";
import type { Distributed, GameTimer } from "./distributed.ts";

export interface RuntimeOptions {
  api: Api;
  repo: Repo;
  snapshots: SnapshotStore;
  queue: OutboundQueue;
  cards: CardService;
  log: Logger;
  metrics: Metrics;
  callbackSecret: string;
  botUsername: string;
  defaultTz: string;
  /** Games whose last snapshot is older than this are aborted on restart (R8, default 2 min). */
  resumeWindowMs?: number;
  /** Min spacing of lobby edits (default 4 s). */
  lobbyEditIntervalMs?: number;
  seenHistoryGames?: number;
  xp?: XpSettings;
  rng?: Rng;
  /** Ranked rating, achievements and statistics after a finished game. */
  progress?: ProgressService;
  /**
   * Serverless mode: no state is kept between calls. Every operation locks the chat, loads the game
   * from the snapshot store, runs, waits for all effects and releases; timers go to the scheduler.
   */
  distributed?: Distributed;
}

interface Live {
  state: GameState;
  meta: GameMeta;
  tz: string;
  lock: Promise<unknown>;
  fx: Promise<unknown>;
  timers: Map<TimerKind, ReturnType<typeof setTimeout>>;
  lobbyEdit: { timer: ReturnType<typeof setTimeout> | null; lastAt: number; closed: boolean };
  xp: XpUpdate[];
  notes?: Map<string, string>;
  candidates: QuestionCandidate[] | null;
}

export interface UserRef {
  tgUserId: string;
  name: string;
}

export type LobbyResult =
  { kind: "created"; shortId: string } | { kind: "running"; link: string } | { kind: "no_questions" };

const REJECT_TOAST: Record<RejectReason, I18nKey> = {
  not_player: "toast.notPlayer",
  already_answered: "toast.alreadyAnswered",
  question_closed: "toast.closed",
  question_not_open: "toast.notOpen",
  invalid_option: "toast.badButton",
  lobby_full: "toast.full",
  already_ready: "toast.joined",
  not_in_lobby: "toast.notInLobby",
  not_starter: "toast.notStarter",
  not_enough_players: "toast.notEnough",
  late_join_closed: "toast.lateJoinClosed",
  game_over: "toast.gameOver",
  wrong_state: "toast.badButton",
};

const dbStatus = (s: GameState["status"]): DbGameStatus =>
  s === "LOBBY" ? "LOBBY" : s === "FINISHED" || s === "CANCELLED" || s === "ABORTED" ? s : "RUNNING";

const B62 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const newShortId = () => [...randomBytes(8)].map((b) => B62[b % 62]).join("");

export function buildGameSettings(
  g: GroupSettings,
  over: { questionCount?: number; topicId: string | null; topicLabel: string },
): GameSettings {
  const sc = DEFAULT_GLOBAL_SETTINGS.scoring;
  return {
    questionCount: over.questionCount ?? g.questionCount,
    questionTimeMs: g.questionTimeSec * 1000,
    revealPauseMs: g.revealPauseSec * 1000,
    startCountdownMs: sc.startCountdownSec * 1000,
    minPlayers: g.minPlayers,
    maxPlayers: g.maxPlayers,
    lobbyTimeoutMs: g.lobbyTimeoutSec * 1000,
    lateJoin: g.lateJoin,
    topicId: over.topicId,
    topicLabel: over.topicLabel,
    scoring: {
      basePoints: sc.basePoints,
      readingGraceMs: g.readingGraceSec * 1000,
      accuracyMode: g.accuracyMode,
      streak: { enabled: g.streakBonus, ...sc.streak },
    },
  };
}

/**
 * The single authoritative game runner. Applies events to the pure engine under a per-game lock,
 * persists (Redis snapshot + Postgres event) before any side effect, executes DB effects inside the
 * lock and Telegram effects on a per-game effect chain (so a slow Telegram call never blocks answers).
 */
export class GameRuntime {
  private games = new Map<string, Live>();
  private byChat = new Map<string, string>();
  private byShort = new Map<string, string>();
  private reserving = new Set<string>();
  private stopped = false;
  private readonly rng: Rng;
  private readonly xp: XpSettings;

  constructor(private readonly o: RuntimeOptions) {
    this.rng = o.rng ?? mulberry32(randomInt(2 ** 31));
    this.xp = o.xp ?? DEFAULT_XP_SETTINGS;
  }

  get activeCount(): number {
    return this.games.size;
  }

  /** Waits until all queued effects of all games settled (tests / graceful shutdown). */
  async idle(): Promise<void> {
    for (let i = 0; i < 50; i++) {
      const all = [...this.games.values()].flatMap((g) => [g.lock, g.fx]);
      await Promise.allSettled(all);
      const again = [...this.games.values()].flatMap((g) => [g.lock, g.fx]);
      if (again.every((p, j) => p === all[j])) return;
    }
  }

  /** Simulates a process crash: drops in-memory state and timers without touching persistence. */
  crash(): void {
    this.stopped = true;
    for (const g of this.games.values()) {
      for (const h of g.timers.values()) clearTimeout(h);
      if (g.lobbyEdit.timer) clearTimeout(g.lobbyEdit.timer);
    }
    this.games.clear();
    this.byChat.clear();
    this.byShort.clear();
  }

  runningLink(chatId: string): string | null {
    const id = this.byChat.get(chatId);
    const g = id ? this.games.get(id) : undefined;
    if (!g) return null;
    const msgId = g.meta.questionMessageIds[g.state.current] ?? g.meta.lobbyMessageId;
    return msgId ? messageLink(chatId, msgId) : null;
  }

  async startLobby(p: {
    chatId: string;
    groupId: string;
    groupSettings: GroupSettings;
    starter: UserRef;
    questionCount?: number;
    topic: { id: string; label: string } | null;
  }): Promise<LobbyResult> {
    return this.inChat(p.chatId, () => this.openLobby(p));
  }

  private async openLobby(p: Parameters<GameRuntime["startLobby"]>[0]): Promise<LobbyResult> {
    if (this.byChat.has(p.chatId) || this.reserving.has(p.chatId)) {
      return { kind: "running", link: this.runningLink(p.chatId) ?? "" };
    }
    this.reserving.add(p.chatId);
    try {
      const candidates = await this.o.repo.listCandidates(p.topic?.id ?? null);
      if (candidates.length === 0) return { kind: "no_questions" };
      const settings = buildGameSettings(p.groupSettings, {
        questionCount: p.questionCount,
        topicId: p.topic?.id ?? null,
        topicLabel: p.topic?.label ?? "Mixed",
      });
      const shortId = newShortId();
      const gameId = await this.o.repo.createGame({
        shortId,
        groupId: p.groupId,
        starterTgId: p.starter.tgUserId,
        settings,
      });
      const now = Date.now();
      const tr = createGame({
        gameId,
        shortId,
        chatId: p.chatId,
        starterUserId: p.starter.tgUserId,
        starterName: p.starter.name,
        settings,
        now,
      });
      const live: Live = {
        state: tr.state,
        meta: {
          groupId: p.groupId,
          starterName: p.starter.name,
          lobbyMessageId: null,
          questionMessageIds: {},
          pool: [],
          tz: p.groupSettings.timezone || this.o.defaultTz,
        },
        tz: p.groupSettings.timezone || this.o.defaultTz,
        lock: Promise.resolve(),
        fx: Promise.resolve(),
        timers: new Map(),
        lobbyEdit: { timer: null, lastAt: 0, closed: false },
        xp: [],
        candidates,
      };
      this.register(live);
      await this.persist(live, { type: "Created", settings, starter: p.starter.tgUserId }, now);
      const msg = await this.o.queue.run(p.chatId, () =>
        this.o.api.sendMessage(p.chatId, lobbyText(live.state, live.meta.starterName, live.tz), {
          parse_mode: "HTML",
          reply_markup: lobbyKeyboard(this.o.callbackSecret, shortId),
        }),
      );
      live.meta.lobbyMessageId = msg.message_id;
      live.lobbyEdit.lastAt = Date.now();
      await this.o.repo.updateGame(gameId, { lobbyMessageId: msg.message_id });
      await this.o.snapshots.save(this.snapshot(live));
      for (const e of tr.effects)
        if (e.type === "ScheduleTimer") await this.schedule(live, e.timer, e.qIndex, e.at);
      this.o.metrics.inc("games_started_total");
      this.enqueue(live, () => this.preselect(live, [p.starter.tgUserId]));
      return { kind: "created", shortId };
    } finally {
      this.reserving.delete(p.chatId);
    }
  }

  /** Handles a verified callback; returns the private toast text. */
  async onCallback(
    data: CallbackData,
    user: UserRef,
    chatId: string,
    receivedAt: number,
    isChatAdmin: () => Promise<boolean>,
    groupLookup: () => Promise<{ groupId: string; settings: GroupSettings }>,
    /** Serverless: called with the toast before the (slower) reveal / next steps run. */
    onToast?: (text: string) => Promise<void>,
  ): Promise<string> {
    if (data.kind === "w") return t("toast.badButton");
    // Play again opens its own lobby (and takes the chat lock itself).
    if (data.kind === "p") return this.playAgain(data.shortId, user, chatId, groupLookup);
    return this.inChat(chatId, async () => {
      const toast = await this.gameCallback(data, user, chatId, receivedAt, isChatAdmin);
      if (this.o.distributed && onToast) await onToast(toast);
      return toast;
    });
  }

  private async gameCallback(
    data: Extract<CallbackData, { shortId: string }>,
    user: UserRef,
    chatId: string,
    receivedAt: number,
    isChatAdmin: () => Promise<boolean>,
  ): Promise<string> {
    const live = this.findByShort(data.shortId);
    if (!live || live.state.chatId !== chatId) return t("toast.gameOver");
    const at = receivedAt;
    let ev: GameEvent;
    switch (data.kind) {
      case "a": {
        const q = live.state.questions[data.qIndex];
        const optionId = q?.optionIds[data.optionIndex];
        if (!q || optionId === undefined) return t("toast.badButton");
        ev = { type: "AnswerReceived", userId: user.tgUserId, qIndex: data.qIndex, optionId, receivedAt };
        break;
      }
      case "r":
        if (await this.o.repo.isBanned(user.tgUserId)) return t("toast.banned");
        ev = { type: "PlayerReady", userId: user.tgUserId, name: user.name, at };
        break;
      case "l":
        ev = { type: "PlayerUnready", userId: user.tgUserId, at };
        break;
      case "s":
        ev = {
          type: "StartPressed",
          userId: user.tgUserId,
          isChatAdmin: user.tgUserId !== live.state.starterUserId && (await isChatAdmin()),
          at,
        };
        break;
      case "c":
        ev = {
          type: "Cancel",
          userId: user.tgUserId,
          isChatAdmin: user.tgUserId !== live.state.starterUserId && (await isChatAdmin()),
          at,
        };
        break;
      default:
        return t("toast.badButton");
    }
    const effects = await this.dispatch(live, ev);
    return this.toastFor(effects, user.tgUserId, data, live);
  }

  async cancelByCommand(
    chatId: string,
    user: UserRef,
    isChatAdmin: () => Promise<boolean>,
  ): Promise<boolean> {
    return this.inChat(chatId, () => this.cancelRunning(chatId, user, isChatAdmin));
  }

  private async cancelRunning(
    chatId: string,
    user: UserRef,
    isChatAdmin: () => Promise<boolean>,
  ): Promise<boolean> {
    const id = this.byChat.get(chatId);
    const live = id ? this.games.get(id) : undefined;
    if (!live) return false;
    const admin = user.tgUserId !== live.state.starterUserId && (await isChatAdmin());
    const eff = await this.dispatch(live, {
      type: "Cancel",
      userId: user.tgUserId,
      isChatAdmin: admin,
      at: Date.now(),
    });
    return eff.some((e) => e.type === "GameCancelled");
  }

  /** R8: resume recent games from snapshots, abort stale ones. */
  async recover(): Promise<{ resumed: number; aborted: number }> {
    const now = Date.now();
    const windowMs = this.o.resumeWindowMs ?? DEFAULT_GLOBAL_SETTINGS.limits.resumeWindowSec * 1000;
    let resumed = 0;
    let aborted = 0;
    for (const snap of await this.o.snapshots.listActive()) {
      if (TERMINAL_STATUSES.has(snap.state.status)) {
        await this.o.snapshots.remove(snap.state.gameId);
        continue;
      }
      const live = this.revive(snap);
      if (now - snap.savedAt > windowMs) {
        await this.dispatch(live, { type: "Abort", reason: "restart_timeout", at: now });
        aborted++;
      } else {
        await this.dispatch(live, { type: "Resume", at: now });
        resumed++;
      }
    }
    this.o.log.info({ resumed, aborted }, "recovery finished");
    return { resumed, aborted };
  }

  /** Serverless: a timer fired. Stale timers are ignored by the engine. */
  async tick(timer: GameTimer): Promise<void> {
    const wait = timer.at - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 10_000)));
    await this.inChat(timer.chatId, async () => {
      const live = this.games.get(timer.gameId);
      if (!live) return;
      if (timer.kind === "lobbyEdit") {
        live.meta.lobbyEditPending = false;
        if (live.state.status === "LOBBY") this.editLobbyNow(live);
        return;
      }
      await this.dispatch(live, timerEvent(timer.kind, timer.qIndex, Date.now()));
    });
  }

  // ───────────────────────────── internals ─────────────────────────────

  private async inChat<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
    const dist = this.o.distributed;
    if (!dist) return fn();
    const release = await dist.lock.acquire(chatId);
    try {
      await this.load(chatId);
      const result = await fn();
      await this.settle(chatId);
      return result;
    } finally {
      this.evict(chatId);
      await release();
    }
  }

  private async load(chatId: string): Promise<void> {
    this.evict(chatId);
    const snap = await this.o.snapshots.getByChat(chatId);
    if (!snap || TERMINAL_STATUSES.has(snap.state.status)) return;
    const live = this.revive(snap);
    await this.catchUp(live, snap.savedAt);
    await this.settle(chatId);
  }

  /** A timer was lost (scheduler outage, crashed invocation): apply what is overdue, or give up. */
  private async catchUp(live: Live, savedAt: number): Promise<void> {
    const s = live.state;
    const now = Date.now();
    const round = s.rounds[s.current];
    if (now - savedAt > 15 * 60_000) {
      await this.dispatch(live, { type: "Abort", reason: "stale", at: now });
    } else if (s.status === "LOBBY" && now > s.lobbyDeadline + 8_000) {
      await this.dispatch(live, timerEvent("lobby", -1, now));
    } else if (s.status === "QUESTION_OPEN" && round && now > round.deadline + 5_000) {
      await this.dispatch(live, timerEvent("question", s.current, now));
    } else if (
      s.pendingSend === null &&
      s.status === "QUESTION_CLOSED" &&
      round?.closedAt &&
      now > round.closedAt + s.settings.revealPauseMs + 10_000
    ) {
      await this.dispatch(live, timerEvent("next", s.current + 1, now));
    } else if (
      s.pendingSend === null &&
      s.status === "STARTING" &&
      s.questions.length &&
      now > (s.startedAt ?? now) + s.settings.startCountdownMs + 10_000
    ) {
      await this.dispatch(live, timerEvent("next", 0, now));
    }
  }

  private inChatIds(chatId: string): Live[] {
    return [...this.games.values()].filter((g) => g.state.chatId === chatId);
  }

  /** Waits for this chat's state changes and Telegram effects, then stores the final snapshot. */
  private async settle(chatId: string): Promise<void> {
    for (let i = 0; i < 50; i++) {
      const before = this.inChatIds(chatId).flatMap((g) => [g.lock, g.fx]);
      await Promise.allSettled(before);
      const after = this.inChatIds(chatId).flatMap((g) => [g.lock, g.fx]);
      if (after.every((p, j) => p === before[j])) break;
    }
    for (const live of this.inChatIds(chatId)) {
      if (!TERMINAL_STATUSES.has(live.state.status)) await this.o.snapshots.save(this.snapshot(live));
    }
  }

  private evict(chatId: string): void {
    for (const g of this.inChatIds(chatId)) {
      this.games.delete(g.state.gameId);
      this.byShort.delete(g.state.shortId);
    }
    this.byChat.delete(chatId);
  }

  private revive(snap: Snapshot): Live {
    const live: Live = {
      state: snap.state,
      meta: snap.meta,
      tz: snap.meta.tz ?? this.o.defaultTz,
      lock: Promise.resolve(),
      fx: Promise.resolve(),
      timers: new Map(),
      lobbyEdit: { timer: null, lastAt: 0, closed: snap.state.status !== "LOBBY" },
      xp: [],
      candidates: null,
    };
    this.register(live);
    return live;
  }

  private register(live: Live): void {
    this.games.set(live.state.gameId, live);
    this.byChat.set(live.state.chatId, live.state.gameId);
    this.byShort.set(live.state.shortId, live.state.gameId);
  }

  private unregister(live: Live): void {
    for (const h of live.timers.values()) clearTimeout(h);
    live.timers.clear();
    if (live.lobbyEdit.timer) clearTimeout(live.lobbyEdit.timer);
    if (this.byChat.get(live.state.chatId) === live.state.gameId) this.byChat.delete(live.state.chatId);
    if (this.o.distributed) return; // evicted at the end of the invocation
    // Keep byShort/games briefly so late button presses get a friendly "game over" toast.
    setTimeout(() => {
      if (this.games.get(live.state.gameId) === live) {
        this.games.delete(live.state.gameId);
        this.byShort.delete(live.state.shortId);
      }
    }, 60_000).unref?.();
  }

  private findByShort(shortId: string): Live | undefined {
    const id = this.byShort.get(shortId);
    return id ? this.games.get(id) : undefined;
  }

  private snapshot(live: Live): Snapshot {
    return { state: live.state, meta: live.meta, savedAt: Date.now() };
  }

  private async persist(
    live: Live,
    event: { type: string } & Record<string, unknown>,
    at: number,
  ): Promise<void> {
    await this.o.snapshots.save(this.snapshot(live));
    await this.o.repo.appendGameEvent(live.state.gameId, event.type, event, at);
  }

  /** Serialises events per game. Returns the effects of this event. */
  dispatch(live: Live, event: GameEvent): Promise<GameEffect[]> {
    const run = async (): Promise<GameEffect[]> => {
      if (this.stopped) return [];
      const prev = live.state;
      const tr = reduce(prev, event, { xp: this.xp });
      if (!tr.changed) return tr.effects;
      live.state = tr.state;
      const at = "at" in event ? event.at : "receivedAt" in event ? event.receivedAt : event.openedAt;
      await this.persist(live, event as unknown as { type: string } & Record<string, unknown>, at);
      if (
        dbStatus(prev.status) !== dbStatus(tr.state.status) ||
        (prev.startedAt === null && tr.state.startedAt !== null)
      ) {
        await this.o.repo.updateGame(live.state.gameId, {
          status: dbStatus(tr.state.status),
          startedAt: tr.state.startedAt ?? undefined,
          finishedAt: tr.state.finishedAt ?? undefined,
          endReason: tr.state.endReason ?? undefined,
        });
      }
      for (const e of tr.effects) await this.applyInLock(live, e);
      for (const e of tr.effects) this.applyAsync(live, e);
      if (TERMINAL_STATUSES.has(tr.state.status)) {
        await this.o.snapshots.remove(live.state.gameId);
        this.unregister(live);
      }
      return tr.effects;
    };
    const p = live.lock.then(run, run);
    live.lock = p.catch((e) => this.o.log.error({ err: e, gameId: live.state.gameId }, "dispatch failed"));
    return p;
  }

  /** DB effects and timers, executed before the dispatch returns (e.g. answers are stored before the toast). */
  private async applyInLock(live: Live, e: GameEffect): Promise<void> {
    const s = live.state;
    switch (e.type) {
      case "ScheduleTimer":
        await this.schedule(live, e.timer, e.qIndex, e.at);
        break;
      case "CancelTimer": {
        const h = live.timers.get(e.timer);
        if (h) clearTimeout(h);
        live.timers.delete(e.timer);
        break;
      }
      case "AnswerAccepted":
        await this.o.repo.insertAnswer({
          gameId: s.gameId,
          qIndex: e.qIndex,
          tgUserId: e.userId,
          optionId: e.optionId,
          receivedAt: e.receivedAt,
          latencyMs: e.latencyMs,
          correct: e.correct,
        });
        this.o.metrics.inc("answers_total");
        this.o.metrics.observe("answer_latency_ms", e.latencyMs);
        break;
      case "DiscardAnswers":
        await this.o.repo.deleteAnswers(s.gameId, e.qIndex);
        break;
      case "RevealQuestion":
        await this.o.repo.markQuestionClosed(
          s.gameId,
          e.reveal.qIndex,
          s.rounds[e.reveal.qIndex]?.closedAt ?? Date.now(),
          e.reveal.scored.map((x) => ({ tgUserId: x.userId, points: x.points })),
        );
        break;
      case "GameFinished": {
        const rows = e.ranking.map((r) => ({
          tgUserId: r.userId,
          joinedAt: s.players.find((p) => p.userId === r.userId)?.joinedAt ?? s.createdAt,
          rank: r.rank,
          points: r.points,
          correct: r.correct,
          answered: r.answered,
          avgMs: r.avgMs,
          xpGained: r.xpGained,
        }));
        live.xp = await this.o.repo.saveResults(s.gameId, rows, (xp) => levelForXp(xp, this.xp));
        await this.o.repo.addQuestionStats(
          s.questions.map((q, i) => {
            const scored = s.rounds[i]?.scored ?? [];
            return {
              questionId: q.questionId,
              shown: scored.length,
              correct: scored.filter((x) => x.correct).length,
              totalMs: scored.reduce((sum, x) => sum + (x.latencyMs ?? s.settings.questionTimeMs), 0),
            };
          }),
        );
        // Progression must never break a finished game.
        live.notes = await this.o.progress?.onGameFinished(s, e.ranking).catch((err) => {
          this.o.log.error({ err, gameId: s.gameId }, "progression failed");
          return undefined;
        });
        this.o.metrics.inc("games_finished_total");
        break;
      }
      case "GameCancelled":
        this.o.metrics.inc("games_cancelled_total");
        break;
      case "GameAborted":
        this.o.metrics.inc("games_aborted_total");
        break;
      default:
        break;
    }
  }

  /** Telegram side effects, run on the game's effect chain. */
  private applyAsync(live: Live, e: GameEffect): void {
    const s = live.state;
    switch (e.type) {
      case "LobbyChanged":
        this.scheduleLobbyEdit(live);
        break;
      case "LobbyClosed": {
        live.lobbyEdit.closed = true;
        if (live.lobbyEdit.timer) clearTimeout(live.lobbyEdit.timer);
        const text =
          e.reason === "started"
            ? `${t("lobby.started", { n: s.players.length })}\n${s.players.map((p) => p.name).join(", ")}`
            : e.reason === "cancelled"
              ? t("lobby.cancelled")
              : t("lobby.notEnough", { min: s.settings.minPlayers });
        this.enqueue(live, () => this.editLobby(live, text, false));
        break;
      }
      case "PrepareQuestions":
        this.enqueue(live, () => this.prepare(live, e.playerIds));
        break;
      case "SendQuestion":
        this.enqueue(live, () => this.sendQuestion(live, e.qIndex, e.reopened));
        break;
      case "RevealQuestion":
        this.enqueue(live, () =>
          this.reveal(
            live,
            e.reveal.qIndex,
            revealCaption(
              e.reveal,
              e.reveal.qIndex + 1,
              s.questions.length,
              s.questions[e.reveal.qIndex]!.topicLabel,
            ),
          ),
        );
        break;
      case "GameFinished":
        this.enqueue(live, () => this.postResults(live, e.ranking));
        break;
      case "GameCancelled":
        if (e.reason === "no_questions") this.enqueue(live, () => this.say(live, t("lobby.noQuestions")));
        else if (e.reason === "cancelled" && s.startedAt !== null) {
          const name = s.players.find((p) => p.userId === e.byUserId)?.name ?? "an admin";
          this.enqueue(live, () => this.say(live, t("game.cancelled", { name })));
        }
        break;
      case "GameAborted":
        this.enqueue(live, () => this.say(live, t("game.aborted")));
        break;
      case "QuestionsShortfall":
        this.o.log.info({ gameId: s.gameId, ...e }, "fewer questions available than requested");
        break;
      default:
        break;
    }
  }

  private enqueue(live: Live, fn: () => Promise<unknown>): void {
    live.fx = live.fx
      .then(fn)
      .catch((err) => this.o.log.error({ err, gameId: live.state.gameId }, "effect failed"));
  }

  private async schedule(live: Live, kind: TimerKind, qIndex: number, at: number): Promise<void> {
    if (this.o.distributed) {
      const { chatId, gameId } = live.state;
      await this.o.distributed.scheduler.schedule({ chatId, gameId, kind, qIndex, at });
      return;
    }
    const old = live.timers.get(kind);
    if (old) clearTimeout(old);
    const h = setTimeout(
      () => {
        live.timers.delete(kind);
        void this.dispatch(live, timerEvent(kind, qIndex, Date.now()));
      },
      Math.max(0, at - Date.now()),
    );
    live.timers.set(kind, h);
  }

  private editLobbyNow(live: Live): void {
    live.meta.lobbyEditedAt = Date.now();
    this.enqueue(live, () =>
      live.lobbyEdit.closed
        ? Promise.resolve()
        : this.editLobby(live, lobbyText(live.state, live.meta.starterName, live.tz), true),
    );
  }

  private scheduleLobbyEdit(live: Live): void {
    if (live.lobbyEdit.closed || live.lobbyEdit.timer) return;
    const interval = this.o.lobbyEditIntervalMs ?? 4_000;
    const dist = this.o.distributed;
    if (dist) {
      const due = (live.meta.lobbyEditedAt ?? 0) + interval;
      if (Date.now() >= due) this.editLobbyNow(live);
      else if (!live.meta.lobbyEditPending) {
        live.meta.lobbyEditPending = true;
        const { chatId, gameId } = live.state;
        this.enqueue(live, () =>
          dist.scheduler.schedule({ chatId, gameId, kind: "lobbyEdit", qIndex: -1, at: due }),
        );
      }
      return;
    }
    const delay = Math.max(0, live.lobbyEdit.lastAt + interval - Date.now());
    live.lobbyEdit.timer = setTimeout(() => {
      live.lobbyEdit.timer = null;
      if (live.lobbyEdit.closed) return;
      live.lobbyEdit.lastAt = Date.now();
      this.enqueue(live, () =>
        live.lobbyEdit.closed
          ? Promise.resolve()
          : this.editLobby(live, lobbyText(live.state, live.meta.starterName, live.tz), true),
      );
    }, delay);
  }

  private async editLobby(live: Live, text: string, withKeyboard: boolean): Promise<void> {
    const msgId = live.meta.lobbyMessageId;
    if (!msgId) return;
    await this.o.queue
      .run(live.state.chatId, () =>
        this.o.api.editMessageText(live.state.chatId, msgId, text, {
          parse_mode: "HTML",
          reply_markup: withKeyboard ? lobbyKeyboard(this.o.callbackSecret, live.state.shortId) : undefined,
        }),
      )
      .catch((err) => ignoreNotModified(err, this.o.log));
  }

  private say(live: Live, text: string): Promise<unknown> {
    return this.o.queue.run(live.state.chatId, () =>
      this.o.api.sendMessage(live.state.chatId, text, { parse_mode: "HTML" }),
    );
  }

  private async loadCandidates(live: Live): Promise<QuestionCandidate[]> {
    live.candidates ??= await this.o.repo.listCandidates(live.state.settings.topicId);
    return live.candidates;
  }

  private async poolEntries(picked: QuestionCandidate[]): Promise<GameMeta["pool"]> {
    const contents = await this.o.cards.loadContents(picked.map((p) => p.questionVersionId));
    return picked.flatMap((p) => {
      const c = contents.get(p.questionVersionId);
      if (!c) return [];
      return [
        {
          questionId: p.questionId,
          versionId: p.questionVersionId,
          // One of a few fixed orders per version, so cached cards are reused across games.
          optionIds: optionPermutation(
            p.questionVersionId,
            c.options.map((o) => o.id),
            Math.floor(this.rng() * MAX_OPTION_PERMUTATIONS),
          ),
          correctOptionId: c.correctOptionId,
          topicLabel: c.topicLabel,
        },
      ];
    });
  }

  /** Lobby phase: pick questions (avoiding the starter's recent ones) and pre-render their cards. */
  private async preselect(live: Live, userIds: string[]): Promise<void> {
    const candidates = await this.loadCandidates(live);
    const seen = await this.o.repo.recentSeenQuestionIds(userIds, this.o.seenHistoryGames ?? 50);
    const picked = selectQuestions(candidates, seen, live.state.settings.questionCount, this.rng);
    live.meta.pool = await this.poolEntries(picked);
    const total = live.meta.pool.length;
    if (this.o.distributed) return;
    void this.o.cards
      .prerender(
        live.meta.pool.map((p) => ({ versionId: p.versionId, optionIds: p.optionIds })),
        total,
      )
      .catch((err) => this.o.log.warn({ err }, "lobby prerender failed"));
  }

  /** Start: re-check the pool against every ready player's history and hand questions to the engine. */
  private async prepare(live: Live, playerIds: string[]): Promise<void> {
    const count = live.state.settings.questionCount;
    const candidates = await this.loadCandidates(live);
    const seen = await this.o.repo.recentSeenQuestionIds(playerIds, this.o.seenHistoryGames ?? 50);
    let pool = live.meta.pool.filter((p) => !seen.has(p.questionId));
    const used = new Set(pool.map((p) => p.questionId));
    if (pool.length < count) {
      const rest = candidates.filter((c) => !used.has(c.questionId));
      const more = selectQuestions(rest, seen, count - pool.length, this.rng);
      pool = [...pool, ...(await this.poolEntries(more))];
    }
    // Keep earlier seen pool entries as a last resort.
    if (pool.length < count) {
      const ids = new Set(pool.map((p) => p.questionId));
      pool = [...pool, ...live.meta.pool.filter((p) => !ids.has(p.questionId))];
    }
    pool = pool.slice(0, count);
    live.meta.pool = pool;
    const questions: PreparedQuestion[] = pool.map((p) => ({
      questionId: p.questionId,
      questionVersionId: p.versionId,
      topicLabel: p.topicLabel,
      optionIds: p.optionIds,
      correctOptionId: p.correctOptionId,
    }));
    await this.o.repo.saveGameQuestions(
      live.state.gameId,
      questions.map((q, i) => ({ qIndex: i, versionId: q.questionVersionId, optionOrder: q.optionIds })),
    );
    if (!this.o.distributed)
      void this.o.cards
        .prerender(
          questions.map((q) => ({ versionId: q.questionVersionId, optionIds: q.optionIds })),
          questions.length,
        )
        .catch((err) => this.o.log.warn({ err }, "start prerender failed"));
    await this.dispatch(live, { type: "QuestionsPrepared", questions, at: Date.now() });
  }

  private ref(live: Live, qIndex: number): CardRef {
    const q = live.state.questions[qIndex]!;
    return { versionId: q.questionVersionId, optionIds: q.optionIds };
  }

  private async sendQuestion(live: Live, qIndex: number, reopened: boolean): Promise<void> {
    const s = live.state;
    if (s.pendingSend !== qIndex || TERMINAL_STATUSES.has(s.status)) return;
    const chatId = s.chatId;
    if (reopened) await this.say(live, t("game.reopened", { n: qIndex + 1 })).catch(() => undefined);
    const total = s.questions.length;
    const q = s.questions[qIndex]!;
    const photo = await this.o.cards.photo(this.ref(live, qIndex), qIndex + 1, total, "question");
    let msg;
    try {
      msg = await this.o.queue.run(chatId, () =>
        this.o.api.sendPhoto(chatId, photo.input, {
          caption: questionCaption(
            qIndex + 1,
            total,
            q.topicLabel,
            Math.round(s.settings.questionTimeMs / 1000),
          ),
          parse_mode: "HTML",
          reply_markup: answerKeyboard(this.o.callbackSecret, s.shortId, qIndex, q.optionIds.length),
        }),
      );
    } catch (err) {
      this.o.log.error({ err, gameId: s.gameId, qIndex }, "failed to send question; aborting game");
      await this.dispatch(live, { type: "Abort", reason: "send_failed", at: Date.now() });
      return;
    }
    // opened_at is the moment the send call returned (§3.2) — queueing never eats into answer time.
    const openedAt = Date.now();
    live.meta.questionMessageIds[qIndex] = msg.message_id;
    await this.o.repo.markQuestionOpened(s.gameId, qIndex, openedAt, msg.message_id);
    await this.dispatch(live, { type: "QuestionOpened", qIndex, openedAt });
    await this.o.cards.remember(photo, msg).catch(() => undefined);
  }

  private async reveal(live: Live, qIndex: number, caption: string): Promise<void> {
    const msgId = live.meta.questionMessageIds[qIndex];
    if (!msgId) return;
    const photo = await this.o.cards.photo(
      this.ref(live, qIndex),
      qIndex + 1,
      live.state.questions.length,
      "reveal",
    );
    const res = await this.o.queue
      .run(live.state.chatId, () =>
        this.o.api.editMessageMedia(
          live.state.chatId,
          msgId,
          InputMediaBuilder.photo(photo.input, { caption, parse_mode: "HTML" }),
        ),
      )
      .catch((err) => ignoreNotModified(err, this.o.log));
    if (res && res !== true) await this.o.cards.remember(photo, res).catch(() => undefined);
  }

  private async postResults(live: Live, ranking: RankedPlayer[]): Promise<void> {
    const s = live.state;
    const png = await this.o.cards.resultsPng({
      subtitle: `${s.settings.topicLabel} · ${s.questions.length} questions · ${s.players.length} players`,
      rows: ranking.map((r) => ({
        rank: r.rank,
        name: r.name,
        points: r.points,
        correct: r.correct,
        total: r.totalQuestions,
        avgMs: r.avgMs,
      })),
    });
    const text = resultsText(ranking, live.xp, live.notes);
    const keyboard = resultsKeyboard(this.o.callbackSecret, s.shortId, this.o.botUsername);
    const fits = text.length <= 1000;
    await this.o.queue.run(s.chatId, () =>
      this.o.api.sendPhoto(s.chatId, new InputFile(png, "results.png"), {
        caption: fits ? text : t("results.title"),
        parse_mode: "HTML",
        reply_markup: keyboard,
      }),
    );
    if (!fits) await this.say(live, text);
  }

  private async playAgain(
    shortId: string,
    user: UserRef,
    chatId: string,
    groupLookup: () => Promise<{ groupId: string; settings: GroupSettings }>,
  ): Promise<string> {
    const prev = this.findByShort(shortId);
    const settings = prev?.state.settings ?? (await this.o.repo.getGameSettings(shortId)) ?? null;
    if (!settings) return t("toast.gameOver");
    if (this.byChat.has(chatId) || this.reserving.has(chatId)) return t("toast.running");
    const group = await groupLookup();
    // Do not hold the callback answer while the lobby message waits for its rate-limit slot
    // (serverless must finish the work before the invocation ends).
    const opening = this.startLobby({
      chatId,
      groupId: group.groupId,
      groupSettings: group.settings,
      starter: user,
      questionCount: settings.questionCount,
      topic: settings.topicId ? { id: settings.topicId, label: settings.topicLabel } : null,
    }).catch((err) => this.o.log.error({ err, chatId }, "play again failed"));
    if (this.o.distributed) await opening;
    return t("toast.newLobby");
  }

  private toastFor(effects: GameEffect[], userId: string, data: CallbackData, live: Live): string {
    for (const e of effects) {
      if (e.type === "Rejected" && e.userId === userId)
        return t(REJECT_TOAST[e.reason], { min: live.state.settings.minPlayers });
      if (e.type === "AnswerAccepted" && e.userId === userId) {
        const letter = data.kind === "a" ? LETTERS[data.optionIndex] : "?";
        return t("toast.locked", { letter: letter ?? "?", seconds: (e.latencyMs / 1000).toFixed(1) });
      }
      if (e.type === "PlayerJoined" && e.userId === userId) return t("toast.joined");
      if (e.type === "PlayerLeft" && e.userId === userId) return t("toast.left");
    }
    return "";
  }
}

function timerEvent(kind: TimerKind, qIndex: number, at: number): GameEvent {
  if (kind === "lobby") return { type: "LobbyTimeout", at };
  if (kind === "question") return { type: "QuestionTimeout", qIndex, at };
  return { type: "NextQuestion", qIndex, at };
}

export function messageLink(chatId: string, messageId: number): string {
  const id = chatId.startsWith("-100") ? chatId.slice(4) : chatId.replace("-", "");
  return `https://t.me/c/${id}/${messageId}`;
}

function ignoreNotModified(err: unknown, log: Logger): undefined {
  const msg = err instanceof Error ? err.message : String(err);
  if (!/message is not modified/i.test(msg)) log.warn({ err }, "telegram edit failed");
  return undefined;
}
