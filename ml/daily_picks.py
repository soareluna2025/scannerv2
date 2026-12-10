"""
AlohaScan — daily_picks.py — MOTOR PONTURI pe PATTERN ISTORIC (read-only, zero model).

CONCEPT: pentru fiecare meci viitor ne uităm la rata REALĂ istorică a pieței în
„zona" lui = (ligă × bandă de goluri-așteptate, din lambda Poisson). Scoatem pontul
DOAR dacă zona e dovedit fiabilă (N mare + rată mare). Zero model ML, zero cote —
doar istoric real.

LAMBDA = EXCLUSIV λ v2 (decizie 10.12.2026, aceeași valoare ca pe cartonașe):
  - meciuri VIITOARE: tabela lambda_v2 (scrisă de ml/lambda_v2_daily.py, înghețată la start);
  - ISTORIC (benzi): λ v2 PRE-MECI recalculat aici, cronologic, cu EXACT modelul din
    lambda_v2_daily.py (aceleași constante/actualizări). Valoarea unui meci se ia ÎNAINTE de a-i
    folosi rezultatul (point-in-time, zero leakage). Echipă cu < MIN_GAMES meciuri → fără λ v2.

DOUĂ PORȚI (doar meciuri cu Polymarket):
  A) λ v2 total ≥ 3.0  → intră automat, piața Over 0.5 (procentul = rata istorică Over 0.5 în
     banda λ v2 a meciului: ligă×bandă dacă are ≥ GATE_A_MIN_N meciuri, altfel toate ligile).
  B) benzile ligă×bandă λ v2 (N ≥ --min-n, rată ≥ --min-rate) — logica veche, mutată pe λ v2.
Fără plafon de număr pe țară pentru ponturile cu Polymarket (--cap-poly 0 = nelimitat).

READ-ONLY pe DB (doar SELECT). NU atinge enrich/ml-predict/scoring/calibrare/
frontend/cron. Conexiunea (.env + psycopg2) e REFOLOSITĂ din ml/test_accuracy.py.

Interfața PĂSTRATĂ: `--write` scrie public/daily_picks.json în ACELAȘI format
(generated_at + picks[{home,away,league_name,market,p_cal,p_poisson,confidence}]) →
tickerul și pagina existente merg neschimbate.

Rulare:
  python3 ml/daily_picks.py --write [--market all|gazde|oaspeti|over15] [--min-n 200] [--min-rate 0.80] [--hours 24]
  python3 ml/daily_picks.py                 # DIAGNOSTIC (tabel ponturi azi, nu scrie)
  python3 ml/daily_picks.py --backtest      # stabilitate zone (split temporal 80/20)
  python3 ml/daily_picks.py --gate-a-report # rata istorică Over 0.5 pe benzi λ v2 (validare prag 3.0)
"""

import os
import json
import math
import argparse
from datetime import datetime, timezone
import numpy as np
import pandas as pd

# REFOLOSIRE conexiune DB (.env, psycopg2) — exact ca în test_accuracy.py.
import test_accuracy as ta
# λ v2: ACELAȘI model/constante ca writer-ul de producție (nu se modifică nimic acolo).
import lambda_v2_daily as lv2

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
DAILY_PICKS_JSON = os.path.join(os.path.dirname(_THIS_DIR), "public", "daily_picks.json")

GATE_A_MIN_LAMBDA = 3.0   # poarta A: λ v2 total minim
GATE_A_MIN_N = 30         # sub atâtea meciuri în ligă×bandă, procentul porții A vine din banda pe toate ligile
V2_SINCE = "2021-01-01"   # identic cu lambda_v2_daily.py

# Benzi de goluri-așteptate (lambda). Half-open [lo, hi); ultima prinde restul.
TEAM_BANDS = [
    (-np.inf, 0.8, "<0.8"), (0.8, 1.0, "0.8-1.0"), (1.0, 1.2, "1.0-1.2"),
    (1.2, 1.5, "1.2-1.5"), (1.5, 1.8, "1.5-1.8"), (1.8, np.inf, ">=1.8"),
]
TOTAL_BANDS = [
    (-np.inf, 2.0, "<2.0"), (2.0, 2.5, "2.0-2.5"), (2.5, 3.0, "2.5-3.0"),
    (3.0, 3.5, "3.0-3.5"), (3.5, 4.0, "3.5-4.0"), (4.0, np.inf, ">=4.0"),
]

