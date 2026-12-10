import { emptyScore, rankPlayers, standings } from "./ranking.ts";
import { basePointsFor, streakBonusFor } from "./scoring.ts";
import {
  TERMINAL_STATUSES,
  type GameEffect,
  type GameEvent,
  type GameSettings,
  type GameState,
  type PreparedQuestion,
  type QuestionRuntime,
  type RejectReason,
  type RevealSummary,
  type ScoredAnswer,
  type Transition,
  type UserId,
} from "./types.ts";
import { DEFAULT_XP_SETTINGS, type XpSettings } from "./xp.ts";

export interface NewGameInput {
  gameId: string;
  shortId: string;
  chatId: string;
  starterUserId: UserId;
  starterName: string;
  settings: GameSettings;
  now: number;
  /** The starter is put into the lobby as the first ready player (default true). */
  starterJoins?: boolean;
}

export interface EngineOptions {
  xp?: XpSettings;
  /** Number of players shown in the per-question mini scoreboard. */
  topN?: number;
}

/** Creates a game in the LOBBY state and the initial effects (schedule the lobby timeout). */
export function createGame(input: NewGameInput): Transition {
  const state: GameState = {
    gameId: input.gameId,
    shortId: input.shortId,
    chatId: input.chatId,
    starterUserId: input.starterUserId,
    status: "LOBBY",
    settings: input.settings,
    createdAt: input.now,
    lobbyDeadline: input.now + input.settings.lobbyTimeoutMs,
    startedAt: null,
    finishedAt: null,
    players: [],
    scores: {},
    questions: [],
    current: -1,
    pendingSend: null,
    rounds: [],
    endReason: null,
    seq: 0,
  };
  if (input.starterJoins !== false) {
    state.players.push({
      userId: input.starterUserId,
      name: input.starterName,
      joinedAt: input.now,
      joinedAtQuestion: -1,
    });
    state.scores[input.starterUserId] = emptyScore(input.starterUserId);
  }
  return {
    state,
    changed: true,
    effects: [
      { type: "ScheduleTimer", timer: "lobby", qIndex: -1, at: state.lobbyDeadline },
      { type: "LobbyChanged" },
    ],
  };
}

/**
 * The pure reducer: (state, event) → (newState, effects). Never mutates its input.
 * All times come from the event (server clock); the engine never reads the clock itself.
 */
export function reduce(prev: GameState, event: GameEvent, opts: EngineOptions = {}): Transition {
  const s = structuredClone(prev);
  const effects: GameEffect[] = [];
  const ctx: Ctx = { s, effects, opts: { xp: opts.xp ?? DEFAULT_XP_SETTINGS, topN: opts.topN ?? 5 } };
  const changed = handle(ctx, event);
  if (!changed) return { state: prev, effects, changed: false };
  s.seq = prev.seq + 1;
  return { state: s, effects, changed: true };
}

interface Ctx {
  s: GameState;
  effects: GameEffect[];
  opts: Required<EngineOptions>;
}

function reject(ctx: Ctx, userId: UserId, reason: RejectReason, params?: Record<string, number>): false {
  ctx.effects.push(
    params ? { type: "Rejected", userId, reason, params } : { type: "Rejected", userId, reason },
  );
  return false;
}

function isPlayer(s: GameState, userId: UserId): boolean {
  return s.players.some((p) => p.userId === userId);
}

