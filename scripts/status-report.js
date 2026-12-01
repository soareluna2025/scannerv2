// RAPORT DE STARE AlohaScan — READ-ONLY. Scrie un singur fisier Markdown (default /root/reports-repo/STATUS.md), nimic altceva.
// NU modifica DB / cod / productie. Nicio cota, parola sau cheie in raport (loguri: redactare token-uri + URL-uri DB).
// Sectiuni: 1) stare aplicatie  2) date & API  3) calitatea modelelor (Brier/bias/calibrare: λ original vs curat vs NOU).
// Fiecare sectiune e izolata (try/catch): o interogare care pica NU opreste raportul.
// Rulare:  cd /root/scannerv2 && /snap/bin/node --env-file=.env scripts/status-report.js [--out /cale/STATUS.md]
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { query } from '../api/db.js';
import pool from '../api/db.js';
import { cleanLambda } from '../api/utils/lambda-clean.js';

const APP_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const argOut = process.argv.indexOf('--out');
const OUT = argOut > -1 ? process.argv[argOut + 1] : '/root/reports-repo/STATUS.md';

const L = [];
const w = (s = '') => L.push(s);
const sh = (cmd, t = 8000) => { try { return execSync(cmd, { timeout: t, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return null; } };
const f = (x, d = 3) => (x == null || !Number.isFinite(x)) ? 'n/a' : Number(x).toFixed(d);
const pct = x => (x == null || !Number.isFinite(x)) ? 'n/a' : (100 * x).toFixed(1) + '%';
function redact(s) {
  return String(s).replace(/postgres(ql)?:\/\/\S+/gi, '[db-url]').replace(/[A-Za-z0-9_\-]{32,}/g, '[redacted]').slice(0, 220);
}
async function section(title, fn) {
  w(`## ${title}`); w();
  try { await fn(); } catch (e) { w(`_Sectiune indisponibila: ${redact(e.message)}_`); }
  w();
}
function table(head, rows) {
  w('| ' + head.join(' | ') + ' |'); w('|' + head.map(() => '---').join('|') + '|');
  rows.forEach(r => w('| ' + r.join(' | ') + ' |'));
  w();
}

// ───────── Poisson (goluri independente), ca in experimentele de validare ─────────
const FACT = [1, 1, 2, 6, 24, 120];
function cdf(mu, k) { let s = 0; for (let j = 0; j <= k; j++) s += Math.exp(-mu) * Math.pow(mu, j) / FACT[j]; return s; }
function mk(lh, la) {
  const t = lh + la;
  return { o05: 1 - cdf(t, 0), o15: 1 - cdf(t, 1), o25: 1 - cdf(t, 2), btts: (1 - Math.exp(-lh)) * (1 - Math.exp(-la)) };
}
const KEYS = ['o05', 'o15', 'o25', 'btts'];
const KNAME = { o05: 'Over 0.5', o15: 'Over 1.5', o25: 'Over 2.5', btts: 'BTTS' };
function acc() { return { n: 0, sq: { o05: 0, o15: 0, o25: 0, btts: 0 }, lam: 0, goals: 0 }; }
function add(a, lh, la, yh, ya) {
  const p = mk(lh, la), t = yh + ya;
  const y = { o05: t >= 1 ? 1 : 0, o15: t >= 2 ? 1 : 0, o25: t >= 3 ? 1 : 0, btts: yh >= 1 && ya >= 1 ? 1 : 0 };
  KEYS.forEach(k => { a.sq[k] += (p[k] - y[k]) ** 2; });
  a.n++; a.lam += lh + la; a.goals += t;
}

// ═══════════════ HEADER ═══════════════
w('# AlohaScan — raport de stare');
w();
const now = new Date();
w(`Generat: ${now.toISOString().replace('T', ' ').slice(0, 19)} UTC · commit: ${sh(`git -C ${APP_DIR} rev-parse --short HEAD`) || 'n/a'}`);
w();

// ═══════════════ 1. STARE APLICATIE ═══════════════
await section('1. Stare aplicatie', async () => {
  const j = sh('pm2 jlist');
  if (j) {
    const app = JSON.parse(j).find(x => x.name === 'alohascan');
    if (app) {
      const up = app.pm2_env?.pm_uptime ? ((Date.now() - app.pm2_env.pm_uptime) / 3600000) : null;
      w(`- PM2 alohascan: **${app.pm2_env?.status}** · uptime ${f(up, 1)} h · restarturi ${app.pm2_env?.restart_time} · memorie ${f((app.monit?.memory || 0) / 1048576, 0)} MB (limita 1200)`);
    } else w('- PM2: procesul `alohascan` nu a fost gasit!');
  } else w('- PM2: indisponibil (pm2 jlist a esuat)');
  const disk = sh("df -h / | tail -1 | awk '{print $3\" folosit din \"$2\" (\"$5\")\"}'");
  const mem = sh("free -m | awk 'NR==2{print $3\" MB folosit din \"$2\" MB; liber \"$4\" MB\"}'");
  if (disk) w(`- Disc: ${disk}`);
  if (mem) w(`- RAM: ${mem}`);
  try {
    const d = await query(`SELECT pg_size_pretty(pg_database_size(current_database())) AS s`);
    w(`- Baza de date: ${d.rows[0].s}`);
  } catch { /* ignorat */ }
  w();

  w('**Cron-uri (ultima rulare din cron_logs)**'); w();
  const r = await query(`SELECT DISTINCT ON (job_name) job_name, ran_at, status, error_msg
                           FROM cron_logs ORDER BY job_name, ran_at DESC`);
  const e24 = await query(`SELECT job_name, COUNT(*) c FROM cron_logs
                            WHERE ran_at > NOW() - INTERVAL '24 hours' AND COALESCE(status,'ok') NOT IN ('ok','success') GROUP BY job_name`);
  const errMap = Object.fromEntries(e24.rows.map(x => [x.job_name, Number(x.c)]));
  table(['job', 'ultima rulare (UTC)', 'varsta', 'status', 'erori 24h'],
    r.rows.map(x => [x.job_name, new Date(x.ran_at).toISOString().replace('T', ' ').slice(0, 16),
      f((Date.now() - new Date(x.ran_at)) / 3600000, 1) + ' h', x.status || '-', String(errMap[x.job_name] || 0)]));
  w('_Doar job-urile care scriu in cron_logs apar aici. Cele Python/node din crontab (lambda_v2, daily_picks, polymarket-sync) se vad in loguri, mai jos._');
  w();

  w('**Ultimele erori din cron_logs (24h)**'); w();
  const er = await query(`SELECT job_name, ran_at, error_msg FROM cron_logs
                           WHERE ran_at > NOW() - INTERVAL '24 hours' AND COALESCE(status,'ok') NOT IN ('ok','success')
                           ORDER BY ran_at DESC LIMIT 10`);
  if (!er.rows.length) w('- niciuna');
  er.rows.forEach(x => w(`- ${new Date(x.ran_at).toISOString().slice(5, 16).replace('T', ' ')} · ${x.job_name} · ${redact(x.error_msg || '')}`));
  w();

  w('**Loguri (ultimele linii cu eroare, per fisier)**'); w();
  const logs = ['lambda-v2.log', 'daily-picks.log', 'polymarket-sync.log', 'cron.log', 'calibrate.log', 'uefa-coef.log'];
  let any = false;
  for (const lf of logs) {
    const p = path.join(APP_DIR, 'logs', lf);
    if (!fs.existsSync(p)) continue;
    const st = fs.statSync(p);
    const tail = sh(`tail -n 400 "${p}"`) || '';
    const errs = tail.split('\n').filter(l => /error|traceback|exception|fail|eroare/i.test(l)).slice(-4);
    w(`- \`${lf}\` (modificat ${f((Date.now() - st.mtimeMs) / 3600000, 1)} h in urma, ${Math.round(st.size / 1024)} KB): ${errs.length ? '' : 'fara erori in ultimele 400 linii'}`);
    errs.forEach(l => w(`  - ${redact(l)}`));
    any = true;
  }
  if (!any) w('- niciun fisier de log gasit in logs/');
});

// ═══════════════ 2. DATE & API ═══════════════
await section('2. Date si API', async () => {
  const s = await query(`SELECT value FROM app_settings WHERE key='backfill_api_used'`).catch(() => ({ rows: [] }));
  const lim = await query(`SELECT value FROM app_settings WHERE key='backfill_api_limit'`).catch(() => ({ rows: [] }));
  w(`- Apeluri API de backfill azi: ${s.rows[0]?.value ?? 'n/a'} (limita backfill setata: ${lim.rows[0]?.value ?? 'n/a'}; plan total 300.000/zi). _Consumul total (scanner + cron) nu e masurat in DB._`);

  const c = await query(`
    SELECT COUNT(*) FILTER (WHERE match_date > NOW() AND match_date < NOW() + INTERVAL '48 hours') AS up48,
           COUNT(*) FILTER (WHERE match_date > NOW() AND match_date < NOW() + INTERVAL '48 hours'
                              AND NOT EXISTS (SELECT 1 FROM predictions p WHERE p.fixture_id = fixtures.fixture_id AND p.lambda_home IS NOT NULL)) AS no_lam,
           COUNT(*) FILTER (WHERE match_date > NOW() AND match_date < NOW() + INTERVAL '48 hours'
                              AND EXISTS (SELECT 1 FROM lambda_v2 v WHERE v.fixture_id = fixtures.fixture_id)) AS v2,
           COUNT(*) FILTER (WHERE status_short IN ('NS','TBD') AND match_date < NOW() - INTERVAL '3 hours' AND match_date > NOW() - INTERVAL '7 days') AS stuck,
           COUNT(*) FILTER (WHERE status_short IN ('NS','TBD') AND match_date <= NOW() - INTERVAL '7 days') AS stale_old,
           COUNT(*) FILTER (WHERE status_short = 'FT' AND match_date > NOW()) AS ft_future,
           COUNT(*) AS total
      FROM fixtures WHERE league_id <> 10`);
  const x = c.rows[0];
  w(`- Meciuri in urmatoarele 48h (fara amicale): **${x.up48}**`);
  w(`  - fara λ in predictions: ${x.no_lam}`);
  w(`  - cu λ NOU (lambda_v2): ${x.v2} (${x.up48 > 0 ? (100 * x.v2 / x.up48).toFixed(0) : 0}%) · restul merg pe fallback λ curat`);
  w(`- Meciuri "blocate" in ultimele 7 zile (NS dar ora de start trecuta de >3h, rezultat neactualizat): ${x.stuck} · NS mai vechi de 7 zile (istoric nefinalizat): ${x.stale_old}`);
  w(`- ANOMALIE date: meciuri FT cu data in viitor in fixtures: ${x.ft_future}`);
  w(`- Total in tabela fixtures: ${x.total}`);
  const h = await query(`SELECT MAX(match_date) AS mx, COUNT(*) AS n FROM fixtures_history WHERE status_short='FT'`);
  w(`- fixtures_history: ${h.rows[0].n} meciuri FT, ultimul din ${h.rows[0].mx ? new Date(h.rows[0].mx).toISOString().slice(0, 10) : 'n/a'}`);
  const hf = await query(`SELECT COUNT(*) n FROM fixtures_history WHERE status_short='FT' AND match_date > NOW()`).catch(() => null);
  if (hf) w(`- ANOMALIE date: meciuri FT cu data in viitor in fixtures_history: ${hf.rows[0].n}`);
  const lv = await query(`SELECT COUNT(*) n, MAX(updated_at) u, MIN(version) v FROM lambda_v2`).catch(() => null);
  if (lv) w(`- lambda_v2: ${lv.rows[0].n} randuri, ultima actualizare ${lv.rows[0].u ? new Date(lv.rows[0].u).toISOString().slice(0, 16).replace('T', ' ') : 'n/a'} UTC, versiune ${lv.rows[0].v || 'n/a'}`);
  const al = await query(`SELECT COUNT(*) n FROM alerts WHERE sent_at > NOW() - INTERVAL '24 hours'`).catch(() => null);
  if (al) w(`- Alerte salvate in ultimele 24h: ${al.rows[0].n} _(starea Telegram nu e urmarita in DB)_`);
  const ms = await query(`SELECT COUNT(*) n, MAX(updated_at) u FROM match_snapshots`).catch(() => null);
  if (ms) w(`- Scanner live: ${ms.rows[0].n} snapshot-uri in match_snapshots` + (ms.rows[0].u ? `, ultima scriere ${f((Date.now() - new Date(ms.rows[0].u)) / 60000, 0)} min in urma` : ''));
});

// ═══════════════ 3. CALITATEA MODELELOR ═══════════════
await section('3. Calitatea modelelor (meciuri terminate, fara amicale)', async () => {
  w('Brier: mai mic = mai bine. Goluri independente Poisson. Bias = λ total prezis − goluri reale medii (pozitiv = λ prea mare).');
  w('**NOU** exista doar pentru meciurile pentru care lambda_v2 a fost scris inainte de start (de la lansare incolo) — comparatia NOU e facuta pe ACELEASI meciuri ca ORIG/CURAT.');
  w();
  const r = await query(`
    SELECT p.fixture_id, p.match_date, p.lambda_home AS lh, p.lambda_away AS la, v.lambda_home AS vh, v.lambda_away AS va,
           COALESCE(f.home_goals, h.home_goals) AS yh, COALESCE(f.away_goals, h.away_goals) AS ya
      FROM predictions p
      LEFT JOIN fixtures f ON f.fixture_id = p.fixture_id
      LEFT JOIN fixtures_history h ON h.fixture_id = p.fixture_id
      LEFT JOIN lambda_v2 v ON v.fixture_id = p.fixture_id AND v.created_at <= p.match_date
     WHERE (f.status_short = 'FT' OR h.status_short = 'FT')
       AND COALESCE(f.home_goals, h.home_goals) IS NOT NULL AND COALESCE(f.away_goals, h.away_goals) IS NOT NULL
       AND p.lambda_home IS NOT NULL AND p.lambda_away IS NOT NULL AND p.match_date IS NOT NULL
       AND p.league_id <> 10 AND (p.created_at IS NULL OR p.created_at <= p.match_date)
       AND p.match_date >= NOW() - INTERVAL '30 days'
     ORDER BY p.match_date`);
  const rows = r.rows.map(x => ({ ...x, lh: +x.lh, la: +x.la, yh: +x.yh, ya: +x.ya, vh: x.vh == null ? null : +x.vh, va: x.va == null ? null : +x.va, d: new Date(x.match_date) }));
  w(`Meciuri terminate cu λ pre-meci inghetat (30 zile): **${rows.length}** · dintre ele cu λ NOU: **${rows.filter(x => x.vh != null).length}**`);
  w();
  if (rows.length < 30) { w('_Prea putine meciuri pentru statistici._'); return; }

  const periods = [['7 zile', 7], ['30 zile', 30]];
  for (const [name, days] of periods) {
    const sub = rows.filter(x => x.d >= new Date(Date.now() - days * 86400000));
    const A = { ORIG: acc(), CURAT: acc() };
    sub.forEach(x => {
      add(A.ORIG, x.lh, x.la, x.yh, x.ya);
      const c = cleanLambda(x.lh, x.la); if (c) add(A.CURAT, c[0], c[1], x.yh, x.ya);
    });
    const NS = sub.filter(x => x.vh != null);
    const B = { ORIG: acc(), CURAT: acc(), NOU: acc() };
    NS.forEach(x => {
      add(B.ORIG, x.lh, x.la, x.yh, x.ya);
      const c = cleanLambda(x.lh, x.la); if (c) add(B.CURAT, c[0], c[1], x.yh, x.ya);
      add(B.NOU, x.vh, x.va, x.yh, x.ya);
    });
    w(`**Ultimele ${name}** — toate meciurile (ORIG vs CURAT)`); w();
    table(['model', 'n', ...KEYS.map(k => 'Brier ' + KNAME[k]), 'bias λ total'],
      Object.entries(A).map(([m, a]) => [m, String(a.n), ...KEYS.map(k => f(a.sq[k] / a.n, 4)), f((a.lam - a.goals) / a.n)]));
    if (NS.length >= 20) {
      w(`**Ultimele ${name}** — doar meciurile cu λ NOU (aceleasi meciuri pentru toate 3)`); w();
      table(['model', 'n', ...KEYS.map(k => 'Brier ' + KNAME[k]), 'bias λ total'],
        Object.entries(B).map(([m, a]) => [m, String(a.n), ...KEYS.map(k => f(a.sq[k] / a.n, 4)), f((a.lam - a.goals) / a.n)]));
    } else w(`_NOU: ${NS.length} meciuri in ${name} — prea putine pentru comparatie (se aduna zilnic)._\n`);
  }

  // pe zi (ultimele 14 zile)
  w('**Pe zi (ultimele 14 zile) — Brier Over 0.5 / 1.5 si bias λ total, ORIG vs CURAT**'); w();
  const byDay = {};
  rows.filter(x => x.d >= new Date(Date.now() - 14 * 86400000)).forEach(x => {
    const k = x.d.toISOString().slice(0, 10);
    (byDay[k] ||= { o: acc(), c: acc() });
    add(byDay[k].o, x.lh, x.la, x.yh, x.ya);
    const c = cleanLambda(x.lh, x.la); if (c) add(byDay[k].c, c[0], c[1], x.yh, x.ya);
  });
  table(['zi', 'n', 'O0.5 orig', 'O0.5 curat', 'O1.5 orig', 'O1.5 curat', 'bias orig', 'bias curat', 'goluri/meci real'],
    Object.keys(byDay).sort().map(k => { const d = byDay[k]; return [k, String(d.o.n), f(d.o.sq.o05 / d.o.n, 4), f(d.c.sq.o05 / d.c.n, 4),
      f(d.o.sq.o15 / d.o.n, 4), f(d.c.sq.o15 / d.c.n, 4), f((d.o.lam - d.o.goals) / d.o.n, 2), f((d.c.lam - d.c.goals) / d.c.n, 2), f(d.o.goals / d.o.n, 2)]; }));

  // calibrare Over 0.5 (30 zile)
  w('**Calibrare Over 0.5 (30 zile): probabilitate prezisa vs frecventa reala**'); w();
  const bins = [[0, 0.85], [0.85, 0.92], [0.92, 0.95], [0.95, 0.97], [0.97, 1.01]];
  const cal = (getP, sub) => bins.map(([lo, hi]) => {
    let n = 0, ps = 0, ys = 0;
    sub.forEach(x => { const p = getP(x); if (p == null || p < lo || p >= hi) return; n++; ps += p; ys += (x.yh + x.ya >= 1) ? 1 : 0; });
    return n ? { n, p: ps / n, y: ys / n } : { n: 0 };
  });
  const NSall = rows.filter(x => x.vh != null);
  const cO = cal(x => mk(x.lh, x.la).o05, rows);
  const cC = cal(x => { const c = cleanLambda(x.lh, x.la); return c ? mk(c[0], c[1]).o05 : null; }, rows);
  const cN = cal(x => mk(x.vh, x.va).o05, NSall);
  table(['interval P(Over 0.5)', 'ORIG n', 'prezis → real', 'CURAT n', 'prezis → real', 'NOU n', 'prezis → real'],
    bins.map((b, i) => [`${b[0] * 100}–${Math.min(b[1], 1) * 100}%`,
      String(cO[i].n), cO[i].n ? `${pct(cO[i].p)} → ${pct(cO[i].y)}` : '-',
      String(cC[i].n), cC[i].n ? `${pct(cC[i].p)} → ${pct(cC[i].y)}` : '-',
      String(cN[i].n), cN[i].n ? `${pct(cN[i].p)} → ${pct(cN[i].y)}` : '-']));
  w('_Intervalele de sus au putine meciuri pe 30 zile: o singura nereusita misca mult procentul. NOU e pe un esantion mai mic (doar de la lansare)._');
});

w('---');
w('_Raport generat automat de scripts/status-report.js (read-only). Nu contine cote, chei sau parole._');

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, L.join('\n') + '\n');
console.log(`raport scris: ${OUT} (${L.length} linii)`);
await pool.end();
