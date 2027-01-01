"""Cine se misca primul: Betfair, Bet365, Pinnacle sau Polymarket? (Vlad, 01.01.2027)
  strange = ia istoricul cotei Peste 0,5 de la OddsPapi pentru meciurile cu pret Polymarket pe minut; scrie DOAR in /tmp/cote-live.jsonl; reia de unde a ramas
  raport  = compara; DOAR citeste baza si fisierul. Cotele NU intra in lambda/ML."""
import bisect, collections, difflib, fcntl, json, math, os, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.environ.get("SCANNER_DIR", "/root/scannerv2")
BASE = os.environ.get("ODDS_BASE", "https://api.oddspapi.io/v4")
WAIT = float(os.environ.get("ODDS_WAIT", "3.2"))
FILE = os.environ.get("ODDS_FILE", "/tmp/cote-live.jsonl")
sys.path.insert(0, os.path.join(ROOT, "ml"))
import test_accuracy as ta

MODE = sys.argv[1] if len(sys.argv) > 1 else "raport"
conn = ta.get_conn()
conn.set_session(readonly=True)
cur = conn.cursor()
cur.execute("""SELECT h.fixture_id, h.home_team_name, h.away_team_name, h.match_date, h.home_goals + h.away_goals, p.secs, p.prices,
                      (SELECT min(e.elapsed) FROM match_events e WHERE e.fixture_id = h.fixture_id AND e.type = 'Goal' AND COALESCE(e.detail, '') NOT ILIKE '%%miss%%')
                 FROM polymarket_price_history p JOIN fixtures_history h ON h.fixture_id = p.fixture_id
                WHERE p.bucket_s = 60 AND cardinality(p.secs) > 30 AND h.status_short = 'FT' AND h.home_goals IS NOT NULL AND h.away_goals IS NOT NULL
                ORDER BY p.volume DESC NULLS LAST""", ())
rows = cur.fetchall()
conn.close()
when = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None
iso = lambda d: d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
say = lambda *a: print(datetime.now().strftime("%H:%M:%S"), *a, flush=True)


def read_file():
    out = {}
    if os.path.exists(FILE):
        for ln in open(FILE):
            try:
                x = json.loads(ln); out[x["id"]] = x
            except ValueError:
                pass                                          # rand scris pe jumatate
    return out