function handle(ctx: Ctx, e: GameEvent): boolean {
  const { s } = ctx;
  if (TERMINAL_STATUSES.has(s.status)) {
    if ("userId" in e) return reject(ctx, e.userId, "game_over");
    return false;
  }
  switch (e.type) {
    case "PlayerReady":
      return onReady(ctx, e.userId, e.name, e.at);
    case "PlayerUnready":
      return onUnready(ctx, e.userId);
    case "StartPressed":
      if (s.status !== "LOBBY") return reject(ctx, e.userId, "wrong_state");
      if (e.userId !== s.starterUserId && !e.isChatAdmin) return reject(ctx, e.userId, "not_starter");
      if (s.players.length < s.settings.minPlayers)
        return reject(ctx, e.userId, "not_enough_players", { min: s.settings.minPlayers });
      beginGame(ctx, e.at);
      return true;
    case "LobbyTimeout":
      if (s.status !== "LOBBY") return false;
      if (s.players.length >= s.settings.minPlayers) {
        beginGame(ctx, e.at);
      } else {
        s.status = "CANCELLED";
        s.finishedAt = e.at;
        s.endReason = "not_enough_players";
        ctx.effects.push({ type: "LobbyClosed", reason: "not_enough_players" });
        ctx.effects.push({ type: "GameCancelled", byUserId: null, reason: "not_enough_players" });
      }
      return true;
    case "QuestionsPrepared":
      return onPrepared(ctx, e.questions, e.at);
    case "NextQuestion":
      return onNext(ctx, e.qIndex, e.at);
    case "QuestionOpened":
      return onOpened(ctx, e.qIndex, e.openedAt);
    case "AnswerReceived":
      return onAnswer(ctx, e.userId, e.qIndex, e.optionId, e.receivedAt);
    case "QuestionTimeout":
    case "AllAnswered":
      if (s.status !== "QUESTION_OPEN" || s.current !== e.qIndex) return false;
      if (e.type === "AllAnswered" && currentRound(s).answers.length < s.players.length) return false;
      closeQuestion(ctx, e.at);
      return true;
    case "Cancel":
      if (e.userId !== s.starterUserId && !e.isChatAdmin) return reject(ctx, e.userId, "not_starter");
      if (s.status === "LOBBY") ctx.effects.push({ type: "LobbyClosed", reason: "cancelled" });
      s.status = "CANCELLED";
      s.finishedAt = e.at;
      s.endReason = "cancelled";
      cancelAllTimers(ctx);
      ctx.effects.push({ type: "GameCancelled", byUserId: e.userId, reason: "cancelled" });
      return true;
    case "Abort":
      s.status = "ABORTED";
      s.finishedAt = e.at;
      s.endReason = e.reason;
      cancelAllTimers(ctx);
      ctx.effects.push({ type: "GameAborted", reason: e.reason });
      return true;
    case "Resume":
      return onResume(ctx, e.at);
  }
}

function onReady(ctx: Ctx, userId: UserId, name: string, at: number): boolean {
  const { s } = ctx;
  if (isPlayer(s, userId)) return reject(ctx, userId, "already_ready");
  if (s.players.length >= s.settings.maxPlayers) return reject(ctx, userId, "lobby_full");
  let late = false;
  if (s.status !== "LOBBY") {
    // R6: late join allowed until question 2 (index 1) starts.
    const q2Started = s.current >= 1 || s.pendingSend === 1;
    if (!s.settings.lateJoin || q2Started) return reject(ctx, userId, "late_join_closed");
    late = true;
  }
  s.players.push({ userId, name, joinedAt: at, joinedAtQuestion: late ? s.current : -1 });
  s.scores[userId] = emptyScore(userId);
  ctx.effects.push({ type: "PlayerJoined", userId, late });
  if (!late) ctx.effects.push({ type: "LobbyChanged" });
  return true;
}

function onUnready(ctx: Ctx, userId: UserId): boolean {
  const { s } = ctx;
  if (s.status !== "LOBBY") return reject(ctx, userId, "wrong_state");
  if (!isPlayer(s, userId)) return reject(ctx, userId, "not_in_lobby");
  s.players = s.players.filter((p) => p.userId !== userId);
  delete s.scores[userId];
  ctx.effects.push({ type: "PlayerLeft", userId }, { type: "LobbyChanged" });
  return true;
}

function beginGame(ctx: Ctx, at: number): void {
  const { s } = ctx;
  s.status = "STARTING";
  s.startedAt = at;
  ctx.effects.push(
    { type: "CancelTimer", timer: "lobby" },
    { type: "LobbyClosed", reason: "started" },
    { type: "PrepareQuestions", count: s.settings.questionCount, playerIds: s.players.map((p) => p.userId) },
  );
}

function onPrepared(ctx: Ctx, questions: PreparedQuestion[], at: number): boolean {
  const { s } = ctx;
  if (s.status !== "STARTING" || s.questions.length > 0) return false;
  if (questions.length === 0) {
    s.status = "CANCELLED";
    s.finishedAt = at;
    s.endReason = "no_questions";
    ctx.effects.push({ type: "GameCancelled", byUserId: null, reason: "no_questions" });
    return true;
  }
  const requested = s.settings.questionCount;
  s.questions = questions.slice(0, requested);
  if (s.questions.length < requested) {
    ctx.effects.push({ type: "QuestionsShortfall", available: s.questions.length, requested });
    s.settings = { ...s.settings, questionCount: s.questions.length };
  }
  const startAt = Math.max(at, (s.startedAt ?? at) + s.settings.startCountdownMs);
  ctx.effects.push({ type: "ScheduleTimer", timer: "next", qIndex: 0, at: startAt });
  return true;
}

