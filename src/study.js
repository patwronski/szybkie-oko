// Strona badania: wszystkie liczby z data/results.json i data/sessions/PAT.json (PRD-03 §3, kryterium 4).
// Wykresy: SVG bez bibliotek, zgodnie ze skillem dataviz (cienkie znaczniki, legenda, podpowiedzi, tabele).

import { orpIndex, renderWord } from "./prezentacja.js?v=4";

const V = "4"; // wersja plików danych (omija starą pamięć podręczną przeglądarki)

const $ = (id) => document.getElementById(id);
const SVGNS = "http://www.w3.org/2000/svg";
const css = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();

// ---------- formatowanie (polskie: przecinek dziesiętny, prawdziwy minus) ----------
const num = (v, d = 1) => Number(v).toFixed(d).replace(".", ",").replace("-", "−");
const signed = (v, d = 3) => (v > 0 ? "+" : "") + num(v, d);
const ci = (a, d = 3) => `${signed(a[0], d)} … ${signed(a[1], d)}`;
const pct = (a, b) => Math.round((100 * a) / b);
const MODE = { ai: "tempo AI", classic: "tempo klasyczne" };
const REASON = { rzadkie: "rzadkie słowo", fleksja: "forma fleksyjna", negacja: "negacja", liczba: "liczba", składnia: "składnia", wieloznaczność: "wieloznaczność", nazwa_własna: "nazwa własna", kluczowe: "słowo kluczowe" };

function el(tag, attrs = {}, parent = null, text = null) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}
function h(tag, text = null, cls = null) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function setText(id, parts) {
  // parts: tablica napisów i [tekst, "b"] dla pogrubień — bez innerHTML
  const box = $(id);
  box.textContent = "";
  for (const p of parts) box.appendChild(Array.isArray(p) ? h(p[1], p[0]) : document.createTextNode(p));
}

// ---------- podpowiedź (tooltip) ----------
const tip = $("tooltip");
function showTip(evt, value, rows) {
  tip.textContent = "";
  tip.appendChild(h("b", value));
  for (const r of rows) tip.appendChild(h("div", r, "k"));
  tip.classList.remove("hidden");
  const x = Math.min(evt.clientX + 14, innerWidth - tip.offsetWidth - 8);
  const y = Math.min(evt.clientY + 14, innerHeight - tip.offsetHeight - 8);
  tip.style.left = x + "px";
  tip.style.top = y + "px";
}
const hideTip = () => tip.classList.add("hidden");

function table(id, head, rows) {
  const t = h("table");
  const tr = h("tr");
  head.forEach((c) => tr.appendChild(h("th", c)));
  t.appendChild(tr);
  for (const r of rows) {
    const row = h("tr");
    r.forEach((c) => row.appendChild(h("td", String(c))));
    t.appendChild(row);
  }
  $(id).textContent = "";
  $(id).appendChild(t);
}

function legend(id, items) {
  const box = $(id);
  box.textContent = "";
  for (const it of items) {
    const s = h("span");
    const i = h("i", null, it.line ? "line" : "");
    i.style.background = it.color;
    if (it.square) i.style.borderRadius = "2px";
    s.appendChild(i);
    s.appendChild(document.createTextNode(it.label));
    box.appendChild(s);
  }
}

