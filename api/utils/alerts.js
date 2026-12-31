// api/utils/alerts.js — ce merită un mesaj pe telefon și când. Doar judecă; mesajul îl trimite scripts/alerts.mjs (cron, la 5 minute).
// O problemă se anunță o singură dată, când se vede la două verificări la rând, și încă o dată când a trecut (tot la două la rând).
// O sursă care nu s-a putut citi nu schimbă nimic: nici alarmă, nici „și-a revenit”.
const NEED = 2;
// Oprite cu bună știință: API-Football din admin sau cât merge GOAL API (offError din api-switch.js). Nu sunt defecte.
export const EXPECTED = /stă cât merge GOAL API|oprit din admin/;
const cut = (s, n = 160) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export function jobProblems(jobs) {
  return jobs.filter(j => j.id !== 'backup' && (j.state === 'error' || j.state === 'late') && !EXPECTED.test(j.error || ''))
    .map(j => ({ id: 'job:' + j.id, name: `Jobul „${j.name}”`, text: j.state === 'late' ? 'nu a mai rulat la timp' : cut(j.error) || 'a dat eroare' }));
}

// state = { [id]: { name, bad, good, told } }; seen = problemele de acum; read(id) = sursa ei a putut fi citită?
export function step(state, seen, read = () => true) {
  const next = {}, fell = [], rose = [], now = new Map(seen.map(p => [p.id, p]));
  for (const id of new Set([...Object.keys(state), ...now.keys()])) {
    const p = now.get(id), s = state[id] || { bad: 0, good: 0, told: false };
    if (!p && !read(id)) { next[id] = s; continue; }
    const n = p ? { name: p.name, bad: s.bad + 1, good: 0, told: s.told } : { ...s, bad: 0, good: s.good + 1 };
    if (p && !n.told && n.bad >= (p.now ? 1 : NEED)) { n.told = true; fell.push(p); }
    if (!p && (!n.told || n.good >= NEED)) { if (n.told) rose.push(n); continue; }   // trecută: nu o mai ținem minte
    next[id] = n;
  }
  const parts = [];
  if (fell.length) parts.push('🔴 AlohaScan\n' + fell.map(p => `• ${p.name}: ${p.text}`).join('\n'));
  if (rose.length) parts.push('🟢 AlohaScan, merge din nou\n' + rose.map(p => '• ' + p.name).join('\n'));
  return { state: next, message: parts.length ? parts.join('\n\n').slice(0, 3900) : null };
}
