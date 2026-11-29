# PRD-02 — Recording session tonight (experiment page + Tobii bridge)

**Status:** DRAFT · **Priority: highest (the device is available tonight only)** · Depends on: PRD-00 (terminology §0), A1–A3 in PRD-01

## 1. Goal
Record one complete, well-synchronized session of eye-tracking data during Polish reading with tunelowa prezentacja wzrokowa, in two conditions (classic vs. AI pacing), with quiz answers. The data must support the three research questions:
- **Q1, AI vs. eye:** does per-word AI difficulty correlate with measured gaze trouble?
- **Q2, does AI pacing help?** Comprehension with AI pacing vs. classic pacing at the same average WPM.
- **Q3, phantom regressions:** do leftward gaze movements and blinks during tunelowa prezentacja wzrokowa predict wrong answers about the same sentence?

## 2. Setup
- Tobii Pro X3-120, calibrated in Tobii Pro Eye Tracker Manager (display area set to the monitor used).
- Windows PC, Python 3.10 64-bit, `pip install tobii-research websockets`.
- A browser in fullscreen on the tracker's monitor. Viewing distance about 65 cm; the room light should stay the same.

## 3. Gaze bridge (`tools/gaze_server.py`)
- **G1** Finds the first tracker, sets 120 Hz, and prints the model, serial number and frequency.
- **G2** Writes every gaze sample to a JSONL file: `{k:"g", t:system_time_stamp µs, lx, ly, lv, rx, ry, rv, lp, rp}`. Coordinates are normalized 0–1 over the display area.
- **G3** A WebSocket on `ws://127.0.0.1:8765`: the bridge binds IPv4 explicitly and the pages use the same address. (*Changed 2026-11-24:* on the recording PC, `localhost` didn't connect, and `127.0.0.1` did.) Browser events are **stamped with the tracker's system clock when they arrive** and written as `{k:"e", t, type, client_t, …}`.
- **G4** Streams gaze to the browser (`[t, x, y, valid]`, both eyes averaged) for live display and the adaptive mode.
- **G5** A `new_session` message starts a new file named `YYYYmmdd_HHMMSS_<pid>.jsonl`. The file is flushed every second and at the end of each block.
- **G6** `--mock` mode with no device: simulated 120 Hz gaze that follows the mouse, plus noise and random blinks.
- **G7** Prints the sample and event count every 10 s.

## 4. Experiment page (`experiment.html`)
- **E1** Setup screen: participant code (default P01), WPM (default 450), server URL, connection status, live sample rate and % of valid samples, an optional gaze dot, and whether the AI outputs are present (start is blocked if any are missing).
- **E2** Start enters fullscreen and hides the cursor. It logs `session_start` with the screen geometry, user agent, trial plan and AI model.
- **E3** 9-point validation at the start and at the end: each dot shows for 1.6 s, with `val_point` / `val_point_end` events.
- **E4** Instructions, then a practice passage (classic pacing) with its quiz. The practice data is logged but excluded from analysis.
- **E5** Main block: **8 passages**. Passage order is shuffled with a seed from the participant code. Conditions follow the pattern **ABBA ABBA**, with the starting condition seeded, so there are 4 classic and 4 AI passages. There's a break after passage 4.
- **E6** Every trial: "press Space" → 1 s fixation cross at the pivot position → text shown with tunelowa prezentacja wzrokowa (`display_end` when finished) → 4 quiz questions with no feedback (keys 1–4; RT logged) → difficulty rating from 1 to 5.
- **E7** Every word logs `w`: trial, index, planned duration, text, sentence id, AI score, **word bounding box and pivot box** in normalized screen units.
- **E8** Esc stops the session cleanly (`session_end completed:false`).
- **E9** At the end: a local JSON backup of all events and received gaze is downloaded, and the score per condition is shown.

## 5. Stimuli
- 8 study passages (about 125–135 words, expository, similar difficulty) + 1 practice passage, in `data/passages.json`.
- AI outputs are fixed **before** the session, in `data/texts.json`, so both conditions use the same stimuli. Each output records `model`, `generated_at` and `source` (`api` or `claude-code-session`).

## 6. Protocol tonight (≈ 60–75 min including setup)
| Step | Time | Done when |
|---|---|---|
| 0. Install + calibrate + `gaze_server.py` shows samples | 30 min | about 120 samples/s, more than 90% valid |
| 1. A 1-minute test session, then check that the JSONL file has both gaze and `w` events | 5 min | Lines of both kinds are present |
| 2. Full session | 30 min | `session_end completed:true` |
| 3. Optional: adaptive demo (PRD-04) + screen recording | 15 min | Video saved |
| 4. Back up `recordings/*.jsonl` and the backup JSON to 2 places | 5 min | Files on the Mac + in the cloud |

**Fallback:** if setup is slow, run the main block with at least 3 + 3 passages and skip step 3.

## 7. Acceptance criteria
1. The mock end-to-end run on the Mac produces a JSONL file with gaze at about 120 Hz and every event type (session_start, val_point, trial_start, w, display_end, answer, rating, session_end).
2. The time between a `w` event and the nearest gaze sample's clock is under 10 ms (same clock).
3. Validation in the real session: median error under 1° (computed in PRD-03).
4. The session is completed and backed up before the device is returned.

## 7a. Known issue in the 2026-11-24 session
- The 9-point validation dots were invisible (CSS stacking bug), so the start and end validation gave no off-centre accuracy. Recovery is described in PRD-03 N2a. Fixed in `experiment.html`; the e2e test now checks that the dot is visible.

## 8. Risks
| Risk | Mitigation |
|---|---|
| The SDK doesn't install or the tracker isn't found | Check first (step 0); the Eye Tracker Manager firmware tool; the fallback plan |
| Display area set up wrong → coordinates are off | Check with the gaze dot on the setup screen before starting |
| Browser not truly fullscreen | `session_start` logs the fullscreen flag and inner size; refuse to start if it isn't fullscreen (to add) |
| Fatigue | A break after 4 passages; ABBA ordering |
| Data loss | JSONL flushing + browser backup + two copies |

## 9. Changes needed to the existing code
- Refuse to start the main block if not fullscreen (warn and retry).
- Write a session summary (trial count, events, samples) on the end screen.
- Rename event `rsvp_end` → `display_end` and the engine import `src/rsvp.js` → `src/prezentacja.js` (roadmap 1.0).
- Generate `data/texts.json` (decision 1 in PRD-00).
- Mock end-to-end test (acceptance criterion 1).
