import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MemoryAssetStore } from "../src/assets/store.ts";
import { exportQuestions } from "../src/import/exporter.ts";
import {
  commitImport,
  importQuestionsFile,
  parseImportFile,
  previewImport,
  resolveTopicPath,
  sniffImage,
} from "../src/import/importer.ts";
import { isBlockedAddress, safeFetch, UnsafeUrlError } from "../src/import/safe-fetch.ts";
import { MemoryRepo } from "../src/repo/memory.ts";
import { signCallback, verifyCallback } from "../src/telegram/callback.ts";

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000020000000308060000009b7b2a6c0000000d4944415478da6360000002000105fbe0ff0000000049454e44ae426082",
  "hex",
);
const opts = (store = new MemoryAssetStore()) => ({ store, createdByTg: "1" });

const csv = [
  "topic_path,text,option_1,option_2,option_3,option_4,option_5,correct_index,explanation,difficulty,tags,title,source_ref",
  'Biology > Genetics,"What is the probability of $aa$ from $Aa \\times Aa$?",1/4,1/2,3/4,0,1,0,Punnett square,2,genetics;past-paper,Punnett,IMAT 2019',
  "chemistry,Which gas is \\ce{CO2}?,carbon dioxide,water,oxygen,,,A,,,,,",
  "chemistry,Too few options?,a,b,,,,0,,,,,",
  "astrology,Unknown topic?,a,b,c,,,0,,,,,",
  "physics,Bad latex $\\frac{1}{$?,a,b,c,,,0,,,,,",
  'Biology > Genetics,"What is the probability of $aa$ from $Aa \\times Aa$?",1/4,1/2,3/4,0,1,0,dup,2,,,',
  "physics,<b>html</b> is not allowed,a,b,c,,,0,,,,,",
  "physics,Same option twice?,a,a,c,,,0,,,,,",
].join("\n");

