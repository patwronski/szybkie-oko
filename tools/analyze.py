"""
Analiza offline sesji Szybkie Oko (PRD-03). Kolejne kroki roadmapy 3.x dopisują sekcje.

Użycie:
  tools/.venv/bin/python tools/analyze.py data/szybkie-oko-data.zip
  (lub bezpośrednio plik .jsonl; z archiwum .zip brany jest plik sesji *.jsonl bez 'trener' w nazwie,
   albo wskazany przez --member)

Wynik: raport w konsoli + data/results.json (sekcje: meta, quality, drift, events, ...).
Kroki: 3.1 N1 parsowanie, N2 jakość, N2a korekta dryfu; 3.2 N3 mrugnięcia, N4 sakkady i fantomowe regresje;
3.3 N5/N5a indeks trudności wzroku dla każdego słowa; 3.4 N6–N8 pytania badawcze Q1–Q3; 3.4b N6b sprawdzenie opóźnienia (eksploracyjne);
3.5 N9 eksport sesji dla strony badania (data/sessions/<pid>.json).
"""

import argparse
import json
import math
import os
import sys
from collections import defaultdict

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")

# Geometria (PRD-03 §2): Lenovo ThinkPad E470, 14" 16:9, 1920x1080, odległość 65 cm
SCREEN_W_CM = 31.0
SCREEN_H_CM = 17.4
DIST_CM = 65.0
VAL_SETTLE_US = 600_000  # pomijamy pierwsze 0,6 s każdego punktu walidacji
FIX_WIN_US = (300_000, 1_000_000)  # okno krzyża fiksacyjnego (N2a)
BLINK_MS = (70, 500)               # N3
SACC_VEL = 30.0                    # N4: próg prędkości I-VT [°/s]
SACC_MIN_SAMPLES = 2
PHANTOM_MIN_DEG = 0.5              # N4: fantomowa regresja = sakkada w lewo > 0,5°
BLINK_GUARD_US = 50_000            # sakkady przy brakach danych (mrugnięcia) pomijamy
WORD_LAG_US = 150_000              # N5a: okno słowa zaczyna się 150 ms po pokazaniu
WORD_WIN_US = 133_333              # N5a: stała długość okna = średni czas słowa przy 450 słów/min
WORD_MIN_SAMPLES = 8


# ---------- N1: parsowanie ----------

def open_session(path, member=None):
    """Zwraca (iterator linii, nazwa pliku sesji). Obsługuje .jsonl i archiwum .zip."""
    if path.endswith(".zip"):
        import io
        import zipfile
        z = zipfile.ZipFile(path)
        names = [n for n in z.namelist() if n.endswith(".jsonl")]
        if member is None:
            cand = [n for n in names if "trener" not in n]
            if len(cand) != 1:
                sys.exit(f"W archiwum jest {len(cand)} plików sesji: {cand}. Wskaż jeden przez --member.")
            member = cand[0]
        return io.TextIOWrapper(z.open(member), encoding="utf-8"), os.path.basename(member)
    return open(path, encoding="utf-8"), os.path.basename(path)


def load(path, member=None):
    gaze, events = [], []
    f, _ = open_session(path, member)
    with f:
        for line in f:
            r = json.loads(line)
            (gaze if r.get("k") == "g" else events).append(r)
    t = np.array([g["t"] for g in gaze], dtype=np.int64)

    def col(key):
        return np.array([np.nan if g[key] is None else g[key] for g in gaze], dtype=float)

    lx, ly, rx, ry = col("lx"), col("ly"), col("rx"), col("ry")
    lv = np.array([bool(g["lv"]) for g in gaze]) & ~np.isnan(lx)
    rv = np.array([bool(g["rv"]) for g in gaze]) & ~np.isnan(rx)
    # średnia obuoczna; jedno oko, jeśli tylko ono jest ważne
    x = np.where(lv & rv, (lx + rx) / 2, np.where(lv, lx, np.where(rv, rx, np.nan)))
    y = np.where(lv & rv, (ly + ry) / 2, np.where(lv, ly, np.where(rv, ry, np.nan)))
    pupil = np.array([(g.get("lp") is not None) or (g.get("rp") is not None) for g in gaze])
    G = {"t": t, "x": x, "y": y, "valid": lv | rv, "both": lv & rv, "lv": lv, "rv": rv, "pupil": pupil}
    return G, events


def build_trials(events):
    """Próby od trial_start do display_end; słowa z interwałem do następnego słowa."""
    trials = {}
    cur = None
    for e in events:
        typ = e.get("type")
        if typ == "trial_start":
            cur = {"trial": e["trial"], "passage": e["passage"], "mode": e["mode"], "wpm": e["wpm"],
                   "t_start": e["t"], "words": [], "answers": [], "rating": None}
            trials[e["trial"]] = cur
        elif typ == "w" and cur is not None:
            cur["words"].append(e)
        elif typ == "display_end" and cur is not None:
            cur["t_end"] = e["t"]
            cur["measured_wpm"] = e.get("measured_wpm")
        elif typ == "answer" and e.get("trial") in trials:
            trials[e["trial"]]["answers"].append(e)
        elif typ == "rating" and e.get("trial") in trials:
            trials[e["trial"]]["rating"] = e["difficulty"]
    for tr in trials.values():
        ws = tr["words"]
        for k, w in enumerate(ws):
            w["t_off"] = ws[k + 1]["t"] if k + 1 < len(ws) else tr.get("t_end", w["t"] + w["dur"] * 1000)
    return [trials[k] for k in sorted(trials)]


# ---------- geometria ----------

def to_cm(x, y):
    return (np.asarray(x) - 0.5) * SCREEN_W_CM, (np.asarray(y) - 0.5) * SCREEN_H_CM


def angle_deg(x1, y1, x2, y2):
    """Kąt [°] między kierunkami z oka do dwóch punktów ekranu (współrzędne 0..1)."""
    X1, Y1 = to_cm(x1, y1)
    X2, Y2 = to_cm(x2, y2)
    dot = X1 * X2 + Y1 * Y2 + DIST_CM ** 2
    n1 = np.sqrt(X1 ** 2 + Y1 ** 2 + DIST_CM ** 2)
    n2 = np.sqrt(X2 ** 2 + Y2 ** 2 + DIST_CM ** 2)
    return np.degrees(np.arccos(np.clip(dot / (n1 * n2), -1, 1)))


def h_deg(x):
    X, _ = to_cm(x, 0.5)
    return np.degrees(np.arctan2(X, DIST_CM))


def v_deg(y):
    _, Y = to_cm(0.5, y)
    return np.degrees(np.arctan2(Y, DIST_CM))


def window(G, t0, t1):
    i0, i1 = np.searchsorted(G["t"], [t0, t1])
    return slice(i0, i1)


# ---------- N2: jakość ----------

