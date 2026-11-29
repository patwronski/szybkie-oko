// Trener tunelowej prezentacji wzrokowej: wybór tekstu, tempo klasyczne / AI, quiz AI,
// mapa trudności; opcjonalnie tryb adaptacyjny z eye-trackerem (?gaze=1).

import { tokenize, planTimings, renderWord, WordPlayer } from "./prezentacja.js";
import * as ai from "./ai.js";
import { GazeLink, GazeMonitor } from "./gaze-client.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const REASON_PL = {
  rzadkie: "rzadkie słowo", fleksja: "trudna forma fleksyjna", negacja: "negacja", liczba: "liczba / data",
  składnia: "składnia", wieloznaczność: "wieloznaczność", nazwa_własna: "nazwa własna", kluczowe: "słowo kluczowe dla sensu",
};

const S = {
  texts: [],
  current: null, // {id, title, text, tokens, ai:{scores, flags, quiz, source}}
  player: null,
  answers: [],
  lastRun: null,
  gaze: null, // {link}
};

// ---------- teksty ----------
async function init() {
  S.texts = await (await fetch("data/texts.json")).json();
  const sel = $("text-select");
  sel.innerHTML =
    S.texts.filter((t) => t.ai?.scores).map((t) => `<option value="${t.id}">${esc(t.title)}</option>`).join("") +
    `<option value="__custom">✎ Własny tekst (wymaga klucza API)…</option>`;
  sel.onchange = () => selectText(sel.value);
  selectText(sel.value);
  updateAiState();
  $("legend").innerHTML = Array.from({ length: 10 }, (_, s) => `<i style="background:${heatColor(s)}"></i>`).join("");
  if (new URLSearchParams(location.search).has("gaze")) initGaze();
}

function selectText(id) {
  $("custom").classList.toggle("hidden", id !== "__custom");
  if (id === "__custom") {
    S.current = null;
    $("text-info").textContent = "";
    return;
  }
  const t = S.texts.find((x) => x.id === id);
  S.current = { ...t, tokens: tokenize(t.text) };
  $("text-info").textContent = `${S.current.tokens.length} słów · wyniki AI przeliczone wcześniej (${t.ai.model})`;
  resetStage();
}

async function analyzeCustom() {
  const text = $("custom-text").value.trim();
  const tokens = tokenize(text);
  if (tokens.length < 20) return ($("analyze-status").textContent = "Za krótki tekst (min. 20 słów).");
  if (tokens.length > 800) return ($("analyze-status").textContent = "Za długi tekst (max 800 słów).");
  if (!ai.hasKey()) { $("key-dialog").showModal(); return; }
  $("analyze").disabled = true;
  $("analyze-status").textContent = "Claude analizuje trudność słów i układa pytania… (ok. 20–60 s)";
  try {
    const res = await ai.analyzeText(tokens);
    S.current = { id: "custom", title: "Własny tekst", text, tokens, ai: res };
    $("analyze-status").textContent = `Gotowe: ${res.flags.length} trudnych miejsc, ${res.quiz.length} pytań.` + (res.warnings.length ? " (" + res.warnings.join("; ") + ")" : "");
    resetStage();
  } catch (e) {
    $("analyze-status").textContent = "Błąd: " + e.message;
  } finally {
    $("analyze").disabled = false;
  }
}

// ---------- czytanie ----------
const mode = () => document.querySelector("input[name=mode]:checked").value;
const wpm = () => Number($("wpm").value);

function resetStage() {
  S.player?.stop();
  S.player = null;
  $("word").querySelector(".p").textContent = "▶";
  $("word").querySelector(".l").textContent = $("word").querySelector(".r").textContent = "";
  $("progress").style.width = "0";
  $("quiz").classList.add("hidden");
  $("results").classList.add("hidden");
  $("start").innerHTML = 'Start <span class="muted">(spacja)</span>';
}

