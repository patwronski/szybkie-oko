# Roadmap: Szybkie Oko (Tunelowa prezentacja wzrokowa)

Steps are done **in order**. Each step ends with a check. The next step starts only when the check passes.
Status: ☐ to do · ◐ code drafted, not tested · ☑ done · ⛔ waiting for a decision
Terminology: PRD-00 §0. The method is called only "tunelowa prezentacja wzrokowa".

---

## Phase 0: Confirm the plan (now, ~10 min)
| # | Step | Output | Check | Status |
|---|---|---|---|---|
| 0.1 | Review PRD-00…04 + this roadmap | Your comments | You confirm the docs | ☑ |
| 0.2 | Answer the open decisions (PRD-00 §10): API credits, speed, texts, licences, hosting | Decisions written into PRD-00 | 1–3 decided; 4–5 deferred to Phase 4 | ☑ |

**Gate A: the docs are confirmed → start Phase 1.**

---

## Phase 1: Prepare before the eye tracker (tonight, ~90 min, on the Mac)
Goal: everything needed for recording works with the **mock** tracker.

| # | Step | Builds | PRD | Check | Status |
|---|---|---|---|---|---|
| 1.0 | Align drafted code with the docs | Remove the AI coach; rename the method in UI text and comments; `src/rsvp.js` → `src/prezentacja.js`; event `rsvp_end` → `display_end`; folder → `szybkie-oko` | 00 §0, §9 · 01 §6 · 04 §4 | Searching the code finds no old name and no coach | ☑ |
| 1.1 | Display engine | `src/prezentacja.js`: tokenizer, pivot, classic and AI pacing, player | 01 T3, R1–R6 | Node test: every passage tokenizes; average speed within ±2% in both modes | ☑ |
| 1.2 | AI module | `src/ai-core.js`: difficulty map, quiz, JSON schemas, validation | 01 A1–A5 | One real API call returns valid JSON (or the fallback path is used, per decision 1) | ☑ |
| 1.3 | Study texts + AI outputs | `data/passages.json` → `data/texts.json` (via `tools/precompute.mjs`, or written in-session) | 02 §5 | 9 texts; every score array matches its word count; 4 valid questions each; `source` recorded | ☑ |
| 1.4 | Tobii bridge | `tools/gaze_server.py` (+ `--mock`) | 02 G1–G7 | `--mock` streams about 120 samples/s and writes JSONL | ☑ |
| 1.5 | Browser gaze client | `src/gaze-client.js`: connection, event sending, online detector | 02 G3–G4, 04 | The page connects to the mock and shows the gaze dot following the mouse | ☑ |
| 1.6 | Experiment page | `experiment.html` + `src/experiment.js` | 02 E1–E9 | A full mock session runs from start to end | ☑ |
| 1.7 | Fixes from the PRDs | Refuse to start when not fullscreen; end-screen session summary | 02 §9 | Behaviour visible in the mock run | ☑ |
| 1.8 | **End-to-end mock test** | Mock recording in `recordings/` | 02 acceptance 1–2 | JSONL contains every event type; `w` events and gaze share one clock | ☑ |
| 1.9 | Windows package | `README-windows.md` (setup steps), zip or repo for the Windows PC | 02 §2 | You can follow the steps without asking | ☑ |

**Gate B: the mock end-to-end test passes → plug in the tracker.** ☑ passed 2026-11-24

Phase 1 results (mock):
- `tools/test_engine.mjs`: all checks pass; speed within ±2%; AI mode gives words scored ≥ 6 about ×1.6 more time.
- `tools/e2e_experiment.mjs`: full session in headless Chrome; every event type present; 120.0 Hz; `w` events within a median of 1.6 ms (max 4.4 ms) of the nearest gaze sample; no console errors.
- 1.2 was checked through the fallback path only: the AI outputs come from `claude-code-session` (decision 1). No live API call has been tested yet (no credits).
- 1.4 was checked with `--mock` only; the real Tobii path (`tobii_research`) is first exercised in step 2.2.
- `tools/e2e_trainer.mjs`: trainer smoke test passes (both modes, quiz, measured speed, heatmap, `?gaze=1`).
- PRD-04 AD4 changed: the old phantom-regression rule fired on noise.

