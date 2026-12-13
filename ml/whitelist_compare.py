"""READ-ONLY: compara meciurile Polymarket din whitelist cu cele din afara ei, la prag λ v2 >= 3.
Intrare: /tmp/whitelist_compare.json (ml/whitelist_compare.mjs). Nu scrie nimic (nici DB, nici fisiere).
Whitelist: rating-uri ca in productie. In afara: rating-uri din TOT istoricul din DB (aproximativ)."""
import json
import os
import test_accuracy as ta
import lambda_v2_daily as lv2

matches = json.load(open("/tmp/whitelist_compare.json", encoding="utf-8"))
HERE = os.path.dirname(os.path.abspath(__file__))
allowed = set(json.load(open(os.path.join(HERE, "allowed_leagues.json"))))
conn = ta.get_conn()
rows = lv2.load_history(conn, "2021-01-01", set())
conn.close()
S_all = lv2.fit_ratings(rows)
S_wl = lv2.fit_ratings([r for r in rows if r[2] in allowed])
del rows

res = {True: [0, 0, []], False: [0, 0, []]}   # whitelist -> [total, fara λ, [λ>=3]]
for m in matches:
    wl = bool(m["whitelist"])
    res[wl][0] += 1
    p = lv2.predict(S_wl if wl else S_all, m["league_id"], m["home_id"], m["away_id"])
    if p is None:
        res[wl][1] += 1
    elif p[0] + p[1] >= 3.0:
        res[wl][2].append((p[0] + p[1], min(p[2], p[3]), m))

print(f"{'':<14}{'pe Polymarket':>14}{'fara λ':>8}{'λ>=3':>6}")
for wl, name in ((True, "whitelist"), (False, "in afara")):
    total, nolam, good = res[wl]
    print(f"{name:<14}{total:>14}{nolam:>8}{len(good):>6}")
print("\nIn afara whitelist cu λ>=3 (λ | meciuri minime in istoric | meci [liga]):")
for lam, n, m in sorted(res[False][2], key=lambda x: -x[0]):
    print(f"  {lam:.2f} | {n:>3} | {m['home_team_name']} - {m['away_team_name']} [{m['league']}]")