# piață → (coloana lambda pt bandă, benzi). over15 = bandă din lambda_home+lambda_away
# (lambda_total e ~90% NULL în predicțiile istorice → nu folosim coloana).
MARKETS = {
    "gazde":   {"col": "lambda_home",  "bands": TEAM_BANDS},
    "oaspeti": {"col": "lambda_away",  "bands": TEAM_BANDS},
    "over15":  {"col": None,           "bands": TOTAL_BANDS},
    "over05":  {"col": None,           "bands": TOTAL_BANDS},
}
MARKET_LABEL = {"gazde": "Gazde marchează", "oaspeti": "Oaspeții marchează", "over15": "Over 1.5", "over05": "Over 0.5"}
ALL_MARKETS = ["gazde", "oaspeti", "over15", "over05"]


QUERY_FUTURE = """
SELECT f.fixture_id, f.match_date AS kickoff, f.home_team_id AS home_id, f.away_team_id AS away_id, f.home_team_name AS home_team, f.away_team_name AS away_team, f.league_id, l.name AS league_name, l.country AS country, l.flag AS flag, th.logo AS home_logo, ta.logo AS away_logo, v.lambda_home, v.lambda_away
FROM fixtures f
LEFT JOIN lambda_v2 v ON v.fixture_id=f.fixture_id
LEFT JOIN leagues l ON l.league_id=f.league_id
LEFT JOIN LATERAL (SELECT logo FROM teams WHERE name=f.home_team_name LIMIT 1) th ON TRUE
LEFT JOIN LATERAL (SELECT logo FROM teams WHERE name=f.away_team_name LIMIT 1) ta ON TRUE
WHERE f.match_date >= NOW() AND f.match_date < NOW() + (%(hours)s || $$ hours $$)::interval
ORDER BY f.match_date ASC
"""

def band_of(x, bands):
    for lo, hi, lab in bands:
        if x >= lo and x < hi:
            return lab
    return bands[-1][2]


def _market_lam_series(df, market):
    """Seria lambda relevantă pt bandă, per piață. over15 = lambda_home+lambda_away
    (lambda_total e ~90% NULL); gazde/oaspeti = coloana proprie."""
    if market in ("over15", "over05"):
        return (pd.to_numeric(df["lambda_home"], errors="coerce")
                + pd.to_numeric(df["lambda_away"], errors="coerce"))
    return pd.to_numeric(df[MARKETS[market]["col"]], errors="coerce")


def _market_hit_series(df, market):
    hg = pd.to_numeric(df["home_goals"], errors="coerce")
    ag = pd.to_numeric(df["away_goals"], errors="coerce")
    if market == "gazde":
        return (hg >= 1).astype(int)
    if market == "oaspeti":
        return (ag >= 1).astype(int)
    if market == "over15":
        return ((hg + ag) >= 2).astype(int)
    return ((hg + ag) >= 1).astype(int)


def _future_lam(row, market):
    if market in ("over15", "over05"):
        h = row.get("lambda_home"); a = row.get("lambda_away")
        h = float(h) if (h is not None and not pd.isna(h)) else None
        a = float(a) if (a is not None and not pd.isna(a)) else None
        if h is None or a is None:
            return None
        return h + a
    v = row.get(MARKETS[market]["col"])
    return float(v) if (v is not None and not pd.isna(v)) else None


