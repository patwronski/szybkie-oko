"""
Most Tobii Pro -> przeglądarka (WebSocket) + zapis sesji do JSONL.

Każda linia pliku sesji to jeden obiekt JSON:
  {"k":"g","t":<system_time_stamp µs>,"lx":..,"ly":..,"lv":0/1,"rx":..,"ry":..,"rv":0/1,"lp":..,"rp":..}
  {"k":"e","t":<system_time_stamp µs przy odbiorze>, ...zdarzenie z przeglądarki...}
Współrzędne wzroku: znormalizowane 0..1 względem obszaru ekranu skonfigurowanego
w Tobii Pro Eye Tracker Manager (lewy górny róg = 0,0).

Uruchomienie (Windows, Python 3.10 64-bit):
  pip install tobii-research websockets
  python gaze_server.py                # z prawdziwym eye-trackerem
  python gaze_server.py --mock         # bez urządzenia (wzrok = mysz + szum + mrugnięcia)
"""

import argparse
import asyncio
import json
import os
import random
import sys
import time
from datetime import datetime

try:
    from websockets.asyncio.server import serve
except ImportError:  # starsze wersje biblioteki websockets
    from websockets import serve

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.join(HERE, "..", "recordings")


class Session:
    def __init__(self, out_dir):
        self.out_dir = out_dir
        os.makedirs(out_dir, exist_ok=True)
        self.f = None
        self.path = None
        self.n_gaze = 0
        self.n_events = 0
        self.open("auto")

    def open(self, name):
        if self.f:
            self.f.close()
        safe = "".join(c for c in str(name) if c.isalnum() or c in "-_")[:40] or "sesja"
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        self.path = os.path.join(self.out_dir, f"{stamp}_{safe}.jsonl")
        self.f = open(self.path, "a", encoding="utf-8", buffering=1 << 16)
        self.n_gaze = self.n_events = 0
        print(f"[zapis] {self.path}", flush=True)

    def write(self, obj):
        self.f.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n")

    def flush(self):
        if self.f:
            self.f.flush()
            os.fsync(self.f.fileno())

    def close(self):
        if self.f:
            self.f.flush()
            self.f.close()
            self.f = None