---

## Phase 2: Recording with the Tobii X3-120 (tonight, ~60–75 min, on Windows)
| # | Step | Check | Status |
|---|---|---|---|
| 2.1 | Install Python 3.10 + `tobii-research websockets`, then calibrate in Eye Tracker Manager | — | ☑ |
| 2.2 | `python tools/gaze_server.py` shows the tracker | About 120 samples/s, more than 90% valid | ☑ |
| 2.3 | Open `experiment.html`, turn on the gaze dot, check that it lands where you look | The dot is on target at the corners and the centre | ☑ |
| 2.4 | 1-minute test session, then inspect the JSONL file | It has both gaze and `w` lines | ☑ |
| 2.5 | **Full session** (validation → practice → 8 passages → validation) | `session_end completed:true` | ☑ |
| 2.6 | *(optional)* Adaptive demo `index.html?gaze=1` + screen recording | Video saved | ☑ |
| 2.7 | **Back up** the JSONL + browser backup to 2 places | Files on the Mac + in the cloud | ☑ |

Fallback if time is short: in 2.5 run at least 3 + 3 passages, and skip 2.6.

**Gate C: the data is backed up → the device can be returned.**

Phase 2 notes (2026-11-24):
- Full session P01 completed (8/8 texts). End-screen comprehension: classic 44%, AI 63%. That's 16 questions per condition, n=1, so it's a hint, not a result.
- On the recording PC, `ws://localhost:8765` didn't connect and `ws://127.0.0.1:8765` did. The default is now `127.0.0.1` everywhere (PRD-02 G3, PRD-04 AD1).
- Data is on the Mac, packed in `data/szybkie-oko-data.zip` (originally the folder `data/szybkie-oko-data/`):
  - main session `20261124_225132_PAT.jsonl` (participant code PAT): 8.0 min, 120.0 Hz, 92.8% valid samples, longest gap 12 ms, all 1082 word events, `session_end completed:true`, 18 validation points
  - trainer/adaptive session `…_trener_wykrywanie_mrugania.jsonl`
  - browser backup
  - 3 demo videos (blink, look-away, regression)
- Comprehension in the raw data: AI 10/16, classic 7/16.
- 2.7: second copy confirmed. **Gate C passed.**

---

## Phase 3: Analysis (after tonight, ~1 day)
| # | Step | Builds | PRD | Check | Status |
|---|---|---|---|---|---|
| 3.1 | Parser + data quality | `tools/analyze.py`: trials, validation accuracy, % valid | 03 N1–N2, N2a | Runs on the mock and the real recording | ☑ |
| 3.2 | Eye events | Blinks, I-VT saccades, phantom regressions | 03 N3–N4, N4a | Counts look plausible on the real recording | ☑ |
| 3.3 | Per-word trouble index | Window per word, z-score metrics | 03 N5, N5a | One row for every displayed word | ☑ (1032 rows, 1028 with an index) |
| 3.4 | Research questions | Q1 correlation (classic texts primary), Q2 comprehension by condition, Q3 descriptive (phantom regressions, blink suppression) + trouble in correct vs. wrong sentences | 03 N6–N8, N4a, N6a–N8a | `data/results.json` | ☑ |
| 3.4b | Timing check (exploratory) | Q1 with the window shifted 0/75/150/250/400 ms + spillover from words i−1, i−2 | 03 N6b | `results.json` → `timing_check` | ☑ (all 14 tests null) |
| 3.5 | Export for the page | `data/sessions/<pid>.json` (60 Hz, relative to the pivot) | 03 N9 | File under ~5 MB | ☑ (`PAT.json` 0.25 MB, sync check OK) |

---

Phase 3 summary (2026-11-29): `tools/analyze.py` writes `data/results.json` and `data/sessions/PAT.json` in about 1 min.
- **Q1 is null** (classic ρ = +0.007, CI −0.065…+0.085), and stays null at every timing tested (3.4b).
- **Q2:** AI 10/16 vs. classic 7/16 (Fisher p = 0.48, context only).
- **Q3 (descriptive):** 1 phantom regression (on "1543"); blinks 1.2/min during display vs. 3.2/min the rest of the session.

