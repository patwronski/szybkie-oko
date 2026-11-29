// Sesja badawcza: walidacja → trening → 8 tekstów (klasyczne vs AI, to samo średnie WPM)
// → quiz po każdym → walidacja końcowa. Zdarzenia idą do gaze_server.py
// (stemplowane zegarem eye-trackera) i do lokalnej kopii zapasowej (pobierana na końcu).

import { tokenize, planTimings, renderWord, WordPlayer, sentences } from "./prezentacja.js";
import { GazeLink } from "./gaze-client.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const state = { link: null, texts: [], events: [], gaze: [], aborted: false };

// ---------- dane ----------
async function loadTexts() {
  const res = await fetch("data/texts.json", { cache: "no-store" });
  state.texts = await res.json();
  const study = state.texts.filter((t) => t.role === "study");
  const missing = state.texts.filter((t) => !t.ai?.scores || !t.ai?.quiz?.length).map((t) => t.id);
  $("texts").textContent = missing.length
    ? `⚠ Brak wyników AI dla: ${missing.join(", ")} — uruchom tools/precompute.mjs`
    : `Teksty: ${study.length} badawczych + trening, wyniki AI: ${state.texts[0].ai.model} (${state.texts[0].ai.source || "api"})`;
  $("start").disabled = $("start-nogaze").disabled = missing.length > 0;
}

// ---------- połączenie ----------
let rateCount = 0, validCount = 0;
async function connect() {
  state.link = new GazeLink($("url").value);
  state.link.on("status", (s) => {
    $("status").textContent = s.open ? `połączony: ${s.info?.model ?? "?"} @ ${s.info?.frequency ?? "?"} Hz` : "rozłączony";
    $("status").className = "pill " + (s.open ? "ok" : "bad");
    if (s.file) $("file").textContent = "Plik sesji: " + s.file;
  });
  state.link.on("gaze", (g) => {
    rateCount++; if (g.valid) validCount++;
    state.gaze.push([g.t, g.x, g.y]);
    if (!$("dot").classList.contains("hidden") && g.valid) {
      $("dot").style.left = g.x * innerWidth + "px";
      $("dot").style.top = g.y * innerHeight + "px";
    }
  });
  try {
    await state.link.connect();
  } catch {
    $("status").textContent = "brak połączenia — czy gaze_server.py działa?";
  }
}
setInterval(() => {
  if (rateCount) $("rate").textContent = `${rateCount} próbek/s, ważne ${Math.round((100 * validCount) / rateCount)}%`;
  rateCount = validCount = 0;
}, 1000);

function log(type, data = {}) {
  const ev = state.link ? state.link.send(type, data) : { type, client_t: performance.now(), ...data };
  state.events.push(ev);
  return ev;
}

// ---------- ekran ----------
function show(what) {
  const stage = $("stage");
  stage.classList.remove("hidden");
  for (const id of ["word", "fix", "msg", "quiz"]) $(id).classList.toggle("hidden", id !== what);
  stage.querySelectorAll(".reticle").forEach((r) => r.classList.toggle("hidden", what !== "word" && what !== "fix"));
}
function message(html) { $("msg").innerHTML = html; show("msg"); }

function waitKey(keys) {
  return new Promise((resolve) => {
    const h = (e) => {
      if (e.key === "Escape") { state.aborted = true; }
      if (state.aborted || keys.includes(e.key)) {
        removeEventListener("keydown", h);
        e.preventDefault();
        resolve(e.key);
      }
    };
    addEventListener("keydown", h);
  });
}
const checkAbort = () => { if (state.aborted) throw new Error("abort"); };

// ---------- bloki ----------
async function validation(label) {
  message(`<p>Walidacja ${label === "start" ? "początkowa" : "końcowa"}.<br>Patrz na środek każdej czerwonej kropki, aż zniknie.</p><p class="muted">Naciśnij <kbd>spację</kbd></p>`);
  await waitKey([" "]); checkAbort();
  $("msg").classList.add("hidden");
  $("stage").querySelectorAll(".reticle").forEach((r) => r.classList.add("hidden"));
  log("validation_start", { label });
  const pts = [];
  for (const y of [0.1, 0.5, 0.9]) for (const x of [0.1, 0.5, 0.9]) pts.push([x, y]);
  pts.sort(() => Math.random() - 0.5);
  const dot = document.createElement("div");
  dot.className = "val-dot";
  document.body.appendChild(dot);
  for (const [x, y] of pts) {
    dot.style.transition = "none";
    dot.style.transform = "scale(2.2)";
    dot.style.left = x * 100 + "vw";
    dot.style.top = y * 100 + "vh";
    await sleep(30);
    dot.style.transition = "transform 1.2s ease-in";
    dot.style.transform = "scale(1)";
    log("val_point", { label, x, y });
    await sleep(1600);
    log("val_point_end", { label, x, y });
    checkAbort();
  }
  dot.remove();
  log("validation_end", { label });
}