function onNext(ctx: Ctx, qIndex: number, at: number): boolean {
  const { s } = ctx;
  if (s.pendingSend !== null) return false;
  if (s.status === "STARTING") {
    if (qIndex !== 0 || s.questions.length === 0) return false;
  } else if (s.status !== "QUESTION_CLOSED" || qIndex !== s.current + 1) {
    return false;
  }
  if (qIndex >= s.questions.length) {
    finishGame(ctx, at);
    return true;
  }
  s.pendingSend = qIndex;
  ctx.effects.push({ type: "SendQuestion", qIndex, reopened: false });
  return true;
}

function onOpened(ctx: Ctx, qIndex: number, openedAt: number): boolean {
  const { s } = ctx;
  if (s.pendingSend !== qIndex) return false;
  const deadline = openedAt + s.settings.questionTimeMs;
  const prevRound = s.rounds[qIndex];
  const round: QuestionRuntime = {
    qIndex,
    openedAt,
    deadline,
    closedAt: null,
    answers: [],
    scored: null,
    openCount: (prevRound?.openCount ?? 0) + 1,
  };
  s.rounds[qIndex] = round;
  s.current = qIndex;
  s.pendingSend = null;
  s.status = "QUESTION_OPEN";
  ctx.effects.push(
    { type: "QuestionOpened", qIndex, openedAt, deadline },
    { type: "ScheduleTimer", timer: "question", qIndex, at: deadline },
  );
  return true;
}

function currentRound(s: GameState): QuestionRuntime {
  return s.rounds[s.current]!;
}

function onAnswer(ctx: Ctx, userId: UserId, qIndex: number, optionId: string, receivedAt: number): boolean {
  const { s } = ctx;
  if (!isPlayer(s, userId)) return reject(ctx, userId, "not_player");
  if (s.status !== "QUESTION_OPEN" || qIndex !== s.current) {
    const reason: RejectReason =
      qIndex > s.current || s.pendingSend === qIndex ? "question_not_open" : "question_closed";
    return reject(ctx, userId, reason);
  }
  const round = currentRound(s);
  if (round.answers.some((a) => a.userId === userId)) return reject(ctx, userId, "already_answered");
  if (receivedAt > round.deadline) return reject(ctx, userId, "question_closed");
  const question = s.questions[qIndex]!;
  if (!question.optionIds.includes(optionId)) return reject(ctx, userId, "invalid_option");
  const latencyMs = Math.max(0, receivedAt - round.openedAt);
  round.answers.push({ userId, qIndex, optionId, receivedAt, latencyMs });
  ctx.effects.push({
    type: "AnswerAccepted",
    userId,
    qIndex,
    optionId,
    latencyMs,
    receivedAt,
    correct: optionId === question.correctOptionId,
  });
  if (round.answers.length >= s.players.length) closeQuestion(ctx, receivedAt);
  return true;
}

function closeQuestion(ctx: Ctx, at: number): void {
  const { s } = ctx;
  const round = currentRound(s);
  const question = s.questions[s.current]!;
  const scoring = s.settings.scoring;
  const scored: ScoredAnswer[] = [];
  for (const p of s.players) {
    const score = (s.scores[p.userId] ??= emptyScore(p.userId));
    const ans = round.answers.find((a) => a.userId === p.userId);
    if (!ans) {
      score.streak = 0;
      scored.push({
        userId: p.userId,
        optionId: null,
        latencyMs: null,
        correct: false,
        basePoints: 0,
        streakBonus: 0,
        points: 0,
      });
      continue;
    }
    score.answered += 1;
    score.answeredMsTotal += ans.latencyMs;
    if (score.firstAnswerAt === null || ans.receivedAt < score.firstAnswerAt)
      score.firstAnswerAt = ans.receivedAt;
    const correct = ans.optionId === question.correctOptionId;
    if (!correct) {
      score.streak = 0;
      scored.push({
        userId: p.userId,
        optionId: ans.optionId,
        latencyMs: ans.latencyMs,
        correct,
        basePoints: 0,
        streakBonus: 0,
        points: 0,
      });
      continue;
    }
    score.streak += 1;
    score.bestStreak = Math.max(score.bestStreak, score.streak);
    score.correct += 1;
    score.correctMsTotal += ans.latencyMs;
    const base = basePointsFor(ans.latencyMs, s.settings.questionTimeMs, scoring);
    const bonus = streakBonusFor(score.streak, scoring);
    score.points += base + bonus;
    scored.push({
      userId: p.userId,
      optionId: ans.optionId,
      latencyMs: ans.latencyMs,
      correct,
      basePoints: base,
      streakBonus: bonus,
      points: base + bonus,
    });
  }
  round.closedAt = at;
  round.scored = scored;
  s.status = "QUESTION_CLOSED";

  const fastestCorrect = round.answers
    .filter((a) => a.optionId === question.correctOptionId)
    .sort((a, b) => a.latencyMs - b.latencyMs || a.receivedAt - b.receivedAt)[0];
  const nameOf = (id: UserId) => s.players.find((p) => p.userId === id)?.name ?? id;
  const reveal: RevealSummary = {
    qIndex: s.current,
    correctOptionId: question.correctOptionId,
    correctLetterIndex: question.optionIds.indexOf(question.correctOptionId),
    answeredCount: round.answers.length,
    correctCount: scored.filter((x) => x.correct).length,
    playerCount: s.players.length,
    fastest: fastestCorrect
      ? {
          userId: fastestCorrect.userId,
          name: nameOf(fastestCorrect.userId),
          latencyMs: fastestCorrect.latencyMs,
        }
      : null,
    top: standings(s.players, s.scores, ctx.opts.topN),
    scored,
  };
  ctx.effects.push(
    { type: "CancelTimer", timer: "question" },
    { type: "RevealQuestion", reveal },
    { type: "ScheduleTimer", timer: "next", qIndex: s.current + 1, at: at + s.settings.revealPauseMs },
  );
}