def collect():
    lock = open(FILE + ".lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        say("merge deja, nu pornesc a doua oara"); return
    key = open(os.environ.get("ODDS_KEY", "/root/.oddspapi")).read().strip()

    def api(path, **q):
        url = f"{BASE}/{path}?" + urllib.parse.urlencode({**q, "apiKey": key})
        err = ""
        for n in range(4):
            time.sleep(WAIT * (1 + 2 * n))
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "AlohaScan/1.0", "Accept": "application/json"}), timeout=120) as r:
                    return json.load(r), None
            except urllib.error.HTTPError as e:
                err = f"HTTP {e.code} " + e.read(160).decode("utf-8", "replace").replace(key, "***")
                if e.code != 429 and e.code < 500:
                    break
            except Exception as e:                            # fara adresa: contine cheia
                err = type(e).__name__
        return None, err

    stop = {"fc", "cf", "sc", "afc", "ac", "as", "cd", "sv", "club", "the", "de", "united", "city", "town"}

    def words(s):
        s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
        w = re.sub(r"[^a-z0-9 ]", " ", s).split()
        return " ".join([x for x in w if x not in stop] or w)

    like = lambda a, b: difflib.SequenceMatcher(None, words(a), words(b)).ratio()
    done = read_file(); todo = [r for r in rows if r[0] not in done]; days = {}
    say(f"{len(rows)} meciuri, {len(done)} deja luate, raman {len(todo)} (cam {max(1, round(len(todo) * 2 * (WAIT + .8) / 60))} minute)")
    bad = ok = 0
    for n, (fid, h, a, ko, g, *_ ) in enumerate(todo, 1):
        d = ko.astimezone(timezone.utc).date()
        if d not in days:
            s = datetime(d.year, d.month, d.day, tzinfo=timezone.utc)
            fx, err = api("fixtures", sportId=10, **{"from": iso(s - timedelta(hours=1)), "to": iso(s + timedelta(hours=25))})
            if err:
                say(f"ziua {d}: {err}"); bad += 1
                if bad >= 5:
                    say("prea multe erori, ma opresc; reporneste mai tarziu"); return
                continue
            fx = fx if isinstance(fx, list) else fx.get("data") or fx.get("fixtures") or []
            days[d] = [(f["fixtureId"], f.get("participant1Name"), f.get("participant2Name"), when(f.get("startTime")), when(f.get("trueStartTime"))) for f in fx]
        near = [f for f in days[d] if f[3] and abs((f[3] - ko).total_seconds()) <= 2700]
        best = max(near, key=lambda f: like(h, f[1]) + like(a, f[2]), default=None)
        rec = dict(id=fid, t0=None, o={})
        if best and like(h, best[1]) + like(a, best[2]) >= 1.2 and min(like(h, best[1]), like(a, best[2])) >= .4:
            rec["t0"] = int((best[4] or best[3]).timestamp()); fail = False
            for books in ("bet365,pinnacle", "betfair-ex"):
                x, err = api("historical-odds", fixtureId=best[0], bookmakers=books, outcomeId=106)
                if err:
                    if err.startswith("HTTP 404") or err.startswith("HTTP 400"):
                        continue                              # casa nu are meciul
                    fail = True; say(f"{h} - {a}: {err}"); break
                for b in books.split(","):
                    try:
                        v = x["bookmakers"][b]["markets"]["106"]["outcomes"]["106"]["players"]
                    except (KeyError, TypeError):
                        continue
                    v = v.get("0") or next(iter(v.values()), [])
                    L, last = [], None
                    for s in sorted((e for e in v if e.get("createdAt")), key=lambda e: e["createdAt"]):
                        p = (s.get("price"), bool(s.get("active", True)))
                        t = when(s["createdAt"]).timestamp() - rec["t0"]
                        if p != last and t > -7200:
                            L.append([round(t, 1), p[0], int(p[1])]); last = p
                    rec["o"][b] = L
            if fail:
                bad += 1
                if bad >= 5:
                    say("prea multe erori, ma opresc; reporneste mai tarziu"); return
                continue
            bad = 0; ok += bool(rec["o"])
        with open(FILE, "a") as f:
            f.write(json.dumps(rec, separators=(",", ":")) + "\n")
        if n % 20 == 0 or n == len(todo):
            say(f"{n}/{len(todo)}, gasite cu cote {ok}")
    say("GATA DE STRANS")


if MODE == "strange":
    collect(); sys.exit()

import numpy as np

R = read_file()
NAME = {"betfair-ex": "Betfair", "bet365": "Bet365", "pinnacle": "Pinnacle"}
clock = lambda k: 60 + 60 * k + (1080 if k > 45 else 0)
hz = lambda p: -math.log(1 - min(max(p, .02), .995))           # cate goluri mai asteapta piata
M = []
for fid, h, a, ko, g, secs, prices, goal in rows:
    x = R.get(fid)
    if not x or not x["o"] or not x["t0"]:
        continue
    off = ko.timestamp() - x["t0"]
    pt = [s + off for s in secs]; pp = [float(p) for p in prices]
    src = {}
    for b, L in x["o"].items():
        T = [e[0] for e in L]
        if sum(t > 0 for t in T) >= 10:
            src[b] = (T, L)
    if not src or not any(.8 <= p <= .995 for t, p in zip(pt, pp) if -300 <= t <= 300):
        continue
    j = len(pp)                                                # de aici Polymarket nu mai coboara = golul
    while g and j > 0 and pp[j - 1] >= .975:
        j -= 1
    seen = [pt[j]] if g and 0 < j < len(pp) else []
    if g and goal:
        seen.append(clock(min(goal, 90)) + 240)
    M.append(dict(id=fid, g=g > 0, pt=pt, pp=pp, src=src, end=min(seen) if seen else (6900 if not g else None)))
