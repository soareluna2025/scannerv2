"""
AlohaScan — picks_funnel.py — DIAGNOSTIC READ-ONLY: de ce lipsește din Ponturi un meci cu Polymarket.

Ia TOATE meciurile viitoare cu legătură Polymarket (aceeași fereastră ca /api/polymarket-links: 12 zile)
și spune, pentru fiecare meci care NU e în public/daily_picks.json, MOTIVUL exact:
  FEREASTRA   kickoff după fereastra lui daily_picks.py (--hours, implicit 36h)
  LIGA        liga nu e în ml/allowed_leagues.json (n-are istoric λ v2)
  FARA_V2     n-are rând în lambda_v2 (echipă nouă / < 5 meciuri) → doar zona generală a ligii
  ZONA        nicio zonă fiabilă (ligă×bandă și ligă general sub N/rată minimă)
  EXCLUS      lista Over 0.5 (risc 0–0) activă
Nu scrie nimic. Rulare: vezi mesajul din chat (o linie).
"""
import os
import sys
import json
from collections import Counter, defaultdict

sys.path.insert(0, os.path.join(os.getcwd(), "ml"))
import pandas as pd
import daily_picks as dp

HOURS_PICKS = 36
SAMPLE = 12


def main():
    conn = dp.ta.get_conn()
    hist = dp.load_history(conn)
    fut = dp.load_future(conn, 24 * 12)
    poly = dp.load_poly_ids(conn)
    conn.close()

    now = pd.Timestamp.now(tz="UTC")
    fut["ko"] = pd.to_datetime(fut["kickoff"], utc=True)
    fp = fut[fut["fixture_id"].astype(int).isin(poly)].copy()
    try:
        with open(dp.DAILY_PICKS_JSON, encoding="utf-8") as f:
            in_json = {int(p["fixture_id"]) for p in json.load(f).get("picks", [])}
    except Exception:
        in_json = set()

    allowed = dp._allowed_leagues()
    excl = dp.load_over05_exclusions()
    rel = {m: dp.build_reliability(hist, m, 200, 0.70) for m in dp.ALL_MARKETS}
    # rata/N pe ligă (orice λ) pt explicație
    base = hist.dropna(subset=["league_id"]).copy()
    base["_hit"] = ((base["home_goals"] + base["away_goals"]) >= 1).astype(int)
    lg = base.groupby("league_id")["_hit"].agg(["mean", "size"])

    print("=" * 70)
    print(f" Meciuri viitoare cu Polymarket (12 zile): {len(fp)} | în daily_picks.json: "
          f"{sum(1 for x in fp['fixture_id'] if int(x) in in_json)}")
    print("=" * 70)
    reasons, samples = Counter(), defaultdict(list)
    per_day = Counter()
    for _, r in fp.iterrows():
        fid, lid = int(r["fixture_id"]), r["league_id"]
        day = r["ko"].strftime("%Y-%m-%d %a") if pd.notna(r["ko"]) else "?"
        if fid in in_json:
            per_day[(day, "IN")] += 1
            continue
        per_day[(day, "LIPSA")] += 1
        lam = dp._lam_total(r)
        hrs = (r["ko"] - now).total_seconds() / 3600 if pd.notna(r["ko"]) else None
        if hrs is not None and hrs >= HOURS_PICKS:
            why = "FEREASTRA"
        elif allowed and lid not in allowed:
            why = "LIGA"
        else:
            found = None
            for m in dp.ALL_MARKETS:
                lv = dp._future_lam(r, m)
                band = dp.band_of(lv, dp.MARKETS[m]["bands"]) if lv is not None else None
                z = rel[m].get((lid, band)) if band else None
                z = z or rel[m].get((lid, "__general__"))
                if z and (found is None or z[0] > found[1][0]):
                    found = (m, z)
            if found and found[0] == "over05" and lid in excl:
                why = "EXCLUS"
            elif found:
                why = "ALTUL"   # ar trebui să fie în fișier (ex. fișier vechi — cron la 10 min)
            elif lam is None:
                why = "FARA_V2"
            else:
                why = "ZONA"
        reasons[why] += 1
        if len(samples[why]) < SAMPLE:
            st = lg.loc[lid] if lid in lg.index else None
            lginfo = f"liga N={int(st['size'])} O0.5={st['mean']*100:.1f}%" if st is not None else "liga fără istoric"
            lt = f"{lam:.2f}" if lam is not None else "—"
            h = f"{hrs:.0f}h" if hrs is not None else "?"
            samples[why].append(f"   {day} (+{h}) λv2 {lt:>5} | {r['home_team']} - {r['away_team']} "
                                f"[{r.get('league_name')} #{lid}] {lginfo}")

    print("\nMOTIVE (meciuri cu Polymarket care NU apar în Ponturi):")
    for why, n in reasons.most_common():
        print(f"  {why:<10} {n}")
    for why, _ in reasons.most_common():
        print(f"\n── {why} (exemple) ──")
        for s in samples[why]:
            print(s)
    print("\nPE ZILE (IN = în Ponturi, LIPSA = lipsește):")
    for day in sorted({d for d, _ in per_day}):
        print(f"  {day}: IN {per_day[(day, 'IN')]:>3} | LIPSA {per_day[(day, 'LIPSA')]:>3}")


if __name__ == "__main__":
    main()
