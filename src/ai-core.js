// Wspólna logika AI (przeglądarka + Node): prompty, schematy JSON, walidacja.
// Każda funkcja dostaje gotowego klienta Anthropic (SDK @anthropic-ai/sdk).

import { sentences } from "./prezentacja.js";

export const MODEL = "claude-opus-5-5";

export const REASONS = [
  "rzadkie", "fleksja", "negacja", "liczba", "składnia", "wieloznaczność", "nazwa_własna", "kluczowe",
];

const DIFFICULTY_SCHEMA = {
  type: "object",
  properties: {
    scores: { type: "array", items: { type: "integer" } },
    flags: {
      type: "array",
      items: {
        type: "object",
        properties: {
          i: { type: "integer" },
          reason: { type: "string", enum: REASONS },
          note: { type: "string" },
        },
        required: ["i", "reason", "note"],
        additionalProperties: false,
      },
    },
  },
  required: ["scores", "flags"],
  additionalProperties: false,
};

const QUESTION_ITEM = {
  type: "object",
  properties: {
    question: { type: "string" },
    options: { type: "array", items: { type: "string" } },
    correct: { type: "integer" },
    sentence_id: { type: "integer" },
    explanation: { type: "string" },
  },
  required: ["question", "options", "correct", "sentence_id", "explanation"],
  additionalProperties: false,
};

const QUIZ_SCHEMA = {
  type: "object",
  properties: { questions: { type: "array", items: QUESTION_ITEM } },
  required: ["questions"],
  additionalProperties: false,
};

async function callJSON(client, { system, user, schema, effort = "medium", maxTokens = 16000 }) {
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort, format: { type: "json_schema", schema } },
    system,
    messages: [{ role: "user", content: user }],
  });
  if (res.stop_reason === "refusal") throw new Error("Model odmówił odpowiedzi (refusal).");
  if (res.stop_reason === "max_tokens") throw new Error("Odpowiedź ucięta (max_tokens).");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return { data: JSON.parse(text), usage: res.usage, model: res.model };
}

// ---------- 1. Mapa trudności ----------

const DIFFICULTY_SYSTEM = `Jesteś psycholingwistą specjalizującym się w czytaniu po polsku.
Przewidujesz trudność przetwarzania każdego słowa dla dorosłego, biegle czytającego Polaka,
który widzi tekst metodą tunelowej prezentacji wzrokowej: jedno słowo naraz, w jednym miejscu ekranu, ok. 450 słów/min,
bez możliwości cofnięcia wzroku.

Oceń każde słowo liczbą całkowitą 0–9: jak bardzo czytelnik "potknie się" na tym słowie —
potrzebowałby więcej czasu, chciałby wrócić wzrokiem albo straci wątek, jeśli słowo minie za szybko.

Bierz pod uwagę:
- rzadkość słowa i jego formy (rzadkie: słownictwo specjalistyczne, archaizmy),
- złożoność fleksyjną (długie formy, rzadkie przypadki, imiesłowy, złożenia),
- negację, która odwraca sens zdania ("nie", "nigdy", "bynajmniej"),
- liczby, daty, jednostki,
- nazwy własne, zwłaszcza obce,
- składnię: szyk przestawny, wtrącenia, zdania podrzędne, momenty rozstrzygnięcia niejednoznaczności,
- słowa kluczowe dla sensu, od których zależy zrozumienie zdania.

Kalibracja: słowa funkcyjne i przewidywalne zwykle 0–2; typowe słowa treściowe 2–4;
tylko ok. 10–15% słów dostaje 6 lub więcej. Używaj całej skali.
Zwróć DOKŁADNIE tyle ocen w "scores", ile jest ponumerowanych słów, w tej samej kolejności.
W "flags" wypisz najtrudniejsze słowa (ok. 10%, z oceną ≥ 6): indeks, główny powód i krótką notkę po polsku (max 8 słów).`;

export async function difficultyMap(client, tokens) {
  const numbered = tokens.map((t) => `${t.i}:${t.text}`).join(" ");
  const user = `Liczba słów: ${tokens.length}.\n\nTekst (indeks:słowo):\n${numbered}`;
  const { data, usage, model } = await callJSON(client, {
    system: DIFFICULTY_SYSTEM,
    user,
    schema: DIFFICULTY_SCHEMA,
    effort: "medium",
  });
  return { ...validateDifficulty(data, tokens.length), usage, model };
}

export function validateDifficulty(data, n) {
  const warnings = [];
  let scores = (data.scores || []).map((s) => Math.max(0, Math.min(9, Math.round(Number(s) || 0))));
  if (scores.length !== n) {
    warnings.push(`scores: ${scores.length} zamiast ${n}`);
    scores = scores.length > n ? scores.slice(0, n) : scores.concat(Array(n - scores.length).fill(2));
  }
  const flags = (data.flags || []).filter((f) => Number.isInteger(f.i) && f.i >= 0 && f.i < n && REASONS.includes(f.reason));
  return { scores, flags, warnings };
}

// ---------- 2. Quiz zakotwiczony w zdaniach ----------

const QUIZ_SYSTEM = `Tworzysz krótkie testy rozumienia tekstu po polsku dla trenera szybkiego czytania (tunelowa prezentacja wzrokowa).
Zasady:
- Dokładnie 4 pytania jednokrotnego wyboru, każde z 4 opcjami; "correct" to indeks poprawnej opcji (0–3).
- Każde pytanie dotyczy JEDNEGO konkretnego zdania; podaj jego numer w "sentence_id".
- Pytania z różnych zdań, rozłożone na cały tekst (początek, środek, koniec).
- Sprawdzaj zrozumienie szczegółów i sensu (liczby, negacje, kto/co/dlaczego), nie wiedzę ogólną:
  odpowiedź musi wynikać z tekstu.
- Dystraktory wiarygodne, podobnej długości, bez "wszystkie powyższe".
- Poprawna odpowiedź na losowej pozycji.
- "explanation": jedno zdanie, dlaczego odpowiedź jest poprawna.`;

export async function makeQuiz(client, tokens, count = 4) {
  const sents = sentences(tokens);
  const user = `Tekst podzielony na zdania:\n${sents.map((s) => `[${s.id}] ${s.text}`).join("\n")}\n\nUłóż ${count} pytania.`;
  const { data, usage, model } = await callJSON(client, {
    system: QUIZ_SYSTEM,
    user,
    schema: QUIZ_SCHEMA,
    effort: "medium",
  });
  return { questions: validateQuiz(data.questions, sents.length), usage, model };
}

export function validateQuiz(questions, nSentences) {
  return (questions || []).filter(
    (q) =>
      Array.isArray(q.options) && q.options.length >= 2 &&
      Number.isInteger(q.correct) && q.correct >= 0 && q.correct < q.options.length &&
      Number.isInteger(q.sentence_id) && q.sentence_id >= 0 && q.sentence_id < nSentences,
  );
}
