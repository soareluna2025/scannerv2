"""
AlohaScan — lambda_v2_daily.py — λ STATIC NOU (rating-uri atac/aparare "Poisson-Elo") pentru meciurile VIITOARE -> tabela lambda_v2.

Strat SEPARAT, doar pentru afisarea pe cartonase (api/pre-lambda.js). NU modifica formulele λ din productie, NU scrie in predictions /
fixtures / scanner / ponturi. Modelul e cel validat out-of-sample in ml/lambda_static_v2.py (deviance -9.5% vs λ original, -4.6% vs λ curat):
    μ_gazda   = exp(baza_liga_gazda  + atac[gazda]    + aparare[oaspete])
    μ_oaspete = exp(baza_liga_oaspete + atac[oaspete] + aparare[gazda])
    dupa fiecare meci terminat: atac/aparare += η·(goluri − μ), η = max(η_min, η0/(1+meciuri/15)), baza ligii invatata online.
Hiperparametri fixati: η0=0.05, η_min=0.02, fara decay, istoric din 2021-01-01, ligi permise, amicale (liga 10) excluse.

Cum ruleaza: reia ratingurile din TOATE meciurile terminate (cronologic, secunde), apoi calculeaza μ pentru meciurile NS din viitor.
INGHETARE: un rand din lambda_v2 se scrie/actualizeaza DOAR cat timp meciul n-a inceput (match_date > now()); dupa start ramane neschimbat.
FALLBACK: echipa/liga necunoscuta sau < MIN_GAMES meciuri -> nu se scrie nimic -> cartonasul ramane pe λ curat (cleanLambda).
ZIDUL ANTI-COTE: nicio cota/pret. Memorie: liste/numpy mici (VPS 2GB).

Rulare (o linie):  cd /root/scannerv2 && set -a && . ./.env && set +a && python3 ml/lambda_v2_daily.py [--dry-run] [--since 2021-01-01]
"""
import os
import sys
import json
import math
import argparse
import resource
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

VERSION = "poisson-elo-2026-12-01"
ETA0, ETA_MIN, N0, ETA_B, CLIP = 0.05, 0.02, 15.0, 0.004, 5
MIN_GAMES = 5          # sub acest numar de meciuri per echipa -> fallback pe λ curat
MU_MIN, MU_MAX = 0.05, 6.0


def mem():
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024


def load_history(conn, since, allowed):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    sel = """SELECT fixture_id, league_id, match_date, home_team_id, away_team_id, home_goals, away_goals FROM {t}
              WHERE status_short = 'FT' AND home_goals IS NOT NULL AND away_goals IS NOT NULL AND league_id IS NOT NULL
                AND league_id <> 10 AND home_team_id IS NOT NULL AND away_team_id IS NOT NULL AND match_date >= %s
                AND match_date <= NOW()"""   # un meci terminat nu poate fi in viitor (date eronate nu intra in rating)
    seen, rows = set(), []
    for t in ("fixtures_history", "fixtures"):
        cur.execute(sel.format(t=t), (since,))
        for r in cur.fetchall():
            if r["fixture_id"] in seen or (allowed and r["league_id"] not in allowed):
                continue
            seen.add(r["fixture_id"])
            rows.append((r["match_date"], r["fixture_id"], r["league_id"], r["home_team_id"], r["away_team_id"],
                         int(r["home_goals"]), int(r["away_goals"])))
    rows.sort(key=lambda x: (x[0], x[1]))
    return rows


def load_upcoming(conn, allowed):
    import psycopg2.extras
    cur = conn.cursor(cursor_factory=psycopg2.extras.DictCursor)
    cur.execute("""SELECT fixture_id, league_id, match_date, home_team_id, away_team_id FROM fixtures
                    WHERE status_short IN ('NS','TBD') AND match_date > NOW() AND match_date < NOW() + INTERVAL '10 days'
                      AND league_id IS NOT NULL AND league_id <> 10 AND home_team_id IS NOT NULL AND away_team_id IS NOT NULL""")
    return [r for r in cur.fetchall() if not allowed or r["league_id"] in allowed]


def fit_ratings(rows):
    """Aceeasi logica ca run_ratings() din lambda_static_v2.py (tau=None), dar intoarce STAREA FINALA."""
    N = len(rows)
    gh = sum(r[5] for r in rows) / max(N, 1)
    ga = sum(r[6] for r in rows) / max(N, 1)
    b0h, b0a = math.log(max(gh, 0.3)), math.log(max(ga, 0.3))
    bh, ba, att, dfn, gms = {}, {}, {}, {}, {}
    exp = math.exp
    for _, _, L, h, a, yh, ya in rows:
        if L not in bh:
            bh[L], ba[L] = b0h, b0a
        for t in (h, a):
            if t not in att:
                att[t], dfn[t], gms[t] = 0.0, 0.0, 0
        mh = exp(bh[L] + att[h] + dfn[a])
        ma = exp(ba[L] + att[a] + dfn[h])
        eh, ea = min(yh, CLIP) - mh, min(ya, CLIP) - ma
        eh_ = max(ETA_MIN, ETA0 / (1.0 + gms[h] / N0))
        ea_ = max(ETA_MIN, ETA0 / (1.0 + gms[a] / N0))
        att[h] += eh_ * eh
        dfn[a] += ea_ * eh
        att[a] += ea_ * ea
        dfn[h] += eh_ * ea
        bh[L] += ETA_B * eh
        ba[L] += ETA_B * ea
        gms[h] += 1
        gms[a] += 1
    return {"bh": bh, "ba": ba, "att": att, "dfn": dfn, "gms": gms}