def replay_v2_prematch(rows):
    """λ v2 PRE-MECI pentru fiecare meci terminat. Bucla e IDENTICĂ cu lv2.fit_ratings (aceleași
    constante, aceeași inițializare, aceleași actualizări); în plus, ÎNAINTE de actualizare, notăm
    ce ar fi dat lv2.predict() în acel moment (MIN_GAMES, limitele MU_MIN/MU_MAX). Fără leakage:
    rezultatul meciului intră în rating DOAR după ce i-am notat λ."""
    N = len(rows)
    gh = sum(r[5] for r in rows) / max(N, 1)
    ga = sum(r[6] for r in rows) / max(N, 1)
    b0h, b0a = math.log(max(gh, 0.3)), math.log(max(ga, 0.3))
    bh, ba, att, dfn, gms = {}, {}, {}, {}, {}
    exp = math.exp
    out = []
    for md, fid, L, h, a, yh, ya in rows:
        if L not in bh:
            bh[L], ba[L] = b0h, b0a
        for t in (h, a):
            if t not in att:
                att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh = exp(bh[L] + att[h] + dfn[a])
        ma = exp(ba[L] + att[a] + dfn[h])
        if gms[h] >= lv2.MIN_GAMES and gms[a] >= lv2.MIN_GAMES and math.isfinite(mh) and math.isfinite(ma):
            lh = min(max(mh, lv2.MU_MIN), lv2.MU_MAX)
            la = min(max(ma, lv2.MU_MIN), lv2.MU_MAX)
        else:
            lh = la = float("nan")
        out.append((fid, L, md, yh, ya, lh, la))
        eh, ea = min(yh, lv2.CLIP) - mh, min(ya, lv2.CLIP) - ma
        eh_ = max(lv2.ETA_MIN, lv2.ETA0 / (1.0 + gms[h] / lv2.N0))
        ea_ = max(lv2.ETA_MIN, lv2.ETA0 / (1.0 + gms[a] / lv2.N0))
        att[h] += eh_ * eh
        dfn[a] += ea_ * eh
        att[a] += ea_ * ea
        dfn[h] += eh_ * ea
        bh[L] += lv2.ETA_B * eh
        ba[L] += lv2.ETA_B * ea
        gms[h] += 1
        gms[a] += 1
    return out


def _allowed_leagues():
    try:
        with open(os.path.join(_THIS_DIR, "allowed_leagues.json"), encoding="utf-8") as f:
            return set(json.load(f))
    except Exception:
        print("ATENTIE: ml/allowed_leagues.json lipsa — nu filtrez ligile (ca lambda_v2_daily.py)")
        return set()


def load_history(conn):
    """Istoric FT (aceleași meciuri ca lambda_v2_daily.py) + λ v2 pre-meci pe fiecare."""
    rows = lv2.load_history(conn, V2_SINCE, _allowed_leagues())
    recs = replay_v2_prematch(rows)
    del rows
    df = pd.DataFrame(recs, columns=["fixture_id", "league_id", "match_date", "home_goals", "away_goals",
                                     "lambda_home", "lambda_away"])
    for c in ["home_goals", "away_goals", "lambda_home", "lambda_away"]:
        df[c] = pd.to_numeric(df[c], errors="coerce")
    print(f"[v2] istoric: {len(df)} meciuri FT | cu λ v2 pre-meci: {int(df['lambda_home'].notna().sum())}")
    return df


def load_future(conn, hours):
    df = pd.read_sql(QUERY_FUTURE, conn, params={"hours": str(hours)})
    for c in ["lambda_home", "lambda_away"]:
        df[c] = pd.to_numeric(df[c], errors="coerce")   # NUMERIC (Decimal) → float
    # JOIN teams pe NUME poate da rânduri duplicate (nume neunic) → păstrăm 1/fixtură.
    return df.drop_duplicates(subset=["fixture_id"], keep="first").reset_index(drop=True)


# ── PASUL 1 — TABEL DE FIABILITATE (din istoric) ─────────────────────────────
def build_reliability(hist, market, min_n, min_rate):
    bands = MARKETS[market]["bands"]
    kept = {}
    lam = _market_lam_series(hist, market)
    mask = lam.notna()
    sub = hist[mask].copy()
    if not sub.empty:
        sub["_band"] = lam[mask].map(lambda v: band_of(v, bands))
        sub["_hit"] = _market_hit_series(sub, market).to_numpy()
        g = sub.groupby(["league_id", "_band"])["_hit"]
        rates, counts = g.mean(), g.size()
        for key in rates.index:
            nn, rr = int(counts[key]), float(rates[key])
            if nn >= min_n and rr >= min_rate:
                kept[key] = (rr, nn)
    base = hist.dropna(subset=["league_id", "home_goals", "away_goals"]).copy()
    if not base.empty:
        base["_hit"] = _market_hit_series(base, market).to_numpy()
        g = base.groupby("league_id")["_hit"]
        rates, counts = g.mean(), g.size()
        for lid in rates.index:
            nn, rr = int(counts[lid]), float(rates[lid])
            if nn >= min_n and rr >= min_rate:
                kept[(lid, "__general__")] = (rr, nn)
    return kept


