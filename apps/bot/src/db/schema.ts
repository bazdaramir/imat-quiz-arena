/**
 * Drizzle table definitions for the tables used by the Stage 1 code. The source of truth for DDL is
 * migrations/*.sql (hand-written so extensions, ltree, trigram indexes and enums are explicit);
 * keep this file in sync when a migration changes a table used from code.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

const ltree = customType<{ data: string }>({ dataType: () => "ltree" });
const id = (name: string) => bigint(name, { mode: "number" });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const adminRole = pgEnum("admin_role", ["OWNER", "ADMIN", "MODERATOR"]);
export const questionStatus = pgEnum("question_status", [
  "DRAFT",
  "PENDING_REVIEW",
  "APPROVED",
  "REJECTED",
  "RETIRED",
]);
export const questionSource = pgEnum("question_source", ["ADMIN", "USER", "IMPORT"]);
export const gameMode = pgEnum("game_mode", ["CLASSIC", "MINIAPP"]);
export const gameStatus = pgEnum("game_status", ["LOBBY", "RUNNING", "FINISHED", "CANCELLED", "ABORTED"]);

export const users = pgTable("users", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  tgUserId: id("tg_user_id").notNull().unique(),
  username: text("username"),
  firstName: text("first_name").notNull().default(""),
  lastName: text("last_name"),
  languageCode: text("language_code"),
  xp: integer("xp").notNull().default(0),
  level: integer("level").notNull().default(1),
  isBanned: boolean("is_banned").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
});

export const groups = pgTable("groups", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  tgChatId: id("tg_chat_id").notNull().unique(),
  title: text("title").notNull().default(""),
  type: text("type").notNull(),
  settings: jsonb("settings")
    .notNull()
    .default(sql`'{}'::jsonb`),
  timezone: text("timezone").notNull().default("Asia/Tehran"),
  isActive: boolean("is_active").notNull().default(true),
  addedAt: ts("added_at").notNull().defaultNow(),
});

export const groupMembersSeen = pgTable(
  "group_members_seen",
  {
    groupId: id("group_id").notNull(),
    userId: id("user_id").notNull(),
    firstSeenAt: ts("first_seen_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] })],
);

export const admins = pgTable("admins", {
  userId: id("user_id").primaryKey(),
  role: adminRole("role").notNull(),
});

export const topics = pgTable("topics", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  parentId: id("parent_id"),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  path: ltree("path").notNull().unique(),
  sortOrder: integer("sort_order").notNull().default(0),
  archivedAt: ts("archived_at"),
});

export const media = pgTable("media", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  sha256: text("sha256").notNull().unique(),
  mime: text("mime").notNull(),
  bytes: integer("bytes").notNull(),
  width: integer("width"),
  height: integer("height"),
  storageKey: text("storage_key").notNull(),
  tgFileId: text("tg_file_id"),
});

export const questions = pgTable("questions", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  topicId: id("topic_id").notNull(),
  status: questionStatus("status").notNull().default("DRAFT"),
  source: questionSource("source").notNull(),
  authorUserId: id("author_user_id"),
  currentVersionId: id("current_version_id"),
  difficulty: smallint("difficulty"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export interface OptionJson {
  id: string;
  text: string;
}

export const questionVersions = pgTable("question_versions", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  questionId: id("question_id").notNull(),
  version: integer("version").notNull(),
  text: text("text").notNull(),
  textNormalized: text("text_normalized").notNull(),
  imageMediaId: id("image_media_id"),
  options: jsonb("options").$type<OptionJson[]>().notNull(),
  correctOptionId: text("correct_option_id").notNull(),
  explanation: text("explanation"),
  createdBy: id("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const questionStats = pgTable("question_stats", {
  questionId: id("question_id").primaryKey(),
  shown: integer("shown").notNull().default(0),
  correct: integer("correct").notNull().default(0),
  avgMs: integer("avg_ms").notNull().default(0),
  reportsOpen: integer("reports_open").notNull().default(0),
});

export const renderCache = pgTable("render_cache", {
  key: text("key").primaryKey(),
  tgFileId: text("tg_file_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const games = pgTable("games", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  shortId: text("short_id").notNull().unique(),
  groupId: id("group_id").notNull(),
  mode: gameMode("mode").notNull().default("CLASSIC"),
  status: gameStatus("status").notNull().default("LOBBY"),
  settings: jsonb("settings").notNull(),
  starterUserId: id("starter_user_id").notNull(),
  lobbyMessageId: id("lobby_message_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  rated: boolean("rated").notNull().default(false),
  seasonId: id("season_id"),
  endReason: text("end_reason"),
});

export const gamePlayers = pgTable(
  "game_players",
  {
    gameId: id("game_id").notNull(),
    userId: id("user_id").notNull(),
    joinedAt: ts("joined_at").notNull(),
    finalRank: integer("final_rank"),
    points: integer("points").notNull().default(0),
    correct: integer("correct").notNull().default(0),
    answered: integer("answered").notNull().default(0),
    avgMs: integer("avg_ms"),
    xpGained: integer("xp_gained").notNull().default(0),
    ratingBefore: jsonb("rating_before"),
    ratingAfter: jsonb("rating_after"),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);

export const gameQuestions = pgTable(
  "game_questions",
  {
    gameId: id("game_id").notNull(),
    qIndex: integer("q_index").notNull(),
    questionVersionId: id("question_version_id").notNull(),
    optionOrder: jsonb("option_order").$type<string[]>().notNull(),
    openedAt: ts("opened_at"),
    closedAt: ts("closed_at"),
    messageId: id("message_id"),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.qIndex] })],
);

export const answers = pgTable(
  "answers",
  {
    gameId: id("game_id").notNull(),
    qIndex: integer("q_index").notNull(),
    userId: id("user_id").notNull(),
    optionId: text("option_id").notNull(),
    receivedAt: ts("received_at").notNull(),
    latencyMs: integer("latency_ms").notNull(),
    correct: boolean("correct").notNull(),
    points: integer("points").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.qIndex, t.userId] })],
);

export const gameEvents = pgTable("game_events", {
  id: id("id").primaryKey().generatedAlwaysAsIdentity(),
  gameId: id("game_id").notNull(),
  type: text("type").notNull(),
  payload: jsonb("payload").notNull(),
  at: ts("at").notNull().defaultNow(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
});