def predict(S, L, h, a):
    """[μ_gazda, μ_oaspete, meciuri_gazda, meciuri_oaspete] sau None (necunoscut / prea putine meciuri -> fallback)."""
    if L not in S["bh"] or h not in S["att"] or a not in S["att"]:
        return None
    if S["gms"][h] < MIN_GAMES or S["gms"][a] < MIN_GAMES:
        return None
    mh = math.exp(S["bh"][L] + S["att"][h] + S["dfn"][a])
    ma = math.exp(S["ba"][L] + S["att"][a] + S["dfn"][h])
    if not (math.isfinite(mh) and math.isfinite(ma)):
        return None
    return [min(max(mh, MU_MIN), MU_MAX), min(max(ma, MU_MIN), MU_MAX), S["gms"][h], S["gms"][a]]


DDL = """
CREATE TABLE IF NOT EXISTS lambda_v2 (
    fixture_id   INTEGER PRIMARY KEY,
    league_id    INTEGER,
    match_date   TIMESTAMPTZ NOT NULL,
    lambda_home  NUMERIC(6,3) NOT NULL,
    lambda_away  NUMERIC(6,3) NOT NULL,
    games_home   INTEGER,
    games_away   INTEGER,
    version      TEXT,
    created_at   TIMESTAMPTZ DEFAULT NOW(),
    updated_at   TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lambda_v2_match_date ON lambda_v2 (match_date);
"""

UPSERT = """
INSERT INTO lambda_v2 (fixture_id, league_id, match_date, lambda_home, lambda_away, games_home, games_away, version)
VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
ON CONFLICT (fixture_id) DO UPDATE SET
    league_id = EXCLUDED.league_id, match_date = EXCLUDED.match_date,
    lambda_home = EXCLUDED.lambda_home, lambda_away = EXCLUDED.lambda_away,
    games_home = EXCLUDED.games_home, games_away = EXCLUDED.games_away,
    version = EXCLUDED.version, updated_at = NOW()
WHERE lambda_v2.match_date > NOW()
"""


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2021-01-01")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    import test_accuracy as ta
    here = os.path.dirname(os.path.abspath(__file__))
    try:
        allowed = set(json.load(open(os.path.join(here, "allowed_leagues.json"))))
    except Exception:
        allowed = set()
        print("ATENTIE: ml/allowed_leagues.json lipsa — nu filtrez ligile")

    conn = ta.get_conn()
    rows = load_history(conn, a.since, allowed)
    print(f"[mem] {mem()}MB | meciuri terminate pentru rating: {len(rows)}")
    if len(rows) < 5000:
        print("Prea putine meciuri istorice — nu scriu nimic (cartonasul ramane pe λ curat).")
        conn.close()
        return
    S = fit_ratings(rows)
    del rows
    print(f"[mem] {mem()}MB | echipe: {len(S['att'])} | ligi: {len(S['bh'])}")

    up = load_upcoming(conn, allowed)
    out, skipped = [], 0
    for r in up:
        p = predict(S, r["league_id"], r["home_team_id"], r["away_team_id"])
        if p is None:
            skipped += 1
            continue
        out.append((r["fixture_id"], r["league_id"], r["match_date"], round(p[0], 3), round(p[1], 3), p[2], p[3], VERSION))
    print(f"meciuri viitoare (NS, 10 zile): {len(up)} | cu λ NOU: {len(out)} | fallback (echipa noua/putine meciuri): {skipped}")
    for o in out[:5]:
        print(f"  ex: fixture {o[0]} liga {o[1]} λ {o[3]:.3f} / {o[4]:.3f} (meciuri {o[5]}/{o[6]})")
    if a.dry_run:
        print("DRY-RUN: nu scriu in DB.")
        conn.close()
        return

    cur = conn.cursor()
    # Tabelul se pregateste o singura data si separat: DDL-ul in aceeasi tranzactie cu scrierea bloca baza (deadlock).
    cur.execute("SELECT to_regclass('lambda_v2')")
    if cur.fetchone()[0] is None:
        cur.execute(DDL)
    conn.commit()
    for o in sorted(out):   # mereu in aceeasi ordine, ca doua scrieri sa nu se astepte una pe alta
        cur.execute(UPSERT, o)
    conn.commit()
    cur.execute("SELECT COUNT(*) FROM lambda_v2 WHERE match_date > NOW()")
    print(f"scris. lambda_v2: {cur.fetchone()[0]} meciuri viitoare | [mem] {mem()}MB")
    conn.close()


def run(job, tries=3, wait=120, sleep=time.sleep):
    """Reia toata rularea daca baza da eroare; un singur rand EROARE la final, pe care il vede AlohaAdmin si alerta de pe telefon."""
    import psycopg2
    for i in range(1, tries + 1):
        try:
            return job()
        except psycopg2.Error as e:
            why = (str(e).strip().splitlines() or [type(e).__name__])[0]
            if i == tries:
                print(f"EROARE: λ nu s-a calculat dupa {tries} incercari: {why}", flush=True)
                sys.exit(1)
        print(f"incercarea {i} a cazut ({why}), reiau peste {wait} s", flush=True)
        sleep(wait)   # in afara lui except: conexiunea cazuta se inchide inainte de asteptare


if __name__ == "__main__":
    run(main)
