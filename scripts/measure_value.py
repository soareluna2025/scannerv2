"""ALOHA TIPS (31.12.2026): exista piete unde λ v2 stie ceva ce cota nu stie? DOAR citeste baza, nu scrie nimic.

Regula se invata pe PRIMA jumatate a perioadei si se verifica pe A DOUA, pe care n-a vazut-o. Pentru fiecare piata:
  sansa corectata = potrivire logistica din sansa pietei (cota fara marja casei) si sansa λ v2.
Pariu doar cand sansa corectata x cota > 1 (+ pragul), cel mult unul pe meci, cel mai bun. Cotele raman in afara λ (zidul anti-cote).
Rulare: python3 scripts/measure_value.py  (langa el trebuie sa stea measure_tickets.py)
"""
import time
from array import array
from collections import Counter, defaultdict

import numpy as np
import measure_tickets as K
import measure_tips as T
from measure_tips import L2, MARKETS

BLOC = {1: 0, 12: 0, 2: 0, 5: 1, 16: 2, 17: 2, 8: 3, 27: 4, 28: 4, 24: 5, 25: 6}
NAME = ["rezultat (1X2, sansa dubla)", "total goluri", "goluri pe echipa", "GG", "echipa nu primeste gol", "rezultat+GG", "rezultat+goluri"]
lg = lambda p: np.log(np.clip(p, .003, .997) / (1 - np.clip(p, .003, .997)))
sg = lambda z: 1 / (1 + np.exp(-np.clip(z, -30, 30)))


def fit(X, y):
    """Regresie logistica (Newton), cu o franare mica spre "piata are dreptate" (0, 1, 0)."""
    b0 = np.array([0., 1., 0.]); b = b0.copy(); R = np.eye(3) * 5.0
    for _ in range(25):
        p = sg(X @ b); H = X.T @ (X * (p * (1 - p))[:, None]) + R
        s = np.linalg.solve(H, X.T @ (y - p) - R @ (b - b0)); b += s
        if np.abs(s).max() < 1e-7: break
    return b


def loss(p, y): p = np.clip(p, 1e-6, 1 - 1e-6); return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def roi(pay, st=10):
    if len(pay) < 2: return 0.0, 0.0
    x = st * (pay - 1); return float(x.mean()), float(x.std(ddof=1) / len(x) ** .5)


def pick(D, m, ev, cut):
    """Un singur pariu pe meci: cel cu castigul asteptat cel mai mare, peste prag."""
    i = np.flatnonzero(m & (ev > cut)); i = i[np.argsort(-ev[i], kind="stable")]
    return i[np.unique(D["f"][i], return_index=True)[1]]


def gather():
    lam, odds, rules = K.load()
    print(f"[mem] {L2.mem()}MB | meciuri cu λ v2 si cote: {len(lam)}", flush=True)
    grid = [(h, a) for h in range(11) for a in range(11)]; H = np.array([g[0] for g in grid]); A = np.array([g[1] for g in grid])
    mask = {}
    for k, f in rules.items():
        if f: r = [f(h, a) for h, a in grid]; mask[k] = (np.array([v is True for v in r], float), np.array([v is False for v in r], float))
    TY = dict(f="q", t="d", b="b", o="f", p="f", q="f", r="b"); col = {n: array(c) for n, c in TY.items()}
    for fid, (mh, ma, gh, ga, at) in lam.items():
        c = np.array(T.pois(mh))[H] * np.array(T.pois(ma))[A]; vs = odds.pop(fid); inv, cnt = defaultdict(float), Counter()
        for (bet, v), o in vs: g, _ = K.group(bet, v); inv[g] += 1 / o; cnt[g] += 1
        for (bet, v), o in vs:
            g, k = K.group(bet, v)
            if not 1.04 <= o <= 8 or cnt[g] != K.SIZE[bet] or not k <= inv[g] <= k * 1.35: continue
            w, l = (float(c @ m) for m in mask[(bet, v)])
            if w + l <= 0: continue
            r = rules[(bet, v)](gh, ga)
            for n, x in (("f", fid), ("t", at.timestamp()), ("b", BLOC[bet]), ("o", o), ("p", w / (w + l)), ("q", k / o / inv[g]), ("r", -1 if r is None else int(r))): col[n].append(x)
    return {n: np.array(v) for n, v in col.items()}


