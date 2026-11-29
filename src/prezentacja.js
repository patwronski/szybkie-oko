// Silnik tunelowej prezentacji wzrokowej: tokenizacja polskiego tekstu, punkt pivot (ORP),
// dwa tryby tempa (klasyczne i AI) o tym samym średnim tempie, odtwarzacz.
// Czysty moduł ES: działa w przeglądarce i w Node (tools/precompute.mjs).

// Skróty, po których zdanie NIGDY się nie kończy (zwykle stoi po nich dalsza część zdania, także nazwa własna)
const ABBREV_INNER = new Set([
  "np", "m.in", "tzw", "tj", "ok", "św", "w", "wg", "dr", "prof", "mgr", "inż",
  "ul", "al", "pl", "nr", "ds", "zob", "por", "jw", "ang", "łac", "gr", "ks",
]);
// Skróty, które mogą kończyć zdanie (wtedy po nich stoi wielka litera)
const ABBREV_FINAL = new Set(["r", "itd", "itp", "str", "tys", "mln", "mld", "godz", "min", "cd", "wyd"]);

const LETTER = /[\p{L}\p{N}]/u;

/** Dzieli tekst na tokeny-słowa z przypisaną interpunkcją i numerem zdania. */
export function tokenize(text) {
  const raw = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const tokens = [];
  let sid = 0;
  for (let i = 0; i < raw.length; i++) {
    const t = raw[i];
    const first = [...t].findIndex((c) => LETTER.test(c));
    const chars = [...t];
    let last = -1;
    for (let k = chars.length - 1; k >= 0; k--) if (LETTER.test(chars[k])) { last = k; break; }
    const core = first === -1 ? t : chars.slice(first, last + 1).join("");
    const trailing = first === -1 ? "" : chars.slice(last + 1).join("");
    const isNumber = /^\p{N}+([.,]\p{N}+)?$/u.test(core);
    const lower = core.toLowerCase();
    const dotted = trailing.startsWith(".");
    const abbrevInner = dotted && ABBREV_INNER.has(lower);
    const abbrev = dotted && (abbrevInner || ABBREV_FINAL.has(lower));
    const next = raw[i + 1];
    const nextStartsUpper = next ? /^[„"(«]*\p{Lu}/u.test(next) : true;
    let endsSentence = /[.!?…]["”»)]*$/.test(t);
    // Skrót ("np.", "r.") kończy zdanie tylko jeśli po nim stoi wielka litera
    if (endsSentence && abbrevInner && next) endsSentence = false;
    if (endsSentence && abbrev && !nextStartsUpper) endsSentence = false;
    if (endsSentence && isNumber && trailing === "." && !nextStartsUpper) endsSentence = false;
    tokens.push({
      i: tokens.length,
      text: t,
      core,
      len: [...core].length,
      sid,
      pause: endsSentence ? "sentence" : /[,;:–—-]["”»)]*$/.test(t) ? "clause" : null,
      isNumber,
      orp: orpIndex(t),
    });
    if (endsSentence) sid++;
  }
  return tokens;
}

/** Grupuje tokeny w zdania: [{id, text, tokenStart, tokenEnd}] */
export function sentences(tokens) {
  const out = [];
  for (const t of tokens) {
    if (!out[t.sid]) out[t.sid] = { id: t.sid, words: [], tokenStart: t.i, tokenEnd: t.i };
    out[t.sid].words.push(t.text);
    out[t.sid].tokenEnd = t.i;
  }
  return out.map((s) => ({ id: s.id, text: s.words.join(" "), tokenStart: s.tokenStart, tokenEnd: s.tokenEnd }));
}

/**
 * Klasyczna pozycja ORP (pivot) wg długości rdzenia słowa, liczona
 * w znakach pełnego tokenu (z pominięciem otwierającej interpunkcji).
 */
export function orpIndex(text) {
  const chars = [...text];
  const first = chars.findIndex((c) => LETTER.test(c));
  if (first === -1) return 0;
  let n = 0;
  for (let k = first; k < chars.length; k++) if (LETTER.test(chars[k])) n++;
  const off = n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;
  return first + off;
}

/** Klasyczne wagi czasu: długość słowa, liczby, interpunkcja. */
export function classicWeights(tokens) {
  return tokens.map((t) => {
    let w = 1;
    if (t.len > 6) w += 0.04 * (t.len - 6);
    if (t.isNumber) w += 0.3;
    if (t.pause === "clause") w += 0.5;
    if (t.pause === "sentence") w += 1.0;
    return w;
  });
}

export const AI_ALPHA = 1.5;

/**
 * Wagi AI: klasyczne × (1 + α·(d − średnie d)), gdzie d = trudność 0..1 od Claude.
 * Po normalizacji całkowity czas jest taki sam jak w trybie klasycznym.
 */
export function aiWeights(tokens, scores, alpha = AI_ALPHA) {
  const base = classicWeights(tokens);
  const d = tokens.map((_, i) => (scores[i] ?? 0) / 9);
  const mean = d.reduce((a, b) => a + b, 0) / (d.length || 1);
  return base.map((w, i) => Math.max(0.4 * w, w * (1 + alpha * (d[i] - mean))));
}

/** Zamienia wagi na czasy [ms] tak, by średnie tempo == wpm. */
export function durationsFromWeights(weights, wpm) {
  const total = (60000 / wpm) * weights.length;
  const sum = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => (w / sum) * total);
}

export function planTimings(tokens, wpm, mode = "classic", scores = null) {
  const weights = mode === "ai" && scores ? aiWeights(tokens, scores) : classicWeights(tokens);
  return durationsFromWeights(weights, wpm);
}

/** Renderuje słowo w elemencie z trzema dziećmi .l .p .r (pivot zawsze na środku). */
export function renderWord(el, token) {
  const chars = [...(token?.text ?? "")];
  const p = token ? token.orp : 0;
  el.querySelector(".l").textContent = chars.slice(0, p).join("");
  el.querySelector(".p").textContent = chars[p] ?? "";
  el.querySelector(".r").textContent = chars.slice(p + 1).join("");
}

/**
 * Odtwarzacz: planuje wyświetlenia na bezwzględnych czasach (bez dryfu),
 * obsługuje pauzę, wznowienie, przewijanie do początku zdania.
 */
export class WordPlayer {
  constructor({ tokens, durations, onWord, onEnd, onState }) {
    this.tokens = tokens;
    this.durations = durations;
    this.onWord = onWord || (() => {});
    this.onEnd = onEnd || (() => {});
    this.onState = onState || (() => {});
    this.idx = 0;
    this.timer = null;
    this.playing = false;
    this.nextAt = 0;
    this.playedMs = 0; // czas faktycznego wyświetlania (bez pauz) — do pomiaru tempa
    this._playStart = 0;
  }
  /** Zmierzone tempo [słowa/min] na podstawie faktycznego czasu wyświetlania. */
  measuredWpm() {
    const ms = this.playedMs + (this.playing ? performance.now() - this._playStart : 0);
    return ms > 0 ? this.tokens.length / (ms / 60000) : 0;
  }
  play() {
    if (this.playing || this.idx >= this.tokens.length) return;
    this.playing = true;
    this._playStart = performance.now();
    this.onState("play");
    this.nextAt = performance.now();
    this._tick();
  }
  _tick() {
    if (!this.playing) return;
    if (this.idx >= this.tokens.length) {
      this.playing = false;
      this.playedMs += performance.now() - this._playStart;
      this.onState("end");
      this.onEnd();
      return;
    }
    const i = this.idx;
    this.onWord(this.tokens[i], i, this.durations[i]);
    this.idx++;
    this.nextAt += this.durations[i];
    this.timer = setTimeout(() => this._tick(), Math.max(0, this.nextAt - performance.now()));
  }
  pause(reason = "user") {
    if (!this.playing) return;
    this.playing = false;
    this.playedMs += performance.now() - this._playStart;
    clearTimeout(this.timer);
    this.onState("pause", reason);
  }
  /** Wznów od podanego indeksu (domyślnie od bieżącego słowa, czyli powtarza ostatnie). */
  resume(fromIdx = Math.max(0, this.idx - 1)) {
    this.idx = fromIdx;
    this.play();
  }
  rewindSentence() {
    const cur = this.tokens[Math.max(0, this.idx - 1)];
    if (!cur) return;
    const start = this.tokens.findIndex((t) => t.sid === cur.sid);
    this.idx = start;
  }
  stop() {
    if (this.playing) this.playedMs += performance.now() - this._playStart;
    this.playing = false;
    clearTimeout(this.timer);
  }
}
