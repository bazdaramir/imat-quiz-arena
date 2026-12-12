import { h, img, type El } from "./h.ts";
import { richText, type CardImage } from "./rich-layout.ts";
import { CARD_WIDTH, OPTION_LETTERS, theme } from "./theme.ts";

export interface QuestionCardInput {
  /** 1-based question number and total, e.g. 3 / 10. */
  number: number;
  total: number;
  topic: string;
  text: string;
  /** Options already in display order. */
  options: string[];
  /** Optional image as a data URI (png/jpeg/svg) with its pixel size. */
  image?: { dataUri: string; width: number; height: number } | null;
  author?: string | null;
  /** Replaces the "Q3 / 10" counter (e.g. "Practice"). */
  label?: string;
  /** Images referenced from the content as ![alt](asset:ID). */
  assets?: Record<string, CardImage>;
  /** Reveal variant: index of the correct option in display order, plus an optional explanation. */
  reveal?: { correctIndex: number; explanation?: string | null } | null;
}

/** Outer dark frame padding and inner "exam paper" padding (Satori boxes are content-box). */
const FRAME_PAD = 36;
const PAPER_PAD = 52;
const FRAME_W = CARD_WIDTH - FRAME_PAD * 2; // 1008
const INNER = FRAME_W - PAPER_PAD * 2; // 904
const ROW_PAD_X = 22;
const ROW_BORDER = 2;
const BADGE = 58;
const ROW_INNER = INNER - ROW_PAD_X * 2 - ROW_BORDER * 2;
const OPTION_TEXT_W = ROW_INNER - BADGE - 22;
export const EXPLANATION_MAX = 400;

/**
 * Question card in the Exam Abad style: a cream exam paper (like the website's exam room) on a warm
 * near-black frame with gold accents.
 */
