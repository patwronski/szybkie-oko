// Liczy z góry wyniki AI (mapa trudności + quiz) dla tekstów z data/passages.json
// tym samym kodem, którego używa przeglądarka (src/ai-core.js).
// Użycie:  cd tools && npm install && node precompute.mjs [--force] [id ...]
// Wymaga ANTHROPIC_API_KEY w środowisku.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { tokenize } from "../src/prezentacja.js";
import { difficultyMap, makeQuiz, MODEL } from "../src/ai-core.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const passagesPath = path.join(root, "data/passages.json");
const outPath = path.join(root, "data/texts.json");

const args = process.argv.slice(2);
const force = args.includes("--force");
const only = args.filter((a) => !a.startsWith("--"));

const passages = JSON.parse(fs.readFileSync(passagesPath, "utf8"));
const existing = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, "utf8")) : [];
const byId = Object.fromEntries(existing.map((e) => [e.id, e]));

const client = new Anthropic();
let inTok = 0, outTok = 0;

async function processPassage(p) {
  const tokens = tokenize(p.text);
  const prev = byId[p.id];
  if (!force && prev?.ai && prev.text === p.text) {
    console.log(`= ${p.id}: bez zmian, pomijam`);
    return prev;
  }
  console.log(`→ ${p.id}: ${tokens.length} słów`);
  const [diff, quiz] = await Promise.all([difficultyMap(client, tokens), makeQuiz(client, tokens)]);
  for (const u of [diff.usage, quiz.usage]) { inTok += u.input_tokens; outTok += u.output_tokens; }
  if (diff.warnings.length) console.warn(`  ! ${p.id}: ${diff.warnings.join("; ")}`);
  if (quiz.questions.length < 4) console.warn(`  ! ${p.id}: tylko ${quiz.questions.length} poprawnych pytań`);
  console.log(`✓ ${p.id}: ${diff.flags.length} flag, ${quiz.questions.length} pytań (${diff.model})`);
  return {
    ...p,
    n_tokens: tokens.length,
    ai: {
      model: diff.model || MODEL,
      generated_at: new Date().toISOString(),
      scores: diff.scores,
      flags: diff.flags,
      warnings: diff.warnings,
      quiz: quiz.questions,
    },
  };
}

const todo = passages.filter((p) => !only.length || only.includes(p.id));
const results = await Promise.all(
  todo.map((p) => processPassage(p).catch((e) => { console.error(`✗ ${p.id}: ${e.message}`); return byId[p.id] || { ...p }; })),
);
const merged = passages.map((p) => results.find((r) => r.id === p.id) || byId[p.id] || p);
fs.writeFileSync(outPath, JSON.stringify(merged, null, 1));
const cost = (inTok * 4 + outTok * 20) / 1e6;
console.log(`\nZapisano ${outPath}. Tokeny: ${inTok} in / ${outTok} out ≈ $${cost.toFixed(2)}`);
