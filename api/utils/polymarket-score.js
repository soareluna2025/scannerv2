// api/utils/polymarket-score.js — scorul și finalul de la Polymarket, cât merge GOAL API (Vlad, 28.12.2026). Gratuit, fără cheie.
// Canalul anunță doar schimbările și tace firesc și 30 s (măsurat 31.12.2026): dacă legătura mai trăiește, o întrebăm noi, la 5 s.
// Fiecare meci în joc se mai citește și direct, o dată pe minut (prinde ce s-a pierdut).
// Se citesc DOAR scorul și starea; prețurile nu trec pe aici (zidul anti-cote).
import { sim } from './team-match.js';

const SOCKET = 'wss://sports-api.polymarket.com/ws', EVENT = 'https://gamma-api.polymarket.com/events/slug/';
const EVERY = 60_000, ASK = 5_000, ANSWER = 7_000, LONGEST = 140 * 60_000;

// „2-1” în ordinea noastră gazde/oaspeți; null = fără scor.
export function parseScore(text, swap) {
  const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(String(text ?? ''));
  return m && { home: Number(m[swap ? 2 : 1]), away: Number(m[swap ? 1 : 2]) };
}
// Titlul lor pune uneori echipele invers față de noi.
export function isSwapped(title, home, away) {
  const m = /^(.+?) vs\.? (.+)$/.exec(title || '');
  return !!m && sim(m[1], away) + sim(m[2], home) > sim(m[1], home) + sim(m[2], away) + 0.2;
}
// Finalul unui meci deja jucat, din evenimentul lor; null = neterminat sau nesigur (prelungirile ar strica istoricul pe 90 de minute).
export function readFinal(e, swap, kickoff) {
  const s = parseScore(e?.score, swap), end = Date.parse(e?.finishedTimestamp);
  if (!s || e.ended !== true || !/^V?FT$/.test(String(e.period || ''))) return null;
  return end - kickoff >= 85 * 60_000 && end - kickoff <= LONGEST ? s : null;
}
// Două surse, un scor: contează ultima schimbare (așa trece și golul anulat de VAR). O creștere întârziată nu dă scorul înapoi.
export function combine(a, b) {
  if (!b?.score) return a.score;
  const sum = x => x.score.home + x.score.away;
  if (sum(a) === sum(b)) return a.score;
  const [last, other] = (a.at || 0) >= (b.at || 0) ? [a, b] : [b, a];
  const high = sum(a) > sum(b) ? a : b;
  return !last.at || (last.rise && sum(last) < sum(other)) ? high.score : last.score;
}

export function createPolyScores({ Socket, fetchFn = fetch, now = Date.now, log = () => {} }) {
  let ws = null, up = false, nextAt = 0, tries = 0, heard = 0, asked = 0, busy = false;
  const watch = new Map(), seen = new Map();   // slug -> { swap } ; slug -> { score, ended, at, rise, readAt }

  function note(slug, d) {
    const w = watch.get(slug); if (!w) return;
    const score = parseScore(d.score, w.swap), old = seen.get(slug) || { score: null, ended: false, at: 0, rise: true };
    const next = { ...old, readAt: now() };
    if (d.ended === true) next.ended = true; else if (d.live === true) next.ended = false;
    if (score) {
      const diff = old.score ? score.home + score.away - old.score.home - old.score.away : 0;
      if (diff) { next.at = now(); next.rise = diff > 0; }
      next.score = score;
    }
    seen.set(slug, next);
  }
  function open() {
    const s = ws = new Socket(SOCKET); up = false; heard = asked = now(); nextAt = now() + Math.min(3_000 * 2 ** tries++, 120_000);
    const alive = () => { if (ws === s) { up = true; heard = now(); tries = 0; } };
    s.on('open', () => { if (ws === s) { up = true; heard = now(); } });
    s.on('pong', alive);
    s.on('message', raw => {
      if (ws !== s) return;
      const t = String(raw); alive();
      if (t === 'ping') { try { s.send('pong'); } catch { /* închiderea tratează */ } return; }
      let m; try { m = JSON.parse(t); } catch { return; }
      if (m?.slug) note(m.slug, m);
    });
    s.on('error', () => {});
    s.on('close', () => { if (ws === s) ws = null; });
  }
  function shut() { const s = ws; ws = null; if (s) { try { s.close(); } catch { /* deja închis */ } } }
  // Întrebarea fără răspuns de 7 s sau conectarea neterminată = legătură pierdută. Liniștea singură nu e.
  function check() {
    const t = now();
    if (!up || heard < asked) { if (t - asked > ANSWER) { log('Polymarket scor: legătura nu mai răspunde, o redeschid'); shut(); } return; }
    if (t - asked >= ASK) { asked = t; try { ws.ping(); } catch { shut(); } }
  }
  async function event(slug) {
    const r = await fetchFn(EVENT + encodeURIComponent(slug), { signal: AbortSignal.timeout(8_000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  return {
    // list = [{ slug, swap }], meciurile care se joacă acum
    async work(list) {
      const keep = new Set(list.map(x => x.slug));
      for (const x of list) if (!watch.has(x.slug)) watch.set(x.slug, { swap: x.swap, askAt: 0 });
      for (const k of watch.keys()) if (!keep.has(k)) { watch.delete(k); seen.delete(k); }
      if (!watch.size) { if (ws) shut(); return; }
      if (ws) check();
      if (!ws && now() >= nextAt) open();
      if (busy) return;
      busy = true;
      try {
        const due = [...watch].filter(([k, w]) => now() >= w.askAt && !seen.get(k)?.ended).slice(0, 5);
        await Promise.all(due.map(async ([k, w]) => { w.askAt = now() + EVERY; const asked = now(); try {
          const e = await event(k);
          if (!((seen.get(k)?.at || 0) > asked)) note(k, e);          // canalul a spus ceva între timp: rămâne ce a spus el
        } catch { /* data viitoare */ } }));
      } finally { busy = false; }
    },
    get: slug => seen.get(slug) || null,
    final: async (slug, swap, kickoff) => readFinal(await event(slug), swap, kickoff),
    status: () => ({ channel: !!ws && up && now() - heard < 20_000, scores: [...seen.values()].filter(x => x.score && !x.ended).length }),
    stop() { shut(); watch.clear(); seen.clear(); nextAt = 0; tries = 0; },
  };
}
