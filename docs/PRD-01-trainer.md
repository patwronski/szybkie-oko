# PRD-01 — Polish trainer for tunelowa prezentacja wzrokowa, with AI (GitHub Pages)

**Status:** DRAFT · Depends on: PRD-00 (terminology §0)

## 1. Goal
A public web page where anyone can read Polish text with tunelowa prezentacja wzrokowa, choose classic or **AI pacing**, and check their comprehension with an AI-generated quiz. It must work without an API key (demo mode) and fully with one.

## 2. Users
- **Visitor without a key:** curious reader or student. Uses the built-in texts.
- **Visitor with a key:** pastes their own text (an article, study notes).
- **Author:** uses the same page with `?gaze=1` for the adaptive demo (PRD-04).

## 3. Functional requirements
### Text
- **T1** Built-in texts are listed by title. Each has AI outputs computed ahead of time (difficulty map + 4-question quiz).
- **T2** "Własny tekst" (own text) option: a textarea, 20–800 words, plus an "Analizuj z AI" (analyze with AI) button. It needs a key; without one, the key dialog opens.
- **T3** The tokenizer handles Polish punctuation, quotes („ ”), abbreviations (np., m.in., r., tzw.) and numbers, and assigns every word a sentence id.

### Display (tunelowa prezentacja wzrokowa)
- **R1** One word at a time, in a monospace font. The pivot letter is red and always at the same screen position, with reticle marks above and below.
- **R2** Speed slider from 150 to 900 words/min in steps of 25.
- **R3** Classic pacing: base time per word, adjusted for word length (> 6 letters), numbers, a comma or clause end (+0.5) and a sentence end (+1.0).
- **R4** AI pacing: classic weight × (1 + 1.5·(d − mean d)), where d = AI difficulty from 0 to 1, with a floor of 0.4× the classic weight. **Total reading time equals classic pacing at the same speed** (±2%).
- **R5** Controls: Space = start / pause / resume, Esc = stop, a fullscreen button, and a progress bar.
- **R6** The schedule uses absolute times, so timing doesn't drift.

### Quiz & results
- **QZ1** After reading, 4 multiple-choice questions, one at a time. Keys 1–4 or click. After each answer, the correct option is highlighted and a one-sentence explanation is shown.
- **QZ2** Results: comprehension (x/4), the set speed, the **measured** speed, and **effective speed = measured speed × comprehension**.
- **QZ3** A difficulty heatmap of the whole text, shown **only after the quiz** so it doesn't spoil the questions. Colour = AI score from 0 to 9. A dashed outline marks words the AI flagged, with the reason in a tooltip. Sentences whose question you got wrong are underlined.

### Key & privacy
- **K1** A dialog explains that the key is stored only in this browser's localStorage, is sent only to api.anthropic.com, roughly what it costs, and that it should be removed on shared computers.
- **K2** Save and remove key. The header shows the AI state: "demo" or "klucz ✓" (key ✓).
- **K3** No analytics, no third-party requests except the SDK CDN (esm.sh) and api.anthropic.com.

### AI calls (shared with PRD-02, which uses the same code to compute outputs ahead of time)
- **A1** Model `claude-opus-5-5`. Structured JSON output (`output_config.format`, a JSON schema). Server-side refusal fallback (`fallbacks: "default"`).
- **A2** Difficulty map: one integer from 0 to 9 for every token, plus about 10% flagged words with a reason (rzadkie / fleksja / negacja / liczba / składnia / wieloznaczność / nazwa_własna / kluczowe: rare / inflection / negation / number / syntax / ambiguity / proper name / key word) and a short note. If the length doesn't match, pad or trim and show a warning.
- **A3** Quiz: 4 questions × 4 options, each with a valid `sentence_id`, spread across the text, answerable only from the text.
- **A4** Errors appear in Polish in the UI: invalid key, no credits, rate limit.
- **A5** Only these two AI features exist (difficulty map, quiz). There's no AI coach or AI feedback after reading (PRD-00 §7).

## 4. Non-functional
- Plain HTML/CSS/ES modules, no build step. Works when served by `python -m http.server` and by GitHub Pages.
- Works in current Chrome, Edge and Firefox on desktop. Dark theme. Polish UI.
- Terminology follows PRD-00 §0 in every UI string.
- Accessibility: keyboard-operable, readable contrast, and no flashing beyond the word display itself.

## 5. Acceptance criteria
1. With no key, a built-in text plays in both modes, then shows the quiz, results and heatmap. No console errors.
2. At 450 words/min, the measured average speed is within ±2% of 450 in both modes.
3. In AI mode, words scored ≥ 6 stay on screen visibly longer than in classic mode.
4. With a valid key: pasted text → analysis in under 90 s → playback works → quiz and heatmap use the new results.
5. Invalid key → a clear Polish error message; the app keeps working in demo mode.
6. No UI text, file name or identifier uses any name for the method other than "tunelowa prezentacja wzrokowa".

## 6. Changes needed to the existing code (roadmap 1.0, 4.1–4.2)
- Remove the AI coach (UI section, `coach()` in `src/ai-core.js`, `runCoach` in `src/ai.js`).
- Rename terminology, and rename `src/rsvp.js` → `src/prezentacja.js` and its classes and functions.
- Measure the real speed in the results (QZ2, criterion 2).
- First browser test of the whole flow; fix what breaks.
- Footer: licence and link to the repo (after decisions 4 and 5 in PRD-00).