class Bridge:
    def __init__(self, args):
        self.args = args
        self.session = Session(args.out)
        self.clients = set()
        self.loop = None
        self.queue = None
        self.mouse = None  # tylko w trybie --mock
        self.tracker = None
        self.clock = time_us
        self.info = {}

    # ---------- źródła wzroku ----------

    def start_tobii(self):
        import tobii_research as tr

        trackers = tr.find_all_eyetrackers()
        if not trackers:
            sys.exit("Nie znaleziono eye-trackera. Sprawdź USB i Tobii Pro Eye Tracker Manager, albo użyj --mock.")
        et = trackers[0]
        freqs = list(et.get_all_gaze_output_frequencies())
        if 120.0 in freqs:
            et.set_gaze_output_frequency(120.0)
        self.info = {
            "model": et.model,
            "serial": et.serial_number,
            "address": et.address,
            "frequency": et.get_gaze_output_frequency(),
            "sdk": getattr(tr, "__version__", "?"),
        }
        print(f"[tobii] {self.info}", flush=True)
        self.clock = tr.get_system_time_stamp
        self.tracker = et

        def on_gaze(g):
            lx, ly = g["left_gaze_point_on_display_area"]
            rx, ry = g["right_gaze_point_on_display_area"]
            sample = {
                "k": "g",
                "t": g["system_time_stamp"],
                "lx": _num(lx), "ly": _num(ly), "lv": int(g["left_gaze_point_validity"]),
                "rx": _num(rx), "ry": _num(ry), "rv": int(g["right_gaze_point_validity"]),
                "lp": _num(g["left_pupil_diameter"]) if g["left_pupil_validity"] else None,
                "rp": _num(g["right_pupil_diameter"]) if g["right_pupil_validity"] else None,
            }
            self.loop.call_soon_threadsafe(self.queue.put_nowait, sample)

        et.subscribe_to(tr.EYETRACKER_GAZE_DATA, on_gaze, as_dictionary=True)
        self._unsubscribe = lambda: et.unsubscribe_from(tr.EYETRACKER_GAZE_DATA, on_gaze)

    async def mock_source(self):
        self.info = {"model": "MOCK", "frequency": 120}
        print("[mock] symulowany wzrok 120 Hz (porusz myszą w przeglądarce)", flush=True)
        next_blink = time.monotonic() + random.uniform(2, 5)
        blink_until = 0
        period = 1 / 120
        t0 = time.monotonic()
        k = 0
        while True:
            k += 1
            await asyncio.sleep(max(0, t0 + k * period - time.monotonic()))
            now = time.monotonic()
            if now > next_blink:
                blink_until = now + random.uniform(0.1, 0.25)
                next_blink = now + random.uniform(2, 6)
            valid = now > blink_until
            bx, by = self.mouse if self.mouse else (0.5, 0.5)
            x = bx + random.gauss(0, 0.004)
            y = by + random.gauss(0, 0.004)
            v = int(valid)
            self.queue.put_nowait({
                "k": "g", "t": self.clock(),
                "lx": x if valid else None, "ly": y if valid else None, "lv": v,
                "rx": x + 0.002 if valid else None, "ry": y if valid else None, "rv": v,
                "lp": 3.5 if valid else None, "rp": 3.5 if valid else None,
            })

    # ---------- pętle ----------

    async def pump(self):
        last_flush = time.monotonic()
        while True:
            s = await self.queue.get()
            self.session.write(s)
            self.session.n_gaze += 1
            if self.clients:
                msg = json.dumps({"g": _compact(s)})
                for ws in list(self.clients):
                    try:
                        await ws.send(msg)
                    except Exception:
                        self.clients.discard(ws)
            if time.monotonic() - last_flush > 1:
                self.session.flush()
                last_flush = time.monotonic()

    async def status(self):
        while True:
            await asyncio.sleep(10)
            print(f"[stan] próbek: {self.session.n_gaze}, zdarzeń: {self.session.n_events}, klientów: {len(self.clients)}", flush=True)

    async def handler(self, ws):
        self.clients.add(ws)
        print(f"[ws] klient połączony ({len(self.clients)})", flush=True)
        await ws.send(json.dumps({"hello": self.info, "server_t": self.clock(), "file": self.session.path}))
        try:
            async for raw in ws:
                try:
                    msg = json.loads(raw)
                except ValueError:
                    continue
                t = self.clock()
                typ = msg.get("type")
                if typ == "ping":
                    await ws.send(json.dumps({"pong": msg.get("client_t"), "server_t": t}))
                elif typ == "mouse":
                    self.mouse = (msg["x"], msg["y"])
                elif typ == "new_session":
                    self.session.open(msg.get("name", "sesja"))
                    self.session.write({"k": "e", "t": t, "type": "tracker_info", **self.info})
                    await ws.send(json.dumps({"file": self.session.path}))
                else:
                    msg.pop("k", None)
                    self.session.write({"k": "e", "t": t, **msg})
                    self.session.n_events += 1
                    if typ in ("block_end", "session_end"):
                        self.session.flush()
        finally:
            self.clients.discard(ws)
            self.session.flush()
            print(f"[ws] klient rozłączony ({len(self.clients)})", flush=True)

    async def main(self):
        self.loop = asyncio.get_running_loop()
        self.queue = asyncio.Queue()
        tasks = [asyncio.create_task(self.pump()), asyncio.create_task(self.status())]
        if self.args.mock:
            tasks.append(asyncio.create_task(self.mock_source()))
        else:
            self.start_tobii()
        self.session.write({"k": "e", "t": self.clock(), "type": "tracker_info", **self.info})
        async with serve(self.handler, "127.0.0.1", self.args.port, max_size=2**22):
            print(f"[ws] ws://127.0.0.1:{self.args.port}  (Ctrl+C kończy)", flush=True)
            await asyncio.Future()


def time_us():
    return time.monotonic_ns() // 1000


def _num(v):
    try:
        f = float(v)
        return None if f != f else round(f, 5)  # NaN -> None
    except (TypeError, ValueError):
        return None


def _compact(s):
    """[t, x, y, valid] uśrednione z obu oczu (dla trybu adaptacyjnego w przeglądarce)."""
    xs = [s[a] for a, v in (("lx", "lv"), ("rx", "rv")) if s[v] and s[a] is not None]
    ys = [s[a] for a, v in (("ly", "lv"), ("ry", "rv")) if s[v] and s[a] is not None]
    if not xs:
        return [s["t"], None, None, 0]
    return [s["t"], round(sum(xs) / len(xs), 4), round(sum(ys) / len(ys), 4), 1]


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--mock", action="store_true", help="symulowany eye-tracker")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--out", default=DEFAULT_OUT, help="katalog na pliki sesji")
    args = ap.parse_args()
    bridge = Bridge(args)
    try:
        asyncio.run(bridge.main())
    except KeyboardInterrupt:
        pass
    finally:
        if bridge.tracker is not None:
            try:
                bridge._unsubscribe()
            except Exception:
                pass
        bridge.session.close()
        print(f"\n[koniec] zapisano: {bridge.session.path}")
