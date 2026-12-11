import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { inflateSync } from "node:zlib";

const require = createRequire(import.meta.url);

export function fontFile(pkg: string, file: string): Buffer {
  const pkgJson = require.resolve(`${pkg}/package.json`);
  return readFileSync(pkgJson.replace(/package\.json$/, `files/${file}`));
}

export interface SatoriFont {
  name: string;
  data: Buffer;
  weight: 400 | 600 | 700;
  style: "normal" | "italic";
}

let satoriFonts: SatoriFont[] | null = null;

/** Fonts for Satori (WOFF is supported directly). Bundled via @fontsource packages — no network. */
export function getSatoriFonts(): SatoriFont[] {
  if (satoriFonts) return satoriFonts;
  const out: SatoriFont[] = [];
  for (const w of [400, 600, 700] as const) {
    for (const subset of ["latin", "latin-ext", "greek"]) {
      out.push({
        name: "Inter",
        data: fontFile("@fontsource/inter", `inter-${subset}-${w}-normal.woff`),
        weight: w,
        style: "normal",
      });
    }
  }
  for (const w of [400, 600, 700] as const) {
    out.push({
      name: "Inter",
      data: fontFile("@fontsource/inter", `inter-latin-${w}-italic.woff`),
      weight: w,
      style: "italic",
    });
  }
  out.push({
    name: "Noto Sans Math",
    data: fontFile("@fontsource/noto-sans-math", "noto-sans-math-latin-400-normal.woff"),
    weight: 400,
    style: "normal",
  });
  satoriFonts = out;
  return out;
}

let resvgFonts: string[] | null = null;

/**
 * Fonts for resvg's native text layout (used where we need real shaping/bidi, e.g. Persian names).
 * The resvg node binding loads TrueType/OpenType from file paths, so the bundled WOFF1 files are
 * unwrapped to SFNT once and written to a temp directory. Returns the font file paths.
 */
export function getResvgFontFiles(): string[] {
  if (resvgFonts) return resvgFonts;
  const files: [string, string][] = [];
  for (const w of [400, 700]) {
    for (const subset of ["latin", "latin-ext", "greek"])
      files.push(["@fontsource/inter", `inter-${subset}-${w}-normal.woff`]);
    for (const subset of ["arabic", "latin"])
      files.push(["@fontsource/vazirmatn", `vazirmatn-${subset}-${w}-normal.woff`]);
  }
  files.push(["@fontsource/noto-sans-math", "noto-sans-math-latin-400-normal.woff"]);
  const dir = join(tmpdir(), "imat-render-fonts-v1");
  mkdirSync(dir, { recursive: true });
  resvgFonts = files.map(([pkg, f]) => {
    const path = join(dir, f.replace(/\.woff$/, ".ttf"));
    writeFileSync(path, woffToSfnt(fontFile(pkg, f)));
    return path;
  });
  return resvgFonts;
}

/** Converts a WOFF 1.0 font to a plain SFNT (TTF/OTF) buffer. */
export function woffToSfnt(woff: Buffer): Buffer {
  if (woff.toString("ascii", 0, 4) !== "wOFF") throw new Error("not a WOFF file");
  const flavor = woff.readUInt32BE(4);
  const numTables = woff.readUInt16BE(12);
  const tables: { tag: number; checksum: number; data: Buffer }[] = [];
  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20;
    const tag = woff.readUInt32BE(o);
    const offset = woff.readUInt32BE(o + 4);
    const compLength = woff.readUInt32BE(o + 8);
    const origLength = woff.readUInt32BE(o + 12);
    const checksum = woff.readUInt32BE(o + 16);
    const raw = woff.subarray(offset, offset + compLength);
    tables.push({ tag, checksum, data: compLength < origLength ? inflateSync(raw) : Buffer.from(raw) });
  }
  let pow = 1;
  let log = 0;
  while (pow * 2 <= numTables) {
    pow *= 2;
    log++;
  }
  const headerSize = 12 + numTables * 16;
  let size = headerSize;
  for (const t of tables) size += (t.data.length + 3) & ~3;
  const out = Buffer.alloc(size);
  out.writeUInt32BE(flavor, 0);
  out.writeUInt16BE(numTables, 4);
  out.writeUInt16BE(pow * 16, 6);
  out.writeUInt16BE(log, 8);
  out.writeUInt16BE(numTables * 16 - pow * 16, 10);
  let offset = headerSize;
  tables.forEach((t, i) => {
    const r = 12 + i * 16;
    out.writeUInt32BE(t.tag, r);
    out.writeUInt32BE(t.checksum, r + 4);
    out.writeUInt32BE(offset, r + 8);
    out.writeUInt32BE(t.data.length, r + 12);
    t.data.copy(out, offset);
    offset += (t.data.length + 3) & ~3;
  });
  return out;
}
