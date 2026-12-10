import {
  createGame,
  reduce,
  type GameEffect,
  type GameEvent,
  type GameSettings,
  type GameState,
  type PreparedQuestion,
} from "../src/index.ts";

/** Fake clock: tests advance time explicitly; the engine only sees times passed in events. */
export class FakeClock {
  constructor(public now = 1_700_000_000_000) {}
  advance(ms: number): number {
    this.now += ms;
    return this.now;
  }
}

export function settings(over: Partial<GameSettings> = {}): GameSettings {
  return {
    questionCount: 3,
    questionTimeMs: 20_000,
    revealPauseMs: 4_000,
    startCountdownMs: 3_000,
    minPlayers: 2,
    maxPlayers: 50,
    lobbyTimeoutMs: 90_000,
    lateJoin: false,
    topicId: null,
    topicLabel: "Mixed",
    scoring: {
      basePoints: 1000,
      readingGraceMs: 0,
      accuracyMode: false,
      streak: { enabled: false, perStep: 50, fromStreak: 3, cap: 200 },
    },
    ...over,
  };
}

export function questions(n: number): PreparedQuestion[] {
  return Array.from({ length: n }, (_, i) => ({
    questionId: `q${i}`,
    questionVersionId: `qv${i}`,
    topicLabel: "Biology",
    optionIds: ["o1", "o2", "o3", "o4", "o5"],
    correctOptionId: "o1",
  }));
}

/** Small driver that applies events and records all effects. */
export class Harness {
  state: GameState;
  effects: GameEffect[] = [];
  last: GameEffect[] = [];
  clock = new FakeClock();

  constructor(over: Partial<GameSettings> = {}, starter = "u1") {
    const t = createGame({
      gameId: "g1",
      shortId: "abc12345",
      chatId: "-100",
      starterUserId: starter,
      starterName: `User ${starter}`,
      settings: settings(over),
      now: this.clock.now,
    });
    this.state = t.state;
    this.effects.push(...t.effects);
    this.last = t.effects;
  }

  send(e: GameEvent) {
    const t = reduce(this.state, e);
    this.state = t.state;
    this.effects.push(...t.effects);
    this.last = t.effects;
    return t;
  }

  ready(userId: string) {
    return this.send({ type: "PlayerReady", userId, name: `User ${userId}`, at: this.clock.now });
  }

  start(userId = "u1", isChatAdmin = false) {
    return this.send({ type: "StartPressed", userId, isChatAdmin, at: this.clock.now });
  }

  prepare(n = this.state.settings.questionCount) {
    return this.send({ type: "QuestionsPrepared", questions: questions(n), at: this.clock.now });
  }

  next(qIndex: number) {
    return this.send({ type: "NextQuestion", qIndex, at: this.clock.now });
  }

  open(qIndex: number) {
    return this.send({ type: "QuestionOpened", qIndex, openedAt: this.clock.now });
  }

  answer(userId: string, qIndex: number, optionId: string) {
    return this.send({ type: "AnswerReceived", userId, qIndex, optionId, receivedAt: this.clock.now });
  }

  timeout(qIndex: number) {
    return this.send({ type: "QuestionTimeout", qIndex, at: this.clock.now });
  }

  /** Lobby with the given extra players, started and prepared, first question opened. */
  static running(players: string[], over: Partial<GameSettings> = {}): Harness {
    const h = new Harness(over);
    for (const p of players) h.ready(p);
    h.start();
    h.prepare();
    h.clock.advance(3_000);
    h.next(0);
    h.open(0);
    return h;
  }

  types(effects = this.last) {
    return effects.map((e) => e.type);
  }

  rejected(effects = this.last) {
    return effects.filter((e) => e.type === "Rejected").map((e) => (e as { reason: string }).reason);
  }
}
