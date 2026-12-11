/** Arabic-script and Hebrew ranges (Persian uses Arabic script). */
const RTL_RE = /[֐-ࣿיִ-﷿ﹰ-\uFEFF]/;
const STRONG_RE = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]|[֐-ࣿיִ-﷿ﹰ-\uFEFF]/;

export function hasRtl(text: string): boolean {
  return RTL_RE.test(text);
}

/** Direction of the first strong character (Unicode bidi P2/P3 simplified); `ltr` when none. */
export function firstStrongDirection(text: string): "ltr" | "rtl" {
  const m = STRONG_RE.exec(text);
  return m && RTL_RE.test(m[0]) ? "rtl" : "ltr";
}
