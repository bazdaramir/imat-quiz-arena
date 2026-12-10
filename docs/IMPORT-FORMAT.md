# Question import format (Q6)

Send the file to the bot **in a private chat** as an admin, with the caption `/import` (or send `/import` first, then the file). The bot replies with a report: rows, imported, invalid (with reasons), duplicates. Imported questions are `APPROVED` with source `IMPORT`.

## JSON

An array, or `{ "questions": [...] }`:

```json
[
  {
    "topic_path": "Biology > Genetics",
    "text": "Two heterozygous parents ($Aa \\times Aa$) … homozygous recessive?",
    "options": ["$\\frac{1}{4}$", "$\\frac{1}{2}$", "$\\frac{3}{4}$", "$\\frac{1}{8}$", "0"],
    "correct_index": 0,
    "explanation": "Punnett square: 1 of 4 is aa.",
    "image": "https://example.com/pedigree.png",
    "difficulty": 2
  }
]
```

## CSV

Header row, UTF-8, one question per row (quote fields that contain commas):

```
topic_path,text,option_1,option_2,option_3,option_4,option_5,option_6,option_7,correct_index,explanation,image,difficulty
```

`correct_index` is **0-based** (0 = first option); in CSV a letter `A`–`G` is accepted too. Empty option columns are ignored.

## Fields

| Field                 | Rules                                                                                                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `topic_path`          | ltree path (`biology.genetics`) or names separated by `>`, `/` or `›` (`Biology > Genetics`). Must exist (see seed tree in `apps/bot/src/db/seed-data.ts`).               |
| `text`                | 3–2000 chars. LaTeX inline `$…$` or `\(…\)`, display `$$…$$` or `\[…\]`, chemistry `\ce{…}` (mhchem) inside or outside math. `\$` for a literal dollar. Newlines allowed. |
| `options`             | 3–7 strings, each ≤ 300 chars; LaTeX allowed.                                                                                                                             |
| `correct_index`       | index into `options`.                                                                                                                                                     |
| `explanation`         | optional, shown (≤ 400 chars) on the reveal card.                                                                                                                         |
| `image` / `image_url` | optional `https://` URL or `data:image/png;base64,…` / `image/jpeg`, ≤ 2 MB.                                                                                              |
| `difficulty`          | optional 1–5.                                                                                                                                                             |

Rows are rejected on schema errors, unknown topics, LaTeX compile errors or broken images. Rows whose normalized text is very similar (trigram similarity > 0.8) to an existing question, or repeated within the file, are skipped as duplicates.

This is the format to use when exporting from the IMAT website's question bank (file-based only; there is no live connection between the projects). A ready-to-import sample is `samples/questions.sample.csv`.