def quality(G, events, trials):
    pts = []
    pending = {}
    for e in events:
        if e.get("type") == "val_point":
            pending[(e["label"], e["x"], e["y"])] = e["t"]
        elif e.get("type") == "val_point_end":
            key = (e["label"], e["x"], e["y"])
            if key in pending:
                pts.append({"label": e["label"], "x": e["x"], "y": e["y"], "t0": pending.pop(key) + VAL_SETTLE_US, "t1": e["t"]})
    per_point = []
    for p in pts:
        s = window(G, p["t0"], p["t1"])
        v = G["valid"][s]
        gx, gy = G["x"][s][v], G["y"][s][v]
        n_all = int(v.size)
        if gx.size < 10:
            per_point.append({**p, "n": int(gx.size), "valid_pct": 100 * gx.size / max(1, n_all), "err_deg": None})
            continue
        err = angle_deg(gx, gy, p["x"], p["y"])
        dxd = h_deg(gx) - h_deg(p["x"])
        dyd = v_deg(gy) - v_deg(p["y"])
        s2s = np.sqrt(np.diff(h_deg(gx)) ** 2 + np.diff(v_deg(gy)) ** 2)
        per_point.append({
            "label": p["label"], "x": p["x"], "y": p["y"], "n": int(gx.size),
            "valid_pct": round(100 * gx.size / max(1, n_all), 1),
            "err_deg": round(float(np.median(err)), 3),
            "dx_deg": round(float(np.median(dxd)), 3), "dy_deg": round(float(np.median(dyd)), 3),
            "rms_s2s_deg": round(float(np.sqrt(np.mean(s2s ** 2))), 3),
        })

    def summary(label):
        ps = [p for p in per_point if p["label"] == label and p["err_deg"] is not None]
        if not ps:
            return None
        return {
            "points": len(ps),
            "median_err_deg": round(float(np.median([p["err_deg"] for p in ps])), 3),
            "max_err_deg": round(float(max(p["err_deg"] for p in ps)), 3),
            "mean_dx_deg": round(float(np.mean([p["dx_deg"] for p in ps])), 3),
            "mean_dy_deg": round(float(np.mean([p["dy_deg"] for p in ps])), 3),
            "median_rms_s2s_deg": round(float(np.median([p["rms_s2s_deg"] for p in ps])), 3),
            "center_err_deg": next((p["err_deg"] for p in ps if p["x"] == 0.5 and p["y"] == 0.5), None),
        }

    start, end = summary("start"), summary("end")
    drift = None
    if start and end:
        drift = {k: round(end[k] - start[k], 3) for k in ("median_err_deg", "mean_dx_deg", "mean_dy_deg")}

    per_trial = []
    for tr in trials:
        s = window(G, tr["t_start"], tr.get("t_end", tr["t_start"]))
        v = G["valid"][s]
        per_trial.append({
            "trial": tr["trial"], "passage": tr["passage"], "mode": tr["mode"],
            "duration_s": round((tr.get("t_end", tr["t_start"]) - tr["t_start"]) / 1e6, 1),
            "samples": int(v.size), "valid_pct": round(100 * float(v.mean()), 1) if v.size else None,
            "both_eyes_pct": round(100 * float(G["both"][s].mean()), 1) if v.size else None,
        })

    dt = np.diff(G["t"]) / 1000
    worst = max([start, end], key=lambda q: q["median_err_deg"] if q else -1)
    return {
        "geometry": {"screen_cm": [SCREEN_W_CM, SCREEN_H_CM], "distance_cm": DIST_CM, "px": [1920, 1080],
                     "deg_per_px_center": round(float(h_deg(0.5 + 1 / 1920) - h_deg(0.5)), 5)},
        "sampling": {"samples": int(G["t"].size), "duration_min": round(float((G["t"][-1] - G["t"][0]) / 6e7), 2),
                     "rate_hz": round(float(G["t"].size / ((G["t"][-1] - G["t"][0]) / 1e6)), 2),
                     "max_gap_ms": round(float(dt.max()), 1), "valid_pct": round(100 * float(G["valid"].mean()), 1)},
        "validation": {"start": start, "end": end, "drift_end_minus_start": drift, "points": per_point},
        "per_trial": per_trial,
        "letter_level_reliable": bool(worst and worst["median_err_deg"] <= 1.5),
    }



# ---------- N2a: korekta dryfu ----------

def drift(G, events, trials):
    """Przesunięcie wzroku na krzyżu fiksacyjnym przed każdą próbą; korekta dla próby."""
    fix = {e["trial"]: e["t"] for e in events if e.get("type") == "fixation"}
    per = []
    for tr in trials:
        t0 = fix.get(tr["trial"])
        s = window(G, t0 + FIX_WIN_US[0], t0 + FIX_WIN_US[1])
        v = G["valid"][s]
        gx, gy = G["x"][s][v], G["y"][s][v]
        ox, oy = float(np.median(gx) - 0.5), float(np.median(gy) - 0.5)
        tr["offset"] = (ox, oy)
        per.append({"trial": tr["trial"], "passage": tr["passage"], "n": int(gx.size),
                    "dx_deg": round(float(h_deg(0.5 + ox)), 3), "dy_deg": round(float(v_deg(0.5 + oy)), 3),
                    "err_deg": round(float(np.median(angle_deg(gx, gy, 0.5, 0.5))), 3),
                    "std_h_deg": round(float(np.std(h_deg(gx))), 3)})
    dxs = [p["dx_deg"] for p in per]
    dys = [p["dy_deg"] for p in per]
    res_h = [abs(b - a) for a, b in zip(dxs, dxs[1:])]
    res_v = [abs(b - a) for a, b in zip(dys, dys[1:])]
    return {
        "per_trial": per,
        "residual_h_max_deg": round(max(res_h), 3), "residual_h_median_deg": round(float(np.median(res_h)), 3),
        "residual_v_max_deg": round(max(res_v), 3), "residual_v_median_deg": round(float(np.median(res_v)), 3),
        "letter_level_reliable": max(res_h) <= 0.5,
    }


def corrected(G, tr):
    """Wzrok w próbie po odjęciu przesunięcia z krzyża fiksacyjnego (współrzędne 0..1)."""
    ox, oy = tr["offset"]
    return G["x"] - ox, G["y"] - oy


# ---------- N3 / N4: mrugnięcia, sakkady, fantomowe regresje ----------

def runs(mask):
    """Ciągłe odcinki True: lista (start, koniec_wyłącznie)."""
    m = np.concatenate([[False], mask, [False]]).astype(int)
    d = np.diff(m)
    return list(zip(np.where(d == 1)[0], np.where(d == -1)[0]))


