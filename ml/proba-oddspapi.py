"""Proba OddsPapi: au Betfair si Bet365 cota Peste 0,5 goluri din timpul meciului, la meciurile noastre? (Vlad, 01.01.2027)
Trei meciuri terminate, puse langa pretul Polymarket. Foloseste 3 din cele 250 de cereri pe luna. DOAR citeste; nu salveaza nimic.
Rulare: cd /root/scannerv2 && git show FETCH_HEAD:ml/proba-oddspapi.py | python3 -"""
import difflib, json, os, re, sys, time, unicodedata, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

ROOT = os.environ.get("SCANNER_DIR", "/root/scannerv2")
BASE = os.environ.get("ODDS_BASE", "https://api.oddspapi.io/v4")
WAIT = float(os.environ.get("ODDS_WAIT", "3.3"))
sys.path.insert(0, os.path.join(ROOT, "ml"))
import test_accuracy as ta

KEY = open(os.environ.get("ODDS_KEY", "/root/.oddspapi")).read().strip()


def api(path, **q):
    url = f"{BASE}/{path}?" + urllib.parse.urlencode({**q, "apiKey": KEY})
    for n in range(3):
        time.sleep(WAIT)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "AlohaScan/1.0", "Accept": "application/json"}), timeout=90) as r:
                return json.load(r), None
        except urllib.error.HTTPError as e:
            if e.code == 429 and n < 2:
                time.sleep(5); continue
            return None, f"HTTP {e.code} " + e.read(200).decode("utf-8", "replace").replace(KEY, "***")
        except Exception as e:                       # fara adresa in mesaj: contine cheia
            return None, type(e).__name__
    return None, "HTTP 429"


STOP = {"fc", "cf", "sc", "afc", "ac", "as", "cd", "sv", "club", "the", "de", "united", "city", "town"}


def words(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    w = re.sub(r"[^a-z0-9 ]", " ", s).split()
    return " ".join([x for x in w if x not in STOP] or w)


like = lambda a, b: difflib.SequenceMatcher(None, words(a), words(b)).ratio()
when = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None
iso = lambda d: d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

conn = ta.get_conn()
conn.set_session(readonly=True)
cur = conn.cursor()
cur.execute("""SELECT h.fixture_id, h.league_id, h.home_team_name, h.away_team_name, h.match_date, h.home_goals, h.away_goals, p.secs, p.prices,
                      (SELECT min(e.elapsed) FROM match_events e WHERE e.fixture_id = h.fixture_id AND e.type = 'Goal' AND COALESCE(e.detail, '') NOT ILIKE '%%miss%%')
                 FROM polymarket_price_history p JOIN fixtures_history h ON h.fixture_id = p.fixture_id
                WHERE p.bucket_s = 60 AND cardinality(p.secs) > 60 AND h.status_short = 'FT' AND h.match_date > now() - interval '9 days'
                ORDER BY p.volume DESC NULLS LAST LIMIT 200""", ())
rows = cur.fetchall()
conn.close()
late = [r for r in rows if r[9] and r[9] >= 30]
nil = [r for r in rows if r[5] + r[6] == 0]
pick, seen = [], set()
for group in (late, nil, late[len(late) // 2:] + late):      # un meci cu gol tarziu, unul 0-0, unul dintr-o liga mai mica
    for r in group:
        if r[0] not in seen and r[1] not in {x[1] for x in pick}:
            pick.append(r); seen.add(r[0]); break
print(f"PROBA ODDSPAPI | {len(rows)} meciuri cu pret Polymarket pe minut in ultimele 9 zile, incercam {len(pick)}")


def lines(block):                                            # lista de schimbari pentru Peste 0,5 (piata 106, rezultatul 106)
    try:
        v = block["markets"]["106"]["outcomes"]["106"]["players"]
    except (KeyError, TypeError):
        return []
    v = v.get("0") or next(iter(v.values()), []) if isinstance(v, dict) else v
    return sorted((when(x["createdAt"]), x.get("price"), x.get("active", True)) for x in v or [] if x.get("createdAt"))


def at(L, t):                                                # ultima cota stiuta la ora t
    last = None
    for x in L:
        if x[0] > t:
            break
        last = x
    return last


for fid, lg, h, a, ko, hg, ag, secs, prices, goal in pick:
    print(f"\n{h} - {a} {hg}-{ag} | {iso(ko)[:16].replace('T', ' ')} UTC | primul gol: {goal if goal else 'fara gol' if hg + ag == 0 else 'necunoscut'}")
    fx, err = api("fixtures", sportId=10, **{"from": iso(ko - timedelta(minutes=45)), "to": iso(ko + timedelta(minutes=45))})
    if err:
        print("  cautarea meciului:", err); continue
    fx = fx if isinstance(fx, list) else fx.get("data") or fx.get("fixtures") or []
    best = max(fx, key=lambda f: like(h, f.get("participant1Name")) + like(a, f.get("participant2Name")), default=None)
    s = like(h, best.get("participant1Name")) + like(a, best.get("participant2Name")) if best else 0
    if s < 1.2:
        print(f"  negasit intre {len(fx)} meciuri" + (f" (cel mai aproape: {best.get('participant1Name')} - {best.get('participant2Name')})" if best else "")); continue
    t0 = when(best.get("trueStartTime")) or when(best.get("startTime")) or ko
    print(f"  gasit: {best.get('participant1Name')} - {best.get('participant2Name')} ({best.get('tournamentName')}), stare {best.get('statusId')}, start real {iso(t0)[11:16]}")
    S = {}
    for books in ("bet365,pinnacle", "betfair-ex"):
        d, err = api("historical-odds", fixtureId=best["fixtureId"], bookmakers=books, outcomeId=106)
        if err:
            print(f"  {books}: {err}"); continue
        for name in books.split(","):
            S[name] = lines((d.get("bookmakers") or {}).get(name))
    for name, L in S.items():
        live = [x for x in L if x[0] >= t0]
        moves = sum(1 for p, q in zip(live, live[1:]) if p[1] != q[1])
        print(f"  {name.ljust(11)} inainte de start {sum(x[0] < t0 for x in L):4d} | in timpul meciului {len(live):5d}, schimbari de cota {moves:4d}, blocata de {sum(not x[2] for x in live):3d} ori" + (f" | ultima la +{(live[-1][0] - t0).total_seconds() / 60:.0f} min" if live else ""))
    if not any(S.values()):
        continue
    print("  la minute de la start:  " + "".join(f"{m:>7d}" for m in range(0, 111, 10)) + "   (sansa de gol in centi = 100 / cota; x = blocata)")
    for name, L in S.items():
        out = []
        for m in range(0, 111, 10):
            x = at(L, t0 + timedelta(minutes=m))
            out.append("-" if not x or not x[1] or x[1] <= 1 else f"{100 / x[1]:.1f}" + ("" if x[2] else "x"))
        print("  " + name.ljust(24) + "".join(v.rjust(7) for v in out))
    P = [(ko + timedelta(seconds=int(s)), float(p), True) for s, p in zip(secs, prices)]
    print("  " + "polymarket".ljust(24) + "".join((f"{100 * x[1]:.1f}" if (x := at(P, t0 + timedelta(minutes=m))) else "-").rjust(7) for m in range(0, 111, 10)))
acc, err = api("account")
if acc:
    low = {k: v for k, v in acc.items() if re.search("request|usage|limit|quota", k, re.I) and isinstance(v, (int, float, str))}
    print("\ncereri folosite:", low or "vezi in contul OddsPapi")
print("GATA, nu s-a salvat nimic.")
