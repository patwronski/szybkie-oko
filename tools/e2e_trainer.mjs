// Test dymny trenera (index.html?gaze=1) w Chrome bez okna, na bazie e2e_experiment.mjs.
// Test end-to-end (roadmapa 1.8): prawdziwa strona experiment.html w Chrome bez okna,
// sterowana przez protokół DevTools, połączona z gaze_server.py --mock.
// Wymaga: uruchomionego `python tools/gaze_server.py --mock` i `python -m http.server 8000`.
// Użycie: node tools/e2e_experiment.mjs [ścieżka-do-chrome] [wpm]

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CHROME = process.argv[2] || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const WPM = process.argv[3] || "900";
const PORT = 9333;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "szo-chrome-"));
const downloads = fs.mkdtempSync(path.join(os.tmpdir(), "szo-dl-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--window-size=1920,1080", "--no-first-run", "--no-default-browser-check", "about:blank",
], { stdio: "ignore" });

let ws, nextId = 1;
const pending = new Map();
const consoleErrors = [];
function send(method, params = {}, sessionId) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((res, rej) => pending.set(id, { res, rej }));
}

async function main() {
  let version;
  for (let k = 0; k < 50 && !version; k++) {
    try { version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); } catch { await sleep(200); }
  }
  ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
    if (m.method === "Runtime.exceptionThrown") consoleErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  };
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S("Runtime.enable");
  await S("Page.enable");
  await S("Page.navigate", { url: "http://127.0.0.1:8000/experiment.html" });
  await sleep(2500);
  const evalJS = async (expr) => (await S("Runtime.evaluate", { expression: expr, returnByValue: true })).result.value;
  const key = async (k) => {
    const code = k === " " ? "Space" : `Digit${k}`;
    for (const type of ["keyDown", "keyUp"]) await S("Input.dispatchKeyEvent", { type, key: k, code, text: type === "keyDown" ? k : undefined });
  };
  const click = async (sel) => {
    const r = await evalJS(`(()=>{const b=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
    for (const type of ["mousePressed", "mouseReleased"]) await S("Input.dispatchMouseEvent", { type, x: r[0], y: r[1], button: "left", clickCount: 1 });
  };

  await S("Page.navigate", { url: "http://127.0.0.1:8000/index.html?gaze=1" });
  await sleep(2500);
  console.log("AI:", await evalJS(`document.getElementById("ai-state").textContent`), "| gaze:", await evalJS(`document.getElementById("gaze-status").textContent`));
  console.log("teksty:", await evalJS(`[...document.querySelectorAll("#text-select option")].map(o=>o.value).join(",")`));
  await evalJS(`const r=document.getElementById("wpm"); r.value="900"; r.dispatchEvent(new Event("input"))`);
  for (const mode of ["ai", "classic"]) {
    await evalJS(`document.querySelector("input[name=mode][value=${mode}]").checked=true; document.activeElement.blur()`);
    await key(" ");
    let st = "";
    for (let k = 0; k < 200 && st !== "results"; k++) {
      st = await evalJS(`!document.getElementById("results").classList.contains("hidden") ? "results" : (!document.getElementById("quiz").classList.contains("hidden") ? "quiz" : "busy")`);
      if (st === "quiz") { await key(String(1 + Math.floor(Math.random() * 4))); await sleep(2400); } else await sleep(300);
    }
    const r = await evalJS(`["r-score","r-wpm","r-measured","r-eff"].map(i=>document.getElementById(i).textContent).join(" | ")`);
    const heat = await evalJS(`document.querySelectorAll("#heat span").length`);
    console.log(`${mode}: wynik/ustawione/zmierzone/efektywne = ${r}; heatmapa: ${heat} słów; liczniki: ${await evalJS(`document.getElementById("gaze-counts").textContent`)}`);
  }
  console.log("tekst z 'coach'/'RSVP' w DOM:", await evalJS(`/coach|rsvp/i.test(document.documentElement.outerHTML)`));
  console.log("błędy konsoli:", consoleErrors.length ? consoleErrors : "brak");
}

main()
  .catch((e) => { console.error("BŁĄD:", e); process.exitCode = 1; })
  .finally(() => { chrome.kill(); });