def detect_events(G, trials):
    t = G["t"]
    invalid = ~G["valid"]
    # mrugnięcia: brak obu oczu 70–500 ms
    blinks = []
    for a, b in runs(invalid):
        t_on = t[a - 1] if a > 0 else t[a]
        t_offs = t[b] if b < t.size else t[b - 1]
        dur = (t_offs - t_on) / 1000
        if BLINK_MS[0] <= dur <= BLINK_MS[1]:
            blinks.append({"t_on": int(t_on), "t_off": int(t_offs), "dur_ms": round(float(dur), 1)})

    per_trial = []
    all_sacc = []
    for tr in trials:
        t0, t1 = tr["t_start"], tr.get("t_end", tr["t_start"])
        s = window(G, t0, t1)
        idx = np.arange(s.start, s.stop)
        cx, cy = corrected(G, tr)
        hx, vy = h_deg(cx[idx]), v_deg(cy[idx])
        tt = t[idx]
        val = G["valid"][idx]
        # prędkość: różnica centralna ±2 próbki (tłumi szum ~0,2°)
        vel = np.full(idx.size, np.nan)
        if idx.size > 5:
            dtt = (tt[4:] - tt[:-4]) / 1e6
            vh = (hx[4:] - hx[:-4]) / dtt
            vv = (vy[4:] - vy[:-4]) / dtt
            vel[2:-2] = np.sqrt(vh ** 2 + vv ** 2)
        # strefa ochronna przy brakach danych
        guard = np.zeros(idx.size, bool)
        for a, b in runs(~val):
            lo = np.searchsorted(tt, tt[a] - BLINK_GUARD_US)
            hi = np.searchsorted(tt, tt[min(b, idx.size - 1)] + BLINK_GUARD_US)
            guard[lo:hi] = True
        fast = (vel > SACC_VEL) & ~guard & val
        saccs = []
        for a, b in runs(fast):
            if b - a < SACC_MIN_SAMPLES:
                continue
            i0, i1 = max(0, a - 1), min(idx.size - 1, b)
            amp_h = float(hx[i1] - hx[i0])
            amp_v = float(vy[i1] - vy[i0])
            sc = {"trial": tr["trial"], "t_on": int(tt[i0]), "t_off": int(tt[i1]), "dur_ms": round((tt[i1] - tt[i0]) / 1000, 1),
                  "amp_h_deg": round(amp_h, 3), "amp_v_deg": round(amp_v, 3),
                  "amp_deg": round(float(np.hypot(amp_h, amp_v)), 3), "peak_vel": round(float(np.nanmax(vel[a:b])), 1)}
            sc["phantom_regression"] = amp_h < -PHANTOM_MIN_DEG and abs(amp_h) >= abs(amp_v)
            saccs.append(sc)
        all_sacc += saccs
        dur_min = (t1 - t0) / 6e7
        tb = [bk for bk in blinks if t0 <= bk["t_on"] < t1]
        tr["blinks"] = tb
        tr["saccades"] = saccs
        per_trial.append({
            "trial": tr["trial"], "passage": tr["passage"], "mode": tr["mode"], "duration_s": round(dur_min * 60, 1),
            "blinks": len(tb), "blinks_per_min": round(len(tb) / dur_min, 1),
            "saccades": len(saccs), "saccades_per_min": round(len(saccs) / dur_min, 1),
            "leftward": sum(1 for x in saccs if x["amp_h_deg"] < 0), "rightward": sum(1 for x in saccs if x["amp_h_deg"] > 0),
            "phantom_regressions": sum(1 for x in saccs if x["phantom_regression"]),
            "median_amp_deg": round(float(np.median([x["amp_deg"] for x in saccs])), 3) if saccs else None,
            "gaze_sd_h_deg": round(float(np.nanstd(np.where(val, hx, np.nan))), 3),
        })

    study = [p for p in per_trial if p["trial"] >= 0]
    def agg(rows):
        mins = sum(r["duration_s"] for r in rows) / 60
        if not rows or mins == 0:
            return None
        return {"texts": len(rows), "minutes": round(mins, 2),
                "blinks_per_min": round(sum(r["blinks"] for r in rows) / mins, 1),
                "saccades_per_min": round(sum(r["saccades"] for r in rows) / mins, 1),
                "phantom_regressions": sum(r["phantom_regressions"] for r in rows),
                "phantom_per_min": round(sum(r["phantom_regressions"] for r in rows) / mins, 1)}
    amps = [x["amp_deg"] for x in all_sacc if x["trial"] >= 0]
    return {
        "params": {"blink_ms": BLINK_MS, "sacc_vel_deg_s": SACC_VEL, "phantom_min_deg": PHANTOM_MIN_DEG},
        "per_trial": per_trial,
        "all_study": agg(study),
        "by_mode": {m: agg([r for r in study if r["mode"] == m]) for m in ("classic", "ai")},
        "saccade_amp_deg": {"median": round(float(np.median(amps)), 3), "p90": round(float(np.percentile(amps, 90)), 3),
                             "max": round(float(max(amps)), 3)} if amps else None,
        "blinks_total_session": len(blinks),
    }


# ---------- N5 / N5a: indeks trudności wzroku dla słowa ----------

def word_metrics(G, trials, ai_scores, lag_us=WORD_LAG_US):
    t = G["t"]
    rows = []
    for tr in trials:
        if tr["trial"] < 0:
            continue
        cx, cy = corrected(G, tr)
        phantoms = [x["t_on"] for x in tr.get("saccades", []) if x["phantom_regression"]]
        scores = ai_scores[tr["passage"]]
        for w in tr["words"]:
            a, b = w["t"] + lag_us, w["t"] + lag_us + WORD_WIN_US
            s = window(G, a, b)
            v = G["valid"][s]
            n_all = int(v.size)
            px = w["pv"][0] + w["pv"][2] / 2
            py = w["pv"][1] + w["pv"][3] / 2
            row = {"trial": tr["trial"], "passage": tr["passage"], "mode": tr["mode"], "i": w["i"], "text": w["text"],
                   "sid": w["sid"], "score": scores[w["i"]], "dur_ms": w["dur"],
                   "len": sum(ch.isalnum() for ch in w["text"]),
                   "n": int(v.sum()), "invalid": round(1 - float(v.mean()), 3) if n_all else None,
                   "phantom": sum(1 for p in phantoms if a <= p < b)}
            if v.sum() >= WORD_MIN_SAMPLES:
                gx, gy, gt = cx[s][v], cy[s][v], t[s][v]
                hx, vy = h_deg(gx), v_deg(gy)
                step = np.hypot(np.diff(hx), np.diff(vy))
                dt = np.diff(gt) / 1e6
                char_deg = float(h_deg(0.5 + w["pv"][2]) - h_deg(0.5))  # szerokość jednej litery (czcionka o stałej szerokości)
                off_h = float(np.median(hx) - h_deg(px))
                row.update({
                    "disp_h": round(float(np.std(hx)), 4),
                    "dist_pivot": round(float(np.median(angle_deg(gx, gy, px, py))), 4),
                    "speed": round(float(np.sum(step) / np.sum(dt)), 3) if dt.sum() > 0 else None,
                    "landing_letters": round(off_h / char_deg, 3) if char_deg > 0 else None,
                })
            rows.append(row)
    # z-score i indeks
    keys = ["disp_h", "dist_pivot", "speed", "invalid"]
    stats = {}
    for k in keys:
        vals = np.array([r[k] for r in rows if r.get(k) is not None], float)
        stats[k] = (float(vals.mean()), float(vals.std()) or 1.0)
    for r in rows:
        if all(r.get(k) is not None for k in keys):
            r["trouble"] = round(float(np.mean([(r[k] - stats[k][0]) / stats[k][1] for k in keys])), 4)
        else:
            r["trouble"] = None
    return rows, {k: {"mean": round(m, 4), "sd": round(sd, 4)} for k, (m, sd) in stats.items()}