describe("import v2: parse + validate", () => {
  it("parses CSV columns incl. tags, title, source and letter answers", async () => {
    const { format, rows } = await parseImportFile(Buffer.from(csv), "q.csv");
    expect(format).toBe("csv");
    expect(rows).toHaveLength(8);
    expect(rows[0]).toMatchObject({
      tags: ["genetics", "past-paper"],
      title: "Punnett",
      source_ref: "IMAT 2019",
      difficulty: 2,
    });
    expect((rows[1] as { correct_index: number }).correct_index).toBe(0);
  });

  it("reports every problem with its row and field, and skips duplicates", async () => {
    const repo = new MemoryRepo();
    const { report, items } = await importQuestionsFile(repo, Buffer.from(csv), "q.csv", opts()).then(
      (r) => ({ report: r.report, items: r.results }),
    );
    expect(report.total).toBe(8);
    expect(items).toHaveLength(2);
    expect(report.duplicates).toEqual([{ row: 6, matches: ["row 1"] }]);
    const byRow = (n: number) =>
      report.invalid.filter((x) => x.row === n).map((x) => `${x.field}: ${x.error}`);
    expect(byRow(3)[0]).toContain("at least 3 options");
    expect(byRow(4)[0]).toContain("unknown topic");
    expect(byRow(5).join()).toContain("LaTeX");
    expect(byRow(7).join()).toContain("HTML");
    expect(byRow(8).join()).toContain("different");
    const q = repo.questions.find((x) => x.title === "Punnett")!;
    expect(q.tags).toEqual(["genetics", "past-paper"]);
    expect(q.sourceRef).toBe("IMAT 2019");
    expect(q.status).toBe("PUBLISHED");
  });

  it("previews without writing, then commits exactly once", async () => {
    const repo = new MemoryRepo();
    const before = repo.questions.length;
    const { importId, report } = await previewImport(repo, Buffer.from(csv), "q.csv", opts());
    expect(report.valid).toBe(2);
    expect(repo.questions.length).toBe(before);
    const results = await commitImport(repo, importId, "1");
    expect(results.filter((r) => r.created)).toHaveLength(2);
    expect(repo.questions.length).toBe(before + 2);
    await expect(commitImport(repo, importId, "1")).rejects.toThrow("already committed");
    expect(repo.audit.some((a) => a.action === "import.commit")).toBe(true);
  });

  it("imports images as assets referenced from the text (data URI and URL via the safe fetcher)", async () => {
    const store = new MemoryAssetStore();
    const repo = new MemoryRepo();
    const json = JSON.stringify([
      {
        topic_path: "physics.mechanics",
        text: "Unit of force?",
        options: ["N", "J", "W"],
        correct_index: 0,
        image: `data:image/png;base64,${PNG.toString("base64")}`,
      },
      {
        topic_path: "physics",
        text: "From URL?",
        options: ["a", "b", "c"],
        correct_index: 1,
        images: ["https://img.example/x.png"],
      },
      {
        topic_path: "physics",
        text: "Not an image?",
        options: ["a", "b", "c"],
        correct_index: 0,
        images: ["https://img.example/fake.png"],
      },
    ]);
    const fetched: string[] = [];
    const r = await importQuestionsFile(repo, Buffer.from(json), "q.json", {
      ...opts(store),
      fetchImage: async (url) => {
        fetched.push(url);
        return { bytes: url.includes("fake") ? Buffer.from("GIF89a") : PNG, contentType: "image/png" };
      },
    });
    expect(r.imported).toBe(2);
    expect(r.report.invalid[0]!.error).toContain("PNG and JPEG");
    expect(fetched).toEqual(["https://img.example/x.png", "https://img.example/fake.png"]);
    expect(repo.assets).toHaveLength(1); // same bytes → one asset (deduplicated by hash)
    const ref = repo.assets[0]!.ref;
    expect(repo.questions[0]!.text).toContain(`![](asset:${ref})`);
    expect(store.data.size).toBe(1);
    repo.assetBytes = store.data;
    const contents = await repo.getQuestionContents([repo.questions[0]!.versionId]);
    expect(contents.get(repo.questions[0]!.versionId)!.assets[ref]).toMatchObject({ width: 2, height: 3 });
  });

  it("rejects unknown asset references and unknown public ids", async () => {
    const repo = new MemoryRepo();
    const json = JSON.stringify([
      {
        topic_path: "physics",
        text: "See:\n\n![d](asset:A-NOPE00)",
        options: ["a", "b", "c"],
        correct_index: 0,
      },
      {
        public_id: "Q-ZZZZZZ",
        topic_path: "physics",
        text: "Update?",
        options: ["a", "b", "c"],
        correct_index: 0,
      },
    ]);
    const { report } = await importQuestionsFile(repo, Buffer.from(json), "q.json", opts());
    expect(report.invalid.map((x) => x.error)).toEqual([
      "unknown image asset:A-NOPE00",
      "Q-ZZZZZZ does not exist",
    ]);
  });

  it("updates existing questions by public_id with a new version only when content changed", async () => {
    const repo = new MemoryRepo();
    await importQuestionsFile(repo, Buffer.from(csv), "q.csv", opts());
    const q = repo.questions.find((x) => x.title === "Punnett")!;
    const firstVersion = q.versionId;
    const same = JSON.stringify([
      {
        public_id: q.publicId,
        topic_path: "biology.genetics",
        title: "Renamed",
        text: q.text,
        options: q.options.map((o) => o.text),
        correct_index: 0,
        explanation: q.explanation,
      },
    ]);
    const r1 = await importQuestionsFile(repo, Buffer.from(same), "u.json", opts());
    expect(r1.results[0]).toMatchObject({ created: false, unchanged: true });
    expect(q.versionId).toBe(firstVersion);
    expect(q.title).toBe("Renamed");
    const changed = same.replace("Punnett square", "A Punnett square shows 1 of 4 is aa");
    const r2 = await importQuestionsFile(repo, Buffer.from(changed), "u.json", opts());
    expect(r2.results[0]).toMatchObject({ created: false, unchanged: false });
    expect(q.versionId).not.toBe(firstVersion);
    expect(q.versions).toHaveLength(2);
  });

  it("round-trips through CSV, JSON and XLSX export", async () => {
    const repo = new MemoryRepo();
    await importQuestionsFile(repo, Buffer.from(csv), "q.csv", opts());
    for (const format of ["csv", "json", "xlsx"] as const) {
      const out = await exportQuestions(repo, format);
      expect(out.count).toBe(2);
      const { rows } = await parseImportFile(out.data, out.fileName);
      expect(rows).toHaveLength(2);
      const again = await importQuestionsFile(repo, out.data, out.fileName, opts());
      // Every row is an update of an existing question with identical content.
      expect(again.report.invalid).toEqual([]);
      expect(again.results.every((r) => !r.created && r.unchanged)).toBe(true);
    }
  });

  it("CSV export neutralises spreadsheet formulas", async () => {
    const repo = new MemoryRepo();
    repo.addQuestion({ text: "=HYPERLINK(1)", options: ["@a", "+b", "-1"] });
    const out = await exportQuestions(repo, "csv");
    const text = out.data.toString("utf8");
    expect(text).toContain(`"'=HYPERLINK(1)"`);
    expect(text).toContain(`"'@a"`);
    expect(text).toContain(`"-1"`);
  });

  it("resolves topic paths and sniffs images", () => {
    const repo = new MemoryRepo();
    expect(resolveTopicPath("biology.genetics", repo.topics)!.name).toBe("Genetics");
    expect(resolveTopicPath("Biology / Genetics / Mendelian Inheritance", repo.topics)!.slug).toBe(
      "mendelian",
    );
    expect(resolveTopicPath("Biology > Nope", repo.topics)).toBeUndefined();
    expect(sniffImage(PNG)).toEqual({ mime: "image/png", width: 2, height: 3 });
    expect(sniffImage(Buffer.from("<svg/>"))).toBeNull();
  });

  it("samples/questions.sample.csv imports cleanly", async () => {
    const file = readFileSync(new URL("../../../samples/questions.sample.csv", import.meta.url));
    const r = await importQuestionsFile(new MemoryRepo(), file, "questions.sample.csv", opts());
    expect(r.report.invalid).toEqual([]);
    expect(r.report.duplicates).toEqual([]);
    expect(r.imported).toBe(25);
  });

  it("rejects malformed files", async () => {
    await expect(parseImportFile(Buffer.from('{"x":1}'), "q.json")).rejects.toThrow();
  });
});

