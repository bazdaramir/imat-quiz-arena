/** Telegram user id, kept as a decimal string (ids can exceed 2^53 in theory). */
export type UserId = string;

export type GameStatus =
  "LOBBY" | "STARTING" | "QUESTION_OPEN" | "QUESTION_CLOSED" | "FINISHED" | "CANCELLED" | "ABORTED";

export const TERMINAL_STATUSES: ReadonlySet<GameStatus> = new Set(["FINISHED", "CANCELLED", "ABORTED"]);

export interface StreakSettings {
  enabled: boolean;
  /** Bonus per step, e.g. 50. */
  perStep: number;
  /** Streak length at which the bonus starts, e.g. 3 (3rd consecutive correct answer). */
  fromStreak: number;
  /** Max bonus for a single answer, e.g. 200. */
  cap: number;
}

export interface ScoringSettings {
  /** P in the Kahoot formula (default 1000). */
  basePoints: number;
  /** Answers within this many ms get full points (default 0). */
  readingGraceMs: number;
  /** Every correct answer is worth basePoints; speed only breaks ties. */
  accuracyMode: boolean;
  streak: StreakSettings;
}

export interface GameSettings {
  questionCount: number;
  questionTimeMs: number;
  revealPauseMs: number;
  startCountdownMs: number;
  minPlayers: number;
  maxPlayers: number;
  lobbyTimeoutMs: number;
  lateJoin: boolean;
  topicId: string | null;
  topicLabel: string;
  scoring: ScoringSettings;
}

/** A question as it is played in one game (option order already shuffled). */
export interface PreparedQuestion {
  questionId: string;
  questionVersionId: string;
  topicLabel: string;
  /** Option ids in display order (A, B, C…). */
  optionIds: string[];
  correctOptionId: string;
}

export interface Player {
  userId: UserId;
  name: string;
  joinedAt: number;
  /** -1 when joined in the lobby, otherwise the current question index at join time. */
  joinedAtQuestion: number;
}

export interface Answer {
  userId: UserId;
  qIndex: number;
  optionId: string;
  receivedAt: number;
  latencyMs: number;
}

export interface ScoredAnswer {
  userId: UserId;
  optionId: string | null;
  latencyMs: number | null;
  correct: boolean;
  basePoints: number;
  streakBonus: number;
  points: number;
}

export interface QuestionRuntime {
  qIndex: number;
  openedAt: number;
  deadline: number;
  closedAt: number | null;
  answers: Answer[];
  scored: ScoredAnswer[] | null;
  /** How many times this question was (re-)opened, e.g. after a crash recovery. */
  openCount: number;
}

export interface PlayerScore {
  userId: UserId;
  points: number;
  correct: number;
  answered: number;
  streak: number;
  bestStreak: number;
  correctMsTotal: number;
  answeredMsTotal: number;
  firstAnswerAt: number | null;
}

export interface GameState {
  gameId: string;
  shortId: string;
  chatId: string;
  starterUserId: UserId;
  status: GameStatus;
  settings: GameSettings;
  createdAt: number;
  lobbyDeadline: number;
  startedAt: number | null;
  finishedAt: number | null;
  players: Player[];
  scores: Record<UserId, PlayerScore>;
  questions: PreparedQuestion[];
  /** Index of the question currently open or last closed; -1 before the first question. */
  current: number;
  /** Index of the question whose send is in flight (between SendQuestion and QuestionOpened). */
  pendingSend: number | null;
  rounds: QuestionRuntime[];
  endReason: string | null;
  /** Monotonic counter incremented on every accepted transition (for snapshots/debugging). */
  seq: number;
}

export interface RankedPlayer {
  rank: number;
  userId: UserId;
  name: string;
  points: number;
  correct: number;
  answered: number;
  totalQuestions: number;
  avgMs: number | null;
  avgCorrectMs: number | null;
  correctMsTotal: number;
  bestStreak: number;
  xpGained: number;
}

export interface RevealSummary {
  qIndex: number;
  correctOptionId: string;
  correctLetterIndex: number;
  answeredCount: number;
  correctCount: number;
  playerCount: number;
  fastest: { userId: UserId; name: string; latencyMs: number } | null;
  top: { userId: UserId; name: string; points: number }[];
  scored: ScoredAnswer[];
}

export type TimerKind = "lobby" | "question" | "next";

export type RejectReason =
  | "not_player"
  | "already_answered"
  | "question_closed"
  | "question_not_open"
  | "invalid_option"
  | "lobby_full"
  | "already_ready"
  | "not_in_lobby"
  | "not_starter"
  | "not_enough_players"
  | "late_join_closed"
  | "game_over"
  | "wrong_state";

export type GameEvent =
  | { type: "PlayerReady"; userId: UserId; name: string; at: number }
  | { type: "PlayerUnready"; userId: UserId; at: number }
  | { type: "StartPressed"; userId: UserId; isChatAdmin: boolean; at: number }
  | { type: "LobbyTimeout"; at: number }
  | { type: "QuestionsPrepared"; questions: PreparedQuestion[]; at: number }
  | { type: "QuestionOpened"; qIndex: number; openedAt: number }
  | { type: "AnswerReceived"; userId: UserId; qIndex: number; optionId: string; receivedAt: number }
  | { type: "QuestionTimeout"; qIndex: number; at: number }
  | { type: "AllAnswered"; qIndex: number; at: number }
  | { type: "NextQuestion"; qIndex: number; at: number }
  | { type: "Cancel"; userId: UserId; isChatAdmin: boolean; at: number }
  | { type: "Abort"; reason: string; at: number }
  | { type: "Resume"; at: number };

export type GameEffect =
  | { type: "LobbyChanged" }
  | { type: "PlayerJoined"; userId: UserId; late: boolean }
  | { type: "PlayerLeft"; userId: UserId }
  | { type: "LobbyClosed"; reason: "started" | "cancelled" | "not_enough_players" }
  | { type: "PrepareQuestions"; count: number; playerIds: UserId[] }
  | { type: "QuestionsShortfall"; available: number; requested: number }
  | { type: "SendQuestion"; qIndex: number; reopened: boolean }
  | { type: "QuestionOpened"; qIndex: number; openedAt: number; deadline: number }
  | { type: "ScheduleTimer"; timer: TimerKind; qIndex: number; at: number }
  | { type: "CancelTimer"; timer: TimerKind }
  | {
      type: "AnswerAccepted";
      userId: UserId;
      qIndex: number;
      optionId: string;
      latencyMs: number;
      receivedAt: number;
      correct: boolean;
    }
  | { type: "Rejected"; userId: UserId; reason: RejectReason; params?: Record<string, number> }
  | { type: "DiscardAnswers"; qIndex: number }
  | { type: "RevealQuestion"; reveal: RevealSummary }
  | { type: "GameFinished"; ranking: RankedPlayer[] }
  | { type: "GameCancelled"; byUserId: UserId | null; reason: string }
  | { type: "GameAborted"; reason: string };

export interface Transition {
  state: GameState;
  effects: GameEffect[];
  /** False when the event was ignored or rejected without changing state. */
  changed: boolean;
}
