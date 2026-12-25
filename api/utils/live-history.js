// ISTORIC LIVE: „câte meciuri erau la fel, la același minut și scor, și ce s-a mai întâmplat până la final”.
// Folosit de api/cron/calibrate-live.js (scrie calibration_live_exact) și de scripts/measure-live-history.mjs (doar citește).
//
// - Scorul la minutul m = golurile cu elapsed <= m, pe echipe, din match_events. „Missed Penalty” nu e gol.
// - Autogolul: în API-Football, echipa scrisă în eveniment e cea care PRIMEȘTE golul (măsurat 25.12.2026: 5.342 meciuri
//   din 5.342 dau scorul final așa, niciunul invers). Convenția inversă rămâne doar ca rezervă; un meci intră doar dacă
//   golurile lui dau EXACT scorul final.
// - Meciurile fără evenimente complete nu pot arăta scorul la minut, dar nici nu se ignoră: fără ele, 0-0-urile finale
//   (complete mereu, n-au goluri de verificat) ar fi prea multe. De aceea fiecare meci complet cântărește
//   (toate meciurile terminate cu acel scor) / (cele complete cu acel scor).
export const MAX_MIN = 89;        // la 90+ minutul nu mai arată cât s-a jucat din prelungiri
export const MAX_GOALS = 4;       // scoruri cu cel mult 4 goluri
export const MIN_N = 200;         // sub atâtea meciuri reale nu publicăm procentul
export const BATCH = 20000;

// Un rând pe meci: ev = '12h,45a,60H' (majusculă = autogol, x = echipă necunoscută, -1 = minut lipsă)
export const ROWS_SQL = `
  SELECT fh.fixture_id, fh.league_id, fh.match_date, fh.home_goals AS h, fh.away_goals AS a,
         (SELECT string_agg(COALESCE(e.elapsed, -1) ||
                   CASE WHEN COALESCE(e.detail, '') ILIKE 'own goal%'
                        THEN CASE e.team_id WHEN fh.home_team_id THEN 'H' WHEN fh.away_team_id THEN 'A' ELSE 'x' END
                        ELSE CASE e.team_id WHEN fh.home_team_id THEN 'h' WHEN fh.away_team_id THEN 'a' ELSE 'x' END END, ',')
            FROM match_events e
           WHERE e.fixture_id = fh.fixture_id AND e.type = 'Goal' AND COALESCE(e.detail, '') NOT ILIKE '%miss%') AS ev
    FROM fixtures_history fh
   WHERE fh.fixture_id > $1 AND fh.status_short = 'FT' AND fh.home_goals IS NOT NULL AND fh.away_goals IS NOT NULL
     AND fh.match_date BETWEEN NOW() - INTERVAL '730 days' AND NOW()
   ORDER BY fh.fixture_id LIMIT ${BATCH}`;

// → [[minut, 'h'|'a'], …] sortat, sau null dacă golurile nu dau scorul final
export function goalTimeline(ev, h, a) {
  if (h + a === 0) return ev ? null : [];
  if (!ev) return null;
  const raw = ev.split(',').map(s => [parseInt(s, 10), s.slice(-1)]);
  if (raw.length !== h + a || raw.some(([m, s]) => !(m >= 0) || s === 'x')) return null;
  for (const toOther of [false, true]) {
    const g = raw.map(([m, s]) => s === 'H' ? [m, toOther ? 'a' : 'h'] : s === 'A' ? [m, toOther ? 'h' : 'a'] : [m, s]);
    if (g.filter(x => x[1] === 'h').length === h) return g.sort((x, y) => x[0] - y[0]);
  }
  return null;
}

// Piețele care mai au sens la un scor: Over peste golurile deja date + GG dacă n-au marcat amândouă
export function marketsFor(h, a) {
  const out = [];
  for (let l = h + a; l <= MAX_GOALS; l++) out.push('over' + l + '5');
  if (!h || !a) out.push('gg');
  return out;
}
export function marketHit(market, h, a) {
  return market === 'gg' ? h > 0 && a > 0 : h + a > Number(market[4]);
}

const cap = v => Math.min(v, 7);

export function createHistory() {
  const strata = new Map();   // scor final → { h, a, n: toate, c: complete, z: { '1-0': Uint32Array pe minute } }
  let total = 0, complete = 0, goals = 0;
  const after = new Uint32Array(MAX_MIN + 1);   // golurile date după minutul m
  return {
    add(h, a, timeline) {
      const k = cap(h) + '-' + cap(a);
      let s = strata.get(k);
      if (!s) strata.set(k, s = { h: cap(h), a: cap(a), n: 0, c: 0, z: {} });
      s.n++; total++;
      if (!timeline) return;
      s.c++; complete++;
      for (const [min] of timeline) { goals++; for (let m = 1; m <= MAX_MIN && m < min; m++) after[m]++; }
      let ch = 0, ca = 0, i = 0;
      for (let m = 1; m <= MAX_MIN; m++) {
        while (i < timeline.length && timeline[i][0] <= m) { if (timeline[i][1] === 'h') ch++; else ca++; i++; }
        if (ch + ca > MAX_GOALS) break;
        const sk = ch + '-' + ca;
        (s.z[sk] || (s.z[sk] = new Uint32Array(MAX_MIN + 1)))[m]++;
      }
    },
    get total() { return total; },
    get complete() { return complete; },
    // Ce parte din golurile unui meci se dă după minutul m (index 0 = minutul 1), în procente
    rest() {
      const pct = [];
      for (let m = 1; m <= MAX_MIN; m++) pct.push(goals ? Math.round(after[m] / goals * 1000) / 10 : null);
      return pct;
    },
    // → { '0-0': { n: [pe minut, index 0 = minutul 1], over05: [procente sau null], … } }
    result(minN = MIN_N) {
      const out = {};
      for (let h = 0; h <= MAX_GOALS; h++) for (let a = 0; h + a <= MAX_GOALS; a++) {
        const sk = h + '-' + a, mk = marketsFor(h, a), o = { n: [] };
        for (const m of mk) o[m] = [];
        for (let m = 1; m <= MAX_MIN; m++) {
          let n = 0, w = 0; const hit = mk.map(() => 0);
          for (const s of strata.values()) {
            const z = s.z[sk] ? s.z[sk][m] : 0;
            if (!z) continue;
            const wz = z * s.n / s.c;
            n += z; w += wz;
            mk.forEach((x, i) => { if (marketHit(x, s.h, s.a)) hit[i] += wz; });
          }
          o.n.push(n);
          mk.forEach((x, i) => o[x].push(n >= minN ? Math.round(hit[i] / w * 1000) / 10 : null));
        }
        if (o.n.some(n => n >= minN)) out[sk] = o;
      }
      return out;
    },
  };
}

// Citește meciurile pe bucăți (memorie mică pe server) și cheamă onRow(rând, timeline) pentru fiecare
export async function eachMatch(query, onRow) {
  let last = 0;
  for (;;) {
    const { rows } = await query(ROWS_SQL, [last]);
    for (const r of rows) {
      r.h = Number(r.h); r.a = Number(r.a);
      onRow(r, goalTimeline(r.ev, r.h, r.a));
    }
    if (rows.length < BATCH) return;
    last = rows[rows.length - 1].fixture_id;
  }
}