describe("SSRF guard", () => {
  it("blocks private, loopback, link-local, CGNAT and mapped addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "224.0.0.1",
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
    for (const ip of ["1.1.1.1", "8.8.8.8", "2606:4700::1111"]) expect(isBlockedAddress(ip), ip).toBe(false);
    expect(isBlockedAddress("not-an-ip")).toBe(true);
  });

  it("refuses non-https, ports, credentials and literal private IPs before connecting", async () => {
    await expect(safeFetch("http://example.com/x.png")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(safeFetch("https://example.com:8443/x.png")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(safeFetch("https://u:p@example.com/x.png")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(safeFetch("https://127.0.0.1/x.png")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(safeFetch("https://[::1]/x.png")).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(safeFetch("https://localhost/x.png")).rejects.toThrow(/blocked/);
  });
});

describe("import buttons", () => {
  it("signs and verifies import commit/discard callbacks", () => {
    const raw = signCallback("secret-secret-secret", { kind: "m", shortId: "42" });
    expect(verifyCallback("secret-secret-secret", raw)).toEqual({ kind: "m", shortId: "42" });
    expect(
      verifyCallback(
        "secret-secret-secret",
        signCallback("secret-secret-secret", { kind: "x", shortId: "7" }),
      ),
    ).toEqual({ kind: "x", shortId: "7" });
    const bad = signCallback("secret-secret-secret", { kind: "r", shortId: "ABCDEFGH" }).replace(/^r:/, "m:");
    expect(verifyCallback("secret-secret-secret", bad)).toBeNull();
  });
});
