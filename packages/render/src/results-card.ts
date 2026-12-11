import { CARD_WIDTH, theme } from "./theme.ts";

export interface ResultsRow {
  rank: number;
  name: string;
  points: number;
  correct: number;
  total: number;
  avgMs: number | null;
}

export interface ResultsCardInput {
  title?: string;
  subtitle: string;
  rows: ResultsRow[];
  /** Max table rows shown; the rest are summarised as "+N more". */
  maxRows?: number;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Removes emoji/pictographs (no emoji font is bundled) and truncates long names. */
export function cleanName(name: string, max = 18): string {
  const stripped = name
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = [...(stripped || "Player")];
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

const fmtSec = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)}s`);
const fmtPts = (n: number) => n.toLocaleString("en-US");

/**
 * Final results card (podium + table) as a plain SVG template. Text stays as <text> so resvg does
 * proper shaping and bidi for Persian/Arabic player names.
 */
export function resultsCardSvg(input: ResultsCardInput): string {
  const W = CARD_WIDTH;
  const maxRows = input.maxRows ?? 20;
  const rows = input.rows.slice(0, maxRows);
  const extra = input.rows.length - rows.length;
  const font = `font-family="Inter, Vazirmatn, 'Noto Sans Math'"`;
  const parts: string[] = [];

  // Podium (2nd, 1st, 3rd)
  const podiumTop = 290;
  const slots = [
    { rank: 2, x: W / 2 - 300, h: 170, color: theme.silver },
    { rank: 1, x: W / 2, h: 230, color: theme.gold },
    { rank: 3, x: W / 2 + 300, h: 130, color: theme.bronze },
  ];
  const baseY = podiumTop + 330;
  for (const s of slots) {
    const p = input.rows.find((r) => r.rank === s.rank);
    const colW = 260;
    const topY = baseY - s.h;
    parts.push(
      `<rect x="${s.x - colW / 2}" y="${topY}" width="${colW}" height="${s.h}" rx="18" fill="${theme.surface}" stroke="${s.color}" stroke-width="4"/>`,
      `<text x="${s.x}" y="${topY + s.h / 2 + 30}" text-anchor="middle" font-size="84" font-weight="700" fill="${s.color}" ${font}>${s.rank}</text>`,
    );
    if (p) {
      const name = esc(cleanName(p.name, 14));
      parts.push(
        `<circle cx="${s.x}" cy="${topY - 120}" r="54" fill="${s.rank === 1 ? "url(#gold)" : s.color}"/>`,
        `<text x="${s.x}" y="${topY - 102}" text-anchor="middle" font-size="52" font-weight="700" fill="${theme.bg}" ${font}>${esc([...cleanName(p.name)][0] ?? "?")}</text>`,
        `<text x="${s.x}" y="${topY - 40}" text-anchor="middle" font-size="32" font-weight="700" fill="${theme.fg}" ${font}>${name}</text>`,
        `<text x="${s.x}" y="${topY - 8}" text-anchor="middle" font-size="26" fill="${theme.fgMuted}" ${font}>${fmtPts(p.points)} pts</text>`,
      );
    }
  }

  // Table
  let y = baseY + 80;
  parts.push(
    `<text x="72" y="${y}" font-size="24" font-weight="700" fill="${theme.fgMuted}" letter-spacing="2" ${font}>#</text>`,
    `<text x="150" y="${y}" font-size="24" font-weight="700" fill="${theme.fgMuted}" letter-spacing="2" ${font}>PLAYER</text>`,
    `<text x="700" y="${y}" text-anchor="end" font-size="24" font-weight="700" fill="${theme.fgMuted}" letter-spacing="2" ${font}>POINTS</text>`,
    `<text x="860" y="${y}" text-anchor="end" font-size="24" font-weight="700" fill="${theme.fgMuted}" letter-spacing="2" ${font}>CORRECT</text>`,
    `<text x="1008" y="${y}" text-anchor="end" font-size="24" font-weight="700" fill="${theme.fgMuted}" letter-spacing="2" ${font}>AVG</text>`,
  );
  y += 24;
  for (const r of rows) {
    const rowH = 64;
    const color =
      r.rank === 1 ? theme.gold : r.rank === 2 ? theme.silver : r.rank === 3 ? theme.bronze : theme.fg;
    parts.push(
      `<rect x="48" y="${y}" width="${W - 96}" height="${rowH - 8}" rx="16" fill="${theme.surface}" stroke="${r.rank <= 3 ? color : theme.line}" stroke-opacity="${r.rank <= 3 ? 0.45 : 1}" stroke-width="2"/>`,
      `<text x="72" y="${y + 38}" font-size="28" font-weight="700" fill="${color}" ${font}>${r.rank}</text>`,
      `<text x="150" y="${y + 38}" font-size="28" font-weight="600" fill="${theme.fg}" ${font}>${esc(cleanName(r.name, 22))}</text>`,
      `<text x="700" y="${y + 38}" text-anchor="end" font-size="28" font-weight="700" fill="${theme.fg}" ${font}>${fmtPts(r.points)}</text>`,
      `<text x="860" y="${y + 38}" text-anchor="end" font-size="28" fill="${theme.fgMuted}" ${font}>${r.correct}/${r.total}</text>`,
      `<text x="1008" y="${y + 38}" text-anchor="end" font-size="28" fill="${theme.fgMuted}" ${font}>${fmtSec(r.avgMs)}</text>`,
    );
    y += rowH;
  }
  if (extra > 0) {
    parts.push(
      `<text x="${W / 2}" y="${y + 30}" text-anchor="middle" font-size="26" fill="${theme.fgMuted}" ${font}>+${extra} more</text>`,
    );
    y += 50;
  }
  const H = y + 90;
  parts.push(
    `<text x="${W / 2}" y="${H - 40}" text-anchor="middle" font-size="24" font-weight="700" letter-spacing="3" fill="${theme.gold}" ${font}>IMAT QUIZ ARENA</text>`,
  );

  const header = [
    `<text x="${W / 2}" y="120" text-anchor="middle" font-size="68" font-weight="500" letter-spacing="-2" fill="${theme.fg}" ${font}>${esc(input.title ?? "Final Results")}</text>`,
    `<text x="${W / 2}" y="172" text-anchor="middle" font-size="30" fill="${theme.gold}" ${font}>${esc(input.subtitle)}</text>`,
  ];

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="${theme.bg}"/><stop offset="1" stop-color="${theme.bg2}"/></linearGradient><linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F7D774"/><stop offset="0.45" stop-color="#E9B949"/><stop offset="1" stop-color="#B97B12"/></linearGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>`,
    ...header,
    ...parts,
    `</svg>`,
  ].join("");
}
