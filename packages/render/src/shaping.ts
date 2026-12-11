import * as hb from "harfbuzzjs";
import { fontFile, woffToSfnt } from "./fonts.ts";

/**
 * Text shaping for scripts Satori cannot shape (Persian/Arabic). HarfBuzz (WASM) shapes a run with the
 * bundled Vazirmatn font and returns glyph outlines, which we place into a standalone SVG made only of
 * paths. Satori then embeds it like a formula, so no font is needed at rasterisation time and the result
 * is identical on every OS.
 */
interface HbFont {
  font: hb.Font;
  upem: number;
}

const fonts = new Map<string, HbFont>();

function load(weight: 400 | 700): HbFont {
  const key = `vazirmatn-${weight}`;
  let f = fonts.get(key);
  if (!f) {
    const ttf = woffToSfnt(fontFile("@fontsource/vazirmatn", `vazirmatn-arabic-${weight}-normal.woff`));
    const face = new hb.Face(new hb.Blob(ttf));
    f = { font: new hb.Font(face), upem: face.upem };
    fonts.set(key, f);
  }
  return f;
}

export interface ShapedRun {
  svg: string;
  /** Width in px at the requested font size. */
  width: number;
  height: number;
}

const cache = new Map<string, ShapedRun>();

/**
 * Shapes `text` (one word or a short run) at `fontSize`, in a box `lineHeight` tall whose baseline sits
 * `baselineFromBottom` px above the bottom edge — the same box model the Latin words use.
 */
export function shapeRun(
  text: string,
  fontSize: number,
  lineHeight: number,
  baselineFromBottom: number,
  color: string,
  bold = false,
): ShapedRun {
  const key = [text, fontSize, lineHeight, baselineFromBottom, color, bold].join("|");
  const hit = cache.get(key);
  if (hit) return hit;
  const { font, upem } = load(bold ? 700 : 400);
  const buf = new hb.Buffer();
  buf.addText(text);
  buf.guessSegmentProperties();
  hb.shape(font, buf);
  const infos = buf.getGlyphInfos();
  const positions = buf.getGlyphPositions();
  const scale = fontSize / upem;
  const baseline = lineHeight - baselineFromBottom;
  let x = 0;
  const paths: string[] = [];
  infos.forEach((info, i) => {
    const pos = positions[i]!;
    const d = font.glyphToPath(info.codepoint);
    if (d) {
      const tx = (x + pos.xOffset) * scale;
      const ty = baseline - pos.yOffset * scale;
      paths.push(
        `<path transform="translate(${tx.toFixed(2)} ${ty.toFixed(2)}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})" d="${d}"/>`,
      );
    }
    x += pos.xAdvance;
  });
  const width = Math.max(1, Math.ceil(x * scale));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${lineHeight}" viewBox="0 0 ${width} ${lineHeight}"><g fill="${color}">${paths.join("")}</g></svg>`;
  const run = { svg, width, height: lineHeight };
  if (cache.size > 5000) cache.clear();
  cache.set(key, run);
  return run;
}
