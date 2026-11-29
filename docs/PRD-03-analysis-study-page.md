# PRD-03 — Offline analysis + public study page

**Status:** DRAFT · No device needed (after tonight) · Depends on: PRD-02 data, PRD-00 (terminology §0)

## 1. Goal
Turn the session's JSONL file into honest answers to Q1–Q3 and publish them as an interactive page, `study.html`, together with the open dataset.

## 2. Analysis (`tools/analyze.py`, Python 3 + numpy; matplotlib optional)
**Input (recorded 2026-11-24):** `20261124_225132_PAT.jsonl` inside `data/szybkie-oko-data.zip`, read directly from the zip (participant code PAT). The trainer/adaptive session `…_trener_wykrywanie_mrugania.jsonl` is used only for PRD-04 material.

**Geometry:**
- screen: Lenovo ThinkPad E470, 14″ 16:9, 1920×1080 px, **31.0 × 17.4 cm**
- viewing distance: **65 cm**, with the eye assumed in front of the screen centre
- so 1° ≈ 70 px horizontally

Angles are computed in 3D from these values (not by a small-angle shortcut).

- **N1 Parsing:** split gaze samples and events; build trials from `trial_start` … `display_end`. Each word's display interval runs from its `w` event to the next one.
- **N2 Quality:**
  - validation accuracy per point: median angular error of the samples from 0.6 s after the dot appears until it disappears, using the binocular average (one eye if only one is valid)
  - precision: RMS of the differences between consecutive samples
  - systematic offset (mean dx, dy)
  - % valid samples per trial
  - a drift check between the start and end validation
- **N2a Recovery after the validation bug** (*CONFIRMED by the author*):
  - **Finding:** in the recorded session the 9-point validation dots were **hidden behind the fullscreen display layer**: a CSS stacking bug, `.val-dot` had no z-index under `.stage.full`. At all 18 points the gaze stayed near the screen centre with a tiny spread of about 0.2°, so the participant was looking at the centre and the off-centre errors (10–14°) measure the bug, not the tracker. Only the 2 centre points are valid.
  - **Accuracy source instead:** the 9 fixation crosses (1 s at the screen centre before every text, using 0.3–1.0 s) plus the 2 centre validation points.
    - horizontal offset grew from −0.5° to about −1.1° (worst −1.35°)
    - vertical offset was −0.3° to −1.2°
    - precision (std) about 0.2°
  - **Per-text drift correction:** subtract the offset measured at the fixation cross from every gaze sample of the text that follows it. This is standard practice in reading research.
  - **Residual error estimate:** the change in offset between consecutive crosses, i.e. how far it drifts during one text. Horizontal: ≤ 0.33° (≈ 23 px ≈ 0.4 letter). Vertical: ≤ 0.69°.
  - **Scope consequence:**
    - all words appear at the centre, so the planned analyses remain possible
    - measures based on relative movement (dispersion, phantom regressions, blinks) aren't affected by a constant offset
    - within-word landing position is reported as tentative, with the ±0.33° residual
    - nothing that depends on accuracy away from the centre is reported
  - The bug is fixed in `experiment.html` (z-index), and `tools/e2e_experiment.mjs` now checks that the dot is visible.
- **N3 Blinks:** runs of invalid samples on both eyes lasting 70–500 ms.
- **N4 Saccades and regressions:** I-VT velocity threshold of about 30°/s. A *phantom regression* is a leftward saccade larger than 0.5° while text is shown with tunelowa prezentacja wzrokowa.
- **N4a What step 3.2 found, and the scope changes it implies** (*CONFIRMED by the author 2026-11-29*):
  - **Detectors verified** on the deliberate trainer session: 25 blinks, 96 saccades and 25 leftward regressions in 81 s, against 30 blinks from the online detector. The difference comes from deliberate eye closings longer than 500 ms (7 in that session), which the offline detector doesn't count as blinks. Numbers in `results.json` → `trainer_check`.
  - **During display (8 texts, 2.4 min) the eyes were almost still:**
    - 1.2 blinks/min and 5.8 saccades/min, median amplitude 1.4°
    - **1 phantom regression in total**
    - horizontal gaze spread about 0.25° per text
  - **Q3 change:** with 1 event, "do phantom regressions predict wrong answers?" can't be tested. Q3 becomes descriptive: *"Do phantom regressions occur during tunelowa prezentacja wzrokowa at 450 words/min?"* The answer is almost never: 1 in 2.4 min.
  - **New N3a, blink suppression:** compare the blink rate during display with the rest of the session (instructions, quiz, ratings, break, validation). Measured: 1.2/min vs. 3.2/min, from 3 and 15 blinks. Reported descriptively; too few events for a test.
  - **Q1 consequence:** discrete events are too rare to carry Q1. Q1 relies on the continuous per-word measures in N5: horizontal dispersion and distance from the pivot after drift correction.