def _lam_total(row):
    """lambda total asteptat al meciului = lambda_home + lambda_away (None daca lipseste una)."""
    try:
        h = row.get("lambda_home"); a = row.get("lambda_away")
        if h is None or a is None or pd.isna(h) or pd.isna(a):
            return None
        return float(h) + float(a)
    except (TypeError, ValueError):
        return None


def load_poly_ids(conn):
    """fixture_id-urile care au legatura Polymarket (polymarket_links). Eroare/tabela lipsa -> set gol
    (comportament vechi). Folosit DOAR la ordonare/plafon: banda arata oricum doar ponturile cu Polymarket."""
    try:
        cur = conn.cursor()
        cur.execute("SELECT fixture_id FROM polymarket_links")
        ids = {int(r[0]) for r in cur.fetchall()}
        cur.close()
        return ids
    except Exception as e:
        try:
            conn.rollback()
        except Exception:
            pass
        print(f"[poly] polymarket_links indisponibil ({e}); plafon pe tara ca inainte.")
        return set()


OVER05_EXCLUSIONS_JSON = os.path.join(os.path.dirname(_THIS_DIR), "public", "over05_exclusions.json")   # aceeasi lista o citeste si frontend-ul (/over05_exclusions.json)


def load_over05_exclusions():
    """Ligi unde Over 0.5 NU se recomanda (0-0 frecvent persistent + cupe). OPRIT implicit.
    Activ doar daca "enabled": true in ml/over05_exclusions.json (supravietuieste deploy-ului, spre deosebire
    de .env care e rescris de deploy.yml) SAU env OVER05_EXCLUSIONS=on. Lipsa/eroare fisier -> set gol."""
    try:
        with open(OVER05_EXCLUSIONS_JSON, encoding="utf-8") as f:
            d = json.load(f)
        if not (d.get("enabled") is True or os.environ.get("OVER05_EXCLUSIONS", "").strip().lower() == "on"):
            return frozenset()
        return frozenset(int(x) for x in list(d.get("risk_leagues", [])) + list(d.get("cups", [])))
    except Exception as e:
        print(f"[over05] lista indisponibila ({e}); fara excluderi.")
        return frozenset()


def _pick(row, lid, market, R, N, band, gate):
    return {"fixture_id": row["fixture_id"], "home_id": row.get("home_id"), "away_id": row.get("away_id"),
            "kickoff": (row.get("kickoff").isoformat() if hasattr(row.get("kickoff"), "isoformat") else None),
            "home": row["home_team"], "away": row["away_team"], "league_name": row.get("league_name"),
            "country": row.get("country"), "flag": row.get("flag"), "home_logo": row.get("home_logo"),
            "away_logo": row.get("away_logo"), "league_id": lid, "market": market, "R": R, "N": N,
            "band": band, "lam_total": _lam_total(row), "gate": gate}


def gate_a_rates(hist):
    """Rata istorică Over 0.5 pe benzile λ v2 TOTAL: (ligă, bandă) → (R, N) și bandă → (R, N) pe toate ligile."""
    lam = _market_lam_series(hist, "over05")
    mask = lam.notna()
    sub = hist[mask].copy()
    by_lb, by_b = {}, {}
    if sub.empty:
        return by_lb, by_b
    sub["_band"] = lam[mask].map(lambda v: band_of(v, TOTAL_BANDS))
    sub["_hit"] = _market_hit_series(sub, "over05").to_numpy()
    g = sub.groupby(["league_id", "_band"])["_hit"]
    for key, r, n in zip(g.mean().index, g.mean().values, g.size().values):
        by_lb[key] = (float(r), int(n))
    g = sub.groupby("_band")["_hit"]
    for key, r, n in zip(g.mean().index, g.mean().values, g.size().values):
        by_b[key] = (float(r), int(n))
    return by_lb, by_b


