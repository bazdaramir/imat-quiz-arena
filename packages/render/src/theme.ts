/**
 * Card palette, matched to the Exam Abad website (https://imat-platform.vercel.app, dark theme tokens):
 * warm near-black frame, gold accents, and a cream "exam paper" for questions like the site's exam room.
 * The image carries its own background, so it reads well in both Telegram light and dark themes.
 */
export const theme = {
  // Frame (site --ea-bg / --ea-bg-2 / --ea-surface / --line)
  bg: "#0D0B07",
  bg2: "#15120A",
  surface: "#1B170E",
  line: "#342D1E",
  // Text on dark (site --ea-fg / --ink-muted / --ink-faint)
  fg: "#F5EDD8",
  fgMuted: "#C4B89C",
  fgFaint: "#968A70",
  // Gold accent (site --ea-accent / --ea-accent-strong / --ea-gold-grad)
  gold: "#E9B949",
  goldStrong: "#F2C75C",
  goldDeep: "#8A5A00",
  goldGradient: "linear-gradient(135deg, #F7D774 0%, #E9B949 45%, #B97B12 100%)",
  goldInk: "#1A1300",
  // Exam paper (site exam-room card)
  paper: "#F7F3EA",
  paperRow: "#FFFFFF",
  paperLine: "rgba(20, 32, 27, 0.10)",
  ink: "#14201B",
  inkMuted: "rgba(20, 32, 27, 0.55)",
  subject: "#0E7C5A",
  // States (site --ea-ok / --ea-bad)
  correct: "#0E7C5A",
  correctSurface: "#E3F3EA",
  wrongDim: 0.45,
  explanationSurface: "#FBF1D6",
  // Podium
  silver: "#D9D2C0",
  bronze: "#C98A5E",
  font: "Inter",
} as const;

export const CARD_WIDTH = 1080;
export const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G"] as const;