def print_words(rows, stats, n_expected):
    ok = [r for r in rows if r["trouble"] is not None]
    print("\n=== 3.3 Indeks trudności wzroku (N5a) ===")
    print(f"Słowa: {len(rows)} wierszy (oczekiwane {n_expected}), z indeksem: {len(ok)}, pominięte (< {WORD_MIN_SAMPLES} ważnych próbek): {len(rows) - len(ok)}")
    for k, v in stats.items():
        print(f"  {k:10} średnia {v['mean']}, SD {v['sd']}")
    tv = np.array([r["trouble"] for r in ok])
    print(f"Indeks: mediana {np.median(tv):+.3f}, p10 {np.percentile(tv, 10):+.3f}, p90 {np.percentile(tv, 90):+.3f}")
    land = np.array([r["landing_letters"] for r in ok if r.get("landing_letters") is not None])
    print(f"Położenie wzroku względem pivotu (wstępnie): mediana {np.median(land):+.2f} litery, IQR {np.percentile(land, 25):+.2f}…{np.percentile(land, 75):+.2f}")
    print("\nKontrola sensu — średni indeks wg grup:")
    prev = {}
    first = []
    for r in ok:
        key = r["trial"]
        if key not in prev or prev[key] != r["sid"]:
            first.append(r)
        prev[key] = r["sid"]
    groups = {
        "słowa krótkie (≤3 litery)": [r for r in ok if r["len"] <= 3],
        "słowa długie (≥9 liter)": [r for r in ok if r["len"] >= 9],
        "pierwsze słowo zdania": first,
        "słowa z fantomową regresją": [r for r in ok if r["phantom"]],
        "słowa z mrugnięciem (nieważne > 0)": [r for r in ok if r["invalid"] and r["invalid"] > 0],
    }
    for name, g in groups.items():
        if g:
            print(f"  {name:38} n={len(g):4}  indeks {np.mean([r['trouble'] for r in g]):+.3f}")
    print("\nNajwyższy indeks (10 słów):")
    for r in sorted(ok, key=lambda r: -r["trouble"])[:10]:
        print(f"  {r['trouble']:+.2f}  {r['passage']:9} {r['mode']:7} „{r['text']}” (AI {r['score']}, {r['dur_ms']} ms, nieważne {r['invalid']})")

# ---------- N6–N8: pytania badawcze ----------

RNG = np.random.default_rng(20261124)
N_BOOT = 5000
N_PERM = 5000


def rankdata(a):
    a = np.asarray(a, float)
    order = np.argsort(a, kind="mergesort")
    ranks = np.empty(a.size)
    sa = a[order]
    i = 0
    while i < a.size:
        j = i
        while j + 1 < a.size and sa[j + 1] == sa[i]:
            j += 1
        ranks[order[i:j + 1]] = (i + j) / 2 + 1
        i = j + 1
    return ranks


def pearson(x, y):
    x, y = np.asarray(x, float), np.asarray(y, float)
    x, y = x - x.mean(), y - y.mean()
    d = np.sqrt((x * x).sum() * (y * y).sum())
    return float((x * y).sum() / d) if d > 0 else float("nan")


def spearman(x, y):
    return pearson(rankdata(x), rankdata(y))


def partial_spearman(x, y, z):
    rxy, rxz, ryz = spearman(x, y), spearman(x, z), spearman(y, z)
    return (rxy - rxz * ryz) / np.sqrt((1 - rxz ** 2) * (1 - ryz ** 2))


def q1_block(rows, n_boot=N_BOOT, n_perm=N_PERM, xkey="score"):
    x = np.array([r[xkey] for r in rows], float)
    y = np.array([r["trouble"] for r in rows], float)
    z = np.array([r["len"] for r in rows], float)
    rho = spearman(x, y)
    prho = partial_spearman(x, y, z)
    # bootstrap po zdaniach
    keys = sorted({(r["passage"], r["sid"]) for r in rows})
    by_key = defaultdict(list)
    for k, r in enumerate(rows):
        by_key[(r["passage"], r["sid"])].append(k)
    groups = [np.array(by_key[k]) for k in keys]
    boot, pboot = [], []
    for _ in range(n_boot):
        pick = RNG.integers(0, len(groups), len(groups))
        ix = np.concatenate([groups[g] for g in pick])
        if np.unique(x[ix]).size < 2:
            continue
        boot.append(spearman(x[ix], y[ix]))
        pboot.append(partial_spearman(x[ix], y[ix], z[ix]))
    # permutacja ocen AI w obrębie tekstu
    by_text = defaultdict(list)
    for k, r in enumerate(rows):
        by_text[r["passage"]].append(k)
    perm_ge = 0
    for _ in range(n_perm):
        xp = x.copy()
        for ix in by_text.values():
            ix = np.array(ix)
            xp[ix] = RNG.permutation(x[ix])
        if abs(spearman(xp, y)) >= abs(rho):
            perm_ge += 1
    comp = {k: round(spearman(x, [r[k] for r in rows]), 3) for k in ("disp_h", "dist_pivot", "speed", "invalid")}
    return {"n_words": len(rows), "n_sentences": len(groups),
            "rho": round(rho, 3), "ci95": [round(float(np.percentile(boot, 2.5)), 3), round(float(np.percentile(boot, 97.5)), 3)],
            "p_perm": round((perm_ge + 1) / (n_perm + 1), 4),
            "partial_rho_len": round(float(prho), 3),
            "partial_ci95": [round(float(np.percentile(pboot, 2.5)), 3), round(float(np.percentile(pboot, 97.5)), 3)],
            "rho_len_trouble": round(spearman(z, y), 3), "rho_score_len": round(spearman(x, z), 3),
            "components_rho": comp}


def agreement_lists(rows, k=20):
    x = rankdata([r["score"] for r in rows]) / len(rows)
    y = rankdata([r["trouble"] for r in rows]) / len(rows)
    def fmt(i):
        r = rows[i]
        return {"passage": r["passage"], "mode": r["mode"], "i": r["i"], "text": r["text"], "score": r["score"],
                "trouble": r["trouble"], "pct_ai": round(float(x[i]), 3), "pct_eye": round(float(y[i]), 3)}
    idx = np.arange(len(rows))
    return {
        "agree_high": [fmt(i) for i in idx[np.argsort(-(x + y))][:k]],
        "ai_overestimated": [fmt(i) for i in idx[np.argsort(-(x - y))][:k]],
        "ai_missed": [fmt(i) for i in idx[np.argsort(-(y - x))][:k]],
    }


