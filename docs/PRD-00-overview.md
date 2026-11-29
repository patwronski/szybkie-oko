# PRD-00 — Szybkie Oko: overview

**Status:** DRAFT, waiting for confirmation · **Date:** 2026-11-24 · **Owner:** project author

## 0. Terminology (binding for all docs, UI and code)
- **Tunelowa prezentacja wzrokowa:** showing text one word at a time at one fixed point on the screen. It's the project's **only** name for this method; no other name or abbreviation is used anywhere (docs, UI, code identifiers, file names, paper).
- **Pivot (ORP):** the highlighted letter of each word, always shown at the same screen position.
- **Tempo AI (AI pacing):** per-word display times set from Claude's difficulty map, with the same total time as classic pacing.
- **Okulograf:** the Polish word used in all Polish UI and page text for the eye tracker; never "eye-tracker" or "eye-tracking" ("badanie okulograficzne"). Product names such as "Tobii Pro Eye Tracker Manager" stay as they are. *(Added 2026-11-29 at the author's request.)*
- **Phantom regression:** a leftward eye movement while reading with tunelowa prezentacja wzrokowa, where going back is impossible.

## 1. Problem
- Apps that use tunelowa prezentacja wzrokowa give each word time by a fixed rule: roughly the same time per word, plus a little for long words and punctuation.
- The rule ignores *meaning*. Rare words, negations, numbers or tricky syntax get the same time as "i" or "w", so comprehension drops exactly where the text is hardest.
- Existing tools are tuned for English. There's no open, Polish-aware trainer for tunelowa prezentacja wzrokowa.
- Nobody has checked with eye-tracking data whether a language model can predict where a reader struggles.

## 2. Vision
A Polish trainer for tunelowa prezentacja wzrokowa whose pacing is set by AI (Claude), and whose AI is **tested against real eye-tracking data** recorded with a Tobii Pro X3-120.
The research question: **"Czy AI wie, gdzie potknie się oko?"** ("Does AI know where the eye will stumble?")

## 3. Deliverables
| ID | Deliverable | Doc |
|---|---|---|
| D1 | Polish trainer for tunelowa prezentacja wzrokowa with AI pacing and an AI quiz (GitHub Pages) | [PRD-01](PRD-01-trainer.md) |
| D2 | Recording session tonight (experiment page + Tobii bridge) and the dataset | [PRD-02](PRD-02-study-recording.md) |
| D3 | Offline analysis + public study page with gaze replays | [PRD-03](PRD-03-analysis-study-page.md) |
| D4 | Gaze-adaptive mode (local only, stretch goal) | [PRD-04](PRD-04-gaze-adaptive.md) |
| D5 | Scientific paper (preprint) | [roadmap](roadmap.md) Phase 5; no PRD yet |

## 4. Value (honest, small scale)
- An open trainer for tunelowa prezentacja wzrokowa in Polish that works on any pasted text.
- An open 120 Hz gaze dataset of Polish reading with tunelowa prezentacja wzrokowa, plus the code, so others can repeat it with more people.
- A test of whether an LLM can model human reading difficulty. Either result matters for accessibility, text simplification and learning tools.
- Real data on the speed vs. comprehension trade-off, against speed-reading hype.

## 5. Why AI (it runs inside the product)
| AI feature | Why rules can't do it |
|---|---|
| Per-word difficulty map → AI pacing | Needs contextual understanding of Polish: negation flipping a sentence, ambiguity, rare inflected forms |
| Quiz generated for any text, each question tied to a sentence | Makes the trainer work on any text; lets wrong answers be mapped to gaze windows |

Model: `claude-opus-5-5`, called from the browser with the user's own API key. Demo mode uses outputs computed ahead of time.

## 6. Constraints
- **The eye tracker is available tonight only** (Tobii Pro X3-120, Windows). Anything that needs it must be ready and recorded tonight.
- GitHub Pages is static: no backend, no secrets.
- Participants: the author only (n=1). All results are framed as a pilot study.
- Development happens on a Mac; recording happens on Windows. The code is plain HTML/JS + Python with no build step.
- No git commits or pushes without the author's explicit approval.

## 7. Non-goals
- An AI coach or any personalized AI feedback after reading (dropped).
- A webcam eye-tracking alternative for visitors.
- User accounts, a backend or storing visitor data.
- Statistically conclusive results.
- A mobile-optimized UI (desktop first; mobile should not break).
- Copying any existing product's look or branding.

## 8. Timeline
| When | What |
|---|---|
| Tonight, before the device | Docs confirmed → roadmap Phase 1 (build + mock test) |
| Tonight, with the device | Roadmap Phase 2 (recording + backup) |
| Later (days) | Phase 3 analysis → Phase 4 website → Phase 5 paper |

## 9. Current implementation status
- **Roadmap Phase 1 is complete** (2026-11-24): the code matches these docs (no AI coach, new terminology, renamed files) and passed the mock tests.
- Results are in `docs/roadmap.md` under Gate B.
- **Phase 2 done** (2026-11-24): session PAT recorded.
- **Phase 3 done** (2026-11-29): analysis in `tools/analyze.py`.
- Not started: `study.html`, the public README (Phase 4).

## 10. Decisions
| # | Decision | Status |
|---|---|---|
| 1 | **AI outputs for the study texts:** written in the Claude Code session now (`source: claude-code-session`), using the same prompt rules and schema as the product. Regenerate through the API with `tools/precompute.mjs --force` before recording if credits are topped up in time. Whichever source is used, it's recorded in `data/texts.json` and stated on the study page. | ☑ decided 2026-11-24 |
| 2 | Main-block speed: 450 words/min | ☑ proposal adopted |
| 3 | Texts: 8 study passages + 1 practice passage in `data/passages.json` | ☑ proposal adopted |
| 4 | Licences: code MIT, gaze data CC BY 4.0 | ☑ decided 2026-11-29 |
| 5 | Hosting: the author's existing repo `github.com/patwronski/szybkie-oko` + GitHub Pages | ☑ decided 2026-11-29 (details of visibility and data files: see roadmap 4.7) |
