// Potrivirea numelor de echipe intre surse (Polymarket, MoviOdds) si API-Football. Mutat neschimbat din cron/polymarket-sync.js.
// Fara importuri: se poate testa singur (scripts/test-backup-stats.mjs).
const DROP = new Set(['fc','sc','ac','cf','afc','sco','cd','ud','sd','fk','sk','bk','if','ik','as','ss','us','club','de','the','da','del','la','le','el','cs','ca','cr','sv','vfb','vfl','tsv','sg','fsv','rc','rcd']);
// Nume diferite intre Polymarket si API-Football (fraze, dupa normalizare)
const PHRASES = [[/\bwydad\b/g, 'widad'], [/\bir tanger\b/g, 'ittihad tanger'], [/\bmodern (sc|sport)\b/g, 'future'], [/\bel ittihad (sc )?el iskandary\b/g, 'al ittihad'], [/\bzed\b/g, 'masr'], [/\buts rabat\b/g, 'union touarga sports'], [/\brca zemamra\b/g, 'khemis zemamra'], [/\b(estac|es) troyes\b/g, 'troyes'], [/\bstade rennais\b/g, 'rennes'], [/\btala ?ea el g[ae]ish\b/g, 'geish']];
const ALIAS = { lyonnais: 'lyon', internazionale: 'inter', munchen: 'munich', utd: 'united', man: 'manchester', st: 'saint' };
export function norm(s) {
  s = String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  s = s.replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ');
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  return s.split(/\s+/).filter(t => t && !DROP.has(t) && !/^\d{4}$/.test(t)).map(t => ALIAS[t] || t);
}
function dice(a, b) {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const g = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1); } return m; };
  const A = g(a), B = g(b); let inter = 0;
  for (const [k, v] of A) inter += Math.min(v, B.get(k) || 0);
  return 2 * inter / ((a.length - 1) + (b.length - 1));
}
function tokMatch(x, y) {
  if (x === y) return 1;
  const m = Math.min(x.length, y.length);
  if (m >= 4 && (x.startsWith(y) || y.startsWith(x))) return 0.9;
  if (m >= 5 && dice(x, y) >= 0.8) return 0.85;
  let cp = 0; while (cp < m && x[cp] === y[cp]) cp++;
  if (cp >= 4 && cp / m >= 0.65) return 0.8;
  return 0;
}
export function sim(a, b) {
  const A = norm(a), B = norm(b);
  if (!A.length || !B.length) return 0;
  const [S, L] = A.length <= B.length ? [A, B] : [B, A];
  const used = new Set(); let sum = 0;
  for (const s of S) {
    let best = 0, bj = -1;
    for (let j = 0; j < L.length; j++) { if (used.has(j)) continue; const v = tokMatch(s, L[j]); if (v > best) { best = v; bj = j; } }
    if (bj >= 0) used.add(bj);
    sum += best;
  }
  const penalty = Math.max(0.7, 1 - 0.1 * (L.length - S.length));
  let res = (sum / S.length) * penalty;
  // abreviere: un singur cuvant scurt care incepe concatenarea cuvintelor celuilalt nume (ADT ~ AD Tarma)
  if (S.length === 1 && L.length > 1 && S[0].length >= 3 && L.join('').startsWith(S[0])) res = Math.max(res, 0.85 * Math.max(0.7, 1 - 0.1 * (L.length - 1)));
  return res;
}
