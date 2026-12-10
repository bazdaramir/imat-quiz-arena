import { describe, expect, it } from "vitest";
import { reduce, type GameFinishedEffect } from "./types-helpers.ts";
import { Harness } from "./helpers.ts";

describe("lobby", () => {
  it("creates a lobby with the starter ready and a lobby timer", () => {
    const h = new Harness();
    expect(h.state.status).toBe("LOBBY");
    expect(h.state.players.map((p) => p.userId)).toEqual(["u1"]);
    expect(h.effects).toContainEqual({
      type: "ScheduleTimer",
      timer: "lobby",
      qIndex: -1,
      at: h.clock.now + 90_000,
    });
  });

  it("adds and removes ready players", () => {
    const h = new Harness();
    h.ready("u2");
    expect(h.types()).toEqual(["PlayerJoined", "LobbyChanged"]);
    h.ready("u2");
    expect(h.rejected()).toEqual(["already_ready"]);
    h.send({ type: "PlayerUnready", userId: "u2", at: h.clock.now });
    expect(h.state.players).toHaveLength(1);
    h.send({ type: "PlayerUnready", userId: "u9", at: h.clock.now });
    expect(h.rejected()).toEqual(["not_in_lobby"]);
  });

  it("enforces max players", () => {
    const h = new Harness({ maxPlayers: 2 });
    h.ready("u2");
    const t = h.ready("u3");
    expect(t.changed).toBe(false);
    expect(h.rejected()).toEqual(["lobby_full"]);
  });

  it("only starter or chat admin can start, and only with min players", () => {
    const h = new Harness({ minPlayers: 3 });
    h.ready("u2");
    h.start("u2");
    expect(h.rejected()).toEqual(["not_starter"]);
    h.start("u1");
    expect(h.last).toContainEqual({
      type: "Rejected",
      userId: "u1",
      reason: "not_enough_players",
      params: { min: 3 },
    });
    h.ready("u3");
    h.start("u3", true);
    expect(h.state.status).toBe("STARTING");
    expect(h.types()).toEqual(["CancelTimer", "LobbyClosed", "PrepareQuestions"]);
    h.start("u1");
    expect(h.rejected()).toEqual(["wrong_state"]);
  });

  it("auto-starts at lobby timeout with enough players", () => {
    const h = new Harness();
    h.ready("u2");
    h.clock.advance(90_000);
    h.send({ type: "LobbyTimeout", at: h.clock.now });
    expect(h.state.status).toBe("STARTING");
  });

  it("cancels at lobby timeout without enough players", () => {
    const h = new Harness();
    h.clock.advance(90_000);
    h.send({ type: "LobbyTimeout", at: h.clock.now });
    expect(h.state.status).toBe("CANCELLED");
    expect(h.state.endReason).toBe("not_enough_players");
    expect(h.types()).toEqual(["LobbyClosed", "GameCancelled"]);
  });

  it("ignores a stale lobby timeout after start", () => {
    const h = new Harness();
    h.ready("u2");
    h.start();
    const t = h.send({ type: "LobbyTimeout", at: h.clock.now });
    expect(t.changed).toBe(false);
  });

  it("starter can cancel the lobby; others cannot", () => {
    const h = new Harness();
    h.ready("u2");
    h.send({ type: "Cancel", userId: "u2", isChatAdmin: false, at: h.clock.now });
    expect(h.rejected()).toEqual(["not_starter"]);
    h.send({ type: "Cancel", userId: "u1", isChatAdmin: false, at: h.clock.now });
    expect(h.state.status).toBe("CANCELLED");
    expect(h.types()).toContain("LobbyClosed");
    h.ready("u3");
    expect(h.rejected()).toEqual(["game_over"]);
    expect(h.send({ type: "LobbyTimeout", at: 0 }).changed).toBe(false);
  });

  it("the starter does not have to join", async () => {
    const { createGame } = await import("../src/index.ts");
    const { settings } = await import("./helpers.ts");
    const t = createGame({
      gameId: "g",
      shortId: "s",
      chatId: "c",
      starterUserId: "u1",
      starterName: "x",
      settings: settings(),
      now: 0,
      starterJoins: false,
    });
    expect(t.state.players).toHaveLength(0);
  });
});

