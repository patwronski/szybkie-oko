# PRD-04 — Gaze-adaptive mode (stretch goal)

**Status:** DRAFT · Priority: low (only if time allows tonight) · Depends on: PRD-01, PRD-02 bridge

## 1. Goal
Show that tunelowa prezentacja wzrokowa can react to the reader's eyes, as an accessibility prototype. It runs locally (`index.html?gaze=1` + `gaze_server.py`). The public site shows a recorded video and the recorded session.

## 2. Requirements
- **AD1** `?gaze=1` connects to `ws://127.0.0.1:8765` (overridable with `&ws=`; see PRD-02 G3) and shows its status. If the connection fails, the trainer still works.
- **AD2** **Blink → pause + replay.** If both eyes are invalid for ≥ 70 ms, pause. When the eyes are valid again, resume from the word that was on screen when the blink started.
- **AD3** **Look-away → pause.** If gaze is outside the word area (±25% screen width, ±1 line around the pivot) for ≥ 300 ms, pause and show "Wróć wzrokiem do słowa" ("Look back at the word"). Resume when gaze returns.
- **AD4** **Phantom regression → (optional) rewind.** A phantom regression is detected when the average horizontal gaze position over the last 25 ms is more than 1.5% of screen width to the left of the average 50–75 ms earlier, with at least 250 ms between detections. Averaging is needed because single-sample noise is about the same size as the movement. If the toggle is on, rewind to the start of the sentence, at most once per sentence.
  - *Changed 2026-11-24 after the mock test:* the earlier rule (single samples, 1% within 40 ms) fired about 8 times per second on noise alone.
- **AD5** Each behaviour has its own toggle, plus a toggle for the gaze dot. Counters show blinks, look-aways and phantom regressions.
- **AD6** All events (`w`, `gaze_event`) are logged to the bridge's session file named `trener`.

## 3. Acceptance criteria
0. With `--mock` and a still gaze point (noise only), fewer than 1 phantom regression per 10 s is detected.
1. With `--mock`, moving the mouse away from the word pauses playback, and moving it back resumes.
2. With the real tracker, closing your eyes for about 0.3 s pauses and then replays the word.
3. A 1–2 minute screen recording of the demo is saved for the study page.

## 3a. Demo material (2026-11-29)
- 3 screen recordings from the real tracker (blink, look-away, regression): originals in `data/szybkie-oko-data.zip` (formerly `data/szybkie-oko-data/*.mp4`); the author chose to publish them inside the zip.
- GIFs for the website/README in `assets/demo/demo-{mrugniecie,odwrocenie,regresja}.gif` (640 px wide, 12 fps, about 1–1.4 MB each), cropped to the page column.
- **Known issue seen in the demos:** the online phantom-regression counter is still too sensitive on the real tracker. In the trainer session it logged 68 regressions against 25 found offline (`tools/analyze.py`), and the counters in the GIFs run into the hundreds. AD4 needs retuning on real data before the counter is presented as meaningful.

## 4. Changes needed
- The existing code (`src/app.js`, `src/gaze-client.js`) covers AD1–AD6. Remove the per-sentence counts that used to go to the dropped AI coach (they stay on screen only).
- Test with the mock.
