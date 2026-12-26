"""
λ v2: de cand sa inceapa istoricul si cat de repede sa invete din meciurile noi? DOAR citeste baza, nu scrie nimic.
Fiecare meci e prezis inainte sa se joace (rezultatul intra in rating abia dupa). Verificarea: doar meciuri din 2025 si 2026.
Rulare: cd /root/scannerv2 && set -a && . ./.env && set +a && python3 <cale>/ml/test_lambda_since.py
"""
import json, math, os
from datetime import datetime, timezone
import numpy as np
import lambda_v2_daily as lv2

D = lambda y: datetime(y, 1, 1, tzinfo=timezone.utc)
# nume, de cand, viteza minima (η_min), viteza mediei ligii (η_b). Prima = ce e acum in aplicatie
VAR = [("din 2021 (ca acum)", 2021, lv2.ETA_MIN, lv2.ETA_B), ("din 2022", 2022, lv2.ETA_MIN, lv2.ETA_B), ("din 2023", 2023, lv2.ETA_MIN, lv2.ETA_B),
       ("din 2024", 2024, lv2.ETA_MIN, lv2.ETA_B), ("din 2024, invata mai repede", 2024, .03, lv2.ETA_B), ("din 2021, invata mai incet", 2021, .014, lv2.ETA_B),
       ("din 2021, invata mai repede", 2021, .03, lv2.ETA_B), ("din 2021, mult mai repede", 2021, .045, lv2.ETA_B), ("din 2021, liga mai repede", 2021, lv2.ETA_MIN, lv2.ETA_B * 2.5)]


def replay(rows, since, eta_min, eta_b, first):
    """Bucla din lambda_v2_daily.fit_ratings, cu λ notat INAINTE de actualizare, pentru meciurile de la `first` incolo."""
    rows = [r for r in rows if r[0] >= since]; N = max(len(rows), 1); exp, clip = math.exp, lv2.CLIP
    b0h, b0a = math.log(max(sum(r[5] for r in rows) / N, .3)), math.log(max(sum(r[6] for r in rows) / N, .3))
    bh, ba, att, dfn, gms, out = {}, {}, {}, {}, {}, []
    for d, _, L, h, a, yh, ya in rows:
        if L not in bh: bh[L], ba[L] = b0h, b0a
        for t in (h, a):
            if t not in att: att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh, ma = exp(bh[L] + att[h] + dfn[a]), exp(ba[L] + att[a] + dfn[h])
        if d >= first:
            ok = gms[h] >= lv2.MIN_GAMES and gms[a] >= lv2.MIN_GAMES
            out.append((min(max(mh, lv2.MU_MIN), lv2.MU_MAX), min(max(ma, lv2.MU_MIN), lv2.MU_MAX)) if ok else (np.nan, np.nan))
        eh, ea = min(yh, clip) - mh, min(ya, clip) - ma
        sh, sa = max(eta_min, lv2.ETA0 / (1 + gms[h] / lv2.N0)), max(eta_min, lv2.ETA0 / (1 + gms[a] / lv2.N0))
        att[h] += sh * eh; dfn[a] += sa * eh; att[a] += sa * ea; dfn[h] += sh * ea
        bh[L] += eta_b * eh; ba[L] += eta_b * ea; gms[h] += 1; gms[a] += 1
    return np.array(out, dtype=np.float64)


def main():
    import test_accuracy as ta
    here = os.path.dirname(os.path.abspath(__file__)); allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json"))))
    conn = ta.get_conn(); rows = lv2.load_history(conn, "2021-01-01", allowed); conn.close()
    first = D(2025); T = [r for r in rows if r[0] >= first]
    yr = np.array([r[0].year for r in T]); yh = np.array([r[5] for r in T], float); ya = np.array([r[6] for r in T], float); g = yh + ya
    print(f"Meciuri din 2021: {len(rows)}; de verificat: 2025 {int((yr == 2025).sum())}, 2026 {int((yr == 2026).sum())}")
    L = [replay(rows, D(y), e, b, first) for _, y, e, b in VAR]
    # goluri medii pe an: s-a schimbat fotbalul?
    print("Goluri pe meci si 0-0 pe ani:", "  ".join(f"{y}: {np.mean([r[5] + r[6] for r in rows if r[0].year == y]):.2f} / {100 * np.mean([r[5] + r[6] == 0 for r in rows if r[0].year == y]):.1f}%" for y in range(2021, 2027) if any(r[0].year == y for r in rows)))
    allok = ~np.any([np.isnan(l[:, 0]) for l in L], axis=0)
    print("Au λ din:", ", ".join(f"{n} {100 * np.mean(~np.isnan(l[:, 0])):.0f}%" for (n, *_), l in zip(VAR[:4], L)), f"; comparam pe aceleasi {int(allok.sum())} meciuri\n")
    def loss(l):
        t = l[:, 0] + l[:, 1]; p0 = np.exp(-t); p1 = p0 * (1 + t)
        return {"goluri": l[:, 0] - yh * np.log(l[:, 0]) + l[:, 1] - ya * np.log(l[:, 1]), "Over 0.5": -np.where(g == 0, np.log(p0), np.log(1 - p0)), "Over 1.5": (1 - p1 - (g > 1)) ** 2}
    with np.errstate(invalid="ignore"): S = [loss(l) for l in L]
    print("=== CASTIG FATA DE λ DE ACUM (la mie; plus = mai bun; 2025 | 2026) ===\n" + "varianta".ljust(30) + "".join(k.center(34) for k in S[0]))
    for (n, *_), s in zip(VAR[1:], S[1:]):
        c = ""
        for k in s:
            v = []
            for y in (2025, 2026): d = (S[0][k] - s[k])[allok & (yr == y)]; v.append(f"{1000 * d.mean():+.2f} ±{1960 * d.std() / math.sqrt(max(len(d), 1)):.2f}")
            c += " | ".join(v).center(34)
        print(n.ljust(30) + c)
    print("\n=== ALEGEREA MECIURILOR: cele mai mari λ, acelasi numar la fiecare varianta; cate s-au terminat 0-0 (2025 | 2026) ===")
    for t in (2.9, 3.1, 3.3):
        print(f"cate meciuri au λ>={t} acum:")
        for (n, *_), l in zip(VAR, L):
            o = []
            for y in (2025, 2026):
                m = allok & (yr == y); s0 = (L[0].sum(1))[m]; k = int((s0 >= t).sum()); i = np.argsort(-(l.sum(1)[m]), kind="stable")[:k]; o.append(f"{k:5d} meciuri {100 * np.mean(g[m][i] == 0):5.2f}%")
            print("   " + n.ljust(30) + " | ".join(o))
    print("\n=== λ SPUNE ADEVARUL? 0-0 prezis fata de real, 2026 (λ>=2.9) ===")
    for (n, *_), l in zip(VAR, L): m = allok & (yr == 2026) & (l.sum(1) >= 2.9); print("   " + n.ljust(30) + f"{int(m.sum()):5d} meciuri, prezis {100 * np.exp(-l.sum(1)[m]).mean():.2f}%, real {100 * np.mean(g[m] == 0):.2f}%")


if __name__ == "__main__":
    main()