def report(D):
    y = (D["r"] == 1).astype(float); live = D["r"] >= 0; pay = np.where(live, y * D["o"], 1.0)
    first = {}
    for f, t in zip(D["f"], D["t"]): first[f] = t
    cut = np.median(list(first.values())); tr, te = D["t"] < cut, D["t"] >= cut
    n = lambda m: len(np.unique(D["f"][m]))
    print(f"variante de pariu: {len(y)} | invatat pe {n(tr)} meciuri, verificat pe {n(te)}")
    X = np.column_stack([np.ones(len(y)), lg(D["q"]), lg(D["p"])]).astype(float); s = np.zeros(len(y))
    print("\n1. STIE λ v2 CEVA IN PLUS? (greseala pe jumatatea nevazuta; mai mic = mai bun)\npiata                        variante  λ singur   piata   impreuna  castig x1000  greutate λ")
    for b, nm in enumerate(NAME):
        a, z = tr & live & (D["b"] == b), te & live & (D["b"] == b)
        if a.sum() < 500 or z.sum() < 200: print(f"{nm:<28} prea putine"); continue
        w = fit(X[a], y[a]); m = D["b"] == b; s[m] = sg(X[m] @ w); q = loss(D["q"][z], y[z]); j = loss(s[z], y[z])
        print(f"{nm:<28}{z.sum():>8}   {loss(D['p'][z], y[z]):.4f}   {q:.4f}   {j:.4f}   {1000 * (q - j):>+8.2f}   {w[2]:>+8.2f}")
    ev = s * D["o"] - 1
    line = lambda i, k: f"{len(i):>7}  {D['o'][i].mean():5.2f}  {100 * s[i].mean():5.1f}  {100 * (pay[i] > 1).mean():5.1f}  {roi(pay[i])[0]:>+6.2f} ({roi(pay[i])[1]:.2f})  {roi(pay[i])[0] - (pay[i] > 1).mean():>+6.2f}  {len(i) / k:5.1f}" if len(i) > 1 else f"{len(i):>7}  prea putine"
    dy = {id(m): max(len(np.unique(((D["t"][m] - 5 * 3600) // 86400))), 1) for m in (tr, te)}
    print("\n2. PARIURI UNDE CREDEM CA AVEM AVANTAJ (unul pe meci), pe jumatatea NEVAZUTA\nprag             pariuri  cota  noi%  iesit%  client la 10$   cu taxa  pe zi")
    for c in (0, .02, .05, .10): print(f"peste {100 * c:>3.0f}%     {line(pick(D, te, ev, c), dy[id(te)])}")
    print("\n3. PE PIETE, prag 0 (jumatatea nevazuta)")
    for b, nm in enumerate(NAME): print(f"{nm:<28}{line(pick(D, te & (D['b'] == b), ev, 0), dy[id(te)])}")
    print("\n4. PE COTE, prag 0 (jumatatea nevazuta)")
    for a, z in ((1.04, 1.25), (1.25, 1.6), (1.6, 2.2), (2.2, 3.5), (3.5, 8.01)): print(f"cota {a:.2f}-{z:.2f}              {line(pick(D, te & (D['o'] >= a) & (D['o'] < z), ev, 0), dy[id(te)])}")
    i = np.flatnonzero(te); m, e = roi(pay[i]); print(f"\nde comparat: toate variantele, la intamplare: client la 10$ {m:+.2f}")


def main():
    t0 = time.time(); D = gather(); print(f"[mem] {L2.mem()}MB dupa adunare", flush=True); report(D)
    print(f"\nclient la 10$ = castigul mediu pe pariu; in paranteza marja (sub 2 marje = poate fi noroc). {time.time() - t0:.0f} s. GATA, nu s-a scris nimic.")


if __name__ == "__main__":
    main()
