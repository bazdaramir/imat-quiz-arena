# Open questions for the client

Status as of **2026-12-11**. Defaults we use until answered are in brackets.

| #   | Question                                                                                                                                   | Default used now                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 1   | Which rank model: XP ladder (A), weekly leagues (B), skill rank (C) or the recommended **A + C hybrid**? Season length?                    | [A + C hybrid, monthly seasons — implemented in Stage 2]                                         |
| 2   | Bot name/@username, avatar, brand colours? Use the “Potato” mascot on cards?                                                               | [“IMAT Quiz Arena”, navy/sky-blue palette, no mascot]                                            |
| 3   | Bot UI language: English only, or Persian UI text with English questions?                                                                  | [English; all strings are in an i18n dictionary so `fa` can be added]                            |
| 4   | Which groups first (beta group)? Max expected players per game?                                                                            | [one private beta group; designed for ≤ 50]                                                      |
| 5   | Prize rules: what prizes, how often, eligibility, who reviews winners?                                                                     | [min 30 rated games/season, account ≥ 7 days, no open flags, manual approval]                    |
| 6   | Hosting: the website's foreign VPS (separate Compose project) or a dedicated small VPS? Domain for the webhook?                            | [separate Compose project with CPU/RAM limits; needs a domain/sub-domain pointing at the server] |
| 7   | Who moderates user-submitted questions, and expected volume per week?                                                                      | [bot admins via admin chat, Stage 3]                                                             |
| 8   | Default time per question (20 s) and question count (10) OK for IMAT practice? Enable the 3 s reading grace by default for players on VPN? | [20 s, 10 questions, grace 0 s]                                                                  |
| 9   | Streak bonus on or off by default?                                                                                                         | [off]                                                                                            |
| 10  | Should `/quiz` be restricted to group admins in some groups (to avoid spam)?                                                               | [anyone can start; one game per group]                                                           |
| 11  | Can we get an export of the website's question bank (CSV/JSON in the documented format) for the first import?                              | [sample bank of 25 questions in `samples/`]                                                      |