def select_today(hist, future, markets, min_n, min_rate, poly_ids=None, cap_poly=0, cap_other=2, over05_excl=frozenset(),
                 gate_a_min=GATE_A_MIN_LAMBDA):
    rel = {m: build_reliability(hist, m, min_n, min_rate) for m in markets}
    ga_lb, ga_b = gate_a_rates(hist)
    poly_ids = poly_ids or set()
    best_per_fixture = {}
    for _, row in future.iterrows():
        lid = row["league_id"]
        best = None
        for m in markets:
            lamv = _future_lam(row, m)
            band = band_of(lamv, MARKETS[m]["bands"]) if lamv is not None else None
            zone = rel[m].get((lid, band)) if band is not None else None
            if zone is None:
                zone = rel[m].get((lid, "__general__"))
            if zone is None:
                continue
            R, N = zone
            if best is None or R > best["R"]:
                best = _pick(row, lid, m, R, N, band or "general", "B")
        # Over 0.5 nerecomandat in ligile cu 0-0 frecvent / cupe: meciul nu mai primeste pont daca Over 0.5 era piata aleasa.
        # Alte piete aleasa (gazde/oaspeti/over15) raman neschimbate -> mixul de piete nu se schimba.
        # (Lista e OPRITĂ în public/over05_exclusions.json; poarta A nu o aplică: meciurile „risc 0–0” rămân în ponturi.)
        if best is not None and best["market"] == "over05" and lid in over05_excl:
            best = None
        # POARTA A: λ v2 total ≥ prag + Polymarket → intră sigur (Over 0.5), chiar dacă banda B nu l-a ales.
        lam_tot = _lam_total(row)
        if best is None and lam_tot is not None and lam_tot >= gate_a_min and int(row["fixture_id"]) in poly_ids:
            band = band_of(lam_tot, TOTAL_BANDS)
            zone = ga_lb.get((lid, band))
            if zone is None or zone[1] < GATE_A_MIN_N:
                zone = ga_b.get(band)
            if zone is not None:   # fără istoric pe bandă nu avem procent de afișat → nu inventăm unul
                best = _pick(row, lid, "over05", zone[0], zone[1], band, "A")
        if best is not None:
            best_per_fixture[row["fixture_id"]] = best
    picks = sorted(best_per_fixture.values(),
                   key=lambda d: (int(d["fixture_id"]) in poly_ids, d["R"]), reverse=True)
    out, cc_poly, cc_other = [], {}, {}
    for p in picks:
        is_poly = int(p["fixture_id"]) in poly_ids
        if poly_ids and not is_poly:
            continue   # DOAR ponturile cu Polymarket ajung in fisier (banda/pagina le arata oricum doar pe acestea)
        # Ponturile cu Polymarket: FĂRĂ plafon (cap_poly <= 0). Fallback (polymarket_links indisponibil): 2/țară ca înainte.
        cc, cap = (cc_poly, cap_poly) if is_poly else (cc_other, cap_other if poly_ids else 2)
        ckey = p.get("country") if p.get("country") else ("__none__", p["fixture_id"])
        if cap > 0 and cc.get(ckey, 0) >= cap:
            continue
        out.append(p)
        cc[ckey] = cc.get(ckey, 0) + 1
    return out


def _clean(v):
    """NaN/None/gol → None; altfel string curat (pt JSON: logo/flag/țară lipsă = None)."""
    if v is None:
        return None
    try:
        if pd.isna(v):
            return None
    except (TypeError, ValueError):
        pass
    s = str(v).strip()
    return s or None


def _int_or_none(v):
    """Id numeric (numpy/NaN safe) → int sau None; pt JSON (numpy int64 nu e serializabil)."""
    try:
        if v is None or pd.isna(v):
            return None
        return int(v)
    except (TypeError, ValueError):
        return None


