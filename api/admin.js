// api/admin.js — Admin API Router
// Toate endpoint-urile sunt protejate cu X-Api-Key header

import express      from 'express';
import http         from 'node:http';
import { query }    from './db.js';
import { execFile } from 'node:child_process';
import { open, readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getMoviodds, setMoviodds, goalStatus, goalReset } from './cron/scanner.js';
import { botLink } from './utils/bot-link.js';
import { apiOff, apiOffNow, goalOnNow, setApiOn, setGoalOn } from './utils/api-switch.js';
import { fetchApiFootball } from './utils/fetch-api.js';
import { checkTableFreshness } from './utils/table-freshness.js';
import { clientIp, blocked, fail, success } from './utils/scan-auth.js';
import { getApiUsage, refreshApiUsage } from './utils/api-usage.js';
import { judge } from './utils/api-watch.js';
import { JOBS } from './utils/job-catalog.js';
import { interruptedRuns, clearRun, MAX_TRIES, MAX_AGE_MS } from './utils/run-journal.js';
import { logCronRun } from './utils/cron-log.js';
import { EXPECTED } from './utils/alerts.js';

// Apel HTTP local cu timeout EFECTIV pe inactivitate (node:http), NU fetch global
// (undici) — care are headersTimeout implicit de 300s și ar aborta pașii lungi
// (train-model/train-live) la ~5 min, ignorând timeoutMs. Întoarce {status, error} (vezi judge()).
function _stabilizeHttp(urlStr, method, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = http.request(
      { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', c => { if (raw.length < 300_000) raw += c; });
        res.on('end', () => {   // verdictul dispecerului (server.js) sau, unde lipsește, cel din răspuns
          let r;
          try { r = JSON.parse(decodeURIComponent(res.headers['x-job'])); } catch { let b = null; try { b = JSON.parse(raw); } catch {} r = judge(res.statusCode, b); }
          resolve(r);
        });
        res.on('error', reject);
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`Timeout după ${Math.round(timeoutMs / 60000)} min`)));
    req.on('error', reject);
    req.end();
  });
}

const router = express.Router();

// ── In-memory rate limiter + IP blocker ─────────────────────────────────────
const rateMap    = new Map(); // IP → { count, resetAt }
const accessLog  = [];        // circular buffer, max 200 entries

