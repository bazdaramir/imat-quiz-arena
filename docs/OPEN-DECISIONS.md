# Open decisions

Date: 2026-12-11. Only decisions that block work or a purchase are listed first; the rest have defaults and can wait. (Supersedes the Stage 1 `OPEN_QUESTIONS.md` where they overlap.)

## Needed now (blocks purchase or the next stage)

| #   | Decision                                                                                                                                                                                                  | Why it blocks                                                                                       | Default if you have no preference                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| D1  | **Who holds the hosting/domain accounts and pays** (person or company, country, card)                                                                                                                     | EU/US providers must comply with sanctions law and their terms; the account holder must be eligible | a team member or the client resident in the EU, with an EU card                                                      |
| D2  | **Brand and domain**: keep "IMAT Quiz Arena", or brand it as part of **Exam Abad** (the cards already use the Exam Abad design)? Use the website's domain with a `quiz.` sub-domain, or buy a new `.com`? | domain purchase, bot username, card wordmark                                                        | reuse the Exam Abad brand and domain if one exists/is planned (`quiz.<domain>`); otherwise one new `.com` at Porkbun |
| D3  | **Approval to buy** the Stage 1b set: domain (~$11.81/yr) + Hetzner CX33 + IPv4 (€9.49/month excl. VAT)                                                                                                   | first real deployment and smoke test                                                                | —                                                                                                                    |
| D4  | **Who moderates submissions** (names/Telegram ids for the first Moderator and Super Admin roles) and expected weekly volume                                                                               | Stage 3 launch                                                                                      | owner = Super Admin, 1–2 moderators                                                                                  |
| D5  | **Contribution terms**: licence/ownership wording for user-submitted questions and how authors are credited                                                                                               | must be accepted before the first submission                                                        | users keep authorship credit, grant the project a non-exclusive licence to use/edit/publish                          |

## Can wait (defaults applied)

| #   | Decision                                                                       | Default                                                                      |
| --- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| D6  | Bot UI language: English only, or Persian UI too?                              | English now; Persian dictionary in Stage 3–4 (strings already externalised)  |
| D7  | Question content language                                                      | English questions; Persian allowed in explanations                           |
| D8  | Use the Exam Abad potato mascot on cards/bot? (needs the asset and permission) | not used until provided                                                      |
| D9  | Daily challenge reset time zone                                                | 00:00 Europe/Rome                                                            |
| D10 | Scoring defaults (20 s, 10 questions, reading grace 0 s, streak bonus off)     | keep                                                                         |
| D11 | Reward values (+50 XP per approved question, etc.)                             | as in COMMUNITY-CONTRIBUTIONS.md                                             |
| D12 | Companion Mini App                                                             | decide after Stage 5–7 usage data                                            |
| D13 | Prizes                                                                         | none; if added later, ANTI-CHEAT.md eligibility rules apply                  |
| D14 | `.it` domain in addition to `.com`                                             | no (eligibility + extra renewal)                                             |
| D15 | Privacy policy text and data-retention periods                                 | 180 days for game event logs, answers kept for statistics; delete on request |

## Questions answered by this research (no input needed)

- Hosting outside Iran in an EU location (Germany/Finland) — yes (INFRASTRUCTURE-REQUIREMENTS §9).
- Separate DB/Redis servers — not until scenario D.
- Cloudflare — Free plan for DNS/TLS; not required for the bot to work.
- Image storage — Cloudflare R2 (assets), Hetzner Storage Box (backups).