def write_json(picks, out_path=DAILY_PICKS_JSON):
    picks_list = [{
        "fixture_id": int(p["fixture_id"]), "kickoff": p.get("kickoff"),
        "home_id": _int_or_none(p.get("home_id")), "away_id": _int_or_none(p.get("away_id")),
        "league_id": _int_or_none(p.get("league_id")),
        "home": p["home"], "away": p["away"],
        "league_name": _clean(p.get("league_name")),
        "country": _clean(p.get("country")), "flag": _clean(p.get("flag")),
        "home_logo": _clean(p.get("home_logo")), "away_logo": _clean(p.get("away_logo")),
        "market": MARKET_LABEL[p["market"]],
        "p_cal": round(p["R"], 4), "p_poisson": round(p["R"], 4),
        "confidence": round(p["R"] * 100),
        "lambda_total": (round(p["lam_total"], 2) if p.get("lam_total") is not None else None),
    } for p in picks]
    payload = {"generated_at": datetime.now(timezone.utc).isoformat(), "picks": picks_list}
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    print(f"Scris {len(picks_list)} ponturi în {out_path} (generated_at={payload['generated_at']}).")


def print_diagnostic(picks):
    print(f"=== PONTURILE ZILEI (pattern istoric) — {len(picks)} ponturi ===")
    if not picks:
        print("Niciun pont — nicio zonă fiabilă pe meciurile viitoare.")
        return
    print(f"{'R%':>5} {'N_zonă':>7}  {'PIAȚĂ':<18} {'BANDĂ':>8} {'λv2':>5} P  MECI [LIGĂ]")
    for p in picks:
        lt = f"{p['lam_total']:.2f}" if p.get("lam_total") is not None else "—"
        print(f"{p['R']*100:>5.1f} {p['N']:>7}  {MARKET_LABEL[p['market']]:<18} "
              f"{p['band']:>8} {lt:>5} {p.get('gate','?')}  {p['home']} - {p['away']} [{p['league_name']}]")
    print(f"Poarta A (λ v2 ≥ {GATE_A_MIN_LAMBDA}): {sum(1 for p in picks if p.get('gate') == 'A')} | "
          f"Poarta B (benzi): {sum(1 for p in picks if p.get('gate') == 'B')}")


def run_gate_a_report(hist):
    """VALIDARE prag poarta A: rata Over 0.5 pe benzile λ v2 (toate ligile) + λ v2 ≥ prag, pe tot istoricul și pe ultimele 12 luni."""
    lam = _market_lam_series(hist, "over05")
    hit = _market_hit_series(hist, "over05")
    md = pd.to_datetime(hist["match_date"], utc=True)
    recent = md >= (pd.Timestamp.now(tz="UTC") - pd.Timedelta(days=365))
    for label, sel in (("TOT ISTORICUL", lam.notna()), ("ULTIMELE 12 LUNI", lam.notna() & recent)):
        print("\n" + "=" * 60)
        print(f" Over 0.5 pe benzi λ v2 — {label}")
        print("=" * 60)
        bands = lam[sel].map(lambda v: band_of(v, TOTAL_BANDS))
        g = hit[sel].groupby(bands)
        for b in [x[2] for x in TOTAL_BANDS]:
            if b in g.groups:
                n = int(g.size()[b]); r = float(g.mean()[b])
                print(f"  {b:>8}: {r*100:5.1f}%  (N={n})")
        thr = sel & (lam >= GATE_A_MIN_LAMBDA)
        n = int(thr.sum())
        if n:
            print(f"  λ v2 ≥ {GATE_A_MIN_LAMBDA}: {hit[thr].mean()*100:5.1f}%  (N={n})")
        for t in (3.2, 3.5):
            s = sel & (lam >= t)
            if int(s.sum()):
                print(f"  λ v2 ≥ {t}: {hit[s].mean()*100:5.1f}%  (N={int(s.sum())})")


