"""READ-ONLY: λ v2 dinainte de fiecare meci terminat (fara sa stie rezultatul lui), pentru simularea pe un an (scripts/an-polymarket.mjs).
Foloseste exact calculul din daily_picks.replay_v2_prematch. Scrie doar fisierul primit ca argument (in /tmp).
Rulare: python3 ml/an_lambda.py /tmp/an-polymarket/lambda.csv 2026-01-01"""
import sys
import test_accuracy as ta
import lambda_v2_daily as lv2
from daily_picks import replay_v2_prematch, _allowed_leagues, V2_SINCE

out, since = sys.argv[1], sys.argv[2]
conn = ta.get_conn()
conn.set_session(readonly=True)
rows = lv2.load_history(conn, V2_SINCE, _allowed_leagues())
conn.close()
n = 0
with open(out, "w", encoding="utf-8") as f:
    for fid, lg, md, yh, ya, lh, la in replay_v2_prematch(rows):
        if md.strftime("%Y-%m-%d") >= since and lh == lh:
            f.write(f"{fid},{lg},{int(md.timestamp())},{yh + ya},{lh + la:.3f}\n")
            n += 1
print(f"lambda: {n} meciuri din {since} incoace (din {len(rows)} de invatat)")
