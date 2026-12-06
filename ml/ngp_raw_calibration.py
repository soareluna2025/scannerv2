"""
AlohaScan — ngp_raw_calibration.py — CALIBRARE NGP brut -> real (read-only, doar stdout).

Intrebare: daca inlocuim calibrateNgp (pass-through <80, compresie 80-90, plafon 83) cu o mapare monotona invatata din date,
pe faze de minut, cardul NEXT GOAL devine mai bun? Datele: jurnalul `ngp_shadow` (ng_raw = NGP brut din calcNextGoal, inainte de
calibrare si smoothing) + rezultatul final din `fixtures_history`.
Eticheta: 1 daca s-a mai marcat cel putin un gol dupa minutul observatiei (scor final > goluri la acel moment), altfel 0.

Metoda:
  - minute 11..85 (minutul 10 e artefact: smoothing-ul porneste de la 0; minutele 1-9 nu se afiseaza), liga 10 (amicale) exclusa
  - split TEMPORAL pe meciuri: primele --split (implicit 50%) dupa prima observatie = antrenare, restul = test
  - mapare izotonica (PAV) brut -> real, separat pe faze: 11-29, 30-59, 60-74, 75-85, interpolata liniar intre blocuri
  - pe TEST, Brier pentru: CARD (ng_prod, ce a vazut utilizatorul), CAL (calibrateNgp(ng_raw), fara smoothing),
    ISO (maparea invatata), TABEL (ng_table)
  - IC 95% (bootstrap pe MECIURI, nu pe randuri — randurile unui meci sunt corelate) pentru CARD - ISO si CAL - ISO (pozitiv = ISO mai bun)
  - la final: maparea fitata pe TOATE datele (candidat pentru productie), puncte brut -> real, pe faze

Nu scrie in DB, nu atinge productia. ZIDUL ANTI-COTE: nicio cota/pret.
Rulare (o linie):  cd /root/scannerv2 && git pull -q && python3 ml/ngp_raw_calibration.py [--split 0.5] [--min-fixtures 200]
"""
import os
import sys
import argparse
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PHASES = [("11-29", 11, 29), ("30-59", 30, 59), ("60-74", 60, 74), ("75-85", 75, 85)]
GRID = [50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 97]


def load(conn):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    cur.execute("""
        SELECT n.fixture_id, n.minute, n.ng_prod, n.ng_raw, n.ng_table,
               (CASE WHEN h.home_goals + h.away_goals > n.goals_total THEN 1 ELSE 0 END) AS r,
               ts.t0
          FROM ngp_shadow n
          JOIN fixtures_history h ON h.fixture_id = n.fixture_id
          JOIN (SELECT fixture_id, MIN(created_at) AS t0 FROM ngp_shadow GROUP BY fixture_id) ts
            ON ts.fixture_id = n.fixture_id
         WHERE h.status_short IN ('FT','AET','PEN')
           AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL
           AND n.ng_raw IS NOT NULL AND n.ng_prod IS NOT NULL AND n.ng_table IS NOT NULL
           AND n.goals_total IS NOT NULL
           AND n.minute BETWEEN 11 AND 85
           AND (n.league_id IS NULL OR n.league_id <> 10)""")
    return cur.fetchall()


def calibrate_ngp(raw):
    """Copie fidela a calibrateNgp din api/utils/ngp-calibration.js (pass-through <80, 80-90 spre 83, plafon 83)."""
    raw = np.asarray(raw, dtype=np.float64)
    out = np.where(raw < 80, raw, np.where(raw < 90, np.floor(80 + (raw - 80) * 0.3 + 0.5), 83.0))
    return out


def pav_fit(x, y):
    """Regresie izotonica (PAV) pe puncte (x, y). x = NGP brut (intreg 3-97). Intoarce (centre, valori) monotone crescatoare."""
    xs = np.unique(x)
    s = np.array([y[x == v].sum() for v in xs], dtype=np.float64)
    c = np.array([(x == v).sum() for v in xs], dtype=np.float64)
    cx = xs.astype(np.float64) * c
    blocks = [[s[i], c[i], cx[i]] for i in range(len(xs))]      # [suma y, nr, suma x]
    out = []
    for b in blocks:
        out.append(b)
        while len(out) > 1 and out[-2][0] / out[-2][1] > out[-1][0] / out[-1][1]:
            b2 = out.pop()
            out[-1][0] += b2[0]
            out[-1][1] += b2[1]
            out[-1][2] += b2[2]
    centers = np.array([b[2] / b[1] for b in out])
    vals = np.array([b[0] / b[1] for b in out])
    return centers, vals


def pav_predict(model, x):
    centers, vals = model
    return np.interp(np.asarray(x, dtype=np.float64), centers, vals)


def boot_ci(fid, d, b=2000, seed=7):
    """IC 95% pentru media diferentei d, bootstrap pe meciuri (fid = id meci per rand)."""
    ufid, inv = np.unique(fid, return_inverse=True)
    sums = np.bincount(inv, weights=d)
    cnts = np.bincount(inv).astype(np.float64)
    rng = np.random.default_rng(seed)
    k = len(ufid)
    est = np.empty(b)
    for i in range(b):
        idx = rng.integers(0, k, k)
        est[i] = sums[idx].sum() / cnts[idx].sum()
    return float(d.mean()), float(np.percentile(est, 2.5)), float(np.percentile(est, 97.5))