# ── MOD --backtest — stabilitate zone (split temporal 80/20) ─────────────────
def run_backtest(hist, markets, min_n, min_rate, train_frac=0.8):
    for m in markets:
        bands = MARKETS[m]["bands"]
        lam = _market_lam_series(hist, m)
        mask = lam.notna()
        sub = hist[mask].copy()
        sub["_band"] = lam[mask].map(lambda v: band_of(v, bands))
        sub["_hit"] = _market_hit_series(sub, m).to_numpy()
        sub = sub.sort_values("match_date")
        n = len(sub)
        print("\n" + "=" * 78)
        print(f" {MARKET_LABEL[m]} — backtest stabilitate (train {train_frac:.0%} / test) | N={n}")
        print("=" * 78)
        if n < 200:
            print(" Prea puține meciuri — skip.")
            continue
        cut = int(n * train_frac)
        train, test = sub.iloc[:cut], sub.iloc[cut:]
        gtr = train.groupby(["league_id", "_band"])["_hit"]; Rtr = gtr.mean(); Ntr = gtr.size()
        gte = test.groupby(["league_id", "_band"])["_hit"]; Rte = gte.mean(); Nte = gte.size()
        rows = []
        for key in Rtr.index:
            ntr = int(Ntr[key]); rtr = float(Rtr[key])
            if ntr < min_n or rtr < min_rate:
                continue
            if key in Rte.index:
                rte = float(Rte[key]); nte = int(Nte[key]); d = (rte - rtr) * 100
                flag = "STABIL" if abs(d) <= 5.0 else "INSTABIL"
            else:
                rte = None; nte = 0; d = None; flag = "fără test"
            rows.append((key[0], key[1], ntr, rtr, nte, rte, d, flag))
        rows.sort(key=lambda r: r[3], reverse=True)
        if not rows:
            print(" Nicio zonă păstrată (N_train/min-rate).")
            continue
        print(f"{'liga':>8} {'bandă':>8} {'N_tr':>6} {'r_tr%':>6} {'N_te':>6} {'r_te%':>6} {'Δpp':>6}  flag")
        print("-" * 78)
        for lid, band, ntr, rtr, nte, rte, d, flag in rows:
            rte_s = f"{rte*100:6.1f}" if rte is not None else f"{'—':>6}"
            d_s = f"{d:+6.1f}" if d is not None else f"{'—':>6}"
            mark = "✅" if flag == "STABIL" else ("⚠️" if flag == "INSTABIL" else "·")
            print(f"{lid:>8} {band:>8} {ntr:>6} {rtr*100:>6.1f} {nte:>6} {rte_s} {d_s}  {mark} {flag}")
        n_stab = sum(1 for r in rows if r[7] == "STABIL")
        n_inst = sum(1 for r in rows if r[7] == "INSTABIL")
        print(f" → zone păstrate: {len(rows)} | STABILE: {n_stab} | INSTABILE: {n_inst} | fără test: {len(rows)-n_stab-n_inst}")
    print("\nNotă: STABIL = |rata_test - rata_train| <= 5pp. INSTABIL = overfit/zgomot/leakage.")


def main():
    ap = argparse.ArgumentParser(description="AlohaScan — ponturi pe pattern istoric (read-only).")
    ap.add_argument("--write", action="store_true", help="scrie public/daily_picks.json (ponturile AZI)")
    ap.add_argument("--backtest", action="store_true", help="stabilitate zone (split temporal 80/20)")
    ap.add_argument("--market", choices=["gazde", "oaspeti", "over15", "all"], default="all")
    ap.add_argument("--min-n", type=int, default=200, help="N minim pe zonă (default 200)")
    ap.add_argument("--min-rate", type=float, default=0.70, help="rată minimă pe zonă (default 0.70)")
    ap.add_argument("--hours", type=int, default=36, help="fereastră meciuri viitoare în ore (default 36)")
    ap.add_argument("--cap-poly", type=int, default=0, help="max ponturi/țară cu Polymarket (default 0 = nelimitat)")
    ap.add_argument("--gate-a-report", action="store_true", help="rata Over 0.5 pe benzi λ v2 (validare prag poarta A)")
    args = ap.parse_args()

    markets = ALL_MARKETS if args.market == "all" else [args.market]

    conn = ta.get_conn()
    if args.gate_a_report:
        hist = load_history(conn)
        conn.close()
        run_gate_a_report(hist)
        return
    if args.backtest:
        hist = load_history(conn)
        conn.close()
        run_backtest(hist, markets, args.min_n, args.min_rate)
        return

    hist = load_history(conn)
    future = load_future(conn, args.hours)
    poly_ids = load_poly_ids(conn)
    conn.close()
    picks = select_today(hist, future, markets, args.min_n, args.min_rate, poly_ids, args.cap_poly,
                         over05_excl=load_over05_exclusions())
    if args.write:
        write_json(picks)
    else:
        print_diagnostic(picks)


if __name__ == "__main__":
    main()
