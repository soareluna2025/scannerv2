// api/utils/warn.js — log minim pentru erori care erau înghițite tăcut (catch gol).
// NU schimbă comportamentul: apelantul continuă exact ca înainte. Throttle per tag
// (max 1 linie/60s + numărul celor suprimate), ca să nu umple logul dacă pică în buclă.
const _last = new Map();   // tag -> { ts, suppressed }
const WINDOW_MS = 60_000;

export function warnOnce(tag, err, ctx) {
  try {
    const now = Date.now();
    const st = _last.get(tag) || { ts: 0, suppressed: 0 };
    if (now - st.ts < WINDOW_MS) { st.suppressed++; _last.set(tag, st); return; }
    const sup = st.suppressed ? ` (+${st.suppressed} similare suprimate)` : '';
    _last.set(tag, { ts: now, suppressed: 0 });
    console.error(`[WRITE-FAIL] ${tag}${ctx ? ' ' + ctx : ''}: ${err && err.message ? err.message : err}${sup}`);
  } catch (_) { /* logarea nu are voie să strice nimic */ }
}

// Pentru lanțuri .catch(): query(...).catch(warnCatch('modul:operatie'))
export function warnCatch(tag, ctx) {
  return (err) => warnOnce(tag, err, ctx);
}