function checkRateLimit(ip) {
  const now = Date.now();
  const e   = rateMap.get(ip);
  if (!e || now > e.resetAt) {
    rateMap.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (e.count >= 120) return false;
  e.count++;
  return true;
}

function logAccess(ip, method, path, status) {
  accessLog.push({ ts: new Date().toISOString(), ip, method, path, status });
  if (accessLog.length > 200) accessLog.shift();
}

// ── Auth + rate-limit middleware ─────────────────────────────────────────────
router.use((req, res, next) => {
  const ip = clientIp(req);

  if (blocked(ip)) {
    logAccess(ip, req.method, req.path, 403);
    return res.status(403).json({ error: 'Prea multe chei greșite. Încearcă peste o oră.' });
  }

  if (!checkRateLimit(ip)) {
    logAccess(ip, req.method, req.path, 429);
    return res.status(429).json({ error: 'Prea multe cereri într-un minut — așteaptă puțin' });
  }

  const key    = (req.headers['x-api-key'] || '').trim();
  const envKey = (process.env.ADMIN_API_KEY || '').trim();
  if (!key || !envKey || key !== envKey) {
    const left = fail(ip);
    logAccess(ip, req.method, req.path, 401);
    return res.status(401).json({
      error: 'Unauthorized',
      attempts_left: left,
    });
  }

  success(ip);
  logAccess(ip, req.method, req.path, 200);
  next();
});

// ── GET /api/admin/status ────────────────────────────────────────────────────
router.get('/status', async (req, res) => {
  try {
    await query('SELECT 1');
    const dbOk = true;
    res.json({
      ok:         true,
      node:       process.version,
      uptime_s:   Math.round(process.uptime()),
      uptime_h:   (process.uptime() / 3600).toFixed(1),
      memory_mb:  Math.round(process.memoryUsage().heapUsed / 1_048_576),
      db:         dbOk ? 'OK' : 'ERROR',
      env_keys:   ['API_FOOTBALL_KEY','POSTGRES_URL','ANTHROPIC_API_KEY','ADMIN_API_KEY']
                    .map(k => ({ key: k, set: !!process.env[k] })),
      ts:         new Date().toISOString(),
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/db-stats — mărimea bazei și a tabelelor ────────────────────
// Rândurile sunt estimarea PostgreSQL (actualizată zilnic de „Optimizare”), nu COUNT(*): instant, fără încărcarea serverului.
router.get('/db-stats', async (req, res) => {
  try {
    const [size, tables] = await Promise.all([
      query('SELECT pg_database_size(current_database())::bigint AS b'),
      query(`SELECT relname AS name, GREATEST(n_live_tup, 0)::bigint AS rows, pg_total_relation_size(relid)::bigint AS bytes
               FROM pg_stat_user_tables ORDER BY 3 DESC`),
    ]);
    res.json({ ok: true, size_bytes: Number(size.rows[0].b), tables: tables.rows.map(r => ({ name: r.name, rows: Number(r.rows), bytes: Number(r.bytes) })) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/api-usage — citit o dată la 10 minute de api/utils/api-usage.js ──
router.get('/api-usage', async (req, res) => {
  res.json({ ...(await refreshApiUsage(10 * 60_000)) });
});

// ── GET /api/admin/home — tot ce arată „Acasă”, dintr-o singură cerere ușoară ──
const COMMIT = new Promise(ok => execFile('git', ['rev-parse', '--short', 'HEAD'], { cwd: fileURLToPath(new URL('..', import.meta.url)) }, (e, out) => ok(e ? null : out.trim())));

router.get('/home', async (req, res) => {
  const errors = [];
  const q = (sql, p) => query(sql, p).then(r => r.rows).catch(e => { errors.push(e.message); return null; });
  const [db, set, tr, err, api, picks, commit, moviodds] = await Promise.all([
    q('SELECT 1 AS ok'),
    q('SELECT auto, min_lambda, no_cups, no_risk FROM transmit_settings WHERE id=1'),
    q(`SELECT COUNT(*) FILTER (WHERE (kickoff AT TIME ZONE 'Europe/Berlin')::date = (NOW() AT TIME ZONE 'Europe/Berlin')::date)::int AS today,
              COUNT(*) FILTER (WHERE last_error IS NOT NULL)::int AS failing, MAX(last_error) AS last_error, MAX(sent_at) AS last_sent
         FROM transmit_matches WHERE state='active' AND kickoff > NOW() - INTERVAL '2 days'`),
    // aceeași listă ca în Unelte > Joburi, ca numerele să fie la fel
    cronHealth().then(l => { const n = (...s) => l.filter(j => s.includes(j.state)).length; return { total: l.length, errors: n('error'), warns: n('late', 'never', 'warn'), paused: n('paused') }; }).catch(e => { errors.push(e.message); return null; }),
    refreshApiUsage(10 * 60_000),
    readFile(new URL('../public/daily_picks.json', import.meta.url), 'utf8').then(JSON.parse).catch(() => null),
    COMMIT,
    getMoviodds().catch(e => { errors.push(e.message); return null; }),
    apiOff(),
  ]);
  const live = global.lastLiveData, day = d => new Date(d).toLocaleDateString('sv', { timeZone: 'Europe/Berlin' });
  res.json({
    ok: true, ts: Date.now(), errors,
    server: { uptime_s: Math.round(process.uptime()), commit, db: !!db },
    api_on: !apiOffNow(), goal: { on: goalOnNow(), ...goalStatus() },
    scanner: { live: live?.matches?.length ?? null, age_s: live?.ts ? Math.round((Date.now() - live.ts) / 1000) : null },
    bot: { configured: !!(process.env.TRANSMIT_BASE_URL && process.env.TRANSMIT_TOKEN), known: !!(set && tr), auto: set?.[0]?.auto === true,
      min: Number(set?.[0]?.min_lambda ?? 2.9), no_cups: set?.[0]?.no_cups === true, no_risk: set?.[0]?.no_risk === true, ...(tr?.[0] || {}), link: botLink(global.botLink?.()) },
    problems: err, api, moviodds,
    today: { picks: picks ? picks.picks.filter(p => p.lambda_total >= 2.75 && p.kickoff && day(p.kickoff) === day(Date.now())).length : null, bot: tr?.[0]?.today ?? null },
    stabilize: _stabilize.running ? { step: _stabilize.currentStep, total: _stabilize.total } : null,
  });
});

// ── GET /api/admin/table-freshness — proaspătimea tabelelor (READ-ONLY) ───────
// Pentru fiecare tabel important: vârsta ultimei scrieri, rânduri noi în 24h, status
// OK/STALE/EMPTY/ERR. Rulat la cerere (buton în admin), NU la auto-refresh (scanează tabele mari).
router.get('/table-freshness', async (req, res) => {
  try {
    res.json({ ok: true, ...(await checkTableFreshness()) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/team-search?q=<nume> ──────────────────────────────────────
// Căutare echipă după nume (API-Football /teams?search=) — pt cardul EXTRAGERE ECHIPĂ.
router.get('/team-search', async (req, res) => {
  const q = (req.query?.q || '').trim();
  if (q.length < 2) return res.status(200).json({ ok: true, results: [] });
  try {
    const r = await fetchApiFootball(`/teams?search=${encodeURIComponent(q)}`);
    const d = await r.json();
    const results = (d.response || []).slice(0, 10).map(x => ({
      id:      x.team?.id,
      name:    x.team?.name,
      country: x.team?.country || null,
      logo:    x.team?.logo || null,
    })).filter(t => t.id);
    res.json({ ok: true, results });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/team-season?team_id=<id> ──────────────────────────────────
// Detectează sezonul-ancoră al echipei din API (NU ghicit cu logica europeană):
//   1) max(year) dintre sezoanele cu current===true; 2) altfel max(year); 3) null.
router.get('/team-season', async (req, res) => {
  const teamId = Number(req.query?.team_id);
  if (!teamId) return res.status(400).json({ ok: false, error: 'team_id required' });
  try {
    const r = await fetchApiFootball(`/leagues?team=${teamId}`);
    const d = await r.json();
    let curMax = null, anyMax = null;
    for (const lg of (d.response || [])) {
      for (const s of (lg.seasons || [])) {
        const y = Number(s.year);
        if (!Number.isFinite(y)) continue;
        if (anyMax == null || y > anyMax) anyMax = y;
        if (s.current === true && (curMax == null || y > curMax)) curMax = y;
      }
    }
    res.json({ ok: true, season: curMax != null ? curMax : (anyMax != null ? anyMax : null) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message, season: null });
  }
});

// ── GET /api/admin/errors — doar probleme reale, grupate pe job și mesaj ───────
// 'error' = jobul nu și-a făcut treaba; 'warn' = a mers, dar o parte din cereri au eșuat. Mesajele rulărilor reușite nu intră.
router.get('/errors', async (req, res) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query?.days || '7', 10) || 7, 1), 365);
    const { rows } = await query(`
      SELECT regexp_replace(job_name, '^cron-', '') AS job, status, COALESCE(error_msg, 'fără mesaj') AS msg,
             COUNT(*)::int AS n, MAX(ran_at) AS last
        FROM cron_logs
       WHERE status IN ('error', 'warn') AND ran_at > NOW() - make_interval(days => $1)
       GROUP BY 1, 2, 3 ORDER BY last DESC LIMIT 60`, [days]);
    const name = Object.fromEntries(JOBS.map(j => [j.id, j.name]));
    res.json({ ok: true, days, errors: rows.map(r => ({ ...r, name: name[r.job] || r.job, status: r.status === 'error' && EXPECTED.test(r.msg) ? 'paused' : r.status })) });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── DELETE /api/admin/clear-errors?days=N | ?all=1 ───────────────────────────
// Șterge doar rândurile cu probleme. Ultima rulare a fiecărui job rămâne mereu: altfel jobul ar apărea „niciodată”.
router.delete('/clear-errors', async (req, res) => {
  try {
    const all = req.query?.all === '1', days = parseInt(req.query?.days || '0', 10);
    if (!all && !(days > 0)) return res.status(400).json({ ok: false, error: 'days sau all lipsește' });
    const r = await query(`
      DELETE FROM cron_logs WHERE status IN ('error', 'warn') AND ran_at <= NOW() - make_interval(days => $1)
         AND id NOT IN (SELECT DISTINCT ON (job_name) id FROM cron_logs ORDER BY job_name, ran_at DESC, id DESC)`, [all ? 0 : days]);
    res.json({ ok: true, deleted: r.rowCount || 0 });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── POST /api/admin/trigger-cron {job} — butonul ▶ ───────────────────────────
// Răspunde cu ce s-a întâmplat de fapt: terminat, eșuat sau încă în lucru (după 4 s). Starea finală rămâne în _runs și în cron_logs.
const _runs = new Map();   // job → { startedAt, finishedAt, status, error }

function startJob(job, tries = 1) {
  const run = { startedAt: Date.now(), finishedAt: null, status: 'running', error: null };
  _runs.set(job.id, run);
  const done = _stabilizeHttp(`http://localhost:${process.env.PORT || 3000}${job.run}`, 'POST',
    { 'x-cron-secret': process.env.CRON_SECRET || '', 'x-job-try': String(tries) }, 30 * 60_000)
    .catch(e => ({ status: 'error', error: e.message }))
    .then(r => Object.assign(run, { finishedAt: Date.now(), status: r.status, error: r.error }));
  return { run, done };
}

router.post('/trigger-cron', async (req, res) => {
  const job = JOBS.find(j => j.id === req.body?.job);
  if (!job?.run) return res.status(400).json({ ok: false, error: 'Acest job pornește doar singur, după program' });
  if (_stabilize.running) return res.status(409).json({ ok: false, error: 'Stabilizarea e în curs — așteaptă să termine' });
  if (_runs.get(job.id) && !_runs.get(job.id).finishedAt) return res.status(409).json({ ok: false, error: 'Rulează deja' });
  const { run, done } = startJob(job);
  await Promise.race([done, new Promise(r => setTimeout(r, 4000))]);
  res.json({ ok: run.status !== 'error', job: job.id, name: job.name, ...run });
});

// ── Proxy admin → cron pentru butoanele protejate cu X-Api-Key ───────────────
// „Backfill Jucători" și „Extragere Echipă" trăiesc în panoul admin (auth X-Api-Key),
// dar loaderul /api/cron/* (server.js) cere `x-cron-secret`. Apelul direct din UI ar
// da 401 când CRON_SECRET e setat pe VPS. Aceste 2 proxy-uri forwardează către cron-ul
// real pe localhost adăugând x-cron-secret din process.env (NU expus în frontend),
// PĂSTREAZĂ metoda + query-string-ul (action=start/stop/reset/status, team_id, season)
// și întorc statusul + răspunsul real al rutei cron către UI. Același pattern ca
// trigger-cron (apel local + x-cron-secret), dar AȘTEAPTĂ răspunsul
// (cron-urile răspund imediat — munca grea rulează în fundal).
async function _proxyCron(req, res, cronJob) {
  const port = process.env.PORT || 3000;
  const qs   = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
  const url  = `http://localhost:${port}/api/cron/${cronJob}${qs}`;
  try {
    const r    = await fetch(url, {
      method: req.method,
      headers: { 'x-cron-secret': process.env.CRON_SECRET || '' },
    });
    const data = await r.json().catch(() => ({ ok: false, error: 'răspuns invalid de la cron' }));
    res.status(r.status).json(data);
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
}

// GET (status) + POST (start/stop/reset) — router.all acoperă ambele metode.
router.all('/backfill-players', (req, res) => _proxyCron(req, res, 'backfill-players'));
router.all('/extract-team',     (req, res) => _proxyCron(req, res, 'extract-team'));

// ── POST /api/admin/stabilize — rulează cele STABILIZE_STEPS.length cron-uri SECVENȚIAL ──
// Ordine: brut → agregat → predicții → calibrare. Fiecare AȘTEAPTĂ finalizarea
// celui anterior. Un pas eșuat NU oprește lanțul (continuă). Progres în memorie.
const STABILIZE_STEPS = [
  { name: 'collect-finished',   path: '/api/cron/collect-finished' },
  { name: 'collect-squads',     path: '/api/cron/collect-squads' },
  { name: 'collect-coaches',    path: '/api/cron/collect-coaches' },
  { name: 'collect-venues',     path: '/api/cron/collect-venues' },
  { name: 'collect-daily',      path: '/api/cron/collect-daily' },
  { name: 'league-stats',       path: '/api/cron/league-stats' },
  { name: 'referee-stats',      path: '/api/cron/referee-stats' },
  { name: 'referee-extended',   path: '/api/cron/referee-extended' },
  { name: 'coach-stats',        path: '/api/cron/coach-stats' },
  { name: 'update-results',     path: '/api/update-results' },
  // Feature store + antrenare ML (timeout 20 min — train_*.py durează).
  { name: 'build-ml-features',          path: '/api/cron/build-ml-features', timeoutMs: 20 * 60 * 1000 },
  { name: 'train-model (ML pre-meci)',  path: '/api/cron/train-model',       timeoutMs: 20 * 60 * 1000 },
  { name: 'train-live (ML live)',       path: '/api/cron/train-live',        timeoutMs: 20 * 60 * 1000 },
  { name: 'learning-analysis',  path: '/api/cron/learning-analysis' },
  { name: 'recalibrate-tables', path: '/api/cron/recalibrate-tables' },
  { name: 'calibrate-live',     path: '/api/cron/calibrate-live' },
  // Pasul 14 — auto-predict: după ce datele sunt proaspete, generează predicții.
  // Apelat via GET (cron-ul e GET /api/cron/auto-predict). Timeout 15 min (poate dura
  // mai mult — predicții pt toate meciurile NS).
  { name: 'auto-predict',       path: '/api/cron/auto-predict', method: 'GET' },
];

// STABILIZARE RAPIDĂ — 8 pași esențiali (~30 min): brut → rezultate → agregat →
// features → calibrare statistică → predicții. FĂRĂ antrenare ML / colectări lente.
const _RAPID_NAMES = new Set([
  'collect-finished', 'collect-daily', 'update-results', 'league-stats',
  'referee-stats', 'build-ml-features', 'learning-analysis', 'auto-predict',
]);
const RAPID_STEPS = STABILIZE_STEPS.filter(s => _RAPID_NAMES.has(s.name));

// Stare partajată (un singur run global) — citită de /stabilize-status.
let _stabilize = { running: false, currentStep: 0, total: STABILIZE_STEPS.length,
  currentName: null, startedAt: null, finishedAt: null, steps: [] };
// Progresul se ține și în app_settings: după o repornire (deploy) panoul spune „întreruptă la pasul X”, nu „niciodată”.
const saveStabilize = () => (_stabilize.savedAt = Date.now(), query(`INSERT INTO app_settings (key, value) VALUES ('stabilize_state', $1)
  ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()`, [JSON.stringify(_stabilize)]).catch(e => console.error('[stabilize] stare:', e.message)));

// from = starea salvată a unei stabilizări întrerupte: pașii terminați rămân, pasul tăiat se face din nou.
async function runStabilize(steps, mode, from = null) {
  const STEPS = steps && steps.length ? steps : STABILIZE_STEPS;
  const port = process.env.PORT || 3000;
  globalThis._stabilizeActive = true; // flag citit de backfill → reduce concurența DB
  _stabilize = { running: true, mode, stop: false, currentStep: 0, total: STEPS.length,
    currentName: null, startedAt: Date.now(), finishedAt: null, tries: 0, resumed: 0, ...from, steps: from?.steps || [] };
  if (from) { _stabilize.currentName = STEPS[from.steps.length]?.name || null; await new Promise(r => setTimeout(r, RESUME_DELAY)); }
  for (let i = _stabilize.steps.length; i < STEPS.length; i++) {
    if (_stabilize.stop) break;
    const step = STEPS[i];
    _stabilize.tries = _stabilize.currentStep === i + 1 ? (_stabilize.tries || 1) + 1 : 1;   // a câta oară începe chiar pasul acesta
    _stabilize.currentStep = i + 1;
    _stabilize.currentName = step.name;
    if (_stabilize.tries > MAX_TRIES) {
      _stabilize.steps.push({ step: i + 1, name: step.name, ok: false, status: 'error', error: `sărit: serverul s-a oprit de ${MAX_TRIES} ori la acest pas`, durMs: 0 });
      continue;
    }
    await saveStabilize();
    const t0 = Date.now();
    let ok = false, errMsg = null, status = 'error';
    try {
      const r = await _stabilizeHttp(
        `http://localhost:${port}${step.path}`,
        step.method || 'POST',                          // default POST; auto-predict = GET
        { 'x-cron-secret': process.env.CRON_SECRET || '', 'x-stabilize': '1' },
        step.timeoutMs || 15 * 60 * 1000                // 15 min/pas; 20 min pt ML (efectiv)
      );
      status = r.status;
      ok = status !== 'error';
      errMsg = r.error;
    } catch (e) {
      errMsg = e.message;
    }
    const durMs = Date.now() - t0;
    _stabilize.steps.push({ step: i + 1, name: step.name, ok, status, error: errMsg, durMs });
    console.log(`[stabilize] Pas ${i + 1}/${STEPS.length}: ${step.name} → ${ok ? 'OK' : 'EROARE ' + errMsg} (${Math.round(durMs / 1000)}s)`);
    // continuă chiar dacă pasul a eșuat
  }
  _stabilize.running = false;
  _stabilize.finishedAt = Date.now();
  _stabilize.currentName = null;
  globalThis._stabilizeActive = false;
  await saveStabilize();
}

// ── La pornirea serverului: ce a tăiat repornirea se reia singur ─────────────
// Întâi joburile (pe rând), apoi stabilizarea de la pasul la care era. Așteaptă puțin, ca aplicația să fie deja
// pornită și verificată de instalare (scripts/auto-deploy.sh). Meciurile și jucătorii se reiau separat, din server.js.
const RESUME_DELAY = Number(process.env.RESUME_DELAY_MS) || 45_000;
export async function resumeAfterRestart() {
  try {
    const jobs = await interruptedRuns();
    const { rows } = await query("SELECT value FROM app_settings WHERE key='stabilize_state'").catch(() => ({ rows: [] }));
    let s = null; try { s = JSON.parse(rows[0].value); } catch {}
    const goOn = s?.running && !s.stop && Array.isArray(s.steps) && Date.now() - (s.savedAt || s.startedAt) < MAX_AGE_MS;
    if (s?.running && s.stop) { _stabilize = { ..._stabilize, ...s, running: false, finishedAt: Date.now() }; await saveStabilize(); }   // oprirea cerută rămâne oprire
    if (goOn && !_stabilize.running) {
      console.log(`[stabilize] continuă după repornire, pasul ${s.steps.length + 1} din ${s.total}`);
      runStabilize(s.mode === 'rapid' ? RAPID_STEPS : STABILIZE_STEPS, s.mode, { ...s, running: true, resumed: (s.resumed || 0) + 1 })
        .catch(e => { console.error('[stabilize] fatal:', e.message); _stabilize.running = false; globalThis._stabilizeActive = false; });
    }
    if (!jobs.length) return;
    await new Promise(r => setTimeout(r, RESUME_DELAY));
    for (const j of jobs) {
      const job = JOBS.find(x => x.id === j.id);
      if (_runs.get(j.id)) continue;   // a pornit deja, de la buton
      if (!job || Date.now() - j.at > MAX_AGE_MS) { await clearRun(j.id); continue; }
      if (j.tries >= MAX_TRIES) {
        await clearRun(j.id);
        logCronRun(j.id, j.at, { status: 'error', error: `serverul s-a oprit de ${MAX_TRIES} ori în timpul acestui job` });
        continue;
      }
      console.log(`[joburi] ${j.id} continuă după repornire (încercarea ${j.tries + 1})`);
      await startJob(job, j.tries + 1).done;
    }
  } catch (e) { console.error('[reluare după repornire]', e.message); }
}

router.post('/stabilize', async (req, res) => {
  if (_stabilize.running) {
    return res.status(409).json({ ok: false, error: 'Stabilizare deja în curs', progress: _stabilize });
  }
  const busy = [..._runs].find(([, r]) => !r.finishedAt);
  if (busy) return res.status(409).json({ ok: false, error: `„${JOBS.find(j => j.id === busy[0])?.name}” e încă în lucru` });
  const mode = (req.query?.mode || req.body?.mode) === 'rapid' ? 'rapid' : 'complet';
  const steps = mode === 'rapid' ? RAPID_STEPS : STABILIZE_STEPS;
  runStabilize(steps, mode).catch(e => { console.error('[stabilize] fatal:', e.message); _stabilize.running = false; globalThis._stabilizeActive = false; });
  res.json({ ok: true, started: true, mode, total: steps.length });
});

// ── POST /api/admin/stabilize-stop — se oprește după pasul curent ─────────────
router.post('/stabilize-stop', (req, res) => {
  if (!_stabilize.running) return res.status(409).json({ ok: false, error: 'Nu rulează nicio stabilizare' });
  _stabilize.stop = true;
  saveStabilize();   // o repornire între timp nu o mai pornește
  res.json({ ok: true });
});

const labelOf = n => JOBS.find(j => j.id === String(n || '').split(' ')[0])?.name || n;
router.get('/stabilize-status', async (req, res) => {
  let s = _stabilize;
  if (!s.startedAt) {   // proces proaspăt pornit: ce rulase înainte?
    const { rows } = await query("SELECT value FROM app_settings WHERE key='stabilize_state'").catch(() => ({ rows: [] }));
    try { s = { ..._stabilize, ...JSON.parse(rows[0].value) }; if (s.running) s = { ...s, running: false, interrupted: true }; } catch {}
  }
  s = { ...s, currentLabel: labelOf(s.currentName), steps: s.steps.map(x => ({ ...x, label: labelOf(x.name) })) };
  res.json({ ...s, totalMs: s.startedAt ? (s.finishedAt || Date.now()) - s.startedAt : 0 });
});

// ── GET /api/admin/cron-health — fiecare job din crontab, cu pragul lui ───────
// Stări: ok | warn | error | paused | late (n-a mai rulat la timp) | never | running.
async function tail(path, n = 1500) {
  const st = await stat(path), f = await open(path);
  try {
    const len = Math.min(n, st.size), b = Buffer.alloc(len);
    await f.read(b, 0, len, st.size - len);
    return { at: st.mtimeMs, text: b.toString('utf8') };
  } finally { await f.close(); }
}
// Ultima eroare din jurnal, doar dacă după ea nu mai e nicio rulare reușită.
export function failedAfter(text, done) {
  const rest = (text || '').slice(Math.max(0, (text || '').lastIndexOf(done)));
  return rest.split('\n').filter(l => /^EROARE/.test(l)).pop()?.slice(0, 200) || null;
}
async function lastRun(j, logs) {
  if (j.log) {
    const r = logs[j.log];
    return r ? { at: new Date(r.ran_at).getTime(), status: r.status, error: ['error', 'warn'].includes(r.status) ? r.error_msg : null, ms: r.duration_ms } : null;
  }
  if (j.sql) {
    const { rows } = await query(j.sql), t = rows[0]?.t ? new Date(rows[0].t).getTime() : null;
    const err = j.errors ? failedAfter((await tail(j.errors).catch(() => null))?.text, j.done) : null;
    return err ? { at: t || Date.now(), status: 'error', error: err } : t ? { at: t, status: 'ok' } : null;
  }
  if (j.json) return { at: Date.parse(JSON.parse(await readFile(j.json, 'utf8')).generated_at), status: 'ok' };
  const { at, text } = await tail(j.file), lines = text.trim().split('\n');
  const bad = lines.slice(-12).filter(l => /Traceback|[\w.]+(Error|Exception)\b|ECONN|EROARE|Killed/.test(l)).pop();
  return { at, status: bad ? 'error' : 'ok', error: bad ? bad.trim().slice(0, 200) : null };
}
export async function cronHealth() {
  const { rows } = await query(`SELECT DISTINCT ON (job_name) job_name, ran_at, status, duration_ms, error_msg
                                  FROM cron_logs WHERE ran_at >= NOW() - INTERVAL '45 days' ORDER BY job_name, ran_at DESC, id DESC`);
  const logs = Object.fromEntries(rows.map(r => [r.job_name, r])), now = Date.now();
  return Promise.all(JOBS.map(async j => {
    const l = await lastRun(j, logs).catch(e => ({ at: null, status: 'never', error: e.code === 'ENOENT' ? 'nu a scris încă nimic' : e.message }));
    const run = _runs.get(j.id), age = l?.at ? (now - l.at) / 3_600_000 : null;
    let state = !l?.at ? 'never' : l.status === 'error' ? 'error' : age > j.max ? 'late' : l.status === 'warn' ? 'warn' : 'ok';
    let error = l?.error || null;
    if (run && !run.finishedAt) state = 'running';
    else if (run?.status === 'error' && run.finishedAt > (l?.at || 0)) { state = 'error'; error = run.error; }
    if (state === 'error' && EXPECTED.test(error || '')) state = 'paused';   // oprit cu bună știință (API-Football din admin sau cât merge GOAL API), nu stricat
    return { id: j.id, name: j.name, when: j.when, can_run: !!j.run, state, error, last: l?.at || null, ms: l?.ms ?? null };
  }));
}
router.get('/cron-health', async (req, res) => {
  try { res.json({ ok: true, jobs: await cronHealth() }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});


// ── GET /api/admin/win-rate-patterns ─────────────────────────────────────────
// Foloseste tabela 'predictions' (alerte NGP/Over15 stocate de scanner.js):
// fiecare rand are score_at_alert + outcome_ngp (WIN/LOSS/PENDING) + league.
// NU foloseste prediction_log (tabela detaliata cu 7 layers + minute) pentru
// ca poate sa nu existe in toate DB-urile (depinde daca create-tables a fost
// rulat complet la deploy).
router.get('/win-rate-patterns', async (req, res) => {
  const days       = Math.min(parseInt(req.query?.days       || '30',  10), 365);
  const minSamples = Math.max(parseInt(req.query?.minSamples || '5',   10), 1);
  const leagueId   = req.query?.league_id ? parseInt(req.query.league_id, 10) : null;

  const lgClause = leagueId ? ' AND league_id = $2' : '';
  const paramsBase = leagueId ? [days, leagueId] : [days];

  try {
    // 1. Overall counters folosind result_over15 (populat zilnic de /api/update-results)
    // WIN = result_over15 TRUE (Over 1.5 hit), LOSS = FALSE, PENDING = NULL (meci necont. inca)
    const ovSQL = `
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE result_over15 = TRUE)::int  AS wins,
        COUNT(*) FILTER (WHERE result_over15 = FALSE)::int AS losses,
        COUNT(*) FILTER (WHERE result_over15 IS NULL)::int AS pending
      FROM predictions
      WHERE created_at > NOW() - (INTERVAL '1 day' * $1)
        ${lgClause}
    `;
    const { rows: ovRows } = await query(ovSQL, paramsBase);
    const ov = ovRows[0] || { total: 0, wins: 0, losses: 0, pending: 0 };
    const ovResolved = Number(ov.wins) + Number(ov.losses);
    const overall = {
      total:    Number(ov.total),
      wins:     Number(ov.wins),
      losses:   Number(ov.losses),
      pending:  Number(ov.pending),
      resolved: ovResolved,
      winRate:  ovResolved > 0 ? +(Number(ov.wins) / ovResolved * 100).toFixed(1) : null,
    };

    // 2. Per over15_prob bucket
    const probSQL = `
      SELECT
        CASE
          WHEN over15_prob < 50 THEN '<50'
          WHEN over15_prob < 60 THEN '50-60'
          WHEN over15_prob < 70 THEN '60-70'
          WHEN over15_prob < 80 THEN '70-80'
          WHEN over15_prob < 90 THEN '80-90'
          ELSE '90+'
        END AS bucket,
        COUNT(*)::int AS n,
        COUNT(*) FILTER (WHERE result_over15 = TRUE)::int AS wins
      FROM predictions
      WHERE created_at > NOW() - (INTERVAL '1 day' * $1)
        AND result_over15 IS NOT NULL
        AND over15_prob IS NOT NULL
        ${lgClause}
      GROUP BY 1
      ORDER BY 1
    `;
    const { rows: probRows } = await query(probSQL, paramsBase);
    const byNgpBucket = probRows
      .filter(r => Number(r.n) >= minSamples)
      .map(r => ({
        range:   r.bucket,
        n:       Number(r.n),
        wins:    Number(r.wins),
        winRate: +(Number(r.wins) / Number(r.n) * 100).toFixed(1),
      }));

    // 3. Per confidence bucket
    const confSQL = `
      SELECT
        CASE
          WHEN confidence < 50 THEN '<50'
          WHEN confidence < 60 THEN '50-60'
          WHEN confidence < 70 THEN '60-70'
          WHEN confidence < 80 THEN '70-80'
          WHEN confidence < 90 THEN '80-90'
          ELSE '90+'
        END AS bucket,
        COUNT(*)::int AS n,
        COUNT(*) FILTER (WHERE result_over15 = TRUE)::int AS wins
      FROM predictions
      WHERE created_at > NOW() - (INTERVAL '1 day' * $1)
        AND result_over15 IS NOT NULL
        AND confidence IS NOT NULL
        ${lgClause}
      GROUP BY 1
      ORDER BY 1
    `;
    const { rows: confRows } = await query(confSQL, paramsBase);
    const byScoreState = confRows
      .filter(r => Number(r.n) >= minSamples)
      .map(r => ({
        state:   'confidence ' + r.bucket,
        n:       Number(r.n),
        wins:    Number(r.wins),
        winRate: +(Number(r.wins) / Number(r.n) * 100).toFixed(1),
      }));

    // 4. Per league
    let byLeague = null;
    if (!leagueId) {
      const lgSQL = `
        SELECT
          league_name AS league,
          league_id,
          COUNT(*)::int AS n,
          COUNT(*) FILTER (WHERE result_over15 = TRUE)::int AS wins,
          ROUND(100.0 * COUNT(*) FILTER (WHERE result_over15 = TRUE) / NULLIF(COUNT(*), 0), 1) AS wr
        FROM predictions
        WHERE created_at > NOW() - (INTERVAL '1 day' * $1)
          AND result_over15 IS NOT NULL
          AND league_name IS NOT NULL
        GROUP BY league_name, league_id
        HAVING COUNT(*) >= ${minSamples}
        ORDER BY wr DESC NULLS LAST
        LIMIT 25
      `;
      const { rows: lgRows } = await query(lgSQL, [days]);
      byLeague = lgRows.map(r => ({
        league:    r.league,
        league_id: r.league_id,
        n:         Number(r.n),
        wins:      Number(r.wins),
        winRate:   r.wr === null ? 0 : Number(r.wr),
      }));
    }

    res.json({
      ok: true,
      meta: { days, source: 'predictions.result_over15', minSamples, leagueId, asOf: new Date().toISOString() },
      overall,
      byNgpBucket,
      byScoreState,
      ...(byLeague ? { byLeague } : {}),
    });
  } catch (e) {
    console.error('[win-rate-patterns]', e.message, e.stack);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/calibration ──────────────────────────────────────────────
// Vizualizare calibrare pre-meci + LIVE din DB (tabelele calibration_tables si calibration_live_exact)
router.get('/calibration', async (req, res) => {
  try {
    const { rows: preRows } = await query(`
      SELECT module, buckets, sample_size, brier_score, generated_at
      FROM calibration_tables
      ORDER BY module
    `).catch(() => ({ rows: [] }));

    const { rows: liveRows } = await query(`
      SELECT market, score_state, (SELECT max(x) FROM unnest(n_samples) x) AS n_samples, generated_at
      FROM calibration_live_exact
      ORDER BY market, score_state
    `).catch(() => ({ rows: [] }));

    // Group LIVE by market for summary
    const liveByMarket = {};
    liveRows.forEach(r => {
      if (!liveByMarket[r.market]) liveByMarket[r.market] = { n: 0, buckets: 0, samples: 0, last: null };
      liveByMarket[r.market].buckets++;
      liveByMarket[r.market].samples += Number(r.n_samples);
      if (!liveByMarket[r.market].last || new Date(r.generated_at) > new Date(liveByMarket[r.market].last)) {
        liveByMarket[r.market].last = r.generated_at;
      }
    });

    res.json({
      ok: true,
      pre: preRows.map(r => ({
        module:      r.module,
        sample_size: Number(r.sample_size || 0),
        brier:       r.brier_score ? Number(r.brier_score) : null,
        buckets:     r.buckets,
        updated:     r.generated_at,
      })),
      live: Object.entries(liveByMarket).map(([market, v]) => ({
        market,
        buckets:     v.buckets,
        samples:     v.samples,
        updated:     v.last,
      })),
      live_total: liveRows.length,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/leagues-insights ─────────────────────────────────────────
// Analiza per liga: WR pe Over 1.5 din predictions vs baseline, sugestii
router.get('/leagues-insights', async (req, res) => {
  try {
    const baseline = 70;  // baseline expected WR
    // Folosim COALESCE(l.name, p.league_name) pentru leagues lipsa
    let rows = [];
    try {
      const r = await query(`
        SELECT
          p.league_id,
          COALESCE(l.name, p.league_name) AS league_name,
          COALESCE(l.country, '—')        AS country,
          COUNT(*)::int                                                         AS total,
          COUNT(*) FILTER (WHERE p.result_over15 = TRUE)::int                    AS wins,
          COUNT(*) FILTER (WHERE p.result_over15 = FALSE)::int                   AS losses,
          AVG(p.over15_prob)                                                     AS avg_predicted
        FROM predictions p
        LEFT JOIN leagues l ON l.league_id = p.league_id
        WHERE p.result_over15 IS NOT NULL
          AND p.over15_prob >= 70
          AND p.created_at > NOW() - INTERVAL '180 days'
        GROUP BY p.league_id, COALESCE(l.name, p.league_name), COALESCE(l.country, '—')
        HAVING COUNT(*) >= 10
        ORDER BY COUNT(*) DESC
        LIMIT 50
      `);
      rows = r.rows;
    } catch (e) {
      console.warn('[leagues-insights] query failed:', e.message);
    }
    if (!rows.length) {
      return res.json({
        ok: true,
        baseline,
        total_leagues: 0,
        counts: { overperformers: 0, on_target: 0, underperformers: 0 },
        leagues: [],
        message: 'Niciun rezultat — predictions cu result_over15 populat lipsesc sau sample <10 per liga.',
      });
    }

    const insights = rows.map(r => {
      const total = Number(r.total);
      const wins = Number(r.wins);
      const losses = Number(r.losses);
      const resolved = wins + losses;
      const winRate = resolved > 0 ? +(wins / resolved * 100).toFixed(1) : null;
      const avgPred = Number(r.avg_predicted || 0).toFixed(1);
      // Diferenta vs baseline
      const diff = winRate !== null ? +(winRate - baseline).toFixed(1) : null;
      // Sugestie threshold:
      // - daca WR > 80% si n >= 20: poate scadea threshold-ul (mai multe picks valide)
      // - daca WR < 60% si n >= 20: ridica threshold (mai stringent)
      let suggestion = '—';
      if (resolved >= 20) {
        if (winRate >= 80) suggestion = '⬇ scade prag (-5pp): mai multe picks bune';
        else if (winRate < 60) suggestion = '⬆ ridica prag (+10pp): predictii slabe';
        else if (winRate >= 70) suggestion = '✓ baseline ok';
        else suggestion = '⚠ monitor: WR sub baseline';
      }
      return {
        league_id:   r.league_id,
        league:      r.league_name || `Liga ${r.league_id}`,
        country:     r.country || '—',
        total,
        wins,
        losses,
        winRate,
        avgPredicted: Number(avgPred),
        diffFromBaseline: diff,
        suggestion,
      };
    });

    // Categorisez
    const overperformers = insights.filter(i => i.diffFromBaseline !== null && i.diffFromBaseline >= 10);
    const underperformers = insights.filter(i => i.diffFromBaseline !== null && i.diffFromBaseline <= -10);
    const onTarget = insights.filter(i => i.diffFromBaseline !== null && Math.abs(i.diffFromBaseline) < 10);

    res.json({
      ok: true,
      baseline,
      total_leagues: insights.length,
      counts: {
        overperformers: overperformers.length,
        on_target:      onTarget.length,
        underperformers:underperformers.length,
      },
      leagues: insights,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── POST /api/admin/api-football {on} — oprește sau pornește TOATE cererile spre API-Football; rămâne așa până îl schimbi ──
router.post('/api-football', async (req, res) => {
  if (typeof req.body?.on !== 'boolean') return res.status(400).json({ ok: false, error: 'on: true sau false' });
  try { await setApiOn(req.body.on); res.json({ ok: true, on: req.body.on }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── POST /api/admin/goal {on} — GOAL API ca sursă live provizorie; oprit = API-Football, exact ca înainte ──
router.post('/goal', async (req, res) => {
  if (typeof req.body?.on !== 'boolean') return res.status(400).json({ ok: false, error: 'on: true sau false' });
  try {
    if (req.body.on && !goalStatus().key) return res.status(409).json({ ok: false, error: 'cheia GOAL API nu e pe server' });
    await setGoalOn(req.body.on); goalReset(); res.json({ ok: true, on: req.body.on });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── POST /api/admin/moviodds {on} — statisticile live de rezervă: pornit/oprit, rămâne așa până îl schimbi ──
router.post('/moviodds', async (req, res) => {
  if (typeof req.body?.on !== 'boolean') return res.status(400).json({ ok: false, error: 'on: true sau false' });
  try { await setMoviodds(req.body.on); res.json({ ok: true, ...(await getMoviodds()) }); }
  catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── GET /api/admin/api-trend — cereri REALE pe zi (api_usage_daily; ziua API e UTC) ──
router.get('/api-trend', async (req, res) => {
  try {
    const now = await refreshApiUsage(60_000);   // /status nu consumă din cotă
    const { rows } = await query(`SELECT to_char(day, 'YYYY-MM-DD') AS day, used, limit_day FROM api_usage_daily
                                   WHERE day > (NOW() AT TIME ZONE 'UTC')::date - 62 ORDER BY day`);
    res.json({ ok: true, on: (await apiOff(), !apiOffNow()), today: new Date().toISOString().slice(0, 10), used: now.requests_today, limit: now.limit_day, data: rows });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── Curățare: doar jurnale. `predictions` (din ele învață modelul) și `live_stats` (arhivă) NU se șterg din panou. ──
const CLEANUP = {
  cron_logs:               { col: 'ran_at',      label: 'Jurnalul cron-urilor' },
  alerts:                  { col: 'sent_at',     label: 'Alerte trimise' },
  prematch_enrichment_log: { col: 'executed_at', label: 'Jurnal date pre-meci' },
};
router.post('/db-cleanup', async (req, res) => {
  const t = Object.hasOwn(CLEANUP, req.body?.table || '') ? CLEANUP[req.body.table] : null, days = parseInt(req.body?.days, 10);
  if (!t) return res.status(400).json({ ok: false, error: 'Acest tabel nu se șterge din panou' });
  if (!(days >= 30)) return res.status(400).json({ ok: false, error: 'Cel puțin 30 de zile rămân mereu' });
  try {
    const r = await query(`DELETE FROM ${req.body.table} WHERE ${t.col} < NOW() - make_interval(days => $1)`, [days]);
    res.json({ ok: true, label: t.label, deleted: r.rowCount || 0, days });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/vs-api ────────────────────────────────────────────────────
// Comparatie reala: sistemul nostru vs predictiile API-Football
router.get('/vs-api', async (req, res) => {
  const days = Math.min(parseInt(req.query?.days || '90', 10), 365);
  const safe = q => query(q).catch(() => ({ rows: [] }));
  try {
    const [vsStats, recentRows, selfCorrections] = await Promise.all([
      // Statistici globale
      query(`
        SELECT
          COUNT(*) FILTER (WHERE result_over15 IS NOT NULL AND over15_prob IS NOT NULL)::int AS our_total,
          COUNT(*) FILTER (WHERE result_over15 IS NOT NULL AND over15_prob IS NOT NULL
            AND ((over15_prob >= 50 AND result_over15 = TRUE) OR (over15_prob < 50 AND result_over15 = FALSE)))::int AS our_wins,
          COUNT(*) FILTER (WHERE result_over15 = TRUE AND over15_prob IS NOT NULL)::int AS base_over,
          COUNT(*) FILTER (WHERE result_winner = 'home' AND api_home_pct IS NOT NULL)::int AS base_home,
          COUNT(*) FILTER (WHERE result_winner IS NOT NULL AND api_home_pct IS NOT NULL)::int AS api_total,
          COUNT(*) FILTER (WHERE result_winner IS NOT NULL AND api_home_pct IS NOT NULL
            AND (
              (api_home_pct >= api_draw_pct AND api_home_pct >= api_away_pct AND result_winner = 'home') OR
              (api_draw_pct > api_home_pct AND api_draw_pct >= api_away_pct AND result_winner = 'draw') OR
              (api_away_pct > api_home_pct AND api_away_pct > api_draw_pct AND result_winner = 'away')
            ))::int AS api_wins,
          COUNT(*) FILTER (WHERE result_over15 IS NOT NULL AND result_winner IS NOT NULL
            AND over15_prob IS NOT NULL AND api_home_pct IS NOT NULL)::int AS hth_total,
          COUNT(*) FILTER (WHERE result_over15 IS NOT NULL AND result_winner IS NOT NULL
            AND over15_prob IS NOT NULL AND api_home_pct IS NOT NULL
            AND ((over15_prob >= 50 AND result_over15 = TRUE) OR (over15_prob < 50 AND result_over15 = FALSE))
            AND NOT (
              (api_home_pct >= api_draw_pct AND api_home_pct >= api_away_pct AND result_winner = 'home') OR
              (api_draw_pct > api_home_pct AND api_draw_pct >= api_away_pct AND result_winner = 'draw') OR
              (api_away_pct > api_home_pct AND api_away_pct > api_draw_pct AND result_winner = 'away')
            ))::int AS we_won_api_lost,
          COUNT(*) FILTER (WHERE result_over15 IS NOT NULL AND result_winner IS NOT NULL
            AND over15_prob IS NOT NULL AND api_home_pct IS NOT NULL
            AND NOT ((over15_prob >= 50 AND result_over15 = TRUE) OR (over15_prob < 50 AND result_over15 = FALSE))
            AND (
              (api_home_pct >= api_draw_pct AND api_home_pct >= api_away_pct AND result_winner = 'home') OR
              (api_draw_pct > api_home_pct AND api_draw_pct >= api_away_pct AND result_winner = 'draw') OR
              (api_away_pct > api_home_pct AND api_away_pct > api_draw_pct AND result_winner = 'away')
            ))::int AS api_won_we_lost,
          COUNT(*) FILTER (WHERE result_over15 IS NOT NULL AND result_winner IS NOT NULL
            AND over15_prob IS NOT NULL AND api_home_pct IS NOT NULL
            AND ((over15_prob >= 50 AND result_over15 = TRUE) OR (over15_prob < 50 AND result_over15 = FALSE))
            AND (
              (api_home_pct >= api_draw_pct AND api_home_pct >= api_away_pct AND result_winner = 'home') OR
              (api_draw_pct > api_home_pct AND api_draw_pct >= api_away_pct AND result_winner = 'draw') OR
              (api_away_pct > api_home_pct AND api_away_pct > api_draw_pct AND result_winner = 'away')
            ))::int AS both_right
        FROM predictions
        WHERE created_at > NOW() - INTERVAL '${days} days'
      `),

      // Ultimele 20 predictii rezolvate cu date de la ambii
      safe(`
        SELECT home_team, away_team, league_name, match_date,
               over15_prob, confidence,
               api_home_pct, api_draw_pct, api_away_pct,
               result_over15, result_winner
        FROM predictions
        WHERE result_over15 IS NOT NULL
          AND api_home_pct IS NOT NULL
          AND result_winner IS NOT NULL
          AND created_at > NOW() - INTERVAL '${days} days'
        ORDER BY match_date DESC
        LIMIT 20
      `),

      // Auto-corectii: league lambda multipliers
      safe(`
        SELECT module, context_key, weight_value, default_value,
               sample_size, win_rate, confidence_level, last_updated
        FROM model_weights
        WHERE weight_name = 'lambda_multiplier'
          AND ABS(weight_value - 1.0) >= 0.05
        ORDER BY ABS(weight_value - 1.0) DESC
        LIMIT 15
      `),
    ]);

    const s = vsStats.rows[0] || {};
    const ourTotal       = Number(s.our_total        || 0);
    const ourWins        = Number(s.our_wins         || 0);
    const apiTotal       = Number(s.api_total        || 0);
    const apiWins        = Number(s.api_wins         || 0);
    const hthTotal       = Number(s.hth_total        || 0);
    const weWonApiLost   = Number(s.we_won_api_lost  || 0);
    const apiWonWeLost   = Number(s.api_won_we_lost  || 0);
    const bothRight      = Number(s.both_right       || 0);
    const bothWrong      = Math.max(0, hthTotal - weWonApiLost - apiWonWeLost - bothRight);

    const recentPreds = recentRows.rows.map(r => {
      const op = Number(r.over15_prob) >= 50 ? 'over15' : 'under15';
      const ourOk = (op === 'over15' && r.result_over15 === true) || (op === 'under15' && r.result_over15 === false);
      const hp = Number(r.api_home_pct || 0);
      const dp = Number(r.api_draw_pct || 0);
      const ap = Number(r.api_away_pct || 0);
      let apiPick = 'home';
      if (dp > hp && dp >= ap)  apiPick = 'draw';
      else if (ap > hp && ap > dp) apiPick = 'away';
      const apiOk = apiPick === r.result_winner;
      return {
        home: r.home_team, away: r.away_team, league: r.league_name,
        date: r.match_date,
        over15_prob: Number(r.over15_prob),
        our_pick: op, our_ok: ourOk,
        api_pick: apiPick,
        api_pct: Math.round(Math.max(hp, dp, ap)),
        api_ok: apiOk,
        result_over15: r.result_over15,
        result_winner: r.result_winner,
      };
    });

    res.json({
      ok: true, days,
      our: {
        total:    ourTotal,
        wins:     ourWins,
        accuracy: ourTotal > 0 ? +(ourWins / ourTotal * 100).toFixed(1) : null,
        // reperul: cât ai nimeri spunând mereu „Over 1.5”
        base: ourTotal > 0 ? +(Number(s.base_over) / ourTotal * 100).toFixed(1) : null,
      },
      api: {
        total:    apiTotal,
        wins:     apiWins,
        accuracy: apiTotal > 0 ? +(apiWins / apiTotal * 100).toFixed(1) : null,
        // reperul: cât ai nimeri alegând mereu gazdele
        base: apiTotal > 0 ? +(Number(s.base_home) / apiTotal * 100).toFixed(1) : null,
      },
      hth: {
        total: hthTotal,
        we_won_api_lost:  weWonApiLost,
        api_won_we_lost:  apiWonWeLost,
        both_right:       bothRight,
        both_wrong:       bothWrong,
      },
      self_corrections: selfCorrections.rows.map(r => ({
        context:    r.context_key,
        league_id:  r.context_key?.replace('league_', ''),
        module:     r.module,
        multiplier: Number(r.weight_value),
        direction:  Number(r.weight_value) > 1.0 ? 'UP' : 'DOWN',
        pct_change: Math.round((Number(r.weight_value) - 1.0) * 100),
        samples:    Number(r.sample_size),
        win_rate:   r.win_rate ? Number(r.win_rate) : null,
        confidence: r.confidence_level,
        updated:    r.last_updated,
      })),
      recent: recentPreds,
    });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── GET /api/admin/db-cleanup-preview — câte rânduri s-ar șterge ─────────────
router.get('/db-cleanup-preview', async (req, res) => {
  const tables = await Promise.all(Object.entries(CLEANUP).map(async ([table, { col, label }]) => {
    try {
      const { rows } = await query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE ${col} < NOW() - INTERVAL '90 days')::int AS old90 FROM ${table}`);
      return { table, label, ...rows[0] };
    } catch (e) { return { table, label, error: e.message }; }
  }));
  res.json({ ok: true, tables });
});

export default router;
