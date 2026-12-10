/**
 * Card palette: a dark navy card reads well inside both Telegram light and dark themes
 * (the image carries its own background).
 */
export const theme = {
  bgFrom: "#0B1324",
  bgTo: "#16213B",
  surface: "#1C2A47",
  surfaceBorder: "#2C3D63",
  text: "#F5F7FB",
  muted: "#9AA8C7",
  accent: "#4CC3FF",
  accentInk: "#06223A",
  badge: "#2C3D63",
  correct: "#22C55E",
  correctSurface: "#143A2A",
  wrongDim: 0.45,
  gold: "#FFC940",
  silver: "#C9D3E6",
  bronze: "#E39A5B",
  font: "Inter",
} as const;

export const CARD_WIDTH = 1080;
export const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G"] as const;