def fisher_exact(a, b, c, d):
    """Dwustronny test Fishera dla tabeli [[a,b],[c,d]]."""
    from math import comb
    n1, n2, m = a + b, c + d, a + c
    def p(k):
        return comb(n1, k) * comb(n2, m - k) / comb(n1 + n2, m)
    p0 = p(a)
    return sum(p(k) for k in range(max(0, m - n2), min(n1, m) + 1) if p(k) <= p0 + 1e-12)


def research(words, trials, events, G):
    ok = [r for r in words if r["trouble"] is not None]
    q1 = {"classic_primary": q1_block([r for r in ok if r["mode"] == "classic"]),
          "ai": q1_block([r for r in ok if r["mode"] == "ai"]),
          "all": q1_block(ok),
          "lists_classic": agreement_lists([r for r in ok if r["mode"] == "classic"])}
    # Q2
    study = [tr for tr in trials if tr["trial"] >= 0]
    q2 = {}
    for m in ("classic", "ai"):
        ts = [tr for tr in study if tr["mode"] == m]
        ans = [a for tr in ts for a in tr["answers"]]
        q2[m] = {"texts": [tr["passage"] for tr in ts], "correct": sum(a["correct"] for a in ans), "questions": len(ans),
                 "pct": round(100 * sum(a["correct"] for a in ans) / len(ans), 1),
                 "per_text": {tr["passage"]: sum(a["correct"] for a in tr["answers"]) for tr in ts},
                 "rating_mean": round(float(np.mean([tr["rating"] for tr in ts])), 2),
                 "ratings": {tr["passage"]: tr["rating"] for tr in ts},
                 "measured_wpm": [tr.get("measured_wpm") for tr in ts],
                 "rt_median_ms": int(np.median([a["rt"] for a in ans]))}
    c, a = q2["classic"], q2["ai"]
    q2["fisher_p_context"] = round(fisher_exact(a["correct"], a["questions"] - a["correct"], c["correct"], c["questions"] - c["correct"]), 3)
    # Q3: indeks trudności w zdaniu pytania vs poprawność
    by_sent = defaultdict(list)
    for r in ok:
        by_sent[(r["trial"], r["sid"])].append(r["trouble"])
    qrows = []
    for tr in study:
        for an in tr["answers"]:
            vals = by_sent.get((tr["trial"], an["sentence_id"]), [])
            qrows.append({"passage": tr["passage"], "mode": tr["mode"], "q": an["q"], "sentence_id": an["sentence_id"],
                          "correct": bool(an["correct"]), "trouble_mean": round(float(np.mean(vals)), 4) if vals else None,
                          "n_words": len(vals)})
    qv = [r for r in qrows if r["trouble_mean"] is not None]
    rpb = pearson([1.0 if r["correct"] else 0.0 for r in qv], [r["trouble_mean"] for r in qv])
    # mrugnięcia: wyświetlanie vs reszta sesji (N3a)
    t = G["t"]
    blinks = []
    for s0, s1 in runs(~G["valid"]):
        on = t[s0 - 1] if s0 > 0 else t[s0]
        off = t[s1] if s1 < t.size else t[s1 - 1]
        if BLINK_MS[0] <= (off - on) / 1000 <= BLINK_MS[1]:
            blinks.append(on)
    ss = next(e["t"] for e in events if e.get("type") == "session_start")
    se = next(e["t"] for e in events if e.get("type") == "session_end")
    disp = [(tr["t_start"], tr["t_end"]) for tr in trials]
    d_min = sum(b - a for a, b in disp) / 6e7
    o_min = (se - ss) / 6e7 - d_min
    bd = sum(1 for x in blinks if ss <= x <= se and any(a <= x < b for a, b in disp))
    bo = sum(1 for x in blinks if ss <= x <= se and not any(a <= x < b for a, b in disp))
    phantoms = [{"passage": tr["passage"], "mode": tr["mode"], "word": next((w["text"] for w in reversed(tr["words"]) if w["t"] <= sc["t_on"]), None),
                 "amp_h_deg": sc["amp_h_deg"]} for tr in study for sc in tr.get("saccades", []) if sc["phantom_regression"]]
    q3 = {"sentence_trouble_vs_correct": {
              "n_questions": len(qv), "r_pointbiserial": round(rpb, 3),
              "trouble_correct_mean": round(float(np.mean([r["trouble_mean"] for r in qv if r["correct"]])), 4),
              "trouble_wrong_mean": round(float(np.mean([r["trouble_mean"] for r in qv if not r["correct"]])), 4),
              "table": qrows},
          "phantom_regressions": phantoms,
          "blinks": {"display": bd, "display_min": round(d_min, 2), "display_per_min": round(bd / d_min, 2),
                     "outside": bo, "outside_min": round(o_min, 2), "outside_per_min": round(bo / o_min, 2)}}
    return {"q1": q1, "q2": q2, "q3": q3}


def print_research(R):
    print("\n=== 3.4 Pytania badawcze ===")
    print("Q1 — czy ocena trudności AI zgadza się z indeksem trudności wzroku? (Spearman)")
    for name, key in (("klasyczne (główny test)", "classic_primary"), ("AI (pomocniczo)", "ai"), ("wszystkie", "all")):
        b = R["q1"][key]
        print(f"  {name:24} n={b['n_words']:4} słów/{b['n_sentences']} zdań: ρ = {b['rho']:+.3f} [95% CI {b['ci95'][0]:+.3f}…{b['ci95'][1]:+.3f}], p(perm) = {b['p_perm']}; "
              f"po kontroli długości ρ = {b['partial_rho_len']:+.3f} [{b['partial_ci95'][0]:+.3f}…{b['partial_ci95'][1]:+.3f}]")
        print(f"  {'':24} długość↔wzrok ρ = {b['rho_len_trouble']:+.3f}, AI↔długość ρ = {b['rho_score_len']:+.3f}; składniki: {b['components_rho']}")
    L = R["q1"]["lists_classic"]
    for title, k in (("Zgodne (AI i wzrok wysoko)", "agree_high"), ("AI przeceniło", "ai_overestimated"), ("AI nie przewidziało", "ai_missed")):
        print(f"  {title}: " + ", ".join(f"„{w['text']}” (AI {w['score']}, wzrok {w['trouble']:+.2f})" for w in L[k][:8]))
    q2 = R["q2"]
    print("\nQ2 — czy tempo AI pomaga rozumieniu?")
    for m in ("classic", "ai"):
        d = q2[m]
        print(f"  {m:7}: {d['correct']}/{d['questions']} ({d['pct']}%), na tekst {d['per_text']}, ocena trudności śr. {d['rating_mean']} {d['ratings']}, tempo {d['measured_wpm']}, czas odp. mediana {d['rt_median_ms']} ms")
    print(f"  test Fishera (tylko kontekst, n=1): p = {q2['fisher_p_context']}")
    q3 = R["q3"]
    s = q3["sentence_trouble_vs_correct"]
    print("\nQ3 — opisowo")
    print(f"  Indeks wzroku w zdaniu pytania: poprawne śr. {s['trouble_correct_mean']:+.3f}, błędne śr. {s['trouble_wrong_mean']:+.3f}, r_pb = {s['r_pointbiserial']:+.3f} (n={s['n_questions']} pytań)")
    print(f"  Fantomowe regresje: {len(q3['phantom_regressions'])} → {q3['phantom_regressions']}")
    b = q3["blinks"]
    print(f"  Mrugnięcia: podczas wyświetlania {b['display']} / {b['display_min']} min = {b['display_per_min']}/min; poza: {b['outside']} / {b['outside_min']} min = {b['outside_per_min']}/min")

