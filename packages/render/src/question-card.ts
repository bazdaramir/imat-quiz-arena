import { h, img, type El } from "./h.ts";
import { richText } from "./rich-layout.ts";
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
  /** Reveal variant: index of the correct option in display order, plus an optional explanation. */
  reveal?: { correctIndex: number; explanation?: string | null } | null;
}

const PAD = 56;
const INNER = CARD_WIDTH - PAD * 2;
export const EXPLANATION_MAX = 400;

export function questionCardTree(q: QuestionCardInput): { el: El; mathErrors: string[] } {
  const errors: string[] = [];
  const longText = q.text.length > 280;
  const longOptions = q.options.some((o) => o.length > 90) || q.options.length > 5;
  const qFont = longText ? 36 : 44;
  const oFont = longOptions ? 32 : 36;

  const header = h(
    "div",
    { display: "flex", justifyContent: "space-between", alignItems: "center", width: INNER },
    h(
      "div",
      { display: "flex", alignItems: "center" },
      h(
        "div",
        {
          backgroundColor: theme.accent,
          color: theme.accentInk,
          fontSize: 26,
          fontWeight: 700,
          padding: "8px 22px",
          borderRadius: 999,
          letterSpacing: 1,
        },
        q.topic.toUpperCase(),
      ),
    ),
    h(
      "div",
      { display: "flex", alignItems: "baseline", color: theme.muted, fontSize: 28, fontWeight: 600 },
      h("div", { color: theme.text, fontSize: 40, fontWeight: 700 }, `Q${q.number}`),
      h("div", { marginLeft: 6 }, `/${q.total}`),
    ),
  );

  const question = richText(q.text, { fontSize: qFont, weight: 600, maxWidth: INNER });
  errors.push(...question.mathErrors);

  const image = q.image
    ? (() => {
        const maxH = 420;
        const scale = Math.min(1, INNER / q.image.width, maxH / q.image.height);
        return h(
          "div",
          { display: "flex", justifyContent: "center", width: INNER, marginTop: 28 },
          img(q.image.dataUri, Math.round(q.image.width * scale), Math.round(q.image.height * scale), {
            borderRadius: 16,
          }),
        );
      })()
    : null;

  const options = q.options.map((text, i) => {
    const isCorrect = q.reveal ? q.reveal.correctIndex === i : false;
    const dim = q.reveal && !isCorrect;
    const body = richText(text, { fontSize: oFont, maxWidth: INNER - 150 });
    errors.push(...body.mathErrors);
    return h(
      "div",
      {
        display: "flex",
        alignItems: "center",
        width: INNER - 54,
        marginTop: 18,
        padding: "18px 24px",
        borderRadius: 22,
        backgroundColor: isCorrect ? theme.correctSurface : theme.surface,
        border: `3px solid ${isCorrect ? theme.correct : theme.surfaceBorder}`,
        opacity: dim ? theme.wrongDim : 1,
      },
      h(
        "div",
        {
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 64,
          height: 64,
          minWidth: 64,
          borderRadius: 16,
          backgroundColor: isCorrect ? theme.correct : theme.badge,
          color: isCorrect ? "#052E16" : theme.text,
          fontSize: 34,
          fontWeight: 700,
        },
        OPTION_LETTERS[i] ?? "?",
      ),
      h("div", { display: "flex", width: INNER - 150, marginLeft: 24 }, body.el),
    );
  });

  let explanation: El | null = null;
  if (q.reveal?.explanation) {
    const raw = q.reveal.explanation.trim();
    const shown = raw.length > EXPLANATION_MAX ? `${raw.slice(0, EXPLANATION_MAX - 1).trimEnd()}…` : raw;
    const ex = richText(shown, { fontSize: 30, color: theme.text, maxWidth: INNER - 64 });
    errors.push(...ex.mathErrors);
    explanation = h(
      "div",
      {
        display: "flex",
        flexDirection: "column",
        width: INNER - 64,
        marginTop: 28,
        padding: "22px 28px",
        borderRadius: 22,
        backgroundColor: "#122036",
        borderLeft: `8px solid ${theme.correct}`,
      },
      h(
        "div",
        { color: theme.correct, fontSize: 24, fontWeight: 700, letterSpacing: 1, marginBottom: 8 },
        "EXPLANATION",
      ),
      ex.el,
    );
  }

  const footer = h(
    "div",
    {
      display: "flex",
      justifyContent: "space-between",
      alignItems: "center",
      width: INNER,
      marginTop: 36,
      color: theme.muted,
      fontSize: 24,
    },
    h("div", { fontWeight: 700, letterSpacing: 2 }, "IMAT QUIZ ARENA"),
    q.author ? h("div", { fontWeight: 600 }, `by @${q.author}`) : h("div", {}, ""),
  );

  const el = h(
    "div",
    {
      display: "flex",
      flexDirection: "column",
      width: INNER,
      padding: PAD,
      backgroundImage: `linear-gradient(160deg, ${theme.bgFrom}, ${theme.bgTo})`,
      fontFamily: theme.font,
      color: theme.text,
    },
    header,
    h("div", { display: "flex", width: INNER, marginTop: 40 }, question.el),
    image,
    h("div", { display: "flex", flexDirection: "column", width: INNER, marginTop: 22 }, ...options),
    explanation,
    footer,
  );
  return { el, mathErrors: errors };
}