function start() {
  if (!S.current) { $("analyze-status").textContent = "Najpierw przeanalizuj tekst."; return; }
  resetStage();
  const { tokens, ai: res } = S.current;
  const m = mode(), w = wpm();
  const durations = planTimings(tokens, w, m, res.scores);
  S.gaze?.link.send("trial_start", { passage: S.current.id, mode: m, wpm: w, source: "trainer" });
  S.player = new WordPlayer({
    tokens,
    durations,
    onWord: (t, i, dur) => {
      renderWord($("word"), t);
      $("progress").style.width = ((i + 1) / tokens.length) * 100 + "%";
      S.gaze?.link.send("w", { i, dur: Math.round(dur), text: t.text, sid: t.sid, score: res.scores[i] });
    },
    onEnd: () => {
      const measured = S.player.measuredWpm();
      S.gaze?.link.send("display_end", { measured_wpm: Math.round(measured) });
      S.lastRun = { mode: m, wpm: w, measured };
      setTimeout(showQuiz, 300);
    },
    onState: (st, reason) => {
      $("start").innerHTML = st === "play" ? "Pauza" : st === "end" ? "Od nowa" : "Wznów";
      $("overlay").classList.toggle("hidden", !(st === "pause" && reason && reason !== "user"));
      if (st === "pause" && reason === "away") $("overlay").textContent = "Wróć wzrokiem do słowa…";
      if (st === "pause" && reason === "blink") $("overlay").textContent = "Mrugnięcie — powtarzam słowo";
    },
  });
  S.player.play();
}

function toggle() {
  const p = S.player;
  if (!p || (!p.playing && p.idx >= p.tokens.length)) return start();
  if (p.playing) p.pause("user");
  else p.resume();
}

// ---------- quiz i wyniki ----------
function showQuiz() {
  const quiz = S.current.ai.quiz;
  S.answers = [];
  const box = $("quiz");
  box.classList.remove("hidden");
  let k = 0;
  const render = () => {
    const q = quiz[k];
    const order = q.options.map((_, j) => j);
    for (let a = order.length - 1; a > 0; a--) { const b = Math.floor(Math.random() * (a + 1)); [order[a], order[b]] = [order[b], order[a]]; }
    box.innerHTML = `<p class="muted small">Pytanie ${k + 1}/${quiz.length}</p><p class="quiz-q">${esc(q.question)}</p>
      <div class="quiz-opts">${order.map((o, j) => `<button data-j="${j}"><span class="k">${j + 1}</span>${esc(q.options[o])}</button>`).join("")}</div>
      <p id="q-expl" class="muted small"></p>`;
    const buttons = [...box.querySelectorAll(".quiz-opts button")];
    const answer = (pos) => {
      if (S.answers.length > k) return;
      const j = order[pos];
      S.answers.push(j);
      buttons[order.indexOf(q.correct)].classList.add("correct");
      if (j !== q.correct) buttons[pos].classList.add("wrong");
      $("q-expl").textContent = q.explanation;
      setTimeout(() => { k++; k < quiz.length ? render() : showResults(); }, j === q.correct ? 900 : 2200);
    };
    buttons.forEach((b) => (b.onclick = () => answer(Number(b.dataset.j))));
    box.onkeydown = null;
    S.quizKey = (e) => { const j = Number(e.key) - 1; if (j >= 0 && j < q.options.length) answer(j); };
  };
  render();
  box.scrollIntoView({ behavior: "smooth", block: "center" });
}

function showResults() {
  S.quizKey = null;
  $("quiz").classList.add("hidden");
  const quiz = S.current.ai.quiz;
  const ok = S.answers.filter((a, k) => a === quiz[k].correct).length;
  const pct = ok / quiz.length;
  $("r-score").textContent = `${ok}/${quiz.length}`;
  $("r-wpm").textContent = `${S.lastRun.wpm}`;
  $("r-measured").textContent = `${Math.round(S.lastRun.measured)}`;
  $("r-eff").textContent = `${Math.round(S.lastRun.measured * pct)}`;
  renderHeat();
  $("results").classList.remove("hidden");
  $("results").scrollIntoView({ behavior: "smooth", block: "start" });
}

function heatColor(s) { return `rgba(229, 72, 77, ${(s / 9) * 0.85})`; }

function renderHeat() {
  const { tokens, ai: res } = S.current;
  const flags = Object.fromEntries(res.flags.map((f) => [f.i, f]));
  const wrongSids = new Set(S.current.ai.quiz.filter((q, k) => S.answers[k] !== q.correct).map((q) => q.sentence_id));
  $("heat").innerHTML = tokens.map((t, i) => {
    const f = flags[i];
    const title = `trudność ${res.scores[i]}/9` + (f ? ` — ${REASON_PL[f.reason] || f.reason}: ${f.note}` : "");
    const style = `background:${heatColor(res.scores[i])};${wrongSids.has(t.sid) ? "text-decoration:underline wavy #f5a524;" : ""}`;
    return `<span class="${f ? "flag" : ""}" style="${style}" title="${esc(title)}">${esc(t.text)}</span>`;
  }).join(" ");
  if (wrongSids.size) $("heat").insertAdjacentHTML("beforeend", `<br><span class="muted small">Falista linia = zdanie, w którym pomyliłeś odpowiedź.</span>`);
}

