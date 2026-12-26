"""
AlohaScan — lambda_players_daily.py — „λ cu jucatori" pentru meciurile VIITOARE -> tabela lambda_players. DOAR aduna date:
nu apare in aplicatie, nu ajunge in ponturi, la automat sau la bot, nu schimba λ v2.

Ideea (masurata 26.12.2026, fara cupe, castig peste marja la Over 0.5 si in 2025, si in 2026): λ v2 stie doar golurile date si primite;
notele jucatorilor spun in plus cat de buna e echipa fata de adversar.
    nota unui jucator  = media notelor lui de dinainte, cele recente conteaza mai mult, trasa spre 6.8 cand are putine meciuri
    nota echipei       = media celor 11 cu cele mai multe minute, urmarita de la meci la meci (11-le obisnuit)
    log μ = a_gazda|b_oaspeti + log λ v2 + c·(log λ v2 - centru) + d·(nota echipei - nota adversarului)      (Poisson, reinvatat la fiecare rulare)
Invatat pe meciurile terminate din 2024 incoace, cu note, FARA cupe (la 0-0 dupa 90 de minute merg in prelungiri si lipsesc dintre „FT").
base_* = acelasi model fara jucatori (λ v2 reglat), ca la comparatie diferenta sa vina doar din jucatori.
INGHETARE: un rand se scrie doar cat timp meciul n-a inceput. ZIDUL ANTI-COTE: nicio cota. Sub 5 meciuri cu note la o echipa -> niciun rand.

Rulare:   cd /root/scannerv2 && set -a && . ./.env && set +a && python3 ml/lambda_players_daily.py [--dry-run]
Verdict:  ... python3 ml/lambda_players_daily.py --compara      (meciurile terminate de dupa pornire; nu scrie nimic)
"""
import argparse, json, math, os, resource
from array import array
from collections import defaultdict
from datetime import datetime, timezone
import numpy as np
import lambda_v2_daily as lv2

VERSION = "players-2026-12-26"
FIRST = datetime(2024, 1, 1, tzinfo=timezone.utc)
K_RT, DEC, ALFA, MIN_RATED, MIN_TRAIN = 5.0, .97, .15, 5, 5000
HERE = os.path.dirname(os.path.abspath(__file__))

DDL = """
CREATE TABLE IF NOT EXISTS lambda_players (
    fixture_id   INTEGER PRIMARY KEY,
    league_id    INTEGER,
    match_date   TIMESTAMPTZ NOT NULL,
    lambda_home  NUMERIC(6,3) NOT NULL,   -- cu jucatori
    lambda_away  NUMERIC(6,3) NOT NULL,
    base_home    NUMERIC(6,3) NOT NULL,   -- λ v2 reglat la fel, fara jucatori
    base_away    NUMERIC(6,3) NOT NULL,
    rating_home  NUMERIC(5,3),
    rating_away  NUMERIC(5,3),
    version      TEXT,
    created_at   TIMESTAMPTZ DEFAULT NOW(),
    updated_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lambda_players_match_date ON lambda_players (match_date);
"""
UPSERT = """
INSERT INTO lambda_players (fixture_id, league_id, match_date, lambda_home, lambda_away, base_home, base_away, rating_home, rating_away, version)
VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
ON CONFLICT (fixture_id) DO UPDATE SET league_id = EXCLUDED.league_id, match_date = EXCLUDED.match_date, lambda_home = EXCLUDED.lambda_home,
    lambda_away = EXCLUDED.lambda_away, base_home = EXCLUDED.base_home, base_away = EXCLUDED.base_away, rating_home = EXCLUDED.rating_home,
    rating_away = EXCLUDED.rating_away, version = EXCLUDED.version, updated_at = NOW()
WHERE lambda_players.match_date > NOW()
"""


def mem(): return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024


def replay_lambda(rows):
    """λ v2 de DINAINTE de fiecare meci din 2024 incoace: aceeasi bucla si aceleasi constante ca lv2.fit_ratings."""
    n = max(len(rows), 1); exp, clip, lo, hi = math.exp, lv2.CLIP, lv2.MU_MIN, lv2.MU_MAX
    b0h, b0a = math.log(max(sum(r[5] for r in rows) / n, .3)), math.log(max(sum(r[6] for r in rows) / n, .3))
    bh, ba, att, dfn, gms, out = {}, {}, {}, {}, {}, []
    for d, _, L, h, a, yh, ya in rows:
        if L not in bh: bh[L], ba[L] = b0h, b0a
        for t in (h, a):
            if t not in att: att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh, ma = exp(bh[L] + att[h] + dfn[a]), exp(ba[L] + att[a] + dfn[h])
        if d >= FIRST:
            ok = gms[h] >= lv2.MIN_GAMES and gms[a] >= lv2.MIN_GAMES
            out.append((min(max(mh, lo), hi), min(max(ma, lo), hi)) if ok else (np.nan, np.nan))
        eh, ea = min(yh, clip) - mh, min(ya, clip) - ma
        sh, sa = max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[h] / lv2.N0)), max(lv2.ETA_MIN, lv2.ETA0 / (1 + gms[a] / lv2.N0))
        att[h] += sh * eh; dfn[a] += sa * eh; att[a] += sa * ea; dfn[h] += sh * ea
        bh[L] += lv2.ETA_B * eh; ba[L] += lv2.ETA_B * ea; gms[h] += 1; gms[a] += 1
    return np.array(out, dtype=np.float64).reshape(-1, 2)