M = [m for m in M if m["end"]]


def pm(m, t):
    i = bisect.bisect_right(m["pt"], t) - 1
    return m["pp"][i] if i >= 0 and t - m["pt"][i] <= 120 else None


def bk(m, b, t, block=False):                                  # sansa de gol dupa casa; None = blocata sau fara cota
    if b not in m["src"]:
        return None
    T, L = m["src"][b]
    i = bisect.bisect_right(T, t) - 1
    if i < 0:
        return None
    _, o, on = L[i]
    return 1 / o if o and o > 1 and on else None


print(f"CINE SE MISCA PRIMUL | stranse {len(R)} din {len(rows)}, bune de comparat {len(M)}, din care 0-0: {sum(not m['g'] for m in M)}")
if len(M) < 30:
    print("Inca prea putine; asteapta sa se stranga."); sys.exit()
TS = range(300, 5400, 60)                                      # de la minutul 5 pana pe la 72 de joc
print("\n1. CAT DE LEGATE SUNT MISCARILE DINTR-UN MINUT (tot 0-0). Cifra mare la 'dupa' = Polymarket vine in urma casei")
print("".ljust(12) + "PM inainte 2m   1m   acelasi min   PM dupa 1m    2m    3m")
for b in NAME:
    acc = collections.defaultdict(list)
    for m in M:
        ser = {}
        for t in range(240, int(min(m["end"] - 120, 5700)), 60):
            p, q = pm(m, t), bk(m, b, t)
            ser[t] = (hz(p) if p and p < .99 else None, hz(q) if q and q < .99 else None)
        dp = {t: ser[t][0] - ser[t - 60][0] for t in ser if t - 60 in ser and None not in (ser[t][0], ser[t - 60][0])}
        dq = {t: ser[t][1] - ser[t - 60][1] for t in ser if t - 60 in ser and None not in (ser[t][1], ser[t - 60][1])}
        if len(dp) < 8 or len(dq) < 8:
            continue
        mp, mq = np.median(list(dp.values())), np.median(list(dq.values()))
        for lag in range(-2, 4):
            acc[lag] += [(dq[t] - mq, dp[t + 60 * lag] - mp) for t in dq if t + 60 * lag in dp]
    if len(acc[0]) < 200:
        continue
    c = {}
    for lag, v in acc.items():
        v = np.clip(np.array(v), -.25, .25); c[lag] = np.corrcoef(v.T)[0, 1]
    print(NAME[b].ljust(12) + f"{c[-2]:10.2f}{c[-1]:8.2f}{c[0]:12.2f}{c[1]:13.2f}{c[2]:7.2f}{c[3]:6.2f}   ({len(acc[0])} minute)")

rng = np.random.default_rng(3)


def buy(m, t, p):                                              # comanda la pretul vazut, prinsa abia la minutul urmator; daca a sarit, ramanem fara
    q = pm(m, t + 60)
    return max(p, q) if q is not None and q <= p + .011 else None


