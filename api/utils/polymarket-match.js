// Ce eveniment Polymarket este fiecare meci al nostru, dupa nume, ora si liga. Pur: se testeaza singur (scripts/test-polymarket-match.mjs).
import { sim } from './team-match.js';

const STRONG_MS = 3 * 3600 * 1000;   // fereastra pentru potrivire sigura
const WEAK_MS = 1 * 3600 * 1000;     // ora aproape exacta pentru potrivire "slaba"
const ALONE = 0.4;                   // sub atat, a doua echipa nu seamana deloc („QPR” = „Queens Park Rangers”)
const leagueOf = slug => String(slug || '').split('-')[0];   // „elc-wat-qpr-2027-01-01” -> „elc”

function names(e, f) {
  const n1 = [sim(e.home, f.home_team_name), sim(e.away, f.away_team_name)];
  const n2 = [sim(e.home, f.away_team_name), sim(e.away, f.home_team_name)];
  return (n1[0] + n1[1]) >= (n2[0] + n2[1]) ? n1 : n2;
}

// Ligile lor -> ligile noastre, invatate doar din meciurile cu ambele echipe sigure: cele de acum si cele salvate (known: [{prefix, league_id, n}]).
export function learnLeagues(events, fx, known = []) {
  const map = new Map(), add = (p, id, n) => { if (!p || !id) return; const m = map.get(p) || new Map(); m.set(Number(id), (m.get(Number(id)) || 0) + n); map.set(p, m); };
  for (const k of known) add(k.prefix, k.league_id, Number(k.n));
  for (const e of events) for (const f of fx) if (Math.abs(f.t - e.t) <= STRONG_MS && Math.min(...names(e, f)) >= 0.8) add(leagueOf(e.slug), f.league_id, 1);
  return map;
}
// true = aceeasi liga, false = alta, null = nu stim. O potrivire razleata (tineret, feminin) nu schimba liga: trebuie macar un sfert din cea mai deasa.
export function sameLeague(leagues, slug, id) {
  const m = leagues.get(leagueOf(slug));
  return m ? (m.get(Number(id)) || 0) * 4 >= Math.max(...m.values()) : null;
}

// events: [{slug,title,home,away,t}], fx: [{fixture_id,home_team_name,away_team_name,league_id,t}]
// Cand seamana o singura echipa, liga trebuie sa fie aceeasi: altfel Barcelona - Emelec primea evenimentul Barcelona - Girona.
// refused = perechi respinse pentru ca liga e sigur alta (legatura veche se sterge); unsure = liga necunoscuta (se scrie in jurnal).
export function matchAll(events, fx, leagues = learnLeagues(events, fx)) {
  const cands = [], unmatched = [], ambiguous = [], refused = [], unsure = [];
  for (const e of events) {
    const list = [];
    for (const f of fx) {
      const d = Math.abs(f.t - e.t);
      if (d > STRONG_MS) continue;
      const s = names(e, f), total = s[0] + s[1], mn = Math.min(s[0], s[1]), mx = Math.max(s[0], s[1]);
      let kind = null;
      if (mn >= 0.8) kind = 'sigur';
      else if (d <= 600000 && mx >= 0.85) kind = 'ora';
      else if (d <= WEAK_MS && total >= 1.3 && mn >= ALONE && mx >= 0.85) kind = 'slab';
      if (kind === 'ora' && mn < ALONE) {
        const same = sameLeague(leagues, e.slug, f.league_id);
        if (!same) { (same === false ? refused : unsure).push({ e, f }); continue; }
      }
      list.push({ e, f, total, mn, d, kind, score: total - 0.05 * (d / 3600000) });
    }
    list.sort((x, y) => y.score - x.score);
    const best = list[0];
    if (!best || !best.kind) { unmatched.push({ e, best }); continue; }
    const second = list.find(x => x.f.fixture_id !== best.f.fixture_id);
    if (best.kind === 'slab' && second && second.total >= best.total - 0.2) { ambiguous.push({ e, best, second }); continue; }
    cands.push(best);
  }
  cands.sort((x, y) => y.score - x.score);
  const usedF = new Set(), usedE = new Set(), out = [];
  for (const c of cands) {
    if (usedF.has(c.f.fixture_id) || usedE.has(c.e.slug)) { unmatched.push({ e: c.e, best: c }); continue; }
    usedF.add(c.f.fixture_id); usedE.add(c.e.slug); out.push(c);
  }
  return { links: out, unmatched, ambiguous, refused, unsure };
}