# ---------- N6b: sprawdzenie opóźnienia (eksploracyjne) ----------

TIMING_LAGS_MS = (0, 75, 150, 250, 400)
TIMING_N = 2000


def timing_check(G, trials, ai_scores):
    out = {"lags": [], "spillover": [], "n_tests": 0, "bonferroni_p": None}
    for lag in TIMING_LAGS_MS:
        rows, _ = word_metrics(G, trials, ai_scores, lag_us=lag * 1000)
        ok = [r for r in rows if r["trouble"] is not None]
        for name, sel in (("classic", [r for r in ok if r["mode"] == "classic"]), ("all", ok)):
            b = q1_block(sel, TIMING_N, TIMING_N)
            out["lags"].append({"lag_ms": lag, "set": name, "n": b["n_words"], "rho": b["rho"], "ci95": b["ci95"],
                                "p_perm": b["p_perm"], "partial_rho_len": b["partial_rho_len"]})
    rows, _ = word_metrics(G, trials, ai_scores, lag_us=WORD_LAG_US)
    for r in rows:
        sc = ai_scores[r["passage"]]
        r["score_prev1"] = sc[r["i"] - 1] if r["i"] >= 1 else None
        r["score_prev2"] = sc[r["i"] - 2] if r["i"] >= 2 else None
    for key, label in (("score_prev1", "i−1"), ("score_prev2", "i−2")):
        ok = [r for r in rows if r["trouble"] is not None and r[key] is not None]
        for name, sel in (("classic", [r for r in ok if r["mode"] == "classic"]), ("all", ok)):
            b = q1_block(sel, TIMING_N, TIMING_N, xkey=key)
            out["spillover"].append({"word": label, "set": name, "n": b["n_words"], "rho": b["rho"], "ci95": b["ci95"], "p_perm": b["p_perm"]})
    out["n_tests"] = len(out["lags"]) + len(out["spillover"])
    out["bonferroni_p"] = round(0.05 / out["n_tests"], 5)
    return out


def print_timing(T):
    print("\n=== 3.4b Sprawdzenie opóźnienia (EKSPLORACYJNE) ===")
    print("Q1 ρ (AI ↔ indeks wzroku) przy różnym starcie okna 133 ms:")
    for r in T["lags"]:
        flag = " *" if r["p_perm"] < 0.05 else ""
        print(f"  {r['lag_ms']:>4} ms  {r['set']:7} n={r['n']:4}  ρ = {r['rho']:+.3f} [{r['ci95'][0]:+.3f}…{r['ci95'][1]:+.3f}]  p = {r['p_perm']:.4f}{flag}  (po kontroli długości {r['partial_rho_len']:+.3f})")
    print("Przeniesienie: indeks wzroku słowa i ↔ ocena AI słowa wcześniejszego:")
    for r in T["spillover"]:
        flag = " *" if r["p_perm"] < 0.05 else ""
        print(f"  {r['word']:4} {r['set']:7} n={r['n']:4}  ρ = {r['rho']:+.3f} [{r['ci95'][0]:+.3f}…{r['ci95'][1]:+.3f}]  p = {r['p_perm']:.4f}{flag}")
    print(f"Testów: {T['n_tests']}; próg Bonferroniego p < {T['bonferroni_p']} (* = p < 0,05 bez korekty)")

# ---------- N9: eksport sesji dla odtwarzacza na stronie ----------

EXPORT_HZ = 60
EXPORT_TAIL_US = 300_000


def export_session(G, events, trials, words, texts, meta):
    t = G["t"]
    by_word = {(w["trial"], w["i"]): w for w in words}
    texts_by_id = {x["id"]: x for x in texts}
    out_trials = []
    for tr in trials:
        tx = texts_by_id[tr["passage"]]
        flags = {f["i"]: f for f in tx["ai"]["flags"]}
        t0 = tr["t_start"]
        t1 = tr.get("t_end", t0) + EXPORT_TAIL_US
        cx, cy = corrected(G, tr)
        pvx = float(np.median([w["pv"][0] + w["pv"][2] / 2 for w in tr["words"]]))
        pvy = float(np.median([w["pv"][1] + w["pv"][3] / 2 for w in tr["words"]]))
        char_deg = float(np.median([h_deg(0.5 + w["pv"][2]) - h_deg(0.5) for w in tr["words"]]))
        # wzrok uśredniony w przedziałach 1/60 s, względem pivotu, w stopniach
        step = int(1e6 / EXPORT_HZ)
        edges = np.arange(t0, t1 + step, step)
        idx = np.searchsorted(t, edges)
        gx, gy = [], []
        for a, b in zip(idx[:-1], idx[1:]):
            v = G["valid"][a:b]
            if v.any():
                gx.append(round(float(h_deg(np.mean(cx[a:b][v])) - h_deg(pvx)), 3))
                gy.append(round(float(v_deg(np.mean(cy[a:b][v])) - v_deg(pvy)), 3))
            else:
                gx.append(None)
                gy.append(None)
        ws = []
        for w in tr["words"]:
            m = by_word.get((tr["trial"], w["i"]), {})
            f = flags.get(w["i"])
            ws.append({"i": w["i"], "text": w["text"], "sid": w["sid"], "on_ms": round((w["t"] - t0) / 1000, 1),
                       "dur_ms": w["dur"], "score": tx["ai"]["scores"][w["i"]],
                       "flag": {"reason": f["reason"], "note": f["note"]} if f else None,
                       "trouble": m.get("trouble"), "phantom": m.get("phantom", 0)})
        quiz = tx["ai"]["quiz"]
        out_trials.append({
            "trial": tr["trial"], "practice": tr["trial"] < 0, "passage": tr["passage"], "title": tx["title"],
            "mode": tr["mode"], "wpm": tr["wpm"], "measured_wpm": tr.get("measured_wpm"), "rating": tr["rating"],
            "drift_offset_deg": [round(float(h_deg(0.5 + tr["offset"][0])), 3), round(float(v_deg(0.5 + tr["offset"][1])), 3)],
            "char_deg": round(char_deg, 4), "duration_ms": round((t1 - t0) / 1000, 1),
            "display_end_ms": round((tr.get("t_end", t0) - t0) / 1000, 1),
            "words": ws,
            "blinks": [[round((b["t_on"] - t0) / 1000, 1), round((b["t_off"] - t0) / 1000, 1)] for b in tr.get("blinks", [])],
            "saccades": [{"on_ms": round((x["t_on"] - t0) / 1000, 1), "off_ms": round((x["t_off"] - t0) / 1000, 1),
                          "amp_h_deg": x["amp_h_deg"], "phantom": x["phantom_regression"]} for x in tr.get("saccades", [])],
            "answers": [{"q": a["q"], "sentence_id": a["sentence_id"], "correct": bool(a["correct"]),
                         "question": quiz[a["q"]]["question"] if a["q"] < len(quiz) else None} for a in tr["answers"]],
            "gaze": {"hz": EXPORT_HZ, "unit": "deg_from_pivot_drift_corrected", "x": gx, "y": gy},
        })
    return {
        "format": "szybkie-oko-session/1",
        "pid": meta["pid"], "session_file": meta["session_file"], "wpm": meta["wpm"],
        "ai": {"model": texts[0]["ai"]["model"], "source": texts[0]["ai"].get("source", "api")},
        "geometry": {"screen_cm": [SCREEN_W_CM, SCREEN_H_CM], "distance_cm": DIST_CM, "px": [1920, 1080]},
        "notes": ["Gaze is drift-corrected per text with the fixation cross (PRD-03 N2a).",
                  "Validation dots were hidden in this session (PRD-02 §7a); accuracy comes from the fixation crosses."],
        "trials": out_trials,
    }


