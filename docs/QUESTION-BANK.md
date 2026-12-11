# Question bank — schema, content format, LaTeX and rendering

Date: 2026-12-11. **Stage 2 core is built**: content format (§3), validation (§4), card rendering incl. tables/images/RTL (§5–7), import/export (§8). Still planned: HTML preview (dashboard), PDF, per-option statistics (§9), S3 asset storage.

## 1. Organisation

- **Taxonomy**: one `topics` tree (PostgreSQL `ltree`) [Built]. Depth 1 = subject (Biology, Chemistry, Physics, Mathematics, Logical Reasoning, Reading & General Knowledge), depth 2 = topic, depth 3+ = subtopic. Filters on a node include its subtree (`path <@ node`) [Built].
- **Tags**: free, normalised slugs for cross-cutting facets (`past-paper-2023`, `calculation`, `diagram`, `trap`). Tags are not a second taxonomy.
- **Difficulty**: 1–5 set by author; a computed _observed difficulty_ from `question_stats` (correct rate, time) is shown next to it.
- **Public id**: short, stable, human-readable (`Q-7F3K2`), used in reports, exports and bot messages.

## 2. Question record

| Field                                     | Notes                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------- |
| `public_id`                               | immutable                                                                    |
| `title`                                   | optional, admin-only label                                                   |
| `topic_id`                                | leaf or inner node                                                           |
| `difficulty`, `tags[]`                    |                                                                              |
| `status`                                  | DRAFT → PUBLISHED → ARCHIVED (archive instead of delete once used in a game) |
| `source_ref`                              | free text + URLs (book, past paper, "original")                              |
| `author_user_id` / `submission_id`        | contributor credit and link to the original submission                       |
| `current_version_id`                      | latest published version                                                     |
| `created_at`, `updated_at`, `archived_at` |                                                                              |

**Version** (immutable once saved): `body_md`, `options [{id, md}]` (3–7, ids stable across versions so statistics stay comparable), `correct_option_id`, `explanation_md`, `lang`, `asset ids`, `content_hash`, `change_note`, `edited_by`, `created_at`. Games and answers reference the version id [Built], so editing never changes history.

**Statistics**: shown, correct, avg ms [Built]; per-option pick rate (distractor quality), reports, last played.

## 3. Content format ("IMAT Markdown")

A deliberately small, safe subset. Everything else is shown as literal text.

| Feature                                                               | Syntax                                                                                       |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Paragraphs, line breaks                                               | blank line / newline                                                                         |
| Bold, italic                                                          | `**bold**`, `*italic*`                                                                       |
| Lists                                                                 | `- item`, `1. item`                                                                          |
| Tables                                                                | GFM pipe tables (≤ 6 columns, ≤ 12 rows on cards)                                            |
| Inline math                                                           | `$x^2 + y^2 = r^2$` or `\(…\)`                                                               |
| Display math                                                          | `$$\int_0^1 x^2\,dx = \frac{1}{3}$$` or `\[…\]`                                              |
| Chemistry                                                             | `$\ce{2H2 + O2 -> 2H2O}$` (also bare `\ce{…}`) [Built]                                       |
| Super/subscripts, Greek, matrices, integrals, limits, sums, fractions | standard LaTeX inside math (`\begin{pmatrix}…\end{pmatrix}`, `\lim_{x\to0}`, `\sum_{i=1}^n`) |
| Images/diagrams                                                       | `![alt text](asset:Q-7F3K2-1)` — only uploaded assets; external URLs rejected                |
| Literal dollar                                                        | `\$` [Built]                                                                                 |

Not allowed: raw HTML, links on cards (shown as text), scripts, iframes, CSS, `\href`, `\url`, `\require`, `\def`/`\newcommand` with recursion (MathJax `maxMacros` / `maxBuffer` limits apply), images by URL.

Supported TeX packages: base, ams, newcommand, noundefined, mhchem, boldsymbol, cancel, color, textmacros [Built].