describe("question flow", () => {
  it("prepares, counts down, sends and opens questions", () => {
    const h = new Harness();
    h.ready("u2");
    h.start();
    h.prepare();
    expect(h.last).toContainEqual({
      type: "ScheduleTimer",
      timer: "next",
      qIndex: 0,
      at: h.clock.now + 3_000,
    });
    expect(h.prepare().changed).toBe(false);
    h.clock.advance(3_000);
    h.next(0);
    expect(h.last).toEqual([{ type: "SendQuestion", qIndex: 0, reopened: false }]);
    expect(h.next(0).changed).toBe(false); // send already in flight
    h.clock.advance(400);
    h.open(0);
    expect(h.state.status).toBe("QUESTION_OPEN");
    expect(h.last).toContainEqual({
      type: "ScheduleTimer",
      timer: "question",
      qIndex: 0,
      at: h.clock.now + 20_000,
    });
  });

  it("ignores NextQuestion with a wrong index or state", () => {
    const h = new Harness();
    h.ready("u2");
    expect(h.next(0).changed).toBe(false); // in lobby
    h.start();
    expect(h.next(0).changed).toBe(false); // not prepared yet
    h.prepare();
    expect(h.next(1).changed).toBe(false);
    expect(h.open(0).changed).toBe(false); // not pending
  });

  it("cancels when no questions are available", () => {
    const h = new Harness();
    h.ready("u2");
    h.start();
    h.send({ type: "QuestionsPrepared", questions: [], at: h.clock.now });
    expect(h.state.status).toBe("CANCELLED");
    expect(h.state.endReason).toBe("no_questions");
  });

  it("shrinks the game when fewer questions are available", () => {
    const h = new Harness({ questionCount: 10 });
    h.ready("u2");
    h.start();
    h.prepare(4);
    expect(h.last).toContainEqual({ type: "QuestionsShortfall", available: 4, requested: 10 });
    expect(h.state.settings.questionCount).toBe(4);
  });

  it("first answer wins and answers are private until close", () => {
    const h = Harness.running(["u2", "u3"]);
    h.clock.advance(2_400);
    h.answer("u2", 0, "o2");
    expect(h.last).toEqual([
      {
        type: "AnswerAccepted",
        userId: "u2",
        qIndex: 0,
        optionId: "o2",
        latencyMs: 2_400,
        receivedAt: h.clock.now,
        correct: false,
      },
    ]);
    h.answer("u2", 0, "o1");
    expect(h.rejected()).toEqual(["already_answered"]);
    expect(h.state.rounds[0]!.answers).toHaveLength(1);
  });

  it("rejects non-players, invalid options and wrong question indexes", () => {
    const h = Harness.running(["u2"]);
    h.answer("x", 0, "o1");
    expect(h.rejected()).toEqual(["not_player"]);
    h.answer("u2", 0, "o9");
    expect(h.rejected()).toEqual(["invalid_option"]);
    h.answer("u2", 1, "o1");
    expect(h.rejected()).toEqual(["question_not_open"]);
  });

  it("rejects late answers (after deadline) even before the timer fires", () => {
    const h = Harness.running(["u2"]);
    h.clock.advance(20_001);
    h.answer("u2", 0, "o1");
    expect(h.rejected()).toEqual(["question_closed"]);
  });

  it("closes early when all players answered", () => {
    const h = Harness.running(["u2"]);
    h.clock.advance(1_000);
    h.answer("u1", 0, "o1");
    h.clock.advance(1_000);
    h.answer("u2", 0, "o3");
    expect(h.state.status).toBe("QUESTION_CLOSED");
    const reveal = h.last.find((e) => e.type === "RevealQuestion");
    expect(reveal).toMatchObject({
      reveal: {
        qIndex: 0,
        correctOptionId: "o1",
        correctLetterIndex: 0,
        answeredCount: 2,
        correctCount: 1,
        playerCount: 2,
      },
    });
    expect(h.last).toContainEqual({
      type: "ScheduleTimer",
      timer: "next",
      qIndex: 1,
      at: h.clock.now + 4_000,
    });
    // answers to a closed question
    h.answer("u1", 0, "o1");
    expect(h.rejected()).toEqual(["question_closed"]);
  });

  it("closes on timeout; stale timeouts are ignored", () => {
    const h = Harness.running(["u2"]);
    expect(h.timeout(5).changed).toBe(false);
    h.clock.advance(20_000);
    h.timeout(0);
    expect(h.state.status).toBe("QUESTION_CLOSED");
    expect(h.timeout(0).changed).toBe(false);
  });

  it("AllAnswered closes only when everyone answered", () => {
    const h = Harness.running(["u2"]);
    expect(h.send({ type: "AllAnswered", qIndex: 0, at: h.clock.now }).changed).toBe(false);
  });

  it("plays a full game and finishes with a ranking", () => {
    const h = Harness.running(["u2", "u3"]);
    for (let q = 0; q < 3; q++) {
      if (q > 0) {
        h.clock.advance(4_000);
        h.next(q);
        h.open(q);
      }
      h.clock.advance(1_000);
      h.answer("u2", q, "o1");
      h.clock.advance(1_000);
      h.answer("u1", q, "o1");
      h.clock.advance(1_000);
      h.answer("u3", q, "o2");
    }
    h.clock.advance(4_000);
    h.next(3);
    expect(h.state.status).toBe("FINISHED");
    const fin = h.last.find((e) => e.type === "GameFinished") as GameFinishedEffect;
    expect(fin.ranking.map((r) => r.userId)).toEqual(["u2", "u1", "u3"]);
    expect(fin.ranking[0]).toMatchObject({
      rank: 1,
      points: 3 * 975,
      correct: 3,
      avgMs: 1_000,
      xpGained: 29 + 5 + 20,
    });
    expect(fin.ranking[2]).toMatchObject({
      rank: 3,
      points: 0,
      correct: 0,
      avgCorrectMs: null,
      xpGained: 0 + 5 + 5,
    });
  });

  it("tracks streaks and applies the streak bonus when enabled", () => {
    const h = Harness.running(["u2"], {
      questionCount: 5,
      scoring: {
        basePoints: 1000,
        readingGraceMs: 0,
        accuracyMode: true,
        streak: { enabled: true, perStep: 50, fromStreak: 3, cap: 100 },
      },
    });
    for (let q = 0; q < 5; q++) {
      if (q > 0) {
        h.clock.advance(4_000);
        h.next(q);
        h.open(q);
      }
      h.answer("u1", q, "o1");
      h.answer("u2", q, q === 1 ? "o2" : "o1");
    }
    // u1: 5 correct in a row → bonuses 0,0,50,100,100(cap) ; u2: streak broken at q1 → 0,0,0,50(3rd),... wait q2,q3,q4 → streak 3 at q4 → 50
    expect(h.state.scores["u1"]!.points).toBe(5000 + 250);
    expect(h.state.scores["u2"]!.points).toBe(4000 + 50);
    expect(h.state.scores["u1"]!.bestStreak).toBe(5);
  });

  it("no answer resets the streak", () => {
    const h = Harness.running(["u2"]);
    h.answer("u1", 0, "o1");
    h.clock.advance(20_000);
    h.timeout(0);
    expect(h.state.scores["u1"]!.streak).toBe(1);
    expect(h.state.scores["u2"]!.streak).toBe(0);
    const reveal = h.last.find((e) => e.type === "RevealQuestion");
    expect(reveal).toMatchObject({ reveal: { answeredCount: 1, fastest: { userId: "u1", latencyMs: 0 } } });
  });

  it("reveal has no fastest player when nobody is correct", () => {
    const h = Harness.running(["u2"]);
    h.answer("u1", 0, "o2");
    h.answer("u2", 0, "o3");
    expect(h.last.find((e) => e.type === "RevealQuestion")).toMatchObject({
      reveal: { fastest: null, correctCount: 0 },
    });
  });
});