def check_export(ex, path):
    size_mb = os.path.getsize(path) / 1e6
    problems = []
    for tr in ex["trials"]:
        on = [w["on_ms"] for w in tr["words"]]
        if any(b <= a for a, b in zip(on, on[1:])):
            problems.append(f"{tr['passage']}: czasy słów nie rosną")
        exp_len = round(tr["duration_ms"] / (1000 / ex["trials"][0]["gaze"]["hz"]))
        if abs(len(tr["gaze"]["x"]) - exp_len) > 2:
            problems.append(f"{tr['passage']}: {len(tr['gaze']['x'])} próbek zamiast ~{exp_len}")
        if on and on[-1] > tr["display_end_ms"]:
            problems.append(f"{tr['passage']}: słowo po końcu wyświetlania")
    print("\n=== 3.5 Eksport dla strony badania ===")
    print(f"Plik: {os.path.relpath(path, ROOT)}, {size_mb:.2f} MB, próby: {len(ex['trials'])}, słowa: {sum(len(t['words']) for t in ex['trials'])}")
    valid = [v for t in ex["trials"] for v in t["gaze"]["x"] if v is not None]
    print(f"Wzrok 60 Hz: {sum(len(t['gaze']['x']) for t in ex['trials'])} punktów, ważne {len(valid)}; |x| mediana {np.median(np.abs(valid)):.3f}°")
    print("Kontrola synchronizacji:", "OK" if not problems else problems)
    return {"size_mb": round(size_mb, 3), "problems": problems}

# ---------- sesja trenera: detektor online vs offline (dla sekcji „co poszło nie tak”) ----------

def trainer_check(path):
    if not path.endswith(".zip"):
        return None
    import zipfile
    names = [n for n in zipfile.ZipFile(path).namelist() if n.endswith(".jsonl") and "trener" in n]
    if not names:
        return None
    Gt, evt = load(path, names[0])
    online = defaultdict(int)
    for e in evt:
        if e.get("type") == "gaze_event":
            online[e["kind"]] += 1
    tr = {"trial": 0, "passage": "trener", "mode": "-", "t_start": int(Gt["t"][0]), "t_end": int(Gt["t"][-1]), "offset": (0.0, 0.0)}
    p = detect_events(Gt, [tr])["per_trial"][0]
    long_closures = sum(1 for a, b in runs(~Gt["valid"])
                        if (Gt["t"][min(b, Gt["t"].size - 1)] - Gt["t"][max(a - 1, 0)]) / 1000 > BLINK_MS[1])
    return {"file": os.path.basename(names[0]), "duration_s": p["duration_s"],
            "online": {"blink": online["blink_start"], "away": online["away"], "regression": online["regression"]},
            "offline": {"blink": p["blinks"], "saccades": p["saccades"], "phantom_regression": p["phantom_regressions"],
                        "eye_closures_over_500ms": long_closures}}

# ---------- N10: liczby do sekcji „Co z tego może wyniknąć” ----------

PUPIL_TEXT_MIN = 200  # tyle ważnych próbek źrenicy na tekst uznajemy za wystarczające na poziomie tekstu/zdań


def implications(G, trials, R, words):
    t = G["t"]
    offs, cov, per_text = [], [], []
    for tr in trials:
        if tr["trial"] < 0:
            continue
        s = window(G, tr["t_start"], tr["t_end"])
        cx, _ = corrected(G, tr)
        v = G["valid"][s]
        pvx = float(np.median([w["pv"][0] + w["pv"][2] / 2 for w in tr["words"]]))
        char_deg = float(np.median([h_deg(0.5 + w["pv"][2]) - h_deg(0.5) for w in tr["words"]]))
        offs.append(np.abs(h_deg(cx[s][v]) - h_deg(pvx)) / char_deg)
        cov.append(G["pupil"][s])
        per_text.append(int(G["pupil"][s].sum()))
    offs = np.concatenate(offs)
    cov = np.concatenate(cov)
    q1 = R["q1"]["classic_primary"]
    q2 = R["q2"]
    p1 = q2["ai"]["correct"] / q2["ai"]["questions"]
    p2 = q2["classic"]["correct"] / q2["classic"]["questions"]
    h = 2 * math.asin(math.sqrt(p1)) - 2 * math.asin(math.sqrt(p2))
    n = math.ceil(((1.959964 + 0.841621) / abs(h)) ** 2) if h else None
    b = R["q3"]["blinks"]
    return {
        "pivot_median_abs_letters": round(float(np.median(offs)), 3),
        "pivot_within_half_letter_pct": round(100 * float((offs <= 0.5).mean()), 1),
        "blink_ratio": round(b["outside_per_min"] / b["display_per_min"], 2) if b["display_per_min"] else None,
        "q1_rho_upper_bound": q1["ci95"][1],
        "pupil_coverage_pct": round(100 * float(cov.mean()), 1),
        "pupil_samples_per_text_min": min(per_text),
        "pupil_text_level_ok": min(per_text) >= PUPIL_TEXT_MIN,
        "pupil_word_level_ok": False,  # < 8 próbek źrenicy w oknie słowa (sprawdzone 2026-11-29)
        "q2_cohens_h": round(h, 3),
        "q2_n_per_condition": n,
        "power_params": {"alpha": 0.05, "power": 0.8, "test": "two proportions, Cohen's h, two-sided"},
    }

# ---------- raport ----------