- **N5 Per-word gaze trouble** (window = word interval + 150 ms lag):
  - horizontal dispersion around the pivot
  - distance from the pivot
  - blink overlap
  - regression count
  - a combined z-score "trouble index"
- **N5a Exact definition of the trouble index** (implementation detail of N5):
  - **Window:** a **fixed length** of 133 ms (the mean word duration at 450 words/min), starting 150 ms after word onset. It's the same length for every word: in AI-paced texts hard words stay on screen longer, and a longer window would by itself produce more movement.
  - **Measures:** all on drift-corrected gaze (N2a), using only valid samples, and only for windows with at least 8 valid samples.
    1. `disp_h`: horizontal SD [°]
    2. `dist_pivot`: median distance from the pivot centre [°]
    3. `speed`: mean gaze speed [°/s]
    4. `invalid`: fraction of invalid samples (blink overlap)
  - **Also stored, not in the index:** `phantom`, the count of phantom regressions starting in the window (too rare per N4a), and `landing_letters`, the signed horizontal offset from the pivot in letters (tentative).
  - **Trouble index:** the mean of the z-scores of the 4 measures, with z computed over all words of the 8 study texts. The practice text is excluded.
  - **Q1 primary test uses classic-paced texts only.** There, display time doesn't depend on the AI score, so a correlation can't come from the pacing itself. AI-paced texts are reported as secondary.