function wordGeometry() {
  const el = $("word");
  const rects = [...el.children].map((s) => {
    const r = document.createRange();
    r.selectNodeContents(s);
    return r.getBoundingClientRect();
  });
  const nonEmpty = rects.filter((r) => r.width > 0);
  const left = Math.min(...nonEmpty.map((r) => r.left)), right = Math.max(...nonEmpty.map((r) => r.right));
  const top = Math.min(...nonEmpty.map((r) => r.top)), bottom = Math.max(...nonEmpty.map((r) => r.bottom));
  const f = (v) => Math.round(v * 1e4) / 1e4;
  const p = rects[1];
  return {
    bb: [f(left / innerWidth), f(top / innerHeight), f((right - left) / innerWidth), f((bottom - top) / innerHeight)],
    pv: [f(p.left / innerWidth), f(p.top / innerHeight), f(p.width / innerWidth), f(p.height / innerHeight)],
  };
}

async function readPassage(trial, text, mode, wpm) {
  const tokens = tokenize(text.text);
  const durations = planTimings(tokens, wpm, mode, text.ai.scores);
  log("trial_start", { trial, passage: text.id, mode, wpm, n_tokens: tokens.length, n_sentences: sentences(tokens).length });
  // punkt fiksacji w miejscu pivotu
  show("fix");
  log("fixation", { trial });
  await sleep(1000);
  renderWord($("word"), null);
  show("word");
  await new Promise((done) => {
    const onEsc = (e) => { if (e.key === "Escape") { state.aborted = true; player.stop(); resolve(); } };
    const resolve = () => { removeEventListener("keydown", onEsc); done(); };
    const player = (state.lastPlayer = new WordPlayer({
      tokens,
      durations,
      onWord: (t, i, dur) => {
        renderWord($("word"), t);
        const g = wordGeometry();
        log("w", { trial, i, dur: Math.round(dur), text: t.text, sid: t.sid, score: text.ai.scores[i], ...g });
      },
      onEnd: resolve,
    }));
    player.play();
    addEventListener("keydown", onEsc);
  });
  renderWord($("word"), null);
  log("display_end", { trial, measured_wpm: Math.round(state.lastPlayer?.measuredWpm() || 0) });
  checkAbort();
}

async function quiz(trial, text) {
  const results = [];
  for (let k = 0; k < text.ai.quiz.length; k++) {
    const q = text.ai.quiz[k];
    // kolejność opcji losowana przy wyświetlaniu (pozycja poprawnej odpowiedzi nie jest przewidywalna)
    const order = q.options.map((_, j) => j);
    for (let a = order.length - 1; a > 0; a--) { const b = Math.floor(Math.random() * (a + 1)); [order[a], order[b]] = [order[b], order[a]]; }
    $("quiz").innerHTML = `<p class="muted small">Pytanie ${k + 1}/${text.ai.quiz.length}</p>
      <p class="quiz-q">${esc(q.question)}</p>
      <div class="quiz-opts">${order.map((o, j) => `<button data-j="${j}"><span class="k">${j + 1}</span>${esc(q.options[o])}</button>`).join("")}</div>`;
    show("quiz");
    const t0 = performance.now();
    log("question", { trial, q: k, sentence_id: q.sentence_id });
    const keys = q.options.map((_, j) => String(j + 1));
    const choice = await new Promise((resolve) => {
      const h = (e) => { if (keys.includes(e.key)) { removeEventListener("keydown", h); resolve(Number(e.key) - 1); } if (e.key === "Escape") { state.aborted = true; removeEventListener("keydown", h); resolve(null); } };
      addEventListener("keydown", h);
      $("quiz").querySelectorAll("button").forEach((b) => (b.onclick = () => { removeEventListener("keydown", h); resolve(Number(b.dataset.j)); }));
    });
    checkAbort();
    const original = choice == null ? null : order[choice];
    const correct = original === q.correct;
    results.push(correct);
    log("answer", { trial, q: k, sentence_id: q.sentence_id, choice: original, shown_pos: choice, order, correct, rt: Math.round(performance.now() - t0) });
  }
  // subiektywna trudność
  $("quiz").innerHTML = `<p class="quiz-q">Jak trudny był ten tekst do zrozumienia?</p>
    <p class="muted">1 = bardzo łatwy … 5 = bardzo trudny (naciśnij klawisz)</p>`;
  show("quiz");
  const rating = await waitKey(["1", "2", "3", "4", "5"]);
  checkAbort();
  log("rating", { trial, difficulty: Number(rating) });
  return results;
}

