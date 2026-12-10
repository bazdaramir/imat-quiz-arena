export { reduce } from "../src/index.ts";
import type { GameEffect } from "../src/index.ts";
export type GameFinishedEffect = Extract<GameEffect, { type: "GameFinished" }>;