export function questionCardTree(q: QuestionCardInput): { el: El; mathErrors: string[] } {
  const errors: string[] = [];
  const longText = q.text.length > 280;
  const longOptions = q.options.some((o) => o.length > 90) || q.options.length > 5;
  const qFont = longText ? 34 : 40;
  const oFont = longOptions ? 30 : 33;

  const header = h(
    "div",
    { display: "flex", justifyContent: "space-between", alignItems: "center", width: INNER },
    h(
      "div",
      { display: "flex", alignItems: "center", fontSize: 28, fontWeight: 600 },
      h("div", { color: theme.ink }, "IMAT Quiz"),
      h("div", { color: theme.inkMuted, marginLeft: 10, marginRight: 10 }, "·"),
      h("div", { color: theme.subject }, q.topic),
    ),
    h(
      "div",
      {
        display: "flex",
        alignItems: "center",
        backgroundColor: theme.ink,
        color: "#FFFFFF",
        fontSize: 26,
        fontWeight: 700,
        padding: "8px 20px",
        borderRadius: 999,
        letterSpacing: 1,
      },
      q.label ?? `Q${q.number} / ${q.total}`,
    ),
  );

  const label = h(
    "div",
    {
      display: "flex",
      width: INNER,
      marginTop: 34,
      color: theme.inkMuted,
      fontSize: 21,
      fontWeight: 600,
      letterSpacing: 2,
    },
    q.label ? "QUESTION" : `QUESTION ${q.number} OF ${q.total}`,
  );

  const question = richText(q.text, {
    fontSize: qFont,
    weight: 600,
    color: theme.ink,
    maxWidth: INNER,
    assets: q.assets,
  });
  errors.push(...question.mathErrors);

  const image = q.image
    ? (() => {
        const maxH = 420;
        const scale = Math.min(1, INNER / q.image.width, maxH / q.image.height);
        return h(
          "div",
          { display: "flex", justifyContent: "center", width: INNER, marginTop: 26 },
          img(q.image.dataUri, Math.round(q.image.width * scale), Math.round(q.image.height * scale), {
            borderRadius: 16,
          }),
        );
      })()
    : null;

  const options = q.options.map((text, i) => {
    const isCorrect = q.reveal ? q.reveal.correctIndex === i : false;
    const dim = q.reveal && !isCorrect;
    const body = richText(text, { fontSize: oFont, color: theme.ink, maxWidth: OPTION_TEXT_W });
    errors.push(...body.mathErrors);
    return h(
      "div",
      {
        display: "flex",
        alignItems: "center",
        width: ROW_INNER,
        marginTop: 16,
        padding: `16px ${ROW_PAD_X}px`,
        borderRadius: 24,
        backgroundColor: isCorrect ? theme.correctSurface : theme.paperRow,
        border: `${ROW_BORDER}px solid ${isCorrect ? theme.correct : theme.paperLine}`,
        opacity: dim ? theme.wrongDim : 1,
      },
      h(
        "div",
        {
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: BADGE - 4,
          height: BADGE - 4,
          minWidth: BADGE - 4,
          borderRadius: 999,
          border: `2px solid ${isCorrect ? theme.correct : "rgba(20, 32, 27, 0.28)"}`,
          backgroundColor: isCorrect ? theme.correct : "transparent",
          color: isCorrect ? "#FFFFFF" : theme.ink,
          fontSize: 26,
          fontWeight: 700,
        },
        OPTION_LETTERS[i] ?? "?",
      ),
      h("div", { display: "flex", width: OPTION_TEXT_W, marginLeft: 22 }, body.el),
    );
  });

  let explanation: El | null = null;
  if (q.reveal?.explanation) {
    const raw = q.reveal.explanation.trim();
    const shown = raw.length > EXPLANATION_MAX ? `${raw.slice(0, EXPLANATION_MAX - 1).trimEnd()}…` : raw;
    const exW = INNER - 26 * 2 - 8;
    const ex = richText(shown, { fontSize: 28, color: theme.ink, maxWidth: exW, assets: q.assets });
    errors.push(...ex.mathErrors);
    explanation = h(
      "div",
      {
        display: "flex",
        flexDirection: "column",
        width: exW,
        marginTop: 26,
        padding: "20px 26px",
        borderRadius: 22,
        backgroundColor: theme.explanationSurface,
        borderLeft: `8px solid ${theme.gold}`,
      },
      h(
        "div",
        { color: theme.goldDeep, fontSize: 21, fontWeight: 700, letterSpacing: 2, marginBottom: 8 },
        "EXPLANATION",
      ),
      ex.el,
    );
  }

  const paper = h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      width: INNER,
      padding: PAPER_PAD,
      borderRadius: 40,
      backgroundColor: theme.paper,
      color: theme.ink,
    },
    header,
    label,
    h("div", { display: "flex", width: INNER, marginTop: 12 }, question.el),
    image,
    h("div", { display: "flex", flexDirection: "column", width: INNER, marginTop: 18 }, ...options),
    explanation,
  );

  const footer = h(
    "div",
    {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      width: FRAME_W - 16,
      marginTop: 26,
      paddingLeft: 8,
      paddingRight: 8,
      fontSize: 23,
    },
    h(
      "div",
      { display: "flex", alignItems: "center" },
      h("div", {
        width: 14,
        height: 14,
        borderRadius: 999,
        backgroundImage: theme.goldGradient,
        marginRight: 12,
      }),
      h("div", { color: theme.gold, fontWeight: 700, letterSpacing: 3 }, "IMAT QUIZ ARENA"),
    ),
    q.author ? h("div", { color: theme.fgMuted, fontWeight: 600 }, `by @${q.author}`) : h("div", {}, ""),
  );

  const el = h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      width: FRAME_W,
      padding: FRAME_PAD,
      backgroundImage: `linear-gradient(160deg, ${theme.bg2}, ${theme.bg})`,
      fontFamily: theme.font,
      color: theme.fg,
    },
    paper,
    footer,
  );
  return { el, mathErrors: errors };
}