// ---------- plan sesji ----------
function seededRandom(seedStr) {
  let h = 1779033703 ^ seedStr.length;
  for (const c of seedStr) h = Math.imul(h ^ c.charCodeAt(0), 3432918353), (h = (h << 13) | (h >>> 19));
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function planTrials(pid) {
  const rnd = seededRandom(pid);
  const study = state.texts.filter((t) => t.role === "study");
  for (let i = study.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [study[i], study[j]] = [study[j], study[i]]; }
  const startAi = rnd() < 0.5;
  // ABBA ABBA — równoważy efekt zmęczenia między warunkami
  const pattern = [0, 1, 1, 0, 0, 1, 1, 0];
  return study.map((t, k) => ({ text: t, mode: (pattern[k % 8] ^ startAi) ? "ai" : "classic" }));
}

async function run(useGaze) {
  const pid = $("pid").value.trim() || "P01";
  const wpm = Number($("wpm").value) || 450;
  if (useGaze && !state.link?.open) { alert("Brak połączenia z gaze_server.py"); return; }
  await document.documentElement.requestFullscreen?.().catch(() => {});
  await sleep(400);
  if (useGaze && !document.fullscreenElement) {
    // PRD-02 §8: współrzędne wzroku zakładają pełny ekran — bez niego nie startujemy
    alert("Pełny ekran się nie włączył. Kliknij Start jeszcze raz (albo F11) — bez pełnego ekranu dane wzroku nie pasują do słów.");
    return;
  }
  $("setup").classList.add("hidden");
  $("dot").classList.add("hidden");
  document.body.style.cursor = "none";
  const trials = planTrials(pid);
  state.link?.newSession(pid);
  await sleep(300);
  log("session_start", {
    pid, wpm, with_gaze: useGaze,
    screen: { w: screen.width, h: screen.height, iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, fullscreen: !!document.fullscreenElement },
    ua: navigator.userAgent,
    plan: trials.map((t) => ({ passage: t.text.id, mode: t.mode })),
    ai_model: trials[0].text.ai.model,
  });
  const score = { ai: [], classic: [] };
  try {
    await validation("start");
    message(`<p>Teraz zobaczysz teksty wyświetlane słowo po słowie w tempie ${wpm} słów/min.</p>
      <p>Patrz na <b style="color:var(--accent)">czerwoną literę</b>. Nie da się cofnąć — po prostu czytaj dalej.</p>
      <p>Po każdym tekście odpowiesz na 4 pytania klawiszami <kbd>1</kbd>–<kbd>4</kbd>.</p>
      <p class="muted">Najpierw krótki trening. Naciśnij <kbd>spację</kbd></p>`);
    await waitKey([" "]); checkAbort();
    const practice = state.texts.find((t) => t.role === "practice");
    if (practice) { await readPassage(-1, practice, "classic", wpm); await quiz(-1, practice); }

    for (let k = 0; k < trials.length; k++) {
      if (k === 4) {
        message(`<p>Przerwa. Odpocznij chwilę, nie ruszaj głową za bardzo.</p><p class="muted">Gdy będziesz gotowy, naciśnij <kbd>spację</kbd></p>`);
        log("break_start");
        await waitKey([" "]); checkAbort();
        log("break_end");
      }
      message(`<p>Tekst ${k + 1} z ${trials.length}</p><p class="muted">Naciśnij <kbd>spację</kbd>, gdy będziesz gotowy</p>`);
      await waitKey([" "]); checkAbort();
      await readPassage(k, trials[k].text, trials[k].mode, wpm);
      const r = await quiz(k, trials[k].text);
      score[trials[k].mode].push(...r);
      log("trial_end", { trial: k });
    }
    await validation("end");
    log("session_end", { completed: true });
  } catch (e) {
    log("session_end", { completed: false, reason: String(e.message || e) });
  }
  document.body.style.cursor = "";
  const pct = (a) => (a.length ? Math.round((100 * a.filter(Boolean).length) / a.length) + "%" : "—");
  const ended = state.events.filter((e) => e.type === "trial_end").length;
  const summary = `Ukończone teksty: ${ended}/${trials.length} · zdarzenia: ${state.events.length} · odebrane próbki wzroku: ${state.gaze.length}`;
  log("session_summary", { trials_completed: ended, events: state.events.length, gaze_samples_received: state.gaze.length });
  downloadBackup(pid);
  message(`<p>Koniec sesji. Dziękuję!</p>
    <p>Poprawne odpowiedzi — tempo klasyczne: <b>${pct(score.classic)}</b>, tempo AI: <b>${pct(score.ai)}</b></p>
    <p class="small">${summary}</p>
    <p class="muted small">Kopia zapasowa zdarzeń została pobrana. Plik z eye-trackera: ${esc(state.link?.file || "—")}</p>
    <p class="muted small">Skopiuj oba pliki w dwa miejsca, zanim oddasz urządzenie.</p>`);
  document.exitFullscreen?.().catch(() => {});
}

function downloadBackup(pid) {
  const blob = new Blob([JSON.stringify({ pid, saved_at: new Date().toISOString(), events: state.events, gaze: state.gaze })], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `backup_${pid}_${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  a.click();
}

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

// ---------- start ----------
$("connect").onclick = connect;
$("start").onclick = () => run(true);
$("start-nogaze").onclick = () => run(false);
$("showgaze").onchange = (e) => $("dot").classList.toggle("hidden", !e.target.checked);
loadTexts().catch((e) => ($("texts").textContent = "Błąd wczytywania data/texts.json: " + e.message));
connect();