def load_players(conn, idx):
    cols = [array("i"), array("i"), array("i"), array("f"), array("f")]
    cur = conn.cursor(name="players"); cur.itersize = 50000      # pe bucati: memorie mica pe server
    cur.execute("""SELECT p.fixture_id, p.team_id, p.player_id, p.minutes_played, COALESCE(p.rating, 0) FROM player_stats p
                     JOIN fixtures_history h ON h.fixture_id = p.fixture_id
                    WHERE h.match_date >= '2024-01-01' AND h.status_short = 'FT' AND p.team_id IS NOT NULL AND p.minutes_played > 0""")
    for f, t, p, mi, r in cur:
        i = idx.get(f)
        if i is None: continue
        for c, v in zip(cols, (i, t, p, mi, float(r))): c.append(v)
    cur.close(); A = [np.frombuffer(c, dtype=c.typecode) for c in cols]
    o = np.lexsort((A[2], A[0])) if len(cols[0]) else np.array([], int)
    return [a[o] for a in A]


def team_ratings(T, P):
    """Cronologic. x[i] = nota gazdei - nota oaspetilor INAINTE de meciul i; U, seen = starea de acum a fiecarei echipe."""
    x = np.full(len(T), np.nan); fi, tm, pl, mi, rt = P; S, U, seen, n, s = {}, {}, defaultdict(int), len(fi), 0
    while s < n:
        e = s
        while e < n and fi[e] == fi[s]: e += 1
        i = int(fi[s]); teams = (T[i][3], T[i][4]); before = [U[t] if seen[t] >= MIN_RATED else None for t in teams]; full = 0
        for t in teams:
            r = [k for k in range(s, e) if tm[k] == t]
            if len(r) < 11: continue
            full += 1; q = 0.0
            for k in sorted(r, key=lambda k: -mi[k])[:11]:
                v = S.get(int(pl[k])); q += 6.8 if v is None else (v[0] + K_RT * 6.8) / (v[1] + K_RT)
            q /= 11; U[t] = q if t not in U else U[t] + ALFA * (q - U[t]); seen[t] += 1
        if full == 2 and None not in before: x[i] = before[0] - before[1]
        for k in range(s, e):
            v = S.get(int(pl[k]), (0.0, 0.0)); h = rt[k] > 0; S[int(pl[k])] = (v[0] * DEC + (rt[k] if h else 0), v[1] * DEC + (1 if h else 0))
        s = e
    return x, U, seen


def design(l, x):
    lh, la = np.log(l[:, 0]), np.log(l[:, 1]); o, z = np.ones(len(l)), np.zeros(len(l)); H, A = [o, z, lh - .3], [z, o, la - .1]
    if x is not None: H.append(x); A.append(-x)
    return np.vstack([np.column_stack(H), np.column_stack(A)]), np.concatenate([lh, la])


def fit(l, x, y):
    X, off = design(l, x); b = np.zeros(X.shape[1])
    for _ in range(40):
        m = np.exp(off + X @ b); d = np.linalg.solve((X * m[:, None]).T @ X + 1e-6 * np.eye(len(b)), X.T @ (y - m)); b += d
        if abs(d).max() < 1e-9: return b
    raise RuntimeError("modelul nu s-a stabilizat")


def predict(b, l, x):
    X, off = design(l, x); m = np.clip(np.exp(off + X @ b), lv2.MU_MIN, lv2.MU_MAX); return m[:len(l)], m[len(l):]


def cup_ids(conn):
    ids = set(json.load(open(os.path.join(HERE, "..", "public", "over05_exclusions.json"), encoding="utf-8"))["cups"]); cur = conn.cursor()
    cur.execute("""SELECT league_id FROM fixtures_history WHERE match_date >= '2024-01-01' AND status_short IN ('FT','AET','PEN') AND league_id IS NOT NULL
                    GROUP BY 1 HAVING count(*) FILTER (WHERE status_short <> 'FT') >= 0.02 * count(*)""")
    ids |= {int(r[0]) for r in cur.fetchall()}; cur.close(); return ids