def table(groups, head):
    print(head + "\n" + "".ljust(30) + "minute  meciuri   prinse   platesti   vine golul   diferenta (95%)      dupa comision")
    for n, X in groups:
        got = [(m, c) for m, t, p in X if (c := buy(m, t, p)) is not None]
        ids = sorted({m["id"] for m, _ in got})
        if len(ids) < 10:
            print(n.ljust(30) + f"{len(X):6d}   prea putine"); continue
        by = collections.defaultdict(list)
        for m, c in got:
            by[m["id"]].append((m["g"] - c, c + .05 * c * (1 - c), m["g"]))
        A = np.array([[len(v), sum(x[0] for x in v), sum(x[2] - x[1] for x in v)] for v in by.values()])
        boot = A[rng.integers(0, len(A), (3000, len(A)))].sum(1)
        lo, hi = 100 * np.quantile(boot[:, 1] / boot[:, 0], [.025, .975])
        print(n.ljust(30) + f"{len(X):6d}   {len(ids):5d}   {100 * len(got) / len(X):5.0f}%   {100 * np.mean([c for _, c in got]):6.1f}c     {100 * np.mean([m['g'] for m, _ in got]):6.1f}%     {100 * A[:, 1].sum() / A[:, 0].sum():+5.1f} ({lo:+.1f} .. {hi:+.1f})     {100 * A[:, 2].sum() / A[:, 0].sum():+5.1f}")


for b in ("betfair-ex", "bet365"):
    G = collections.defaultdict(list); gaps = []
    for m in M:
        pts = []
        for t in TS:
            if t >= m["end"]:
                break
            p, q = pm(m, t), bk(m, b, t)
            if p and q and .55 <= p <= .965 and q < .985:
                pts.append((t, p, 100 * (q - p)))
        gaps += [x[2] for x in pts]
        for t, p, d in pts:
            G["mai ieftin cu 2c+" if d >= 2 else "mai ieftin cu 1-2c" if d >= 1 else "la fel (sub 1c)" if d > -1 else "mai scump cu 1-2c" if d > -2 else "mai scump cu 2c+"].append((m, t, p))
    if gaps:
        table([(n, G[n]) for n in ("mai ieftin cu 2c+", "mai ieftin cu 1-2c", "la fel (sub 1c)", "mai scump cu 1-2c", "mai scump cu 2c+")],
              f"\n2. POLYMARKET FATA DE {NAME[b].upper()}, in acelasi minut (diferenta la mijloc {np.median(gaps):+.1f}c)")

for b in ("betfair-ex", "bet365"):
    G = collections.defaultdict(list); N = collections.defaultdict(list)
    for m in M:
        for t in TS:
            if t >= m["end"]:
                break
            p, p0, q, q0 = pm(m, t), pm(m, t - 120), bk(m, b, t), bk(m, b, t - 120)
            if None in (p, p0, q, q0) or not .55 <= p <= .965 or q >= .985:
                continue
            dq, dp = 100 * (q - q0), 100 * (p - p0)
            n = "casa urca 0,7c+, PM nu" if dq >= .7 and dp < .3 else "casa urca 0,7c+, si PM" if dq >= .7 else "casa cade 2c+, PM nu" if dq <= -2 and dp > -1 else "restul"
            G[n].append((m, t, p))
            f = [pm(m, t + k) for k in (60, 180, 300)]
            N[n].append([*(100 * (x - p) if x is not None else np.nan for x in f), m["g"] and m["end"] - t <= 300])
    table([(n, G[n]) for n in ("casa urca 0,7c+, PM nu", "casa urca 0,7c+, si PM", "casa cade 2c+, PM nu", "restul")], f"\n3. CAND SE MISCA {NAME[b].upper()} IN ULTIMELE 2 MINUTE")
    print("   ce face Polymarket dupa:    +1 min   +3 min   +5 min    gol in 5 min")
    for n in ("casa urca 0,7c+, PM nu", "casa urca 0,7c+, si PM", "casa cade 2c+, PM nu", "restul"):
        if len(N[n]) >= 20:
            v = np.array(N[n], dtype=float)
            print("   " + n.ljust(27) + "".join(f"{np.nanmedian(v[:, k]):+7.1f}c " for k in range(3)) + f"     {100 * v[:, 3].mean():5.1f}%")
print("\n'prinse' = comanda la pretul vazut, executata dupa un minut. Pret Polymarket pe minut: intarzierile de cateva secunde nu se vad.")
print("GATA, nu s-a scris nimic in baza.")
