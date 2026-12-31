import 'dotenv/config';
import express from 'express';
import { WebSocketServer } from 'ws';

process.on('uncaughtException', (err) => {
  console.error('[FATAL] uncaughtException:', err && err.stack ? err.stack : err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('[FATAL] unhandledRejection:', reason && reason.stack ? reason.stack : reason);
});
// Loghează semnalele externe (systemd/PM2/OOM) — dacă procesul e oprit din afară,
// logurile JS rămân goale; aceste handler-e dezvăluie cine/ce îl termină.
process.on('SIGTERM', () => { console.error('[FATAL] SIGTERM primit (oprire externă: systemd/PM2)'); process.exit(0); });
process.on('SIGINT',  () => { console.error('[FATAL] SIGINT primit');  process.exit(0); });
process.on('warning', (w) => { console.warn('[node warning]', w && w.message); });
process.on('exit', (code) => { console.error('[FATAL] process exit, code=', code); });
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { timingSafeEqual } from 'crypto';
import { query } from './api/db.js';
import fxHandler, { startFx } from './api/fx.js';
import { resumePlayersOnStartup } from './api/cron/backfill-players.js';
import { initBackfillProgress, startBackfill, stopBackfill, getBackfillStatus, resumeOnStartup } from './api/backfill.js';
import { startScanner } from './api/cron/scanner.js';
import adminRouter, { resumeAfterRestart } from './api/admin.js';
import { resumeExtractOnStartup } from './api/cron/extract-team.js';
import { journalStart } from './api/utils/run-journal.js';
import { startTransmitter } from './api/transmit.js';
import { compressResponses, staticFiles } from './api/utils/http-speed.js';
import { scanLogin } from './api/utils/scan-auth.js';
import { loadModelWeights } from './api/weights.js';
import { readFileSync } from 'fs';
import { parse as parseDotenv } from 'dotenv';
// LOCAL TRANSMIT ENV FIX: .env local este sursa pentru transmitere.
const localTransmitEnv = parseDotenv(readFileSync(new URL('./.env', import.meta.url)));
for (const key of ['TRANSMIT_BASE_URL', 'TRANSMIT_TOKEN']) {
  const value = (localTransmitEnv[key] || '').trim();
  if (value) process.env[key] = value;
}


const __dirname = dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

// ── [SECURITY P0] Helpers auth intern (timing-safe) + limitare endpointuri scumpe ──
function eqSecret(a, b) {
  if (!a || !b) return false;
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}
// Autentificare INTERNĂ: acceptă x-cron-secret (crontab) SAU X-Api-Key = INTERNAL/ADMIN.
function isInternalAuthed(req) {
  const xk = req.headers['x-api-key'], xc = req.headers['x-cron-secret'];
  return eqSecret(xc, process.env.CRON_SECRET)
      || eqSecret(xk, process.env.INTERNAL_API_KEY)
      || eqSecret(xk, process.env.ADMIN_API_KEY);
}
// /api/* care SCRIU DB / nu-s necesare frontendului public → auth intern obligatoriu.
const PROTECTED_API = new Set(['update-results', 'health-check', 'alerts']);
// GET public (read-only); orice altă metodă (POST/DELETE) cere auth intern (x-api-key).
const WRITE_PROTECTED_API = new Set(['calendar-events', 'transmit']);
// Publice: limită pe vizitator, iar datele meciului se iau de la noi, nu din adresă (api/utils/public-guard.js).
const limiter = createLimiter();
const MATCH_ID = { enrich: 'fid', match: 'id' };
async function guardPublic(name, req, res) {   // false = răspunsul a plecat deja
  const { ip, self } = clientOf(req);
  if (self || isInternalAuthed(req) || req.method === 'OPTIONS') return true;
  const stop = (code, error) => { res.status(code).json({ ok: false, error }); return false; };
  if (!limiter.allow(name, ip)) return stop(429, 'Prea multe cereri. Încearcă peste un minut.');
  if (!MATCH_ID[name]) return true;
  const safe = await safeMatch(req.query, { idKey: MATCH_ID[name], query, live: global.lastLiveData?.matches });
  if (safe.error) return stop(400, safe.error);
  if (safe.rare && !limiter.allowRare(name)) return stop(429, 'Prea multe cereri. Încearcă mai târziu.');
  req.query = safe.q;
  return true;
}
// Căi de SURSĂ/config care NU trebuie servite static (divulgare cod). NU prinde rutele /api
// reale (fără extensie) — doar fișiere .js/.py/... sub dir-uri de sursă + fișiere-cheie din root.
const _SRC_BLOCK = /(^\/(api|ml|scripts|docs|node_modules)\/.*\.[a-z0-9]+$)|(\.(cjs|mjs|py|sql|sh|lock|ya?ml|log|map|env)$)|(^\/(server\.js|package(-lock)?\.json|ecosystem\.config\.cjs|audit_lineups\.js|verify_score4\.js)$)/i;

// Google, Bing etc. nu afișează aplicația în rezultate (cerut de Vlad, 26.12.2026). Fără robots.txt cu „Disallow”: ar opri
// citirea paginii, deci și a acestei note. Nu e o protecție, doar o cerere către motoarele de căutare.
app.use((req, res, next) => { res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive'); next(); });
app.use(compressResponses());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// [SECURITY P0 — FIX1] Blochează servirea codului sursă/config ÎNAINTE de static.
// GET /server.js /api/enrich.js /ml/calibrate.py /.env /package.json → 404.
app.use((req, res, next) => {
  if ((req.method === 'GET' || req.method === 'HEAD') && _SRC_BLOCK.test(req.path)) {
    return res.status(404).end();
  }
  next();
});
// Intrarea în AlohaScan: aceeași cheie ca AlohaAdmin. Doar ecranul aplicației; datele (/api, scorurile live) rămân deschise
// ca înainte pentru cine le citea deja (cerut de Vlad, 26.12.2026).
app.all('/api/login', scanLogin);
app.get('/api/fx', fxHandler);
// HTML/JS/CSS/JSON: comprimate + 304 când nu s-au schimbat. Restul (imagini etc.) → express.static.
app.use(staticFiles([__dirname, join(__dirname, 'public')], { '/': '/index.html', '/admin': '/admin.html' }));
// Static files (index.html, icons, manifest, service-worker) — sursa deja blocată mai sus.
app.use(express.static(__dirname, { index: 'index.html', dotfiles: 'deny' }));
// Public static (CSS extras, future JS modules)
// Forțează browserul să reîncarce mereu modulele JS din public/js/ (fără cache)
// — restul fișierelor din public/ păstrează caching-ul implicit serve-static.
app.use(express.static(join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.js') && /[\\/]js[\\/]/.test(filePath)) {
      res.setHeader('Cache-Control', 'no-cache');   // revalidare la fiecare cerere, dar 304 dacă e neschimbat
    }
  },
}));