## 4. Validation (on save, import and submission)

1. Parse → AST; reject unsupported nodes with a clear message and position.
2. Compile every math node with MathJax; collect errors (`Undefined control sequence \fracc` at option C).
3. Limits: body ≤ 4 000 chars, option ≤ 300, explanation ≤ 4 000 (≤ 400 shown on the reveal card, full text in DM/web), ≤ 40 math nodes, ≤ 3 images, table size as above.
4. Render the card in the worker pool with a 3 s timeout; reject if it fails or exceeds 2 400 px height (suggest shortening or moving content to the explanation).
5. Duplicate check: normalized text trigram similarity (> 0.8 = probable duplicate, > 0.6 = similar) [Built for import], plus identical `content_hash`.

## 5. Rendering targets (one pipeline)

| Target                          | Output                                                                                                                   | Notes                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| Telegram question card          | PNG 1080 px wide, Exam Abad style [Built]                                                                                | cream exam paper on warm dark frame |
| Telegram reveal card            | PNG with correct option and explanation excerpt [Built]                                                                  |                                     |
| Result card                     | PNG podium + table [Built]                                                                                               | names via resvg text shaping        |
| DM text (practice explanations) | Telegram HTML with Unicode math fallback (`x²`, `H₂O`, `√`, `→`) and a link to the image when the formula is too complex | Telegram cannot render LaTeX        |
| Admin preview                   | exact PNG + HTML (MathJax SVG inline)                                                                                    | same code                           |
| Web/Mini App                    | HTML (MathJax SVG or MathJax in browser with the same TeX config)                                                        |                                     |
| PDF export (optional)           | HTML → PDF in the worker                                                                                                 | later                               |

Caching: never store only the render. Cache keys include the version `content_hash`, option permutation, variant, number/total and theme; Telegram `file_id` reuse [Built]. Questions use at most 4 precomputed option permutations.

## 6. Persian/English, RTL/LTR

- IMAT is an English exam, so **question bodies and options are English by default** (`lang = en`). Explanations may be Persian or mixed.
- Formulas are always LTR, isolated from surrounding text (Unicode isolates in HTML; separate boxes on cards).
- Cards: Satori does not shape Arabic script. Plan: (1) detect RTL runs; (2) render RTL runs through resvg's native text shaping (HarfBuzz) as SVG snippets embedded like math — the same technique already used for player names on the results card [Built]; (3) paragraph direction from the first strong character. Until this ships, Persian text is accepted only in explanations, which are delivered as Telegram text (Telegram shapes RTL natively) and in the HTML preview.
- Fonts bundled: Inter (Latin, Latin-ext, Greek), Vazirmatn (Arabic script), Noto Sans Math [Built]. No system fonts are used, so Windows and Linux render identically [Built, verified].

## 7. Layout safety

- Long equations scale down to the content width [Built]; display math centred [Built].
- Large images are scaled to ≤ 420 px height on cards [Built]; uploads > 4 000 px are downscaled on ingest.
- Tables wider than the card are rejected for cards (still allowed in explanations shown as text/HTML).
- Visual regression: golden SVG hashes per sample [Built] plus PNG perceptual-diff tests for the new features (tables, images, RTL) run on Linux in CI.

## 8. Import/export formats

CSV/JSON [Built] keep working (plain text is valid Markdown). v2 adds columns `public_id` (update existing), `title`, `tags` (`;`-separated), `source_ref`, `status`, `explanation` (Markdown), `image_1..3` (URL or data URI, ingested into assets). XLSX uses the same columns (first sheet). Export writes the same format so files round-trip. Full spec stays in `IMPORT-FORMAT.md`.

## 9. Usage statistics per question

Shown, answered, correct %, average time, pick rate per option, games used in, last played, reports, observed vs declared difficulty — visible in the dashboard and used by selection (e.g. avoid very low-quality questions, balance difficulty).
