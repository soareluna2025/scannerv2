// api/utils/api-usage.js — consumul REAL la API-Football și data expirării planului.
// /status nu consumă din cotă. Citit la 10 minute; maximul zilei (UTC, ca la API) rămâne în api_usage_daily.
import { query } from '../db.js';

const EVERY = 10 * 60_000, LIMIT = 300_000;
let state = { ok: false, plan: null, plan_end: null, requests_today: null, limit_day: LIMIT, at: null, error: 'încă necitit' };
let running = null;

export function getApiUsage() {
  const used = state.requests_today, left = state.plan_end ? Date.parse(state.plan_end) - Date.now() : null;
  return { ...state, remaining: used == null ? null : Math.max(0, state.limit_day - used),
    pct_used: used == null ? null : Math.round(used / state.limit_day * 1000) / 10,
    days_left: left == null ? null : Math.floor(left / 86_400_000),
    // după expirare contul trece singur pe Free, cu altă dată de sfârșit: și ăla înseamnă „abonament expirat”
    expired: (left != null && left <= 0) || /^free$/i.test(state.plan || '') || state.limit_day <= 100 };
}

export function refreshApiUsage(maxAge = 0) {
  if (state.at && Date.now() - state.at < maxAge) return Promise.resolve(getApiUsage());
  return (running ||= read().finally(() => { running = null; }));
}

async function read() {
  try {
    const key = process.env.API_FOOTBALL_KEY || process.env.FOOTBALL_API_KEY || process.env.APIFOOTBALL_KEY || '';
    const r = await fetch('https://v3.football.api-sports.io/status', { headers: { 'x-apisports-key': key }, signal: AbortSignal.timeout(15_000) });
    const d = await r.json(), x = d.response;
    const err = d.errors && (Array.isArray(d.errors) ? d.errors.length : Object.keys(d.errors).length) ? JSON.stringify(d.errors) : null;
    if (err || !x?.requests) throw new Error(err || 'răspuns gol');
    state = { ok: true, plan: x.subscription?.plan || null, plan_end: x.subscription?.end || null, active: x.subscription?.active !== false,
      requests_today: Number(x.requests.current) || 0, limit_day: Number(x.requests.limit_day) || LIMIT, at: Date.now(), error: null };
    await query(`INSERT INTO api_usage_daily (day, used, limit_day) VALUES ((NOW() AT TIME ZONE 'UTC')::date, $1, $2)
                 ON CONFLICT (day) DO UPDATE SET used=GREATEST(api_usage_daily.used, EXCLUDED.used), limit_day=EXCLUDED.limit_day, updated_at=NOW()`,
      [state.requests_today, state.limit_day]).catch(e => console.error('[api-usage]', e.message));
    if (state.plan_end) await query(`INSERT INTO app_settings (key, value) VALUES ('api_plan_end', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [state.plan_end]).catch(() => {});
  } catch (e) {
    state = { ...state, ok: false, at: Date.now(), error: String(e.message).slice(0, 200) };   // păstrăm ultimele valori bune
  }
  return getApiUsage();
}

export async function startApiUsage() {
  try {
    await query(`CREATE TABLE IF NOT EXISTS api_usage_daily (day DATE PRIMARY KEY, used INTEGER NOT NULL, limit_day INTEGER, updated_at TIMESTAMPTZ DEFAULT NOW())`);
    state.plan_end = (await query("SELECT value FROM app_settings WHERE key='api_plan_end'")).rows[0]?.value || null;
    state.limit_day = Number((await query('SELECT limit_day FROM api_usage_daily WHERE limit_day IS NOT NULL ORDER BY day DESC LIMIT 1')).rows[0]?.limit_day) || LIMIT;   // /status poate refuza la pornire
  } catch (e) { console.error('[api-usage]', e.message); }
  refreshApiUsage();
  setInterval(() => refreshApiUsage(), EVERY);
}