// API routes — mapate direct la handler-ele Vercel
import { logError } from './api/db.js';
import { clientOf, createLimiter, safeMatch } from './api/utils/public-guard.js';
import { logCronRun, ensureCronLogColumns } from './api/utils/cron-log.js';
import { newWatch, runWatched, judge } from './api/utils/api-watch.js';
import { startApiUsage } from './api/utils/api-usage.js';
import { liveWhy } from './api/utils/live-state.js';
import { apiOffNow, goalOnNow } from './api/utils/api-switch.js';

// [P19] Rute moarte eliminate: players, db-stats, backfill-stats, debug-live (0 referințe
// UI — fișierele șterse) + elo, monte-carlo, match-momentum (fără apel HTTP; fișierele
// rămân, importate direct de simulate.js).
const apiFiles = [
  'football', 'today', 'enrich', 'match', 'polymarket-links', 'polymarket-prices', 'pre-lambda', 'calendar-events', 'transmit',
  'update-results', 'health-check', 'alerts', 'simulate', 'generator',
  'standings-data', 'venue-weather', 'learning-leagues',
  'calibration', 'over05-history', 'top-matches', 'fixture-status', 'matches-history', 'model-accuracy', 'team', 'worldcup', 'worldcup-qualifiers'
];

for (const name of apiFiles) {
  app.all(`/api/${name}`, async (req, res) => {
    // [SECURITY P0 — FIX2] mutante → auth intern; publice-scumpe → limitare per-IP.
    if (PROTECTED_API.has(name) && !isInternalAuthed(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    if (WRITE_PROTECTED_API.has(name) && req.method !== 'GET' && req.method !== 'HEAD' && !isInternalAuthed(req)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const done = name === 'update-results' ? await journalStart(name, req) : null;   // jobul „Rezultate”
    try {
      if (!(await guardPublic(name, req, res))) return;
      const mod = await import(`./api/${name}.js`);
      await mod.default(req, res);
    } catch (e) {
      console.error(`[${name}]`, e.message);
      logError(name, e.message);  // vizibil in admin -> Erori Recente
      if (!res.headersSent) res.status(500).json({ error: e.message });
    } finally { if (done) await done(); }
  });
}

// Cron routes
const cronFiles = ['collect-daily', 'collect-finished', 'prematch-enrichment', 'league-stats', 'referee-stats', 'learning-analysis', 'recalibrate-tables', 'calibrate-live', 'collect-venues', 'collect-coaches', 'coach-stats', 'referee-extended', 'collect-top-scorers', 'collect-players-season', 'collect-squads', 'cazarma-router', 'auto-predict', 'backfill-pass-shots', 'backfill-players', 'extract-team', 'collect-teams-stats', 'collect-injuries', 'collect-national-history', 'collect-wc-qualifiers', 'build-elo', 'cleanup-settings', 'build-ml-features', 'train-model', 'train-live', 'optimize-db'];
for (const name of cronFiles) {
  app.all(`/api/cron/${name}`, async (req, res) => {
    // Auth cron — blochează apelurile externe neautorizate (cotă API / DELETE-uri).
    // Crontab-ul local trimite header x-cron-secret (vezi scripts/setup-crontab.sh).
    // [SECURITY P0 — FIX3] CRON_SECRET OBLIGATORIU (fără el → 503, nu deschis);
    // DOAR header x-cron-secret (fără fallback ?_secret= care ajungea în logs); timing-safe.
    const cronSecret = process.env.CRON_SECRET;
    if (!cronSecret) {
      return res.status(503).json({ ok: false, error: 'CRON_SECRET not configured' });
    }
    if (!eqSecret(req.headers['x-cron-secret'], cronSecret)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    const _t0 = Date.now();
    const done = await journalStart(name, req);   // o repornire la mijloc lasă urmă, ca jobul să fie reluat
    try {  // catch-block jos logheaza in cron_logs
      const mod = await import(`./api/cron/${name}.js`);
      // Răspunsul și cererile API ale jobului sunt urmărite: „ok” se scrie doar dacă chiar a mers (api-watch.js).
      const watch = newWatch();
      let body = null;
      const json = res.json.bind(res);
      // starea reală merge și la apelant (butonul ▶ și stabilizarea din AlohaAdmin)
      res.json = b => { body = b; if (!res.headersSent) res.setHeader('x-job', encodeURIComponent(JSON.stringify(judge(res.statusCode || 200, b, watch)))); return json(b); };
      await runWatched(watch, () => mod.default(req, res));
      // Logging UNIFORM: fiecare execuție lasă urmă în cron_logs, cu starea reală.
      const verdict = judge(res.statusCode || 200, body, watch);
      if (!(req.query.only && verdict.status === 'ok')) logCronRun(name, _t0, verdict);   // o rulare parțială reușită nu acoperă o eroare a celei întregi
    } catch (e) {
      console.error(`[cron/${name}]`, e.message);
      logCronRun(name, _t0, { status: 'error', error: e.message });
      if (!res.headersSent) res.status(500).json({ error: e.message });
    } finally { await done(); }
  });
}

// Admin routes (protejate cu X-Api-Key)
app.use('/api/admin', adminRouter);

// Admin dashboard HTML
app.get('/admin', (req, res) => {
  res.sendFile(join(__dirname, 'admin.html'));
});

// Health check (public)
app.get('/health', (req, res) => {
  res.json({ ok: true, uptime_s: Math.round(process.uptime()) });
});

// Backfill routes
app.post('/api/backfill/start', async (req, res) => {
  if (!isInternalAuthed(req)) return res.status(401).json({ error: 'Unauthorized' });  // [SECURITY P0]
  try {
    // FIX6 — param opțional league_id / season (query sau body) pentru start țintit.
    const leagueId = req.query.league_id || req.body?.league_id || null;
    const season   = req.query.season    || req.body?.season    || null;
    const result = await startBackfill({ leagueId, season });
    res.json(result);
  } catch (e) {
    logError('backfill', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/backfill/stop', async (req, res) => {
  if (!isInternalAuthed(req)) return res.status(401).json({ error: 'Unauthorized' });  // [SECURITY P0]
  try {
    const result = await stopBackfill();
    res.json(result);
  } catch (e) {
    logError('backfill', e.message);
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/backfill/status', async (req, res) => {
  if (!isInternalAuthed(req)) return res.status(401).json({ error: 'Unauthorized' });  // [SECURITY P0]
  try {
    const result = await getBackfillStatus();
    res.json(result);
  } catch (e) {
    logError('backfill', e.message);
    res.status(500).json({ error: e.message });
  }
});

// SPA fallback — toate rutele necunoscute servesc index.html
app.get('*', (req, res) => {
  res.sendFile(join(__dirname, 'index.html'));
});

// [SECURITY P0 — BONUS] Error handler: NU divulga stack trace (ex. URIError la path-traversal
// %c0%af). Loghează intern, răspunde sec. Trebuie ultimul (middleware cu 4 argumente).
app.use((err, req, res, next) => {
  console.error('[err]', req.method, req.originalUrl, err && err.message);
  if (res.headersSent) return next(err);
  res.status(err instanceof URIError ? 400 : 500).json({ error: 'Bad request' });
});

// [C1] Aplică idempotent indecșii de performanță la pornire (scripts/add-indexes.sql).
// Fire-and-forget — CREATE INDEX IF NOT EXISTS construiește o singură dată; la
// restart-urile ulterioare e no-op. Garantează indecșii fără psql manual pe VPS.
async function ensureIndexes() {
  try {
    const { readFileSync } = await import('fs');
    const sql = readFileSync(join(__dirname, 'scripts', 'add-indexes.sql'), 'utf8');
    // Fiecare index separat: unul respins nu îi oprește pe ceilalți.
    const statements = sql.replace(/--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean);
    let failed = 0;
    for (const statement of statements) {
      try { await query(statement); } catch (e) { failed++; console.error('[indexes]', statement.split('\n')[0], '→', e.message); }
    }
    console.log(`[indexes] add-indexes.sql aplicat (idempotent): ${statements.length - failed}/${statements.length}`);
  } catch (e) {
    console.error('[indexes] ensureIndexes:', e.message);
  }
}

// [E1] Aplică idempotent coloanele lipsă din `predictions` (api_*_pct, result_winner)
// la pornire, rulând migrarea existentă scripts/migrations/add-prediction-api-columns.sql.
// ADD COLUMN IF NOT EXISTS → no-op la restart-urile ulterioare. Elimină nevoia de
// `psql` manual pe VPS; fără asta /api/admin/vs-api dădea 500 (coloane inexistente).
async function ensureColumns() {
  try {
    const { readFileSync } = await import('fs');
    const sql = readFileSync(join(__dirname, 'scripts', 'migrations', 'add-prediction-api-columns.sql'), 'utf8');
    await query(sql);
    console.log('[columns] add-prediction-api-columns.sql aplicat (idempotent)');
  } catch (e) {
    console.error('[columns] ensureColumns:', e.message);
  }
  // [ML] Features per predicție (score1-7 + h2h_sample + league_group) — idempotent.
  try {
    const { readFileSync } = await import('fs');
    const sql = readFileSync(join(__dirname, 'scripts', 'migrations', 'add-prediction-features.sql'), 'utf8');
    await query(sql);
    console.log('[columns] add-prediction-features.sql aplicat (idempotent)');
  } catch (e) {
    console.error('[columns] ensureColumns (features):', e.message);
  }
  // [GOLD] Coloane „recolta de aur" (referee/formații/goals_prevented/standings
  // splits/api comparison) — idempotent, ADD COLUMN IF NOT EXISTS.
  try {
    const { readFileSync } = await import('fs');
    const sql = readFileSync(join(__dirname, 'scripts', 'migrations', 'add-gold-columns.sql'), 'utf8');
    await query(sql);
    console.log('[columns] add-gold-columns.sql aplicat (idempotent)');
  } catch (e) {
    console.error('[columns] ensureColumns (gold):', e.message);
  }
  // [WC] standings: cheie unică group-aware (echipa poate fi în grupă ȘI în „third-placed").
  // Drop constraint vechi + dedup + unique index nou. Idempotent.
  try {
    const { readFileSync } = await import('fs');
    const sql = readFileSync(join(__dirname, 'scripts', 'migrations', 'fix-standings-group-unique.sql'), 'utf8');
    await query(sql);
    console.log('[columns] fix-standings-group-unique.sql aplicat (idempotent)');
  } catch (e) {
    console.error('[columns] ensureColumns (standings-group):', e.message);
  }
  // [ARHIVARE] live_stats.created_at (idempotent) — măsurarea acumulării în timp.
  try {
    const { readFileSync } = await import('fs');
    const sql = readFileSync(join(__dirname, 'scripts', 'migrations', 'add-live-stats-created.sql'), 'utf8');
    await query(sql);
    console.log('[columns] add-live-stats-created.sql aplicat (idempotent)');
  } catch (e) {
    console.error('[columns] ensureColumns (live-stats-created):', e.message);
  }
}

const httpServer = app.listen(PORT, '0.0.0.0', async () => {
  console.log(`AlohaScan pornit pe http://0.0.0.0:${PORT}`);
  await initBackfillProgress();
  startFx();
  await resumeOnStartup();
  await resumePlayersOnStartup();
  resumeExtractOnStartup();   // apoi joburile și stabilizarea tăiate de repornire
  resumeAfterRestart();
  startScanner();
  startApiUsage();      // consumul API și data expirării, la 10 minute (pentru AlohaAdmin)
  startTransmitter();   // meciurile selectate din Ponturi -> serviciul extern
  ensureIndexes();
  ensureColumns();
  ensureCronLogColumns();   // coloana items_processed pt logging-ul cron uniform
  loadModelWeights().catch(e => console.error('[weights] initial load failed:', e.message));
});

// Conexiunea browserului rămâne deschisă între cereri (implicit 5s → un TCP nou la fiecare pas de 5s din UI).
httpServer.keepAliveTimeout = 75_000;
httpServer.headersTimeout = 80_000;

// Crash silentios frecvent = portul deja ocupat (alt proces / dublu process manager).
// Fără acest handler, EADDRINUSE arunca o eroare care oprea procesul fără log util.
httpServer.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`[FATAL] Portul ${PORT} este deja ocupat (EADDRINUSE) — ies cu cod 1 ca PM2 să repornească curat (evită proces zombie fără listener → 502).`);
    process.exit(1);
  } else {
    console.error('[FATAL] httpServer error:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
});

const wss = new WebSocketServer({
  server: httpServer,
  perMessageDeflate: {
    zlibDeflateOptions: { chunkSize: 1024, memLevel: 7, level: 3 },
    zlibInflateOptions: { chunkSize: 10 * 1024 },
    clientNoContextTakeover: true,
    serverNoContextTakeover: true,
    serverMaxWindowBits: 10,
    concurrencyLimit: 10,
    threshold: 1024,
  },
});

const heartbeatInterval = setInterval(() => {
  wss.clients.forEach(ws => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', () => {});
  // Clientul poate cere starea completă (la revenirea în aplicație): {type:'SYNC'}
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(raw);
      if (m && m.type === 'SYNC' && global.lastLiveData && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'LIVE_UPDATE', payload: global.lastLiveData }));
      }
    } catch { /* PING și alte mesaje: ignorate */ }
  });
  if (global.lastLiveData) {
    ws.send(JSON.stringify({ type: 'LIVE_UPDATE', payload: global.lastLiveData }));
  }
});

wss.on('close', () => clearInterval(heartbeatInterval));

global.wsBroadcast = function (type, payload) {
  if (wss.clients.size === 0) return;
  const msg = JSON.stringify({ type, payload });
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(msg);
  }
};

// Semn de viață la 10s: clientul declară conexiunea moartă după >35s fără NICIUN mesaj
// (control frame-urile ping/pong nu sunt vizibile în JS-ul din browser).
// live = ultima listă live primită de la API; veche de peste un minut → antetul spune „Scoruri vechi”.
const STARTED = Date.now();
setInterval(() => { global.wsBroadcast('TICK', { ts: Date.now(), live: global.lastLiveData?.ts || STARTED, why: apiOffNow() && !goalOnNow() ? 'API-Football e oprit din admin' : liveWhy() }); }, 10000);
