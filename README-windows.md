# Tonight: recording on Windows (Tobii Pro X3-120)

These are the steps for roadmap Phase 2. Do them in order and tick each check before moving on.
The method is called *tunelowa prezentacja wzrokowa* everywhere (PRD-00 §0).

## 0. Before leaving the Mac (optional)
- If you have topped up API credits, regenerate the AI outputs through the real API, then re-copy the folder:
  `cd tools && node precompute.mjs --force`
  The setup screen of the experiment shows which source is in use (`api` or `claude-code-session`).

## 1. Copy the project
- Copy `szybkie-oko-windows.zip` to the Windows PC and unzip it to `C:\` (it creates `C:\szybkie-oko`).
- Node.js is **not** needed on Windows. Only Python and a browser (Chrome or Edge) are.

## 2. Tracker setup (~20 min)
1. Install **Tobii Pro Eye Tracker Manager**, plug in the X3-120 and let it update the firmware if asked.
2. In Eye Tracker Manager → **Display setup**: choose the monitor you'll read on, and enter its real size. Wrong values here mean wrong gaze coordinates.
3. Sit about **65 cm** from the screen, then **calibrate**. Redo it if any point is poor.
4. Windows: turn on **Focus assist / Do not disturb**, set the power plan so the PC never sleeps, close other apps. Make the tracker's monitor the main display.

## 3. Python + bridge (~10 min)
```bat
py -3.10 --version
py -3.10 -m pip install tobii-research websockets
cd C:\szybkie-oko
py -3.10 tools\gaze_server.py
```
- If `tobii-research` won't install, check on pypi.org which Python versions it supports, install that version, and use it instead of `3.10`.
- **Check:** the console prints `[tobii] {'model': ..., 'frequency': 120.0}` and then, every 10 s, `[stan] próbek: …` (samples) going up by about 1200 each time.
  If you see "Nie znaleziono eye-trackera" (no tracker found), check USB and that Eye Tracker Manager can see the device.

Leave this window open the whole time.

## 4. Web page (~5 min)
In a **second** terminal:
```bat
cd C:\szybkie-oko
py -3.10 -m http.server 8000
```
Open **http://localhost:8000/experiment.html** in Chrome or Edge, on the tracker's monitor.
- **Check:** "Eye-tracker: połączony: X3-120 @ 120 Hz" (connected), about 120 samples/s, more than 90% valid.
- **Check:** "Teksty: 8 badawczych + trening" (8 study texts + practice), with no ⚠ warning.
- Tick "pokazuj punkt wzroku" (show gaze point) and look at the corners and the centre: the blue dot should follow your eyes. If it's off by a lot, go back to Display setup or recalibrate. Untick it afterwards.

## 5. Test session (~2 min)
1. Participant code `TEST`, then **Start (pełny ekran)** (fullscreen). Do 2–3 validation points, then press **Esc**.
2. Open the newest file in `recordings\` in a text editor. **Check:** it has many lines starting with `{"k":"g"` and some with `"type":"val_point"`.

## 6. Full session (~30 min)
1. Participant code `P01`, speed `450`, then **Start (pełny ekran)**.
2. The sequence is: validation → practice text → 8 texts (4 questions + difficulty rating after each, break after the 4th) → final validation.
3. Keys: **Space** = next, **1–4** = answer, **Esc** = stop.
4. Keep your head still, and don't touch the mouse.
5. **Check:** the end screen says "Ukończone teksty: 8/8" (texts completed) and a backup JSON is downloaded.

If time is short: stop after at least 6 texts with Esc. The data up to that point is saved.

## 7. Optional: adaptive demo (~15 min)
- Open **http://localhost:8000/index.html?gaze=1**. The gaze panel should say "połączony" (connected).
- Start a text, blink, look away, look back. Record the screen with **Win+G** (Xbox Game Bar) for 1–2 minutes.

## 8. Back up before returning the device (~5 min)
Copy **both** of these to a USB stick **and** to cloud storage:
- `C:\szybkie-oko\recordings\*.jsonl` (gaze + events)
- `Downloads\backup_P01_*.json` (the browser backup)
- the screen recording, if you made one

Only after both copies exist: stop the bridge with Ctrl+C and return the tracker.

## Troubleshooting
| Problem | Fix |
|---|---|
| The page says "brak połączenia" (no connection) or "rozłączony" (disconnected) | The bridge window is closed or crashed. Restart step 3, then click "Połącz" (connect). The address must be `ws://127.0.0.1:8765` |
| Start shows "Pełny ekran się nie włączył" (fullscreen didn't turn on) | Click Start again; or press F11 first |
| Valid samples are below 80% | Adjust sitting position and distance, reduce glare, recalibrate |
| The gaze dot is offset by a constant amount | Display setup (screen size or position) in Eye Tracker Manager is wrong |
| The browser blocks the backup download | Allow downloads for localhost; the JSONL file in `recordings\` is the main data anyway |
