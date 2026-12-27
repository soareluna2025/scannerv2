"""
REGULA LUI VLAD: λ v2 peste 2,9, fara campionatele cu risc 0-0 -> cate meciuri din 100 se termina 0-0? Ultimii 2 ani. DOAR citeste baza.
λ v2 e calculat numai din meciurile de dinainte (ca in realitate). Cupele se numara separat (acolo 0-0 dupa 90' merge la prelungiri si lipseste din FT).
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_regula_vlad.py
"""
import json, os, sys, time
from datetime import datetime, timedelta, timezone
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lambda_v2_daily as lv2
from test_cifra_globala import prematch


def main():
    import test_accuracy as ta
    t0 = time.time(); here = os.path.dirname(os.path.abspath(__file__)); conn = ta.get_conn(); cur = conn.cursor()
    for s in ("SET default_transaction_read_only = on", "SET statement_timeout = '600s'", "SET max_parallel_workers_per_gather = 0"): cur.execute(s)
    ex = json.load(open(os.path.join(here, "..", "public", "over05_exclusions.json"))); risk, cups = set(ex["risk_leagues"]), set(ex["cups"])
    cur.execute("SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)"); cups |= {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT DISTINCT fixture_id FROM polymarket_links"); poly = {int(r[0]) for r in cur.fetchall()}
    cur.execute("SELECT fixture_id, min(elapsed) FROM match_events WHERE type = 'Goal' AND COALESCE(detail,'') NOT ILIKE '%miss%' GROUP BY 1"); gm = {int(a): int(b) for a, b in cur.fetchall() if b is not None}
    rows = lv2.load_history(conn, "2021-01-01", set(json.load(open(os.path.join(here, "allowed_leagues.json"))))); conn.close()
    start = datetime.now(timezone.utc) - timedelta(days=730); R = [r for r in rows if r[0] >= start]; P = prematch(rows, {r[1] for r in R}); del rows
    A = [(r[0], r[1], r[2], r[5] + r[6] == 0, P[r[1]][0]) for r in R if r[1] in P]
    lam = np.array([a[4] for a in A]); y = np.array([a[3] for a in A]); lg = np.array([a[2] for a in A]); fid = np.array([a[1] for a in A]); mo = np.array([a[0].strftime("%Y-%m") for a in A]); yr = np.array([a[0].year for a in A])
    cup, rsk, pol = np.isin(lg, list(cups)), np.isin(lg, list(risk)), np.isin(fid, list(poly))
    def show(nm, m):
        n, k = int(m.sum()), int(y[m].sum())
        if not n: print(f"{nm:44s}        0"); return
        p = k / n; h = 1.96 * (p * (1 - p) / n + .96 / n / n) ** .5; print(f"{nm:44s} {n:8d} {k:7d}   {100 * p:5.1f} [{100 * max(p - h, 0):.1f}..{100 * (p + h):.1f}]")
    hi = lam > 2.9; V = hi & ~rsk & ~cup
    print(f"Perioada: {start:%d.%m.%Y} - azi. Meciuri terminate (FT), cu λ v2: {len(A)}\n{'':44s}  meciuri     0-0   la suta [95%]")
    show("toate meciurile", lam > 0); show("λ > 2,9, toate ligile", hi); show("REGULA TA: λ > 2,9, fara risc, fara cupe", V); show("  la fel, dar cu cupe", hi & ~rsk); show("  ce scoate lista de risc (λ > 2,9)", hi & rsk & ~cup); show("  regula ta, doar meciuri de pe Polymarket", V & pol)
    print("\nREGULA TA pe ani:"); [show(f"  {q}", V & (yr == q)) for q in sorted(set(yr))]
    print("\nREGULA TA pe λ:"); [show(f"  λ {a} - {b if b < 99 else 'sus'}", V & (lam > a) & (lam <= b)) for a, b in ((2.9, 3.1), (3.1, 3.3), (3.3, 3.6), (3.6, 4), (4, 99))]
    print("\nREGULA TA pe luni (0-0 la suta / meciuri):"); ms = sorted(set(mo[V])); L = [f"{q}: {100 * y[V & (mo == q)].mean():4.1f} / {int((V & (mo == q)).sum())}" for q in ms]; [print("  " + "    ".join(L[i:i + 3])) for i in range(0, len(L), 3)]
    # Acelasi meci, vazut mai tarziu. Meciurile cu goluri dar fara minutul golului se inlocuiesc prin greutate, pe liga si an
    g = np.array([999 if z else gm.get(int(f), -1) for f, z in zip(fid, y)]); no = ~y & (g < 0); inv = np.unique(lg * 10000 + yr, return_inverse=True)[1]; ga, gk = np.bincount(inv, ~y), np.bincount(inv, ~y & ~no); ok = (gk >= .5 * ga) & (gk >= 10)
    w = np.where(no, 0, np.where(y, 1., (ga / np.maximum(gk, 1))[inv])) * ok[inv]
    print(f"\nACELEASI MECIURI, daca le prinzi inca 0-0 la minutul... (au minutul golului: {int((V & (w > 0)).sum())} meciuri)\nminut   inca 0-0 din 100   se termina 0-0, din 100 ramase")
    for m in (0, 10, 20, 30, 40, 50):
        a = V & (w > 0) & (g > m)
        if a.sum() >= 50: print(f"{m:4d} {100 * w[a].sum() / w[V].sum():14.0f} {100 * np.average(y[a], weights=w[a]):22.1f}")
    print(f"\nDurata {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