## Phase 4: Public website (after Phase 3, ~1–2 days)
| # | Step | Builds | PRD | Check | Status |
|---|---|---|---|---|---|
| 4.1 | Trainer browser test + fixes | `index.html`, `src/app.js`, `src/ai.js` | 01 | Acceptance 1–6 in PRD-01 | ◐ |
| 4.2 | Measured speed in the results | `src/app.js` | 01 QZ2 | Shown speed within ±2% of the setting | ☑ (built in Phase 1; smoke test 899 and 893 at 900) |
| 4.3 | Study page | `study.html` + `src/study.js`: question + n=1 note, method, Q1–Q3 with 4 charts (tables + tooltips), what went wrong, limitations, next steps, data & code | 03 S1, S3–S6 | Every number comes from `results.json` / `sessions/PAT.json` | ☑ (local, headless check: no console errors) |
| 4.4 | Replay viewer | Word + gaze dot + timeline with AI bars and markers | 03 S2 | The replay stays in sync with the word timeline | ☑ (in `src/study.js`; play/pause/scrub/speed, answers list) |
| 4.5 | Adaptive mode test | `?gaze=1` with mock | 04 | Acceptance 1 in PRD-04 | ◐ |
| 4.6 | README, licences, data folder | `README.md` (Polish, with links to the trainer and study page), `LICENSE`, `data/LICENSE.md` | 00 §10 | Someone else could repeat the study | ☑ 2026-11-29 |
| 4.7 | Publish | GitHub repo `szybkie-oko` + Pages (**only after you approve**) | 00 §10 | The Pages URL works with no key and no tracker | ☑ live 2026-11-29: https://patwronski.github.io/szybkie-oko/ (headless check: both modes, quiz, heatmap, no console errors) |

---

Publishing plan (decided 2026-11-29):
- **Repo:** the author's existing repo `github.com/patwronski/szybkie-oko` (currently private, 2 commits: "init state", "bump").
- **Raw data is published only as `data/szybkie-oko-data.zip`:** 2 gaze recordings, the browser backup and 3 videos. The extracted folder isn't in the repo; `tools/analyze.py` reads the zip directly.
- **History rewrite before going public** (author's request), in this order:
  1. back up the old history as a git bundle outside the repo
  2. rebuild `main` as a few logical commits from the current state, without the stray empty file `aa` and without the extracted data folder
  3. force-push with lease to the private repo
- **Done 2026-11-29:**
  - old history backed up to `../szybkie-oko-history-backup-2026-11-29.bundle`
  - `main` rebuilt as 8 logical commits (`fb21ab1`…`039a5f7`) and force-pushed with lease
- **Done 2026-11-29 (author's OK):** repo made public; Pages enabled from `main` / root; first build `039a5f7` succeeded.
- **Licences:** `LICENSE` (MIT, code) and `data/LICENSE.md` (CC BY 4.0, data).

## Phase 5: Scientific paper (after Phase 4)
Goal: write the study up as a short paper and see whether it can be published on ResearchGate and found through Google Scholar. No PRD yet; write PRD-05 before starting.

| # | Step | Output | Check | Status |
|---|---|---|---|---|
| 5.1 | Write PRD-05: target format (short pilot-study report), language (Polish and/or English), structure | `docs/PRD-05-paper.md` | You confirm it | ☐ |
| 5.2 | Check publishing options: ResearchGate upload rules, getting a DOI (e.g. a preprint server), Google Scholar indexing | Short notes in PRD-05 | Clear path chosen | ☐ |
| 5.3 | Draft the paper from `results.json` and the study page (method, results, limitations, n=1) | Manuscript draft | Every number matches `results.json` | ☐ |
| 5.4 | Your review and edits, then publish | Published preprint + link on the study page | You approve before anything is uploaded | ☐ |

---

## Summary order
```
0 Confirm docs ─▶ 1 Build + mock test ─▶ 2 Record with Tobii ─▶ 3 Analyze ─▶ 4 Website ─▶ 5 Paper
   (Gate A)          (Gate B)                 (Gate C)
```
Phases 1–2 must happen **tonight**. Phases 3–5 can wait.