def print_quality(q):
    s = q["sampling"]
    print(f"\n=== 3.1 Jakość danych ===")
    print(f"Próbkowanie: {s['samples']} próbek, {s['duration_min']} min, {s['rate_hz']} Hz, maks. przerwa {s['max_gap_ms']} ms, ważne {s['valid_pct']}%")
    g = q["geometry"]
    print(f"Geometria: ekran {g['screen_cm'][0]}×{g['screen_cm'][1]} cm, {g['distance_cm']} cm; 1 px ≈ {g['deg_per_px_center']}° (1° ≈ {1 / g['deg_per_px_center']:.0f} px)")
    for lab in ("start", "end"):
        v = q["validation"][lab]
        if v:
            print(f"Walidacja {lab:5}: mediana błędu {v['median_err_deg']}°, maks {v['max_err_deg']}°, środek {v['center_err_deg']}°, "
                  f"przesunięcie dx {v['mean_dx_deg']:+.2f}° dy {v['mean_dy_deg']:+.2f}°, precyzja RMS-S2S {v['median_rms_s2s_deg']}°")
    print(f"Dryf (koniec − start): {q['validation']['drift_end_minus_start']}")
    print("\nPunkty walidacji (x, y → błąd°, dx°, dy°, % ważnych):")
    for p in q["validation"]["points"]:
        print(f"  {p['label']:5} ({p['x']:.1f},{p['y']:.1f}) → {p['err_deg']}°, dx {p.get('dx_deg')}, dy {p.get('dy_deg')}, {p['valid_pct']}%")
    print("\nPróby (ważne próbki podczas wyświetlania):")
    for t in q["per_trial"]:
        print(f"  {t['trial']:>2} {t['passage']:9} {t['mode']:7} {t['duration_s']:5} s  ważne {t['valid_pct']}%  oba oczy {t['both_eyes_pct']}%")
    print(f"\nAnalizy na poziomie liter wiarygodne (≤1,5°): {'TAK' if q['letter_level_reliable'] else 'NIE'}")


def print_drift(d):
    print("\n=== 3.1 / N2a Korekta dryfu (krzyż fiksacyjny przed każdym tekstem) ===")
    for p in d["per_trial"]:
        print(f"  {p['trial']:>2} {p['passage']:9} przesunięcie dx {p['dx_deg']:+.2f}° dy {p['dy_deg']:+.2f}°  (błąd {p['err_deg']}°, rozrzut {p['std_h_deg']}°, n={p['n']})")
    print(f"Resztkowy dryf między tekstami: poziomo mediana {d['residual_h_median_deg']}°, maks {d['residual_h_max_deg']}°; "
          f"pionowo mediana {d['residual_v_median_deg']}°, maks {d['residual_v_max_deg']}°")
    print(f"Analizy na poziomie liter (poziomy rezydualny ≤ 0,5°): {'wiarygodne (wstępnie)' if d['letter_level_reliable'] else 'NIEWIARYGODNE'}")


def print_events(ev):
    print("\n=== 3.2 Zdarzenia wzroku podczas wyświetlania tekstu ===")
    print(f"Parametry: mrugnięcie {ev['params']['blink_ms']} ms, sakkada > {ev['params']['sacc_vel_deg_s']}°/s, fantomowa regresja: w lewo > {ev['params']['phantom_min_deg']}°")
    print(f"{'':3}{'tekst':9} {'tryb':7} {'s':>5} {'mrug':>5} {'/min':>5} {'sakk':>5} {'/min':>5} {'lewo':>5} {'prawo':>5} {'fantom':>6} {'amp°':>6} {'SD poz.°':>8}")
    for p in ev["per_trial"]:
        print(f"{p['trial']:>2} {p['passage']:9} {p['mode']:7} {p['duration_s']:5} {p['blinks']:5} {p['blinks_per_min']:5} {p['saccades']:5} {p['saccades_per_min']:5} "
              f"{p['leftward']:5} {p['rightward']:5} {p['phantom_regressions']:6} {str(p['median_amp_deg']):>6} {p['gaze_sd_h_deg']:8}")
    a = ev["all_study"]
    print(f"\nRazem 8 tekstów ({a['minutes']} min): mrugnięcia {a['blinks_per_min']}/min, sakkady {a['saccades_per_min']}/min, fantomowe regresje {a['phantom_regressions']} ({a['phantom_per_min']}/min)")
    for m, r in ev["by_mode"].items():
        print(f"  {m:7}: mrugnięcia {r['blinks_per_min']}/min, sakkady {r['saccades_per_min']}/min, fantomowe regresje {r['phantom_regressions']} ({r['phantom_per_min']}/min)")
    print(f"Amplituda sakkad: mediana {ev['saccade_amp_deg']['median']}°, p90 {ev['saccade_amp_deg']['p90']}°, maks {ev['saccade_amp_deg']['max']}°")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("session", help="plik .jsonl z gaze_server.py albo archiwum .zip z nim")
    ap.add_argument("--member", help="nazwa pliku .jsonl w archiwum .zip")
    ap.add_argument("--out", default=os.path.join(ROOT, "data", "results.json"))
    args = ap.parse_args()
    G, events = load(args.session, args.member)
    session_name = open_session(args.session, args.member)[1]
    trials = build_trials(events)
    q = quality(G, events, trials)
    print_quality(q)
    d = drift(G, events, trials)
    print_drift(d)
    ev = detect_events(G, trials)
    print_events(ev)
    texts = json.load(open(os.path.join(ROOT, "data", "texts.json"), encoding="utf-8"))
    ai_scores = {t["id"]: t["ai"]["scores"] for t in texts}
    words, wstats = word_metrics(G, trials, ai_scores)
    print_words(words, wstats, sum(len(tr["words"]) for tr in trials if tr["trial"] >= 0))
    R = research(words, trials, events, G)
    print_research(R)
    T = timing_check(G, trials, ai_scores)
    print_timing(T)
    results = {}
    if os.path.exists(args.out):
        with open(args.out, encoding="utf-8") as f:
            results = json.load(f)
    ss = next(e for e in events if e.get("type") == "session_start")
    results["meta"] = {"session_file": session_name, "pid": ss.get("pid"), "wpm": ss.get("wpm"),
                       "ai_model": ss.get("ai_model"), "plan": ss.get("plan"), "n_trials": len(trials)}
    results["quality"] = q
    results["drift"] = d
    results["events"] = ev
    results["word_stats"] = wstats
    results["words"] = words
    results["research"] = R
    results["timing_check"] = T
    ex = export_session(G, events, trials, words, texts, results["meta"])
    ex_path = os.path.join(ROOT, "data", "sessions", f"{results['meta']['pid']}.json")
    os.makedirs(os.path.dirname(ex_path), exist_ok=True)
    with open(ex_path, "w", encoding="utf-8") as f:
        json.dump(ex, f, ensure_ascii=False, separators=(",", ":"))
    results["export"] = check_export(ex, ex_path)
    results["trainer_check"] = trainer_check(args.session)
    results["implications"] = implications(G, trials, R, words)
    print("\n=== N10 Co z tego może wyniknąć ===")
    print(results["implications"])
    print("\n=== Sesja trenera (detektor online vs offline) ===")
    print(results["trainer_check"])
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(results, f, ensure_ascii=False, indent=1)
    print(f"\nZapisano {os.path.relpath(args.out, ROOT)}")


if __name__ == "__main__":
    main()
