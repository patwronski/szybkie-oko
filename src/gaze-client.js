// Połączenie z lokalnym mostem tools/gaze_server.py + detektor zdarzeń wzroku
// dla trybu adaptacyjnego. Współrzędne wzroku 0..1 = cały monitor; zakładamy
// pełny ekran, więc piksel = x * innerWidth, y * innerHeight.

export class GazeLink {
  constructor(url = "ws://127.0.0.1:8765") {
    this.url = url;
    this.ws = null;
    this.info = null;
    this.file = null;
    this.listeners = { gaze: [], status: [] };
    this.last = null;
    this._mouseHandler = null;
  }
  on(type, cb) { this.listeners[type].push(cb); return this; }
  _emit(type, v) { for (const cb of this.listeners[type]) cb(v); }
  get open() { return this.ws?.readyState === WebSocket.OPEN; }

  connect(timeoutMs = 3000) {
    return new Promise((resolve, reject) => {
      let done = false;
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => { if (!done) { done = true; ws.close(); reject(new Error("timeout")); } }, timeoutMs);
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.g) {
          const [t, x, y, v] = m.g;
          this.last = { t, x, y, valid: !!v, at: performance.now() };
          this._emit("gaze", this.last);
          return;
        }
        if (m.file) this.file = m.file;
        if (m.hello) {
          this.info = m.hello;
          if (m.hello.model === "MOCK") this._forwardMouse();
          this._emit("status", { open: true, info: this.info, file: this.file });
          if (!done) { done = true; clearTimeout(timer); resolve(this); }
        } else {
          this._emit("status", { open: true, info: this.info, file: this.file });
        }
      };
      ws.onerror = () => { if (!done) { done = true; clearTimeout(timer); reject(new Error("ws error")); } };
      ws.onclose = () => this._emit("status", { open: false });
    });
  }

  /** Zdarzenie do pliku sesji; serwer stempluje je zegarem eye-trackera. */
  send(type, data = {}) {
    const ev = { type, client_t: Math.round(performance.now() * 10) / 10, ...data };
    if (this.open) this.ws.send(JSON.stringify(ev));
    return ev;
  }
  newSession(name) { if (this.open) this.ws.send(JSON.stringify({ type: "new_session", name })); }

  _forwardMouse() {
    if (this._mouseHandler) return;
    this._mouseHandler = (e) => {
      if (this.open) this.ws.send(JSON.stringify({ type: "mouse", x: e.clientX / innerWidth, y: e.clientY / innerHeight }));
    };
    addEventListener("mousemove", this._mouseHandler);
  }
}

/**
 * Detektor online: mrugnięcia, odwrócenie wzroku od słowa, próby regresji
 * (szybki ruch w lewo). Analiza offline (tools/analyze.py) liczy to dokładniej.
 */
export class GazeMonitor {
  constructor({ getTarget, onEvent, blinkMinMs = 70, awayMs = 300 }) {
    this.getTarget = getTarget; // () => {cx, cy, halfW, halfH} w px albo null
    this.onEvent = onEvent;
    this.blinkMinMs = blinkMinMs;
    this.awayMs = awayMs;
    this.invalidSince = null;
    this.inBlink = false;
    this.awaySince = null;
    this.away = false;
    this.hist = [];
    this.lastRegression = 0;
  }
  push(s) {
    const now = s.at;
    if (!s.valid) {
      if (this.invalidSince == null) this.invalidSince = now;
      if (!this.inBlink && now - this.invalidSince >= this.blinkMinMs) {
        this.inBlink = true;
        this.onEvent({ type: "blink_start", at: this.invalidSince });
      }
      this.hist = [];
      return;
    }
    if (this.inBlink) this.onEvent({ type: "blink_end", dur: now - this.invalidSince });
    this.inBlink = false;
    this.invalidSince = null;

    const px = s.x * innerWidth, py = s.y * innerHeight;
    const tgt = this.getTarget();
    if (tgt) {
      const off = Math.abs(px - tgt.cx) > tgt.halfW + 60 || Math.abs(py - tgt.cy) > tgt.halfH + 80;
      if (off) {
        if (this.awaySince == null) this.awaySince = now;
        if (!this.away && now - this.awaySince >= this.awayMs) { this.away = true; this.onEvent({ type: "away" }); }
      } else {
        if (this.away) this.onEvent({ type: "return" });
        this.away = false;
        this.awaySince = null;
      }
    }
    // Fantomowa regresja (PRD-04 AD4): średnia x z ostatnich 25 ms przesunięta w lewo
    // o > 1,5% szerokości ekranu względem średniej sprzed 50–75 ms. Uśrednianie tłumi szum.
    this.hist.push({ now, x: s.x });
    while (this.hist.length && now - this.hist[0].now > 80) this.hist.shift();
    const mean = (from, to) => {
      const xs = this.hist.filter((h) => now - h.now >= from && now - h.now < to).map((h) => h.x);
      return xs.length >= 2 ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
    };
    const recent = mean(0, 25), before = mean(50, 75);
    if (recent != null && before != null && recent - before < -0.015 && now - this.lastRegression > 250) {
      this.lastRegression = now;
      this.onEvent({ type: "regression", dx: recent - before });
    }
  }
}

/** Prostokąt elementu w jednostkach 0..1 ekranu (do zapisu przy każdym słowie). */
export function normRect(el) {
  const r = el.getBoundingClientRect();
  const f = (v) => Math.round(v * 1e4) / 1e4;
  return [f(r.left / innerWidth), f(r.top / innerHeight), f(r.width / innerWidth), f(r.height / innerHeight)];
}
