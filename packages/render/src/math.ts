import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/* eslint-disable @typescript-eslint/no-explicit-any */
interface MathJaxDoc {
  convert(src: string, opts: Record<string, unknown>): unknown;
}
let doc: MathJaxDoc | null = null;
let adaptor: any = null;

function init(): MathJaxDoc {
  if (doc) return doc;
  const { mathjax } = require("mathjax-full/js/mathjax.js");
  const { TeX } = require("mathjax-full/js/input/tex.js");
  const { SVG } = require("mathjax-full/js/output/svg.js");
  const { liteAdaptor } = require("mathjax-full/js/adaptors/liteAdaptor.js");
  const { RegisterHTMLHandler } = require("mathjax-full/js/handlers/html.js");
  require("mathjax-full/js/input/tex/base/BaseConfiguration.js");
  require("mathjax-full/js/input/tex/ams/AmsConfiguration.js");
  require("mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js");
  require("mathjax-full/js/input/tex/noundefined/NoUndefinedConfiguration.js");
  require("mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js");
  require("mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js");
  require("mathjax-full/js/input/tex/cancel/CancelConfiguration.js");
  require("mathjax-full/js/input/tex/color/ColorConfiguration.js");
  require("mathjax-full/js/input/tex/textmacros/TextMacrosConfiguration.js");
  require("mathjax-full/js/util/entities/all.js");
  adaptor = liteAdaptor();
  RegisterHTMLHandler(adaptor);
  const tex = new TeX({
    packages: [
      "base",
      "ams",
      "newcommand",
      "noundefined",
      "mhchem",
      "boldsymbol",
      "cancel",
      "color",
      "textmacros",
    ],
  });
  const svg = new SVG({ fontCache: "local" });
  doc = mathjax.document("", { InputJax: tex, OutputJax: svg }) as MathJaxDoc;
  return doc;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface MathSvg {
  svg: string;
  /** Size in ex units as reported by MathJax. */
  widthEx: number;
  heightEx: number;
  /** Vertical-align in ex (negative = depth below the baseline). */
  valignEx: number;
  error: string | null;
}

const cache = new Map<string, MathSvg>();

/** Renders TeX (with mhchem) to a standalone SVG string. Pure CPU, no browser. */
export function texToSvg(tex: string, display: boolean, color: string): MathSvg {
  const key = `${display ? "D" : "I"}|${color}|${tex}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const d = init();
  const node = d.convert(tex, { display, em: 16, ex: 8, containerWidth: 1280 });
  let svg: string = adaptor.innerHTML(node);
  const num = (re: RegExp) => {
    const m = re.exec(svg);
    return m ? Number.parseFloat(m[1]!) : 0;
  };
  const widthEx = num(/width="([\d.]+)ex"/);
  const heightEx = num(/height="([\d.]+)ex"/);
  const valignEx = num(/vertical-align:\s*(-?[\d.]+)ex/);
  const errMatch = /data-mjx-error="([^"]*)"/.exec(svg) ?? /<title>([^<]*)<\/title>/.exec(svg);
  // merror = syntax error; noundefined renders unknown macros in red.
  const hasError =
    svg.includes("data-mjx-error") || svg.includes('data-mml-node="merror"') || svg.includes('fill="red"');
  svg = svg.replace(/currentColor/g, color).replace(/style="[^"]*"/, "");
  const result: MathSvg = {
    svg,
    widthEx,
    heightEx,
    valignEx,
    error: hasError ? (errMatch?.[1] ?? "undefined control sequence or TeX error") : null,
  };
  if (cache.size > 5000) cache.clear();
  cache.set(key, result);
  return result;
}

export function svgToDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
