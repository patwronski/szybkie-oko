// Scala data/ai-session.json (wyniki AI napisane w sesji Claude Code) z data/passages.json
// do data/texts.json, sprawdzając zgodność z tokenizerem.
// Użycie:  node tools/merge_session_ai.mjs [--force]
// Bez --force nie nadpisuje tekstów, które mają już wyniki z API (source: "api").

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { tokenize, sentences } from "../src/prezentacja.js";
import { REASONS, validateQuiz } from "../src/ai-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const force = process.argv.includes("--force");

const passages = read("data/passages.json");
const session = read("data/ai-session.json");
const outPath = path.join(root, "data/texts.json");
const existing = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, "utf8")) : [];
const byId = Object.fromEntries(existing.map((e) => [e.id, e]));

let errors = 0;
const out = passages.map((p) => {
  const prev = byId[p.id];
  if (!force && prev?.ai?.source === "api" && prev.text === p.text) {
    console.log(`= ${p.id}: ma wyniki z API, pomijam`);
    return prev;
  }
  const s = session.texts[p.id];
  if (!s) { console.error(`✗ ${p.id}: brak w ai-session.json`); errors++; return p; }
  const tokens = tokenize(p.text);
  const sents = sentences(tokens);
  const problems = [];
  if (s.scores.length !== sents.length) problems.push(`zdań: ${s.scores.length} zamiast ${sents.length}`);
  sents.forEach((st, k) => {
    const n = st.tokenEnd - st.tokenStart + 1;
    const got = (s.scores[k] || "").length;
    if (got !== n) problems.push(`zdanie ${k}: ${got} cyfr zamiast ${n} („${st.text.slice(0, 40)}…”)`);
  });
  const scores = s.scores.join("").split("").map(Number);
  if (scores.length !== tokens.length) problems.push(`razem ${scores.length} ocen zamiast ${tokens.length}`);
  const warnings = [];
  for (const f of s.flags) {
    if (!Number.isInteger(f.i) || f.i < 0 || f.i >= tokens.length) problems.push(`flaga poza zakresem: ${f.i}`);
    else if (!REASONS.includes(f.reason)) problems.push(`zły powód flagi ${f.i}: ${f.reason}`);
    else if (scores[f.i] < 6) warnings.push(`flaga ${f.i} „${tokens[f.i].text}” ma ocenę ${scores[f.i]} < 6`);
  }
  const quiz = validateQuiz(s.quiz, sents.length);
  if (quiz.length !== 4) problems.push(`poprawnych pytań: ${quiz.length} zamiast 4`);
  if (quiz.some((q) => q.options.length !== 4)) problems.push("pytanie bez 4 opcji");
  if (problems.length) { console.error(`✗ ${p.id}:\n   ${problems.join("\n   ")}`); errors++; return p; }
  const hi = scores.filter((x) => x >= 6).length / scores.length;
  console.log(`✓ ${p.id}: ${tokens.length} słów, ${s.flags.length} flag, ≥6: ${(hi * 100).toFixed(0)}%, poprawne odp.: ${quiz.map((q) => q.correct).join("")}` +
    (warnings.length ? `\n   ! ${warnings.join("\n   ! ")}` : ""));
  return {
    ...p,
    n_tokens: tokens.length,
    ai: {
      model: session.model,
      source: "claude-code-session",
      generated_at: new Date().toISOString(),
      scores,
      flags: s.flags,
      warnings,
      quiz,
    },
  };
});

if (errors) {
  console.error(`\n${errors} tekst(y) z błędami — data/texts.json NIE został zapisany.`);
  process.exit(1);
}
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log(`\nZapisano ${outPath}`);