describe("late join (R6)", () => {
  it("is rejected when disabled", () => {
    const h = Harness.running(["u2"]);
    h.ready("u3");
    expect(h.rejected()).toEqual(["late_join_closed"]);
  });

  it("is allowed until question 2 starts when enabled", () => {
    const h = Harness.running(["u2"], { lateJoin: true });
    h.ready("u3");
    expect(h.last).toEqual([{ type: "PlayerJoined", userId: "u3", late: true }]);
    h.answer("u1", 0, "o1");
    h.answer("u2", 0, "o1");
    h.answer("u3", 0, "o1");
    h.clock.advance(4_000);
    h.next(1);
    h.ready("u4");
    expect(h.rejected()).toEqual(["late_join_closed"]);
  });
});

describe("cancel and abort", () => {
  it("cancels a running game (admin)", () => {
    const h = Harness.running(["u2"]);
    h.send({ type: "Cancel", userId: "u9", isChatAdmin: true, at: h.clock.now });
    expect(h.state.status).toBe("CANCELLED");
    expect(h.types()).toEqual(["CancelTimer", "CancelTimer", "CancelTimer", "GameCancelled"]);
    expect(h.types()).not.toContain("LobbyClosed");
  });

  it("aborts from any state and then ignores everything", () => {
    const h = Harness.running(["u2"]);
    h.send({ type: "Abort", reason: "connectivity", at: h.clock.now });
    expect(h.state.status).toBe("ABORTED");
    expect(h.state.endReason).toBe("connectivity");
    h.answer("u1", 0, "o1");
    expect(h.rejected()).toEqual(["game_over"]);
    expect(h.send({ type: "Resume", at: h.clock.now }).changed).toBe(false);
  });

  it("does not mutate the previous state", () => {
    const h = Harness.running(["u2"]);
    const before = structuredClone(h.state);
    const t = reduce(h.state, {
      type: "AnswerReceived",
      userId: "u1",
      qIndex: 0,
      optionId: "o1",
      receivedAt: h.clock.now,
    });
    expect(h.state).toEqual(before);
    expect(t.state.seq).toBe(before.seq + 1);
  });
});