def analyze(rows, split, min_fixtures):
    fid = np.array([int(r["fixture_id"]) for r in rows])
    mn = np.array([int(r["minute"]) for r in rows])
    card = np.array([float(r["ng_prod"]) for r in rows]) / 100.0
    raw = np.array([int(r["ng_raw"]) for r in rows])
    tab = np.array([float(r["ng_table"]) for r in rows]) / 100.0
    y = np.array([float(r["r"]) for r in rows])
    t0 = np.array([r["t0"] for r in rows])

    ufid = np.unique(fid)
    print(f"meciuri terminate in jurnal: {len(ufid)}  |  observatii (minute 11-85): {len(rows)}")
    if len(ufid) < min_fixtures:
        print(f"Prea putine meciuri (minim {min_fixtures}). Reia peste cateva zile.")
        return
    first = {}
    for f, t in zip(fid, t0):
        first[f] = t
    order = sorted(ufid, key=lambda f: (first[f], f))
    ncut = int(len(order) * split)
    train_f = set(order[:ncut])
    is_train = np.array([f in train_f for f in fid])
    is_test = ~is_train
    print(f"split temporal pe meciuri: antrenare {ncut} (pana la {first[order[ncut - 1]]}), test {len(order) - ncut} (de la {first[order[ncut]]})")
    print()

    cal = calibrate_ngp(raw) / 100.0
    iso = np.full(len(rows), np.nan)
    models_train = {}
    for name, lo, hi in PHASES:
        ph = (mn >= lo) & (mn <= hi)
        tr = ph & is_train
        if tr.sum() < 200:
            continue
        m = pav_fit(raw[tr], y[tr])
        models_train[name] = m
        te = ph & is_test
        iso[te] = pav_predict(m, raw[te])

    hdr = f"{'faza':<8}{'meciuri':>8}{'n':>7}{'real%':>8}{'card%':>8}{'cal%':>8}{'iso%':>8}{'tabel%':>8} | {'B card':>8}{'B cal':>8}{'B iso':>8}{'B tabel':>8} | {'card-iso (IC95)':>26}  {'cal-iso (IC95)':>26}"
    print("REZULTATE PE TEST (out-of-sample temporal)")
    print(hdr)
    sel_all = np.zeros(len(rows), dtype=bool)
    for name, lo, hi in PHASES + [("TOTAL", 11, 85)]:
        if name == "TOTAL":
            te = is_test & ~np.isnan(iso)
        else:
            te = is_test & (mn >= lo) & (mn <= hi) & ~np.isnan(iso)
        if te.sum() == 0:
            continue
        e_card = (card[te] - y[te]) ** 2
        e_cal = (cal[te] - y[te]) ** 2
        e_iso = (iso[te] - y[te]) ** 2
        e_tab = (tab[te] - y[te]) ** 2
        d1 = boot_ci(fid[te], e_card - e_iso)
        d2 = boot_ci(fid[te], e_cal - e_iso)
        f1 = f"{d1[0]:+.4f} [{d1[1]:+.4f},{d1[2]:+.4f}]"
        f2 = f"{d2[0]:+.4f} [{d2[1]:+.4f},{d2[2]:+.4f}]"
        print(f"{name:<8}{len(np.unique(fid[te])):>8}{te.sum():>7}{y[te].mean() * 100:>8.1f}{card[te].mean() * 100:>8.1f}"
              f"{cal[te].mean() * 100:>8.1f}{iso[te].mean() * 100:>8.1f}{tab[te].mean() * 100:>8.1f} | "
              f"{e_card.mean():>8.4f}{e_cal.mean():>8.4f}{e_iso.mean():>8.4f}{e_tab.mean():>8.4f} | {f1:>26}  {f2:>26}")
    print("(B = Brier, mai mic = mai bine; card-iso pozitiv = maparea invatata bate cardul; IC95 care nu contine 0 = diferenta reala)")
    print()

    print("MAPARE CANDIDAT (fitata pe TOATE datele): NGP brut -> procent calibrat, pe faze")
    print(f"{'brut':>6} | " + " ".join(f"{n:>7}" for n, _, _ in PHASES) + f" | {'azi(calibrateNgp)':>18}")
    full = {}
    for name, lo, hi in PHASES:
        ph = (mn >= lo) & (mn <= hi)
        if ph.sum() >= 200:
            full[name] = pav_fit(raw[ph], y[ph])
    for g in GRID:
        cells = []
        for name, _, _ in PHASES:
            cells.append(f"{pav_predict(full[name], [g])[0] * 100:7.1f}" if name in full else f"{'-':>7}")
        print(f"{g:>6} | " + " ".join(cells) + f" | {float(calibrate_ngp([g])[0]):>18.0f}")
    print()
    print("Observatie: maparea e monotona (ordinea meciurilor se pastreaza) si nu mai are plafon la 83. Nu se aplica in productie fara 'da, push'.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", type=float, default=0.5)
    ap.add_argument("--min-fixtures", type=int, default=200)
    a = ap.parse_args()
    import test_accuracy as ta
    conn = ta.get_conn()
    rows = load(conn)
    conn.close()
    analyze(rows, a.split, a.min_fixtures)


if __name__ == "__main__":
    main()