// osie i siatka
function frame(svg, W, H, m, xTicks, yTicks, xs, ys, xLabel, yLabel, xFmt = String, yFmt = String) {
  for (const v of yTicks) {
    el("line", { x1: m.l, x2: W - m.r, y1: ys(v), y2: ys(v), stroke: css("--grid"), "stroke-width": 1 }, svg);
    el("text", { x: m.l - 8, y: ys(v) + 4, "text-anchor": "end", fill: css("--text-muted"), "font-size": 12 }, svg, yFmt(v));
  }
  for (const v of xTicks) el("text", { x: xs(v), y: H - m.b + 18, "text-anchor": "middle", fill: css("--text-muted"), "font-size": 12 }, svg, xFmt(v));
  if (xLabel) el("text", { x: (m.l + W - m.r) / 2, y: H - 4, "text-anchor": "middle", fill: css("--text-muted"), "font-size": 12 }, svg, xLabel);
  if (yLabel) el("text", { x: 12, y: (m.t + H - m.b) / 2, "text-anchor": "middle", fill: css("--text-muted"), "font-size": 12, transform: `rotate(-90 12 ${(m.t + H - m.b) / 2})` }, svg, yLabel);
}
const linear = (d0, d1, r0, r1) => (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
// szerokość wykresu = rzeczywista szerokość kontenera, więc napisy mają realne piksele także na telefonie
const widthOf = (box) => Math.max(320, Math.min(860, Math.round(box.clientWidth || 860)));

// pionowy słupek z zaokrąglonym (4 px) końcem i płaską podstawą
function bar(svg, x, y0, y1, w, fill) {
  const top = Math.min(y0, y1), hgt = Math.abs(y1 - y0), r = Math.min(4, hgt, w / 2);
  const d = `M${x - w / 2},${top + hgt} V${top + r} Q${x - w / 2},${top} ${x - w / 2 + r},${top} H${x + w / 2 - r} Q${x + w / 2},${top} ${x + w / 2},${top + r} V${top + hgt} Z`;
  return el("path", { d, fill }, svg);
}

// ---------- dane ----------
function loadError(msg) {
  const box = $("load-error");
  box.textContent = msg;
  box.classList.remove("hidden");
}
// każda sekcja rysuje się osobno: błąd w jednej nie zostawia pustej reszty strony
function safe(fn) {
  try {
    fn();
  } catch (e) {
    console.error(e);
    loadError("Część strony nie wczytała się poprawnie. Odśwież stronę bez pamięci podręcznej (Ctrl+Shift+R lub Cmd+Shift+R).");
  }
}
let R, S;
try {
  [R, S] = await Promise.all([
    fetch(`data/results.json?v=${V}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
    fetch(`data/sessions/PAT.json?v=${V}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
  ]);
} catch (e) {
  loadError("Nie udało się wczytać danych badania. Odśwież stronę za chwilę.");
  throw e;
}
const q1 = R.research.q1, q2 = R.research.q2, q3 = R.research.q3;
const titleOf = Object.fromEntries(S.trials.map((t) => [t.passage, t.title]));
const charDeg = S.trials.find((t) => !t.practice).char_deg;
const SOURCE_PL = S.ai.source === "api" ? "przez API, tak jak w trenerze" : "w trakcie tworzenia projektu, a nie przez API";

// ---------- 1. pytanie: liczby i notka n=1 ----------
safe(function hero() {
  const c = q1.classic_primary;
  const tiles = [
    ["Zgodność oceny AI z ruchem oka", signed(c.rho), `ρ Spearmana, teksty w tempie klasycznym · 95% CI ${ci(c.ci95)}`],
    ["Poprawne odpowiedzi", `${q2.ai.correct}/${q2.ai.questions} vs ${q2.classic.correct}/${q2.classic.questions}`, "tempo AI vs tempo klasyczne"],
    ["Fantomowe regresje", String(R.events.all_study.phantom_regressions), `w ${num(R.events.all_study.minutes, 2)} min wyświetlania ${R.events.all_study.texts} tekstów`],
    ["Mrugnięcia na minutę", `${num(q3.blinks.display_per_min)} vs ${num(q3.blinks.outside_per_min)}`, "podczas tekstu vs reszta sesji"],
  ];
  const box = $("tiles");
  for (const [label, value, sub] of tiles) {
    const t = h("div", null, "tile");
    t.appendChild(h("div", label, "label"));
    t.appendChild(h("div", value, "value"));
    t.appendChild(h("div", sub, "sub"));
    box.appendChild(t);
  }
  setText("n1-note", [["Dane pochodzą z jednej osoby (n=1): to pilotaż, nie rozstrzygnięcie.", "b"],
    " Uczestnikiem był autor projektu. Wyniki pokazują, co da się zmierzyć i gdzie warto szukać dalej, a nie ogólną prawdę o czytaniu."]);
});

// ---------- 1a. co z tego może wyniknąć ----------
safe(function usefulness() {
  const I = R.implications;
  $("imp-intro").textContent = `Jedna osoba i ${R.events.all_study.texts} krótkich tekstów to za mało, żeby cokolwiek przesądzić. Kilka rzeczy wyszło jednak na tyle wyraźnie, że da się na nich budować.`;
  const items = [
    ["Wzrok naprawdę stoi w miejscu.",
      `Podczas czytania oko było przeciętnie ${num(I.pivot_median_abs_letters, 1)} litery od czerwonej litery, a w ${Math.round(I.pivot_within_half_letter_pct)}% czasu bliżej niż pół litery. Czytanie słowo po słowie w jednym punkcie sprawdza się więc także przy polskich, często długich słowach. Może się to przydać w czytnikach na bardzo małych ekranach, na przykład w zegarku, i osobom, którym trudno wodzić wzrokiem po linijce.`],
    ["Przy takim czytaniu prawie się nie mruga.",
      `W trakcie tekstu mrugnięć było mniej więcej ${num(I.blink_ratio, 1)} raza mniej niż w przerwach (${num(q3.blinks.display_per_min)} wobec ${num(q3.blinks.outside_per_min)} na minutę). Przy dłuższej lekturze oczy mogą się przez to męczyć i wysychać, więc dobra aplikacja powinna sama robić przerwy. Wersja, która zatrzymuje tekst przy mrugnięciu, już działa z prawdziwym okulografem.`],
    ["Ruchy oka nie pokazują, które słowo było trudne.",
      `Ocena trudności z AI nie szła w parze z tym, co robiło oko. Jeśli jakiś związek istnieje, jest słaby: korelacja raczej nie przekracza ${num(I.q1_rho_upper_bound, 2)}. To też się liczy, bo kto zechce dopasowywać tempo do czytelnika, wie już, że samo położenie wzroku nie wystarczy.`],
    ["Lepszy sygnał może już leżeć w tych danych.",
      `Okulograf przy okazji zapisywał wielkość źrenicy, która rośnie, gdy myślenie wymaga wysiłku. Pomiarów jest za mało na pojedyncze słowo, ale na całe zdania i teksty wystarczy (co najmniej ${I.pupil_samples_per_text_min} na tekst). Następny krok można więc zrobić bez nowego nagrania.`],
    ["Tempo AI mogło pomóc w rozumieniu.",
      `Przy tempie AI poprawnych odpowiedzi było ${q2.ai.correct} na ${q2.ai.questions}, przy klasycznym ${q2.classic.correct} na ${q2.classic.questions}. Na jednej osobie to tylko trop. Żeby go sprawdzić porządnie, trzeba by porównać około ${I.q2_n_per_condition} osób czytających w każdym z dwóch trybów.`],
    ["Można to powtórzyć bez zaczynania od zera.",
      `Trener działa na dowolnym polskim tekście, dane są otwarte, a całą analizę uruchamia jedno polecenie. Szkoła, pracownia albo ktoś piszący pracę dyplomową może od razu sprawdzić to samo na większej grupie.`],
  ];
  const box = $("imp");
  for (const [lead, body] of items) {
    const p = h("p");
    p.appendChild(h("b", lead + " ", lead === "Tempo AI mogło pomóc w rozumieniu." ? "hl" : null));
    p.appendChild(document.createTextNode(body));
    box.appendChild(p);
  }
});

// ---------- 2. metoda ----------
safe(function method() {
  const study = S.trials.filter((t) => !t.practice);
  const perText = q2.ai.questions / study.filter((t) => t.mode === "ai").length;
  const g = S.geometry;
  setText("method-text", [
    ["Sesja. ", "b"],
    `Jedna osoba przeczytała ${study.length} tekstów (plus tekst treningowy) w tempie ${R.meta.wpm} słów/min: połowę w tempie AI, połowę w klasycznym, na przemian (ABBA). `,
    `Po każdym tekście odpowiadała na ${perText} pytania o jego treść i oceniała trudność od 1 do 5. `,
    `Okulograf Tobii Pro X3-120 zapisywał wzrok ${num(R.quality.sampling.rate_hz, 0)} razy na sekundę (${num(R.quality.sampling.valid_pct)}% ważnych próbek), `,
    `ekran ${num(g.screen_cm[0])} × ${num(g.screen_cm[1])} cm z odległości ${num(g.distance_cm, 0)} cm. `,
    `Oceny trudności i pytania przygotował Claude (${R.meta.ai_model}) ${SOURCE_PL}. `,
    `Dokładność okulografu sprawdzano na krzyżyku wyświetlanym przed każdym tekstem i na tej podstawie poprawiano położenie wzroku; zostaje najwyżej ${num(R.drift.residual_h_max_deg, 2)}° w poziomie, czyli około ${num(R.drift.residual_h_max_deg / charDeg, 1)} litery. Siatka ${R.quality.validation.start.points} punktów nie była używana w analizie.`,
  ]);
});

// ---------- 3. Q1: wykres 1 (punkty) ----------
const drawChart1 = function chart1() {
  const c = q1.classic_primary;
  const pts = R.words.filter((w) => w.mode === "classic" && w.trouble != null);
  const W = widthOf($("chart1")), H = 360, m = { l: 52, r: 16, t: 36, b: 46 };
  const Y0 = -2, Y1 = 3;
  const xs = linear(-0.5, 9.5, m.l, W - m.r), ys = linear(Y0, Y1, H - m.b, m.t);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Wykres punktowy: ocena trudności AI a indeks trudności wzroku" });
  frame(svg, W, H, m, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [-2, -1, 0, 1, 2, 3], xs, ys, "Ocena trudności AI (0–9)", "Indeks trudności wzroku", String, (v) => signed(v, 0));
  const clipped = pts.filter((p) => p.trouble > Y1 || p.trouble < Y0);
  const placed = pts.map((p, k) => {
    const j = (((k * 0.6180339887) % 1) - 0.5) * 0.55;
    const ty = Math.max(Y0, Math.min(Y1, p.trouble));
    return { p, x: xs(p.score + j), y: ys(ty), clipped: p.trouble !== ty };
  });
  for (const q of placed) {
    if (q.clipped) el("path", { d: `M${q.x - 5},${q.y + 4} L${q.x},${q.y - 5} L${q.x + 5},${q.y + 4} Z`, fill: css("--series-1") }, svg);
    else el("circle", { cx: q.x, cy: q.y, r: 3.5, fill: css("--series-1"), "fill-opacity": 0.55 }, svg);
  }
  // mediana dla każdej oceny
  const med = [];
  for (let s = 0; s <= 9; s++) {
    const v = pts.filter((p) => p.score === s).map((p) => p.trouble).sort((a, b) => a - b);
    if (v.length) med.push({ s, n: v.length, m: v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2 });
  }
  el("polyline", { points: med.map((d) => `${xs(d.s)},${ys(d.m)}`).join(" "), fill: "none", stroke: css("--series-2"), "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
  for (const d of med) el("circle", { cx: xs(d.s), cy: ys(d.m), r: 4.5, fill: css("--series-2"), stroke: css("--surface-1"), "stroke-width": 2 }, svg);
  el("text", { x: m.l, y: 14, fill: css("--text-secondary"), "font-size": 13 }, svg, `ρ = ${signed(c.rho)}  [95% CI ${ci(c.ci95)}]`);
  // podpowiedź: najbliższy punkt
  const cross = el("line", { y1: m.t, y2: H - m.b, stroke: css("--axis"), "stroke-width": 1, visibility: "hidden" }, svg);
  svg.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect(), k = W / r.width;
    const mx = (e.clientX - r.left) * k, my = (e.clientY - r.top) * k;
    let best = null, bd = Infinity;
    for (const q of placed) { const d = (q.x - mx) ** 2 + (q.y - my) ** 2; if (d < bd) { bd = d; best = q; } }
    if (!best || bd > (24 * k) ** 2) { hideTip(); cross.setAttribute("visibility", "hidden"); return; }
    cross.setAttribute("x1", best.x); cross.setAttribute("x2", best.x); cross.setAttribute("visibility", "visible");
    showTip(e, `indeks ${signed(best.p.trouble, 2)}`, [`„${best.p.text}” · ${titleOf[best.p.passage]}`, `ocena AI ${best.p.score}/9 · ${best.p.dur_ms} ms na ekranie`]);
  });
  svg.addEventListener("pointerleave", () => { hideTip(); cross.setAttribute("visibility", "hidden"); });
  $("chart1").textContent = "";
  $("chart1").appendChild(svg);
  legend("c1-legend", [{ color: css("--series-1"), label: "jedno słowo" }, { color: css("--series-2"), label: "mediana dla danej oceny", line: true }]);
  $("c1-sub").textContent = `${c.n_words} słów z ${c.n_sentences} zdań. Indeks: średnia z 4 miar ruchu oka w stałym oknie po pokazaniu słowa (0 = przeciętnie).` +
    (clipped.length ? ` ${clipped.length} punkt poza skalą (trójkąt na krawędzi): „${clipped[0].text}” ${signed(clipped[0].trouble, 2)}.` : "");
  table("c1-table", ["ocena AI", "słów", "mediana indeksu"], med.map((d) => [d.s, d.n, signed(d.m, 3)]));
  setText("q1-text", [
    "Dla każdego słowa porównano ocenę trudności od Claude z tym, jak bardzo oko się poruszało lub gubiło, gdy słowo było na ekranie. Główny test używa tekstów w tempie klasycznym, bo tam czas wyświetlania nie zależy od oceny AI. ",
    [`Zgodności nie widać: ρ = ${signed(c.rho)} (95% CI ${ci(c.ci95)}, p = ${num(c.p_perm, 2)}).`, "b"],
    ` Po uwzględnieniu długości słowa: ρ = ${signed(c.partial_rho_len)}. Oceny AI w dużej mierze odzwierciedlają długość słowa (ρ = ${signed(c.rho_score_len, 2)}), a oko prawie nie reagowało nawet na długość (ρ = ${signed(c.rho_len_trouble)}).`,
  ]);
};
safe(drawChart1);

// ---------- Q1: wykres 2 (opóźnienie) ----------
const drawChart2 = function chart2() {
  const T = R.timing_check;
  const sets = [["classic", css("--series-1"), "teksty w tempie klasycznym", -6], ["all", css("--series-2"), "wszystkie teksty", 6]];
  const W = widthOf($("chart2")), H = 300, m = { l: 56, r: W < 560 ? 84 : 120, t: 26, b: 46 };
  const lo = Math.min(...T.lags.map((d) => d.ci95[0])), hi = Math.max(...T.lags.map((d) => d.ci95[1]));
  const Y0 = Math.floor(lo * 20) / 20 - 0.05, Y1 = Math.ceil(hi * 20) / 20 + 0.05;
  const xs = linear(0, 400, m.l + 10, W - m.r - 10), ys = linear(Y0, Y1, H - m.b, m.t);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Zgodność AI z okiem przy różnym opóźnieniu okna pomiaru" });
  const yt = [];
  for (let v = Math.ceil(Y0 * 20) / 20; v <= Y1 + 1e-9; v += 0.05) yt.push(Math.round(v * 100) / 100);
  frame(svg, W, H, m, [0, 75, 150, 250, 400], yt, xs, ys, "Początek okna pomiaru po pokazaniu słowa [ms]", "ρ Spearmana", String, (v) => signed(v, 2));
  el("line", { x1: m.l, x2: W - m.r, y1: ys(0), y2: ys(0), stroke: css("--axis"), "stroke-width": 1.5 }, svg);
  el("line", { x1: xs(150), x2: xs(150), y1: m.t, y2: H - m.b, stroke: css("--axis"), "stroke-width": 1 }, svg);
  el("text", { x: xs(150), y: m.t - 8, "text-anchor": "middle", fill: css("--text-muted"), "font-size": 12 }, svg, "okno główne");
  const hits = [];
  for (const [set, color, , dx] of sets) {
    const d = T.lags.filter((r) => r.set === set);
    el("polyline", { points: d.map((r) => `${xs(r.lag_ms) + dx},${ys(r.rho)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2, "stroke-opacity": 0.35 }, svg);
    for (const r of d) {
      const x = xs(r.lag_ms) + dx;
      el("line", { x1: x, x2: x, y1: ys(r.ci95[0]), y2: ys(r.ci95[1]), stroke: color, "stroke-width": 2, "stroke-linecap": "round" }, svg);
      el("circle", { cx: x, cy: ys(r.rho), r: 4.5, fill: color, stroke: css("--surface-1"), "stroke-width": 2 }, svg);
      hits.push({ x, y: ys(r.rho), r, set });
    }
    const last = d[d.length - 1];
    el("text", { x: xs(last.lag_ms) + 22, y: ys(last.rho) + (set === "classic" ? 14 : -6), fill: css("--text-secondary"), "font-size": 12 }, svg, set === "classic" ? "klasyczne" : "wszystkie");
  }
  svg.addEventListener("pointermove", (e) => {
    const rc = svg.getBoundingClientRect(), k = W / rc.width;
    const mx = (e.clientX - rc.left) * k, my = (e.clientY - rc.top) * k;
    let best = null, bd = Infinity;
    for (const q of hits) { const dd = (q.x - mx) ** 2 + (q.y - my) ** 2; if (dd < bd) { bd = dd; best = q; } }
    if (!best || bd > (30 * k) ** 2) return hideTip();
    showTip(e, `ρ = ${signed(best.r.rho)}`, [`${best.set === "classic" ? "teksty klasyczne" : "wszystkie teksty"} · okno od ${best.r.lag_ms} ms`, `95% CI ${ci(best.r.ci95)} · p = ${num(best.r.p_perm, 3)} · n = ${best.r.n}`]);
  });
  svg.addEventListener("pointerleave", hideTip);
  $("chart2").textContent = "";
  $("chart2").appendChild(svg);
  legend("c2-legend", sets.map(([, color, label]) => ({ color, label })));
  $("c2-sub").textContent = `Punkty: ρ; pionowe kreski: 95% przedział ufności. Okno ma zawsze tę samą długość; zmienia się tylko jego początek.`;
  table("c2-table", ["okno od [ms]", "teksty", "n", "ρ", "95% CI", "p"], T.lags.map((r) => [r.lag_ms, r.set === "classic" ? "klasyczne" : "wszystkie", r.n, signed(r.rho), ci(r.ci95), num(r.p_perm, 3)]));
  const minP = Math.min(...T.lags.map((r) => r.p_perm), ...T.spillover.map((r) => r.p_perm));
  const sp = (w) => T.spillover.find((r) => r.word === w && r.set === "classic");
  setText("q1-timing-text", [
    "Przy 450 słowach na minutę słowo trwa krócej niż reakcja oka, więc sprawdzono też późniejsze okna i wpływ wcześniejszych słów. ",
    [`Żaden z ${T.n_tests} testów nie dał wyniku istotnego`, "b"],
    ` (najmniejsze p = ${num(minP, 2)}; próg po korekcie Bonferroniego p < ${num(T.bonferroni_p, 4)}). Ocena AI poprzedniego słowa: ρ = ${signed(sp("i−1").rho)}, dwa słowa wcześniej: ρ = ${signed(sp("i−2").rho)}. To analiza eksploracyjna.`,
  ]);
};
safe(drawChart2);

// ---------- Q1: listy słów ----------
safe(function lists() {
  const L = q1.lists_classic;
  const dur = Object.fromEntries(R.words.map((w) => [`${w.passage}:${w.i}`, w.dur_ms]));
  const groups = [["Zgodne: AI i oko wysoko", L.agree_high], ["AI przeceniło (oko spokojne)", L.ai_overestimated], ["AI nie przewidziało (oko niespokojne)", L.ai_missed]];
  const box = $("q1-lists");
  for (const [title, list] of groups) {
    const d = h("div");
    d.appendChild(h("b", title));
    const ol = h("ol");
    for (const w of list.slice(0, 8)) ol.appendChild(h("li", `„${w.text}”: AI ${w.score}/9, oko ${signed(w.trouble, 2)}`));
    d.appendChild(ol);
    box.appendChild(d);
  }
  const missed = L.ai_missed.slice(0, 8).map((w) => dur[`${w.passage}:${w.i}`]).filter(Boolean);
  const mean = missed.reduce((a, b) => a + b, 0) / missed.length;
  $("q1-lists-note").textContent = `AI przeceniało negacje, liczby i nazwy. Słowa „nieprzewidziane” to głównie krótkie słowa funkcyjne, wyświetlane średnio ${Math.round(mean)} ms: okno pomiaru obejmuje wtedy głównie następne słowo, więc to raczej artefakt czasu niż prawdziwa trudność.`;
});

// ---------- Q2: wykres 3 ----------
const drawChart3 = function chart3() {
  const W = widthOf($("chart3")), H = 280, m = { l: 52, r: 16, t: 26, b: 46 };
  const cats = [["classic", "tempo klasyczne"], ["ai", "tempo AI"]];
  const xs = (k) => m.l + ((k + 0.5) * (W - m.l - m.r)) / cats.length, ys = linear(0, 100, H - m.b, m.t);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Odsetek poprawnych odpowiedzi wg trybu tempa" });
  frame(svg, W, H, m, [], [0, 25, 50, 75, 100], xs, ys, null, "Poprawne odpowiedzi [%]", String, (v) => v + "%");
  cats.forEach(([key, label], k) => {
    const d = q2[key], p = (100 * d.correct) / d.questions, x = xs(k);
    const b = bar(svg, x - 14, ys(0), ys(p), 24, css("--series-1"));
    el("text", { x: x - 14, y: ys(p) - 8, "text-anchor": "middle", fill: css("--text-primary"), "font-size": 13 }, svg, `${d.correct}/${d.questions}`);
    el("text", { x, y: H - m.b + 18, "text-anchor": "middle", fill: css("--text-secondary"), "font-size": 13 }, svg, label);
    const hit = el("rect", { x: x - 40, y: m.t, width: 52, height: H - m.b - m.t, fill: "transparent" }, svg);
    hit.addEventListener("pointermove", (e) => showTip(e, `${d.correct}/${d.questions} (${pct(d.correct, d.questions)}%)`, [label, `średnia ocena trudności ${num(d.rating_mean)} / 5`]));
    hit.addEventListener("pointerleave", hideTip);
    Object.entries(d.per_text).forEach(([pid, n], j) => {
      const px = x + 22 + j * 12, py = ys((100 * n) / (d.questions / Object.keys(d.per_text).length));
      const dot = el("circle", { cx: px, cy: py, r: 4.5, fill: css("--neutral-mark"), stroke: css("--surface-1"), "stroke-width": 2 }, svg);
      const dh = el("circle", { cx: px, cy: py, r: 12, fill: "transparent" }, svg);
      dh.addEventListener("pointermove", (e) => showTip(e, `${n}/${d.questions / Object.keys(d.per_text).length}`, [titleOf[pid] || pid, label]));
      dh.addEventListener("pointerleave", hideTip);
      void dot;
    });
    void b;
  });
  $("chart3").textContent = "";
  $("chart3").appendChild(svg);
  const perText = q2.ai.questions / Object.keys(q2.ai.per_text).length;
  legend("c3-legend", [{ color: css("--series-1"), label: `wszystkie ${q2.ai.questions} pytań`, square: true }, { color: css("--neutral-mark"), label: `jeden tekst (${perText} pytania)` }]);
  $("c3-sub").textContent = `Test Fishera tylko jako kontekst: p = ${num(q2.fisher_p_context, 2)}. Każdy tekst był czytany raz, w jednym trybie.`;
  const rows = [];
  for (const [key, label] of cats) for (const [pid, n] of Object.entries(q2[key].per_text)) rows.push([label, titleOf[pid] || pid, `${n}/${perText}`, q2[key].ratings[pid]]);
  table("c3-table", ["tryb", "tekst", "poprawne", "ocena trudności (1–5)"], rows);
  setText("q2-text", [
    `W tempie AI poprawnych odpowiedzi było ${q2.ai.correct}/${q2.ai.questions} (${pct(q2.ai.correct, q2.ai.questions)}%), w tempie klasycznym ${q2.classic.correct}/${q2.classic.questions} (${pct(q2.classic.correct, q2.classic.questions)}%). `,
    [`Kierunek sprzyja tempu AI, ale przy tak małej liczbie pytań różnica mieści się w przypadku`, "b"],
    ` (p = ${num(q2.fisher_p_context, 2)}). Średnia ocena trudności była taka sama (${num(q2.ai.rating_mean)} i ${num(q2.classic.rating_mean)}), a wyniki bardzo różnią się między tekstami, więc trudność tekstu miesza się tu z trybem tempa.`,
  ]);
};
safe(drawChart3);

// ---------- Q3: wykres 4 ----------
const drawChart4 = function chart4() {
  const b = q3.blinks;
  const W = widthOf($("chart4")), H = 240, m = { l: 52, r: 16, t: 26, b: 46 };
  const cats = [["podczas tekstu", b.display_per_min, b.display, b.display_min], ["reszta sesji", b.outside_per_min, b.outside, b.outside_min]];
  const top = Math.ceil(Math.max(b.display_per_min, b.outside_per_min) + 0.5);
  const xs = (k) => m.l + ((k + 0.5) * (W - m.l - m.r)) / 2, ys = linear(0, top, H - m.b, m.t);
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Mrugnięcia na minutę: podczas tekstu i poza nim" });
  const ticks = [];
  for (let v = 0; v <= top; v++) ticks.push(v);
  frame(svg, W, H, m, [], ticks, xs, ys, null, "Mrugnięcia / min", String, String);
  cats.forEach(([label, rate, n, mins], k) => {
    const x = xs(k);
    bar(svg, x, ys(0), ys(rate), 24, css("--series-1"));
    el("text", { x, y: ys(rate) - 8, "text-anchor": "middle", fill: css("--text-primary"), "font-size": 13 }, svg, `${num(rate)}/min`);
    el("text", { x, y: H - m.b + 18, "text-anchor": "middle", fill: css("--text-secondary"), "font-size": 13 }, svg, label);
    const hit = el("rect", { x: x - 30, y: m.t, width: 60, height: H - m.b - m.t, fill: "transparent" }, svg);
    hit.addEventListener("pointermove", (e) => showTip(e, `${num(rate)} na minutę`, [`${label}: ${n} mrugnięć w ${num(mins, 2)} min`]));
    hit.addEventListener("pointerleave", hideTip);
  });
  $("chart4").textContent = "";
  $("chart4").appendChild(svg);
  $("c4-sub").textContent = `Za mało mrugnięć (${b.display} i ${b.outside}) na test statystyczny; wynik opisowy.`;
  table("c4-table", ["okres", "mrugnięcia", "minuty", "na minutę"], cats.map(([l, r, n, mi]) => [l, n, num(mi, 2), num(r, 2)]));
  const s = q3.sentence_trouble_vs_correct;
  const ph = q3.phantom_regressions;
  setText("q3-text", [
    "Przy tunelowej prezentacji wzrokowej nie da się cofnąć wzroku do poprzedniego słowa. Sprawdzono, czy oko mimo to próbuje (fantomowa regresja: ruch w lewo). ",
    [`W całej sesji wystąpiła ${ph.length === 1 ? "jedna" : ph.length} taka próba`, "b"],
    ph.length ? `, przy słowie „${ph[0].word}” w tekście „${titleOf[ph[0].passage]}” (${MODE[ph[0].mode]}), o ${num(Math.abs(ph[0].amp_h_deg), 1)}° w lewo. ` : ". ",
    `Mrugnięcia były wyraźnie rzadsze, gdy tekst był na ekranie. Nie było też związku między niepokojem oka w zdaniu a błędną odpowiedzią na pytanie o to zdanie (r = ${signed(s.r_pointbiserial, 2)}, ${s.n_questions} pytań).`,
  ]);
};
safe(drawChart4);
let lastChartW = $("chart1").clientWidth;
let resizeTimer = null;
addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if ($("chart1").clientWidth === lastChartW) return;
    lastChartW = $("chart1").clientWidth;
    for (const f of [drawChart1, drawChart2, drawChart3, drawChart4]) safe(f);
  }, 200);
});

// ---------- 6. ograniczenia ----------
safe(function limits() {
  const v = R.quality.validation;
  const lim = [
    `Jedna osoba (n=1), która była jednocześnie autorem badania.`,
    `Teksty, oceny trudności i pytania przygotował Claude ${SOURCE_PL}.`,
    `Jedno tempo: ${R.meta.wpm} słów/min.`,
    `Pomiary na poziomie słowa są blisko szumu urządzenia: rozrzut wzroku w oknie słowa to średnio ${num(R.word_stats.disp_h.mean, 2)}°, a szum między kolejnymi próbkami ok. ${num(v.start.median_rms_s2s_deg, 2)}°.`,
    `Tylko ${q2.classic.questions} pytań w każdym trybie, a każdy tekst był czytany raz, w jednym trybie.`,
    `Dokładność wzroku jest znana tylko w pobliżu środka ekranu (tam pojawiały się wszystkie słowa).`,
  ];
  for (const l of lim) $("limits").appendChild(h("li", l));
});

// ---------- 4. odtwarzacz ----------
safe(function replay() {
  const sel = $("r-trial"), stage = $("r-stage"), wordEl = $("r-word"), fixEl = $("r-fix");
  S.trials.forEach((t, k) => {
    const o = h("option", t.practice ? `${t.title} (trening)` : `${t.title}: ${MODE[t.mode]}`);
    o.value = k;
    sel.appendChild(o);
  });
  sel.value = String(S.trials.findIndex((t) => !t.practice));
  legend("r-legend", [
    { color: css("--series-1"), label: "ocena trudności AI", square: true },
    { color: css("--series-3"), label: "mrugnięcie", square: true },
    { color: css("--series-2"), label: "sakkada (wyżej: fantomowa regresja)", line: true },
  ]);
  // szerokość litery w px (czcionka o stałej szerokości)
  const measureLetter = () => {
    const pr = h("span", "0000000000");
    pr.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:500 ${getComputedStyle(wordEl).fontSize} var(--mono)`;
    stage.appendChild(pr);
    const w = pr.getBoundingClientRect().width / 10;
    pr.remove();
    return w;
  };
  let letterPx = measureLetter();

  const st = { tr: null, t: 0, playing: false, speed: 0.5, last: 0 };
  const trail = [];
  const dot = h("div", null, "gdot");
  stage.appendChild(dot);
  for (let k = 0; k < 10; k++) { const d = h("div", null, "trail"); d.style.opacity = String(0.05 + k * 0.04); stage.appendChild(d); trail.push(d); }

  const svg = $("timeline");
  let W = widthOf(svg.parentElement);
  const H = 160, m = { l: 8, r: 8, t: 8, b: 26 };
  let xs = () => 0, playhead;

  function drawTimeline() {
    svg.textContent = "";
    W = widthOf(svg.parentElement);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const tr = st.tr;
    xs = linear(0, tr.duration_ms, m.l, W - m.r);
    const base = 76, hmax = 60;
    el("line", { x1: m.l, x2: W - m.r, y1: base, y2: base, stroke: css("--axis"), "stroke-width": 1 }, svg);
    for (const w of tr.words) {
      const x0 = xs(w.on_ms), x1 = xs(w.on_ms + w.dur_ms);
      const hh = Math.max(1, (w.score / 9) * hmax);
      el("rect", { x: x0, y: base - hh, width: Math.max(1, x1 - x0 - 1), height: hh, fill: css("--series-1") }, svg);
    }
    for (const [a, b] of tr.blinks) el("rect", { x: xs(a), y: base + 6, width: Math.max(2, xs(b) - xs(a)), height: 10, rx: 2, fill: css("--series-3") }, svg);
    for (const s of tr.saccades) {
      const x = xs(s.on_ms);
      el("line", { x1: x, x2: x, y1: base + (s.phantom ? 2 : 20), y2: base + 34, stroke: css("--series-2"), "stroke-width": 2, "stroke-linecap": "round" }, svg);
      if (s.phantom) {
        el("line", { x1: x, x2: x, y1: base + 34, y2: base + 46, stroke: css("--axis"), "stroke-width": 1 }, svg);
        el("text", { x, y: base + 58, "text-anchor": "middle", fill: css("--text-secondary"), "font-size": 11 }, svg, "fantomowa regresja");
      }
    }
    const stepS = W < 560 ? 4 : 2;
    for (let s = 0; s * 1000 <= tr.duration_ms; s += stepS) el("text", { x: xs(s * 1000), y: H - 6, "text-anchor": "middle", fill: css("--text-muted"), "font-size": 11 }, svg, `${s} s`);
    playhead = el("line", { y1: m.t, y2: base + 36, stroke: css("--text-primary"), "stroke-width": 1 }, svg);
  }

  function wordAt(t) {
    const ws = st.tr.words;
    if (!ws.length || t < ws[0].on_ms || t > st.tr.display_end_ms) return null;
    let lo = 0, hi = ws.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ws[mid].on_ms <= t) lo = mid; else hi = mid - 1; }
    return ws[lo];
  }

  function render() {
    const tr = st.tr, t = st.t;
    const w = wordAt(t);
    if (w) {
      renderWord(wordEl, { text: w.text, orp: orpIndex(w.text) });
      fixEl.classList.add("hidden");
      $("r-wordinfo").textContent = `„${w.text}” · AI ${w.score}/9` + (w.flag ? ` · ${REASON[w.flag.reason] || w.flag.reason}: ${w.flag.note}` : "");
    } else {
      renderWord(wordEl, null);
      fixEl.classList.toggle("hidden", !(t < (tr.words[0]?.on_ms ?? 0)));
      $("r-wordinfo").textContent = t < (tr.words[0]?.on_ms ?? 0) ? "krzyż fiksacyjny" : "koniec tekstu";
    }
    const g = tr.gaze, step = 1000 / g.hz, i = Math.min(g.x.length - 1, Math.floor(t / step));
    const cx = stage.clientWidth / 2, cy = stage.clientHeight / 2, k = letterPx / tr.char_deg;
    const pos = (j) => (g.x[j] == null ? null : [cx + g.x[j] * k, cy + g.y[j] * k]);
    const p = pos(i);
    if (p) {
      dot.style.display = "";
      dot.style.left = p[0] + "px";
      dot.style.top = p[1] + "px";
      $("r-eye").textContent = `oko: ${signed(g.x[i], 2)}° w poziomie (${signed(g.x[i] / tr.char_deg, 1)} litery od czerwonej litery)`;
    } else {
      dot.style.display = "none";
      $("r-eye").textContent = "brak danych wzroku (mrugnięcie)";
    }
    trail.forEach((d, n) => {
      const q = pos(i - (trail.length - n));
      d.style.display = q ? "" : "none";
      if (q) { d.style.left = q[0] + "px"; d.style.top = q[1] + "px"; }
    });
    $("r-badge").textContent = `${tr.title} · ${MODE[tr.mode]}`;
    $("r-time").textContent = `${num(t / 1000, 1)} / ${num(tr.duration_ms / 1000, 1)} s`;
    playhead.setAttribute("x1", xs(t));
    playhead.setAttribute("x2", xs(t));
  }

  function loop(now) {
    if (!st.playing) return;
    st.t += (now - st.last) * st.speed;
    st.last = now;
    if (st.t >= st.tr.duration_ms) { st.t = st.tr.duration_ms; setPlaying(false); }
    render();
    if (st.playing) requestAnimationFrame(loop);
  }
  function setPlaying(on) {
    st.playing = on;
    $("r-play").textContent = on ? "❚❚ Pauza" : "▶ Odtwórz";
    if (on) {
      if (st.t >= st.tr.duration_ms) st.t = 0;
      st.last = performance.now();
      requestAnimationFrame(loop);
    }
  }
  function load(k) {
    setPlaying(false);
    st.tr = S.trials[k];
    st.t = st.tr.words.length ? st.tr.words[0].on_ms : 0; // od razu pokaż pierwsze słowo
    drawTimeline();
    const ul = $("r-answers");
    ul.textContent = "";
    for (const a of st.tr.answers) ul.appendChild(h("li", `${a.correct ? "✓" : "✗"} ${a.question} (zdanie ${a.sentence_id + 1})`));
    render();
  }
  function scrub(e) {
    const r = svg.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    st.t = Math.max(0, Math.min(st.tr.duration_ms, ((x - m.l) / (W - m.l - m.r)) * st.tr.duration_ms));
    render();
  }
  svg.addEventListener("pointerdown", (e) => { svg.setPointerCapture(e.pointerId); scrub(e); });
  svg.addEventListener("pointermove", (e) => {
    if (e.buttons) return scrub(e);
    const r = svg.getBoundingClientRect();
    const t = (((e.clientX - r.left) / r.width) * W - m.l) / (W - m.l - m.r) * st.tr.duration_ms;
    const w = wordAt(t);
    if (w) showTip(e, `„${w.text}”`, [`ocena AI ${w.score}/9 · ${w.dur_ms} ms`, `${num(w.on_ms / 1000, 2)} s`]);
    else hideTip();
  });
  svg.addEventListener("pointerleave", hideTip);
  $("r-play").onclick = () => setPlaying(!st.playing);
  $("r-speed").onchange = (e) => (st.speed = Number(e.target.value));
  sel.onchange = () => load(Number(sel.value));
  addEventListener("resize", () => {
    letterPx = measureLetter();
    drawTimeline();
    render();
  });
  load(Number(sel.value));
});