describe("resume (R8)", () => {
  it("re-opens an open question, discarding only its answers", () => {
    const h = Harness.running(["u2"]);
    h.answer("u1", 0, "o1");
    h.answer("u2", 0, "o1");
    h.clock.advance(4_000);
    h.next(1);
    h.open(1);
    h.answer("u1", 1, "o1");
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.types()).toEqual(["CancelTimer", "DiscardAnswers", "SendQuestion"]);
    expect(h.last).toContainEqual({ type: "SendQuestion", qIndex: 1, reopened: true });
    expect(h.state.rounds[0]!.answers).toHaveLength(2);
    expect(h.state.rounds[1]!.answers).toHaveLength(0);
    h.answer("u1", 1, "o1");
    expect(h.rejected()).toEqual(["question_not_open"]);
    h.clock.advance(500);
    h.open(1);
    expect(h.state.rounds[1]!.openCount).toBe(2);
    h.answer("u1", 1, "o1");
    expect(h.types()).toEqual(["AnswerAccepted"]);
  });

  it("re-opens the first question", () => {
    const h = Harness.running(["u2"]);
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.state.status).toBe("STARTING");
    expect(h.state.pendingSend).toBe(0);
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.last).toEqual([{ type: "SendQuestion", qIndex: 0, reopened: false }]);
  });

  it("resumes the lobby with a grace period", () => {
    const h = new Harness();
    h.clock.advance(89_000);
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.state.lobbyDeadline).toBe(h.clock.now + 15_000);
  });

  it("resumes STARTING before and after preparation", () => {
    const h = new Harness();
    h.ready("u2");
    h.start();
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.types()).toEqual(["PrepareQuestions"]);
    h.prepare();
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.last).toEqual([{ type: "ScheduleTimer", timer: "next", qIndex: 0, at: h.clock.now }]);
  });

  it("resumes a closed question: re-reveal and schedule next, or re-send pending", () => {
    const h = Harness.running(["u2"]);
    h.answer("u1", 0, "o1");
    h.answer("u2", 0, "o2");
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.types()).toEqual(["RevealQuestion", "ScheduleTimer"]);
    h.next(1);
    h.send({ type: "Resume", at: h.clock.now });
    expect(h.last).toEqual([{ type: "SendQuestion", qIndex: 1, reopened: false }]);
  });
});
