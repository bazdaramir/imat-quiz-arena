# Question import / export format (v2)

Updated 2026-12-11 (Stage 2). Stage 1 files are still accepted unchanged.

## Workflow in the bot (admins, private chat)

1. Send the file with the caption `/import` (or send `/import` first, then the file). CSV, JSON and XLSX are accepted.
2. The bot validates every row, stores any images, checks duplicates and replies with an **Import preview**: new questions, updates, rows with errors (row + field + reason), warnings and duplicates. **Nothing is saved yet.**
3. Press **✅ Import N** to write the valid rows (once only), or **✖️ Discard**. The commit is recorded in the audit log.
4. `/export [csv|json|xlsx] [topic]` sends the bank (or a topic subtree) in the same format. Exported files can be edited and re-imported: rows with a `public_id` **update** that question (a new version is created only if the content changed).

## Columns (CSV/XLSX) / fields (JSON)

| Column                                    | JSON field                  | Rules                                                                                                            |
| ----------------------------------------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `public_id`                               | `public_id`                 | optional; `Q-XXXXXX` of an existing question → update. Empty → create.                                           |
| `topic_path`                              | `topic_path`                | required; ltree path (`biology.genetics`) or names separated by `>`, `/` or `›`.                                 |
| `title`                                   | `title`                     | optional admin label (≤ 200 chars).                                                                              |
| `text`                                    | `text`                      | required, 3–4 000 chars, Markdown + LaTeX (see below).                                                           |
| `option_1` … `option_7`                   | `options` (array)           | 3–7 options, each ≤ 300 chars, inline Markdown/LaTeX, all different (case-sensitive: `A` and `a` are different). |
| `correct_index` (or `correct`)            | `correct_index`             | 0-based index; CSV/XLSX also accept a letter `A`–`G`.                                                            |
| `explanation`                             | `explanation`               | optional, ≤ 4 000 chars, Markdown + LaTeX. ≤ 400 chars are shown on the reveal card.                             |
| `difficulty`                              | `difficulty`                | optional 1–5.                                                                                                    |
| `tags`                                    | `tags` (array)              | optional; CSV/XLSX `;`-separated; `a-z`, `0-9`, `-`, ≤ 48 chars, ≤ 20 tags.                                      |
| `source_ref`                              | `source_ref`                | optional (book, past paper, URL…), ≤ 500 chars.                                                                  |
| `status`                                  | `status`                    | optional `DRAFT`, `PUBLISHED` (default) or `ARCHIVED`. Only PUBLISHED questions are played.                      |
| `image`, `image_url`, `image_1`…`image_3` | `image` or `images` (array) | optional, ≤ 3; `https://` URL or `data:image/png                                                                 | jpeg;base64,…`; PNG/JPEG only, ≤ 2 MB, ≤ 6000 px. Stored as assets and referenced at the end of the text as `![](asset:A-XXXXXX)` unless the text already references it. |

## Content format

Safe Markdown subset + LaTeX (full spec: `QUESTION-BANK.md` §3):

- `**bold**`, `*italic*`, lists (`1.` / `*`), GFM tables, line breaks.
- Inline math `$x^2$` or `\(x^2\)`; display math `$$…$$` or `\[…\]`; chemistry `$\ce{2H2 + O2 -> 2H2O}$` or bare `\ce{…}`; literal dollar `\$`.
- Images only as uploaded assets on their own line: `![diagram](asset:A-XXXXXX)`.
- Persian/Arabic text is allowed and is shaped and laid out right-to-left on cards.
- Not allowed: raw HTML, external image URLs inside the text, `\href`, `\url`, `\def`, `\newcommand` and similar.

Every formula is compiled during validation; rows with TeX errors are rejected with the formula and the error.

## Duplicates

The normalized plain text of each row is compared with existing PUBLISHED/DRAFT questions (trigram similarity > 0.8) and with earlier rows of the same file. Duplicates are listed in the preview and skipped. Updating a question by `public_id` does not count it as its own duplicate.

## Examples

JSON:

```json
{
  "questions": [
    {
      "topic_path": "Biology > Genetics",
      "title": "Punnett basics",
      "text": "Two heterozygous parents ($Aa \\times Aa$) have a child. Probability of $aa$?",
      "options": ["$\\frac{1}{4}$", "$\\frac{1}{2}$", "$\\frac{3}{4}$", "$\\frac{1}{8}$", "0"],
      "correct_index": 0,
      "explanation": "Punnett square: **1 of 4** is aa.",
      "difficulty": 2,
      "tags": ["genetics", "past-paper"],
      "source_ref": "IMAT 2019 Q12",
      "images": ["https://example.com/pedigree.png"]
    }
  ]
}
```

CSV header (quote fields that contain commas):

```
public_id,topic_path,title,text,option_1,option_2,option_3,option_4,option_5,option_6,option_7,correct_index,explanation,difficulty,tags,source_ref,status
```

A ready-to-import sample is `samples/questions.sample.csv`. Exported CSV files start with a UTF-8 BOM (for Excel) and cells that start with `=`, `+`, `-` (non-numeric) or `@` are prefixed with `'` to prevent spreadsheet formula injection.