- **N6 Q1:** Spearman correlation between AI score and the trouble index, overall and controlling for word length. Also the top 20 words where AI and eye agree most and least.
- **N7 Q2:** comprehension per condition (out of 16 questions each), difficulty ratings, and actual WPM per condition. Descriptive only, with an n=1 caveat.
- **N8 Q3:** for every question, the trouble in its `sentence_id` window vs. whether the answer was correct (point-biserial + a table).
- **N6a–N8a Statistical method** (implementation detail of N6–N8):
  - **Q1:**
    - Spearman ρ with average ranks for ties
    - partial Spearman controlling for word length (letters)
    - uncertainty: **95% CI from a bootstrap resampling whole sentences** (words in one sentence aren't independent), 5000 resamples
    - p-value: a permutation test that shuffles AI scores between words *within the same text*, 5000 permutations
    - computed for the classic texts (primary), the AI texts and all texts
    - agreement lists: for each word, the percentile of its AI score and of its trouble index:
      - *agree* = both high (largest sum)
      - *AI overestimated* = high AI percentile, low trouble
      - *AI missed* = low AI percentile, high trouble
  - **Q2:** counts and % per condition, mean difficulty rating, measured speed. A Fisher exact test p-value is given only as context, to show how weak 16 vs. 16 questions is.
  - **Q3:** N8 uses the mean trouble index of the words in the question's sentence, compared between correctly and wrongly answered questions: point-biserial r + table. Plus the descriptive findings from N4a: phantom regressions, and blink rate during display vs. the rest of the session.
- **N6b Timing check** (*EXPLORATORY, added 2026-11-29 after the Q1 null result*):
  - **Why:** at 450 words/min a word lasts about 133 ms, shorter than the eye's reaction time, so trouble caused by word *i* may appear later than the 150 ms window, or under the next words.
  - **Lag sweep:** recompute the trouble index (N5a: same 133 ms fixed window and the same 4 measures, z-scored separately for each lag) with the window starting **0, 75, 150, 250 and 400 ms** after word onset. Report Q1 ρ for each.
  - **Spillover:** correlate the trouble index of word *i* (at the 150 ms lag) with the AI score of words *i−1* and *i−2* in the same text.
  - **Method:**
    - same as N6a: Spearman ρ, 95% CI from a sentence bootstrap, permutation p within each text
    - 2000 resamples each (exploratory)
    - classic texts primary, all texts secondary
  - **Reporting rule:** these are many tests (5 lags + 2 spillover × 2 sets = 14). P-values are shown uncorrected, together with the Bonferroni threshold (0.05/14 ≈ 0.0036). Nothing here counts as a confirmed finding; anything interesting becomes a hypothesis for a future study.
- **N9 Output:**
  - `data/sessions/<pid>.json` for the page: trials, words with timing, scores and metrics, and gaze downsampled to 60 Hz relative to the pivot
  - `data/results.json` (summary numbers)
  - `trainer_check` in `results.json`: online detector counts (`gaze_event`) vs. offline detection on the trainer session, if it's in the zip. This puts the "what went wrong" numbers in `results.json` too
  - optional PNG charts

## 3. Study page (`study.html`, Polish only: the English summary was removed at the author's request, 2026-11-29)
*Rewritten 2026-11-29 after the analysis. **CONFIRMED by the author**, with the change that the hero shows neutral numbers plus an n=1 note, not a verdict. The original S1–S6 are replaced below; S4, the mock-data fallback, is dropped because real data exists.*

- **S1 Structure and message.** Sections in this order:
  1. **Question (hero):** "Czy AI wie, gdzie potknie się oko?" followed by the key numbers, stated neutrally with no verdict line:
     - Q1 ρ (classic texts) with its CI
     - comprehension 10/16 vs. 7/16
     - 1 phantom regression
     - blinks 1.2 vs. 3.2/min

     A clearly visible note directly under the numbers: *"Dane pochodzą z jednej osoby (n=1): to pilotaż, nie rozstrzygnięcie."* ("The data comes from one person (n=1): it's a pilot, not a verdict.")
  2. **How it works:** what tunelowa prezentacja wzrokowa is, what AI pacing does (same total time, more time on words Claude rates hard), the device (Tobii Pro X3-120, 120 Hz), the protocol (8 texts, 450 words/min, ABBA order, quiz after each text), and n=1. Include the blink demo GIF.
  3. **Results:**
     - **Q1, the null result:** classic texts as the main test, then the timing check (Q1 doesn't appear at any delay from 0 to 400 ms or across neighbouring words). Then the two lists: *AI overestimated* (negations, numbers, names) and *AI missed* (short function words), with a plain explanation of the timing artifact.
     - **Q2, direction only:** AI 10/16 vs. classic 7/16, Fisher p = 0.48. Show per-text results to make the text–condition confound visible.
     - **Q3, descriptive:** the single phantom regression (on "1543"), blink suppression, and no link between sentence trouble and wrong answers.
  4. **Replay viewer** (S2).
  5. **What went wrong:**
     - the hidden validation dots, how the fixation-cross drift correction recovered from them, and the leftover drift of 0.33°
     - the online regression counter overcounting on the real tracker (68 vs. 25)
  6. **Limitations** (S5).
  7. **What to try next:** pupil size as a difficulty signal, slower speeds, more participants, texts rotated across conditions, AI scores generated through the API.
  8. **Data and code:** downloads and how to rerun the analysis (one command). Exactly which files are listed depends on decisions 4–5 in PRD-00.
- **S2 Replay viewer** (unchanged): choose a text; play, pause and scrub. It shows the current word with the pivot and the gaze dot (drift-corrected, from `data/sessions/PAT.json`), and a timeline with AI difficulty bars, blink, saccade and phantom-regression markers, and right/wrong answers per sentence.
- **S3 Charts** (built with the dataviz skill, all values from `results.json`):
  1. AI score vs. trouble index, classic texts (scatter with jitter + ρ and CI)
  2. ρ against window delay, from the timing check (points with CI bars, a zero line, and the 150 ms main window marked)
  3. comprehension by condition (bars + per-text dots)
  4. blinks per minute, display vs. the rest of the session
- **S4 Demo GIFs:** the three GIFs from `assets/demo/` in the "How it works" section (blink) and the "What went wrong" section (regression, with a note that its counter is too sensitive).
- **S5 Limitations, stated plainly:**
  - n=1, and the author was both researcher and participant
  - the passages and the AI scores and quizzes were written by Claude during development (`source: claude-code-session`), not generated through the product's API
  - one speed only (450 words/min)
  - per-word measures close to the tracker's noise floor
  - only 16 questions per condition, and each text was read in one condition only
  - accuracy is known only near the screen centre
- **S6 Terminology:** every page text uses "tunelowa prezentacja wzrokowa" (PRD-00 §0).

### 3a. "Co z tego może wyniknąć" (*CONFIRMED by the author 2026-11-29, with changes: natural, plain Polish wording that doesn't read as AI-generated (no arrows, no "finding → benefit" template, short headed paragraphs instead of cards); no English anywhere on the page*)
Author's request: show that the study is useful and what can come of it, and **don't write about what went wrong**.
- **S7 New section "Co z tego może wyniknąć"**, placed directly after the question tiles. 6 cards, each a finding → what it enables, with every number from `results.json` (new block `implications`, N10):
  1. **The eye holds the pivot letter:** the median horizontal distance from the pivot is about 1/3 of a letter. → The fixed-pivot design works for Polish text, which is the basis for readers on very small screens (watches, glasses) and for people who find moving their eyes along a line hard.
  2. **Blinking drops while reading** (1.2 vs. 3.2/min, about 2.7×). → Long sessions need built-in pauses for eye comfort. The pause-on-blink prototype already exists and works with a real tracker (blink GIF).
  3. **Gaze position doesn't reveal word difficulty** (ρ ≈ 0; the upper CI bound sets how big a hidden effect could be). → This rules out an easy path and saves the next researchers time: adaptive pacing needs a different signal.
  4. **That other signal is already in the data:** pupil size was recorded during the session (about 1/3 of samples, enough for sentence- and text-level analysis, not single words). → The next analysis can start without a new recording.
  5. **Comprehension pointed toward AI pacing** (10/16 vs. 7/16). → A sample-size estimate for a proper study: how many participants are needed to confirm or reject it (Cohen's h, α = 0.05, power 0.8).
  6. **Everything is ready to repeat:** a trainer that works on any Polish text, an AI pacing pipeline, the open data (CC BY 4.0), and the analysis in one command. → Another lab, school or student project can extend it to more people.
- **N10 `implications` in `results.json`:** `pivot_median_abs_letters`, `blink_ratio`, `q1_rho_upper_bound`, `pupil_coverage_pct` (during display), `pupil_text_level_ok` (bool), `q2_cohens_h`, `q2_n_per_condition`.
- **S8 Handling the "Co poszło nie tak" section** (per the author's request not to write about what went wrong):
  - The section is removed, along with the overcounting paragraph.
  - The regression GIF is kept, under "Jak to działa", as a demo of the rewind feature. Its caption no longer mentions the counter.
  - **Kept for honesty, as neutral method facts:** "Accuracy was checked at a fixation cross before every text and the gaze was corrected for it (remaining up to X° ≈ Y letters); the 9-point grid wasn't used in the analysis". This goes in the method paragraph, plus the existing limitation "accuracy known only near the screen centre". The full story stays in `docs/` (PRD-02 §7a, PRD-03 N2a), which the data section links to.

## 4. Acceptance criteria
1. `analyze.py recordings/<file>.jsonl` runs on a mock recording and on the real one without errors and writes N9.
2. Accuracy is reported from the fixation crosses and the centre validation points (N2a), together with the residual drift. If the horizontal residual is above 0.5°, per-letter analyses are marked unreliable.
3. `study.html` loads `data/sessions/PAT.json` and the replay plays in sync (word changes match the timeline).
4. Every number on the page comes from `results.json`; nothing is typed in by hand.

## 5. Status
- §2 analysis is done (roadmap 3.1–3.5): `tools/analyze.py` → `data/results.json`, `data/sessions/PAT.json`.
- §3 study page is still to be built (roadmap Phase 4).