// ---------- ustawienia AI ----------
function updateAiState() { $("ai-state").textContent = ai.hasKey() ? "klucz ✓" : "demo"; }

// ---------- tryb adaptacyjny ----------
async function initGaze() {
  $("gaze-panel").classList.remove("hidden");
  const link = new GazeLink(new URLSearchParams(location.search).get("ws") || "ws://127.0.0.1:8765");
  const counts = { blink: 0, away: 0, regression: 0 };
  S.gaze = { link };
  const bump = (kind) => {
    counts[kind]++;
    $("gaze-counts").textContent = `mrugnięcia: ${counts.blink} · odwrócenia wzroku: ${counts.away} · fantomowe regresje: ${counts.regression}`;
  };
  let blinkIdx = null, rewoundSid = null;
  const monitor = new GazeMonitor({
    getTarget: () => {
      const r = $("word").querySelector(".p").getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, halfW: innerWidth * 0.25, halfH: r.height };
    },
    onEvent: (ev) => {
      const p = S.player;
      link.send("gaze_event", { kind: ev.type });
      if (ev.type === "blink_start") {
        bump("blink");
        if (p?.playing && $("g-blink").checked) { blinkIdx = Math.max(0, p.idx - 1); p.pause("blink"); }
      } else if (ev.type === "blink_end") {
        if (blinkIdx != null && p && !p.playing) p.resume(blinkIdx);
        blinkIdx = null;
      } else if (ev.type === "away") {
        bump("away");
        if (p?.playing && $("g-away").checked) p.pause("away");
      } else if (ev.type === "return") {
        if (p && !p.playing && p.idx < p.tokens.length && blinkIdx == null && !$("overlay").classList.contains("hidden")) p.resume();
      } else if (ev.type === "regression") {
        bump("regression");
        const sid = p?.tokens[Math.max(0, p.idx - 1)]?.sid;
        if (p?.playing && $("g-regress").checked && sid !== rewoundSid) { rewoundSid = sid; p.rewindSentence(); }
      }
    },
  });
  link.on("status", (s) => {
    $("gaze-status").textContent = s.open ? `połączony: ${s.info?.model}` : "rozłączony";
    $("gaze-status").className = "pill " + (s.open ? "ok" : "bad");
  });
  link.on("gaze", (g) => {
    monitor.push(g);
    if ($("g-dot").checked && g.valid) {
      $("dot").classList.remove("hidden");
      $("dot").style.left = g.x * innerWidth + "px";
      $("dot").style.top = g.y * innerHeight + "px";
    } else if (!$("g-dot").checked) $("dot").classList.add("hidden");
  });
  try {
    await link.connect();
    link.newSession("trener");
  } catch {
    $("gaze-status").textContent = "brak gaze_server.py na " + link.url;
  }
}

// ---------- zdarzenia UI ----------
$("wpm").oninput = () => ($("wpm-val").textContent = $("wpm").value);
$("start").onclick = toggle;
$("analyze").onclick = analyzeCustom;
$("fullscreen").onclick = () => $("stage").requestFullscreen?.();
$("ai-settings").onclick = () => { $("key-input").value = ai.getKey(); $("key-dialog").showModal(); };
$("key-cancel").onclick = () => $("key-dialog").close();
$("key-save").onclick = () => { ai.setKey($("key-input").value); updateAiState(); $("key-dialog").close(); };
$("key-remove").onclick = () => { ai.setKey(""); $("key-input").value = ""; updateAiState(); $("key-dialog").close(); };
addEventListener("keydown", (e) => {
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) || $("key-dialog").open) return;
  if (S.quizKey) return S.quizKey(e);
  if (e.key === " ") { e.preventDefault(); toggle(); }
  if (e.key === "Escape") resetStage();
});

init().catch((e) => ($("text-info").textContent = "Błąd wczytywania tekstów: " + e.message));