def compara(conn):
    cur = conn.cursor()
    cur.execute("""SELECT p.lambda_home, p.lambda_away, p.base_home, p.base_away, v.lambda_home, v.lambda_away, h.home_goals, h.away_goals, p.league_id
                     FROM lambda_players p JOIN fixtures_history h ON h.fixture_id = p.fixture_id JOIN lambda_v2 v ON v.fixture_id = p.fixture_id
                    WHERE h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL""")
    cups = cup_ids(conn); D = np.array([[float(v) for v in r[:8]] for r in cur.fetchall() if r[8] not in cups]).reshape(-1, 8); cur.close()
    if len(D) < 30: print(f"Doar {len(D)} meciuri terminate cu λ cu jucatori: prea putine ca sa spunem ceva."); return
    h, a = D[:, 6], D[:, 7]; g = h + a; print(f"Meciuri terminate, fara cupe: {len(D)}; 0-0: {int((g == 0).sum())}")
    def o5(t): p = np.exp(-t); return -np.where(g == 0, np.log(p), np.log(1 - p))
    nll = lambda x, y: x - h * np.log(x) + y - a * np.log(y)
    for nm, i in (("λ v2 reglat (diferenta vine doar din jucatori)", 2), ("λ v2 de acum", 4)):
        print(f"Castig λ cu jucatori fata de {nm}, la mie (plus = mai bun): " + "; ".join(f"{k} {1000 * d.mean():+.2f} ±{1960 * d.std() / math.sqrt(len(d)):.2f}" for k, d in (("goluri", nll(D[:, i], D[:, i + 1]) - nll(D[:, 0], D[:, 1])), ("Over 0.5", o5(D[:, i] + D[:, i + 1]) - o5(D[:, 0] + D[:, 1])))))


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--dry-run", action="store_true"); ap.add_argument("--compara", action="store_true"); a = ap.parse_args()
    import test_accuracy as ta
    conn = ta.get_conn()
    if a.compara: compara(conn); conn.close(); return
    allowed = set(json.load(open(os.path.join(HERE, "allowed_leagues.json"))))
    rows = lv2.load_history(conn, "2021-01-01", allowed); lam = replay_lambda(rows); T = [r for r in rows if r[0] >= FIRST]; del rows
    x, U, seen = team_ratings(T, load_players(conn, {r[1]: i for i, r in enumerate(T)})); cups = cup_ids(conn)
    ok = ~np.isnan(x) & ~np.isnan(lam).any(1) & np.array([r[2] not in cups for r in T], bool)
    if ok.sum() < MIN_TRAIN: print(f"Prea putine meciuri cu note ({int(ok.sum())}) — nu scriu nimic."); conn.close(); return
    y = np.concatenate([np.array([r[5] for r in T], float)[ok], np.array([r[6] for r in T], float)[ok]])
    b0, b1 = fit(lam[ok], None, y), fit(lam[ok], x[ok], y)
    print(f"[{datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC] invatat pe {int(ok.sum())} meciuri; greutate note {b1[3]:+.3f}; memorie {mem()} MB")
    if not .2 < b1[3] < 2.5: print("Greutatea notelor e in afara intervalului asteptat (0.2-2.5) — nu scriu nimic."); conn.close(); return
    cur = conn.cursor(); cur.execute("""SELECT f.fixture_id, f.league_id, f.match_date, f.home_team_id, f.away_team_id, v.lambda_home, v.lambda_away
        FROM fixtures f JOIN lambda_v2 v ON v.fixture_id = f.fixture_id
       WHERE f.status_short IN ('NS','TBD') AND f.match_date > NOW() AND f.match_date < NOW() + INTERVAL '10 days'""")
    up = cur.fetchall(); F = [r for r in up if seen[r[3]] >= MIN_RATED and seen[r[4]] >= MIN_RATED]
    if F:
        l = np.array([[float(r[5]), float(r[6])] for r in F]); q = np.array([[U[r[3]], U[r[4]]] for r in F]); ph, pa = predict(b1, l, q[:, 0] - q[:, 1]); qh, qa = predict(b0, l, None)
        out = [(r[0], r[1], r[2], *(round(float(v), 3) for v in (ph[i], pa[i], qh[i], qa[i], q[i, 0], q[i, 1])), VERSION) for i, r in enumerate(F)]
        print(f"Meciuri viitoare cu λ: {len(up)}; cu note la ambele echipe: {len(F)}; λ se muta in medie cu {np.abs(ph + pa - qh - qa).mean():.3f}")
        if a.dry_run: [print("  ", o) for o in out[:10]]
        else: cur.execute(DDL); cur.executemany(UPSERT, out); conn.commit(); print(f"Scrise: {len(out)}")
    else: print("Niciun meci viitor cu note la ambele echipe.")
    conn.close()


if __name__ == "__main__":
    main()