function finishGame(ctx: Ctx, at: number): void {
  const { s } = ctx;
  s.status = "FINISHED";
  s.finishedAt = at;
  s.endReason = "finished";
  ctx.effects.push({
    type: "GameFinished",
    ranking: rankPlayers(s.players, s.scores, s.questions.length, ctx.opts.xp),
  });
}

function cancelAllTimers(ctx: Ctx): void {
  ctx.effects.push(
    { type: "CancelTimer", timer: "lobby" },
    { type: "CancelTimer", timer: "question" },
    { type: "CancelTimer", timer: "next" },
  );
}

/**
 * R8 recovery: called after a restart with a snapshot that is recent enough.
 * Re-emits the effects that may have been lost, idempotently.
 */
function onResume(ctx: Ctx, at: number): boolean {
  const { s } = ctx;
  switch (s.status) {
    case "LOBBY":
      // Give people a moment after the outage before auto-starting.
      s.lobbyDeadline = Math.max(s.lobbyDeadline, at + 15_000);
      ctx.effects.push(
        { type: "ScheduleTimer", timer: "lobby", qIndex: -1, at: s.lobbyDeadline },
        { type: "LobbyChanged" },
      );
      return true;
    case "STARTING":
      if (s.pendingSend !== null) {
        ctx.effects.push({ type: "SendQuestion", qIndex: s.pendingSend, reopened: false });
      } else if (s.questions.length === 0) {
        ctx.effects.push({
          type: "PrepareQuestions",
          count: s.settings.questionCount,
          playerIds: s.players.map((p) => p.userId),
        });
      } else {
        ctx.effects.push({ type: "ScheduleTimer", timer: "next", qIndex: 0, at });
      }
      return true;
    case "QUESTION_OPEN": {
      // Re-open the interrupted question with a fresh timer. Answers to earlier questions are untouched;
      // answers to this question are discarded so everyone gets the same fair window.
      const q = s.current;
      s.rounds[q] = { ...currentRound(s), answers: [] };
      // `current` points at the last *closed* question while the re-send is in flight.
      s.status = q === 0 ? "STARTING" : "QUESTION_CLOSED";
      s.current = q - 1;
      s.pendingSend = q;
      ctx.effects.push(
        { type: "CancelTimer", timer: "question" },
        { type: "DiscardAnswers", qIndex: q },
        { type: "SendQuestion", qIndex: q, reopened: true },
      );
      return true;
    }
    case "QUESTION_CLOSED":
      if (s.pendingSend !== null) {
        ctx.effects.push({ type: "SendQuestion", qIndex: s.pendingSend, reopened: false });
      } else {
        const round = currentRound(s);
        const question = s.questions[s.current]!;
        // The reveal edit may not have been executed before the crash; re-emitting it is harmless.
        ctx.effects.push({
          type: "RevealQuestion",
          reveal: {
            qIndex: s.current,
            correctOptionId: question.correctOptionId,
            correctLetterIndex: question.optionIds.indexOf(question.correctOptionId),
            answeredCount: round.answers.length,
            correctCount: (round.scored ?? []).filter((x) => x.correct).length,
            playerCount: s.players.length,
            fastest: null,
            top: standings(s.players, s.scores, ctx.opts.topN),
            scored: round.scored ?? [],
          },
        });
        ctx.effects.push({
          type: "ScheduleTimer",
          timer: "next",
          qIndex: s.current + 1,
          at: at + s.settings.revealPauseMs,
        });
      }
      return true;
    /* c8 ignore next 2 */
    default:
      return false;
  }
}
