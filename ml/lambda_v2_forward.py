"""
AlohaScan — lambda_v2_forward.py — TEST PE VIITOR (read-only): λ v2 ÎNGHEȚAT în producție vs probabilitățile afișate de aplicație.

Spre deosebire de ml/lambda_v2_vs_shipped.py (backtest, rating-uri recalculate), aici se folosesc valorile REALE salvate în tabela `lambda_v2`
(scrise de ml/lambda_v2_daily.py înainte de meci și înghețate la start) pe meciuri terminate DUPĂ ce a pornit colectarea (implicit 2026-12-01).
Deci e un test pe date care nu existau când s-au ales hiperparametrii și coeficienții — fără scurgere de informație din viitor.

Compară, pe aceleași meciuri, Brier pe Over 1.5, Over 2.5, GG, 1X2 pentru:
  APLICATIE = over15_prob / over25_prob / gg_prob / home|draw|away_win_prob din `predictions` (inghetate pre-meci, in procente)
  ORIG      = Poisson brut din λ-ul original din predictions
  V2        = Poisson brut din λ v2 inghetat (lambda_v2)
  V2+cal    = V2 cu calibrare FIXA (coeficienti din backtest-ul 05.12.2026: ln μ = 0.126 + 0.885·ln μ_echipa − 0.139·ln μ_adv − 0.034·gazda)
  MEDIE     = (APLICATIE + V2+cal) / 2
+ IC 95% (bootstrap pe perechi) pentru APLICATIE − model (pozitiv = modelul e mai bun) + diferența pe săptămâni (stabilitate).

Nu scrie in DB, nu atinge productia, scrie doar pe stdout. ZIDUL ANTI-COTE: nicio cota/pret.
Rulare (o linie):  cd /root/scannerv2 && python3 ml/lambda_v2_forward.py [--since 2026-12-01] [--min-n 300]
"""
import os
import sys
import argparse
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lambda_static_v2 import probs, LF  # noqa: E402
from lambda_v2_vs_shipped import errs, PCOLS  # noqa: E402

CAL_INTERCEPT, CAL_SELF, CAL_OPP, CAL_HOME = 0.126, 0.885, -0.139, -0.034   # backtest 05.12.2026 (NOU+cal)
MARKETS = ("Over 1.5", "Over 2.5", "GG", "1X2")


def load(conn, since):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    cur.execute("""
        SELECT v.fixture_id, v.match_date, v.lambda_home AS vh, v.lambda_away AS va,
               p.lambda_home AS lh, p.lambda_away AS la,
               p.over15_prob, p.over25_prob, p.gg_prob, p.home_win_prob, p.draw_prob, p.away_win_prob,
               h.home_goals, h.away_goals
          FROM lambda_v2 v
          JOIN predictions p ON p.fixture_id = v.fixture_id
          JOIN fixtures_history h ON h.fixture_id = v.fixture_id
         WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL
           AND v.match_date >= %s AND v.match_date <= NOW()
           AND v.updated_at <= v.match_date                              -- λ v2 inghetat inainte de meci
           AND p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL AND p.league_id <> 10
           AND (p.created_at IS NULL OR p.created_at <= p.match_date)
           AND p.over15_prob IS NOT NULL AND p.over25_prob IS NOT NULL AND p.gg_prob IS NOT NULL
           AND p.home_win_prob IS NOT NULL AND p.draw_prob IS NOT NULL AND p.away_win_prob IS NOT NULL""", (since,))
    return cur.fetchall()


def cal(mh, ma):
    """Calibrare fixa (3 parametri) — aceeasi forma ca NOU+cal din lambda_static_v2.py."""
    ch = np.exp(CAL_INTERCEPT + CAL_SELF * LF(mh) + CAL_OPP * LF(ma) + CAL_HOME)
    ca = np.exp(CAL_INTERCEPT + CAL_SELF * LF(ma) + CAL_OPP * LF(mh))
    return ch, ca


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2026-12-01")
    ap.add_argument("--min-n", type=int, default=300)
    a = ap.parse_args()

    import test_accuracy as ta
    conn = ta.get_conn()
    rows = load(conn, a.since)
    conn.close()
    n = len(rows)
    print(f"meciuri terminate de la {a.since} cu λ v2 inghetat + probabilitati salvate complete: {n}")
    if n < a.min_n:
        print(f"Prea putine meciuri (minim {a.min_n}) — rezultatul n-ar fi de incredere. Reia peste cateva zile.")
        return
    g = lambda k: np.array([float(r[k]) for r in rows], dtype=np.float64)
    vh, va, lh, la = g("vh"), g("va"), g("lh"), g("la")
    yh, ya = g("home_goals"), g("away_goals")
    S = np.column_stack([g(c) / 100.0 for c in PCOLS])
    shipped = {"o15": S[:, 0], "o25": S[:, 1], "btts": S[:, 2], "home": S[:, 3], "draw": S[:, 4], "away": S[:, 5]}
    pick = lambda p: {k: p[k] for k in ("o15", "o25", "btts", "home", "draw", "away")}
    ch, ca = cal(vh, va)
    models = {"APLICATIE": shipped, "ORIG": pick(probs(lh, la)), "V2": pick(probs(vh, va)), "V2+cal": pick(probs(ch, ca))}
    models["MEDIE"] = {k: 0.5 * (shipped[k] + models["V2+cal"][k]) for k in shipped}
    E = {name: errs(p, (yh, ya)) for name, p in models.items()}

    print(f"λ total mediu: ORIG {np.mean(lh + la):.2f} | V2 {np.mean(vh + va):.2f} | real {np.mean(yh + ya):.2f} goluri/meci")
    print("\n=== BRIER (mai mic = mai bine) ===")
    print(f"{'model':10s} " + " ".join(f"{m:>9s}" for m in MARKETS))
    for name in models:
        print(f"{name:10s} " + " ".join(f"{E[name][m].mean():9.4f}" for m in MARKETS))

    print("\n=== APLICATIE − model, IC 95% (bootstrap pe perechi); pozitiv = modelul e MAI BUN ===")
    rng = np.random.default_rng(0)
    idx = rng.integers(0, n, size=(2000, n))
    for name in ("ORIG", "V2", "V2+cal", "MEDIE"):
        print(f"-- {name}")
        for m in MARKETS:
            d = E["APLICATIE"][m] - E[name][m]
            lo, hi = np.percentile(d[idx].mean(axis=1), [2.5, 97.5])
            print(f"   {m:9s} diferenta {d.mean():+.4f}  IC95 [{lo:+.4f}, {hi:+.4f}]  semnificativ: {'DA' if (lo > 0 or hi < 0) else 'nu'}")

    print("\n=== STABILITATE pe saptamani: APLICATIE − V2+cal (pozitiv = V2+cal mai bun) ===")
    wk = np.array([f"{r['match_date'].isocalendar()[0]}-S{r['match_date'].isocalendar()[1]:02d}" for r in rows])
    print(f"{'saptamana':10s} {'n':>5s} " + " ".join(f"{m:>9s}" for m in MARKETS))
    for w in sorted(set(wk)):
        s = wk == w
        print(f"{w:10s} {int(s.sum()):5d} " + " ".join(f"{(E['APLICATIE'][m][s] - E['V2+cal'][m][s]).mean():+9.4f}" for m in MARKETS))
    print("\nCitire: V2+cal sau MEDIE bat APLICATIA cu IC fara 0 si diferente pozitive in majoritatea saptamanilor => v2 adauga valoare pe date NOI.")


if __name__ == "__main__":
    main()
