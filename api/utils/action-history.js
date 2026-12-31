// Acțiunea din ultimele 10 minute JUCATE (Vlad, 31.12.2026): punctele de acum minus punctele de acum 10 minute jucate.
// Pauza nu se numără, prelungirile primei reprize da: la 45+3 s-au jucat 48 de minute, iar la minutul 50 s-au jucat 53.
// Istoricul stă în memorie și într-un tabel mic, ca o repornire să nu îl piardă; tabelul arată și de ce s-a ales un meci.
export const WINDOW = 10;          // minute jucate
const GAP = 2;                     // citirea de acum 10 minute poate lipsi cel mult atât; mai mult = „se adună date”, nu o cifră ghicită
const KEEP_DAYS = 7;
const FLUSH_MS = 10_000, CLEAN_MS = 6 * 3_600_000, FORGET_MS = 4 * 3_600_000;

export const HISTORY_SQL = `CREATE TABLE IF NOT EXISTS action_history (
  fixture_id  BIGINT NOT NULL,
  part        INTEGER NOT NULL,          -- crește când se schimbă sursa: istoricul o ia de la capăt
  played      INTEGER NOT NULL,          -- minute jucate, cu prelungirile primei reprize
  first_half  BOOLEAN NOT NULL,
  points      INTEGER NOT NULL,          -- punctele strânse până atunci
  source      TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (fixture_id, part, played))`;

// rows = [[minut jucat, puncte], ...] crescător, din aceeași sursă. null = „se adună date”.
export function lastPoints(rows, window = WINDOW) {
  if (!rows.length) return null;
  const [end, now] = rows.at(-1), from = end - window;
  let i = rows.length - 1;
  while (i >= 0 && rows[i][0] > from) i--;
  if (i < 0) return null;
  // Gaură mare chiar la capătul ferestrei: cifra se știe doar dacă a rămas aceeași și după gaură.
  if (from - rows[i][0] > GAP && rows[i + 1][1] !== rows[i][1]) return null;
  // O cifră corectată în jos coboară și ce era înaintea ei: nici acțiune negativă, nici șut nou pierdut.
  return now - Math.min(...rows.slice(i).map(r => r[1]));
}

export function createHistory({ query, now = Date.now, log = () => {} }) {
  const matches = new Map();   // id -> { end1, part, source, rows, at, played, seen }
  let state = 'nou', dirty = new Map(), flushedAt = 0, cleanedAt = 0;

  async function load() {
    state = 'citesc';
    try {
      await query(HISTORY_SQL);
      const rows = (await query(`SELECT fixture_id, part, played, first_half, points, source FROM action_history
        WHERE recorded_at > $1::timestamptz ORDER BY fixture_id, part, played`, [new Date(now() - FORGET_MS).toISOString()])).rows;
      for (const r of rows) {
        const id = Number(r.fixture_id), m = matches.get(id) || { end1: null, rows: [], seen: now() };
        if (m.part !== r.part) Object.assign(m, { part: r.part, source: r.source, rows: [] });
        m.rows.push([r.played, r.points]);
        if (r.first_half) m.end1 = Math.max(m.end1 ?? 0, r.played);
        matches.set(id, m);
      }
      state = 'gata';
    } catch (e) { state = 'nou'; flushedAt = now(); log(`istoric acțiune: ${e.message}`); }
  }

  // Minutele jucate până acum. În prima repriză se ține minte cel mai mare minut: el e finalul ei.
  function playedNow(m, st) {
    const minute = st.elapsed + (st.extra || 0);
    if (st.short === '1H') { m.end1 = Math.max(m.end1 ?? 0, minute); return minute; }
    const end1 = Math.max(m.end1 ?? 0, 45);   // prima repriză nevăzută până la capăt = 45
    return st.short === 'HT' ? end1 : end1 + Math.max(0, minute - 45);
  }

  // La fiecare trecere a scannerului, pentru fiecare meci live. read = citirea din action-score.js, cu ora ei reală (at).
  function note(id, st, read, source) {
    const t = now();
    if (state === 'nou' && t - flushedAt >= FLUSH_MS) load();
    if (state !== 'gata' || !['1H', 'HT', '2H'].includes(st?.short) || !Number.isInteger(st.elapsed)) return null;
    const m = matches.get(id) || { end1: null, part: 0, source: null, rows: [] };
    matches.set(id, m);
    m.seen = t;
    m.played = playedNow(m, st);
    if (!read || (read.at === m.at && source === m.source)) return recent(id);
    // O citire mai veche ține de minutul la care a fost făcută, nu de cel de acum.
    const late = st.short === 'HT' ? 0 : Math.max(0, Math.floor((t - read.at) / 60_000));
    let played = Math.max(st.short === '2H' ? Math.max(m.end1 ?? 0, 45) : 0, m.played - late);
    if (source !== m.source) Object.assign(m, { source, part: (m.part || 0) + 1, rows: [] });
    const last = m.rows.at(-1);
    if (last && played < last[0]) played = last[0];
    m.at = read.at;
    if (last && played === last[0]) { if (last[1] === read.points) return recent(id); last[1] = read.points; }
    else m.rows.push([played, read.points]);
    dirty.set(`${id}|${m.part}|${played}`, [id, m.part, played, st.short === '1H', read.points, source, new Date(t).toISOString()]);
    return recent(id);
  }

  // { last10, played }: last10 null = „se adună date”.
  function recent(id) {
    const m = matches.get(id);
    return m && m.played !== undefined ? { last10: lastPoints(m.rows), played: m.played } : null;
  }

  async function flush() {
    const t = now();
    if (state !== 'gata' || t - flushedAt < FLUSH_MS) return;
    flushedAt = t;
    for (const [id, m] of matches) if (t - m.seen > FORGET_MS) matches.delete(id);
    const rows = [...dirty.values()], sent = dirty;
    dirty = new Map();
    try {
      if (rows.length) {
        const cols = [0, 1, 2, 3, 4, 5, 6].map(i => rows.map(r => r[i]));
        await query(`INSERT INTO action_history (fixture_id, part, played, first_half, points, source, recorded_at)
          SELECT * FROM unnest($1::bigint[], $2::int[], $3::int[], $4::boolean[], $5::int[], $6::text[], $7::timestamptz[])
          ON CONFLICT (fixture_id, part, played) DO UPDATE SET points=EXCLUDED.points, recorded_at=EXCLUDED.recorded_at`, cols);
      }
      if (t - cleanedAt >= CLEAN_MS) {
        await query(`DELETE FROM action_history WHERE recorded_at < now() - interval '${KEEP_DAYS} days'`);
        cleanedAt = t;
      }
    } catch (e) {
      for (const [k, v] of sent) if (!dirty.has(k)) dirty.set(k, v);   // baza nu răspunde: se scriu data viitoare
      log(`istoric acțiune: ${e.message}`);
    }
  }

  return { note, recent, flush, load };
}
