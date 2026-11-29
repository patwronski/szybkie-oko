// Test silnika (roadmapa 1.1, PRD-01 R3–R6, kryteria 2–3).
// Użycie: node tools/test_engine.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tokenize, planTimings, WordPlayer } from "../src/prezentacja.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const texts = JSON.parse(fs.readFileSync(path.join(root, "data/texts.json"), "utf8"));
let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? "✓" : "✗"} ${msg}`); if (!ok) fail++; };

// 1. Plan: średnie tempo = zadane (±2%) w obu trybach; trudne słowa dłużej w trybie AI
for (const t of texts) {
  const tokens = tokenize(t.text);
  check(tokens.length === t.ai.scores.length, `${t.id}: ${tokens.length} tokenów = ${t.ai.scores.length} ocen`);
  for (const wpm of [250, 450, 900]) {
    for (const mode of ["classic", "ai"]) {
      const d = planTimings(tokens, wpm, mode, t.ai.scores);
      const real = tokens.length / (d.reduce((a, b) => a + b, 0) / 60000);
      if (Math.abs(real / wpm - 1) > 0.02) check(false, `${t.id} ${mode} ${wpm}: plan ${real.toFixed(1)}`);
    }
  }
  const c = planTimings(tokens, 450, "classic", t.ai.scores);
  const a = planTimings(tokens, 450, "ai", t.ai.scores);
  const hard = tokens.map((_, i) => i).filter((i) => t.ai.scores[i] >= 6);
  if (hard.length) {
    const ratio = hard.reduce((s, i) => s + a[i] / c[i], 0) / hard.length;
    check(ratio > 1.15, `${t.id}: słowa ≥6 w trybie AI trwają średnio ×${ratio.toFixed(2)} dłużej`);
  }
}
check(true, "plan: średnie tempo w granicach ±2% dla 250/450/900 słów/min we wszystkich tekstach (brak błędów powyżej = OK)");

// 2. Odtwarzacz: zmierzone tempo w czasie rzeczywistym (±2%) i pauza nie zawyża pomiaru
const t0 = texts.find((t) => t.id === "trening");
const tokens = tokenize(t0.text);
for (const mode of ["classic", "ai"]) {
  const wpm = 900;
  const d = planTimings(tokens, wpm, mode, t0.ai.scores);
  const measured = await new Promise((resolve) => {
    let paused = false;
    const p = new WordPlayer({
      tokens, durations: d,
      onWord: (_, i) => {
        if (i === 20 && !paused) { paused = true; p.pause("test"); setTimeout(() => p.resume(), 500); }
      },
      onEnd: () => resolve(p.measuredWpm()),
    });
    p.play();
  });
  // pauza w chwili pokazania słowa 20 → to słowo nie zostało jeszcze policzone; po wznowieniu
  // pokazuje się ponownie, więc czas wyświetlania = plan, a 500 ms pauzy nie wlicza się
  const expected = wpm;
  check(Math.abs(measured / expected - 1) < 0.02, `odtwarzacz ${mode} ${wpm}: zmierzone ${measured.toFixed(0)} vs oczekiwane ${expected.toFixed(0)} słów/min (z pauzą 500 ms)`);
}

// 3. Tokenizer: skróty i liczby
const cases = [
  ["Np. w 1543 r. ukazało się dzieło. Potem m.in. Kepler to opisał.", 2],
  ["Było to w 1543 r. Potem nastąpił przełom.", 2],
  ["Pisali o tym m.in. Kopernik i Kepler.", 1],
  ["Zobacz tzw. Szlak Bursztynowy. Jest długi.", 2],
  ["Ma ok. 1047 km długości.", 1],
];
for (const [txt, n] of cases) {
  const got = tokenize(txt).filter((x) => x.pause === "sentence").length;
  check(got === n, `tokenizer: ${n} zdanie/a w „${txt}” (jest ${got})`);
}
// teksty badawcze: podział na zdania bez zmian po poprawce (oceny AI są przypisane do zdań)
for (const t of texts) {
  const sids = new Set(tokenize(t.text).map((x) => x.sid)).size;
  const fromScores = t.ai.scores.length && JSON.parse(fs.readFileSync(path.join(root, "data/ai-session.json"), "utf8")).texts[t.id]?.scores.length;
  if (fromScores) check(sids === fromScores, `${t.id}: ${sids} zdań = ${fromScores} w ai-session.json`);
}

console.log(fail ? `\n${fail} błąd(y)` : "\nWszystko OK");
process.exit(fail ? 1 : 0);
