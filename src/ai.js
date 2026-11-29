// Klient Claude w przeglądarce (BYOK): klucz użytkownika trzymany tylko w localStorage
// tej przeglądarki i wysyłany wyłącznie do api.anthropic.com.

import * as core from "./ai-core.js";

const KEY = "szybkie-oko:anthropic-key";
const SDK_URL = "https://esm.sh/@anthropic-ai/sdk@1.13.0";

let clientPromise = null;

export const getKey = () => localStorage.getItem(KEY) || "";
export const hasKey = () => !!getKey();
export function setKey(k) {
  if (k) localStorage.setItem(KEY, k.trim());
  else localStorage.removeItem(KEY);
  clientPromise = null;
}

async function client() {
  if (!hasKey()) throw new Error("Brak klucza API — dodaj go w ustawieniach AI.");
  if (!clientPromise) {
    clientPromise = import(SDK_URL).then(({ default: Anthropic }) =>
      new Anthropic({ apiKey: getKey(), dangerouslyAllowBrowser: true, maxRetries: 2 }),
    );
  }
  return clientPromise;
}

function friendly(e) {
  const m = String(e?.message || e);
  if (/401|authentication|invalid x-api-key/i.test(m)) return new Error("Nieprawidłowy klucz API.");
  if (/credit balance/i.test(m)) return new Error("Brak środków na koncie API (credit balance too low).");
  if (/429|rate/i.test(m)) return new Error("Limit zapytań — spróbuj za chwilę.");
  return e instanceof Error ? e : new Error(m);
}

/** Mapa trudności + quiz dla dowolnego tekstu (oba zapytania równolegle). */
export async function analyzeText(tokens) {
  try {
    const c = await client();
    const [diff, quiz] = await Promise.all([core.difficultyMap(c, tokens), core.makeQuiz(c, tokens)]);
    return { scores: diff.scores, flags: diff.flags, warnings: diff.warnings, quiz: quiz.questions, model: diff.model, source: "api-live" };
  } catch (e) {
    throw friendly(e);
  }
}

export { REASONS, MODEL } from "./ai-core.js";
