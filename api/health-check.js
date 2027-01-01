// api/health-check.js — „Test complet” din AlohaAdmin. Verifică sistemul așa cum e acum: fiecare test citește sursa reală
// (codul, baza, jurnalele, discul), nu copii ale valorilor. Doar citește. Protejat cu X-Api-Key (server.js).
import { readFile, statfs } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { query } from './db.js';
import { cronHealth } from './admin.js';
import { refreshApiUsage } from './utils/api-usage.js';
import { checkTableFreshness } from './utils/table-freshness.js';
import { NOT_JOBS } from './utils/job-catalog.js';
import { botLink } from './utils/bot-link.js';
import { BACKUP_STATE, backupState } from './utils/backup-state.js';
import { apiOffNow, goalOnNow } from './utils/api-switch.js';

const ROOT = new URL('../', import.meta.url);
const src = f => readFile(new URL(f, ROOT), 'utf8');
const ok = message => ({ status: 'ok', message }), warn = message => ({ status: 'warn', message }), bad = message => ({ status: 'error', message });
const names = l => l.slice(0, 4).join(', ') + (l.length > 4 ? ` și încă ${l.length - 4}` : '');

export const TESTS = {
  'Baza de date': async () => {
    const t = Date.now(), { rows } = await query(`SELECT pg_database_size(current_database())::bigint b, (SELECT count(*)::int FROM pg_stat_activity WHERE datname=current_database()) c`);
    const ms = Date.now() - t;
    return (ms > 1000 ? warn : ok)(`răspunde în ${ms} ms · ${(rows[0].b / 1e9).toFixed(1).replace('.', ',')} GB · ${rows[0].c} conexiuni`);
  },
  'API-Football': async () => {
    const a = await refreshApiUsage();
    if (!a.ok) return bad(a.error);
    if (a.expired) return bad('planul a expirat');
    const m = `${a.requests_today.toLocaleString('ro-RO')} cereri azi din ${a.limit_day.toLocaleString('ro-RO')}`;
    if (a.days_left != null && a.days_left < 3) return warn(`${m} · planul expiră în ${a.days_left < 1 ? 'mai puțin de o zi' : (a.days_left === 1 ? 'o zi' : a.days_left + ' zile')}`);
    return (a.pct_used > 90 ? warn : ok)(m);
  },
  'Tabele': async () => {
    const { tables, summary } = await checkTableFreshness();
    const p = summary.paused, l = tables.filter(t => !['OK', 'PAUSED'].includes(t.status)).map(t => t.table);
    return l.length ? warn(`${summary.ok} din ${summary.total} la zi · de verificat: ${names(l)}`) : ok(p ? `${summary.ok} la zi, ${p} în pauză` : `toate cele ${summary.total} sunt la zi`);
  },
  'Joburi': async () => {
    const l = await cronHealth(), e = l.filter(j => j.state === 'error').map(j => j.name), w = l.filter(j => ['late', 'never', 'warn'].includes(j.state)).map(j => j.name), p = l.filter(j => j.state === 'paused').length;
    return e.length ? bad(`cu eroare: ${names(e)}`) : w.length ? warn(`de verificat: ${names(w)}`) : ok(p ? `${l.length - p} au rulat la timp, ${p} în pauză` : `toate cele ${l.length} au rulat la timp`);
  },
  'Programul joburilor': async () => {   // crontab-ul instalat = scripts/setup-crontab.sh ?
    const inst = await new Promise((y, n) => execFile('crontab', ['-l'], (e, o) => (e ? n(new Error('nu pot citi crontab-ul')) : y(o))));
    // comparăm orarul și ținta fiecărui rând, fără cheia secretă și fără căile variabile
    const key = l => l.trim().split(/\s+/).slice(0, 5).join(' ') + ' ' + (l.match(/\/api\/[\w/-]+|[\w-]+\.(?:py|sh|mjs|js)\b/g) || []).join(' ').replace(/\$\{\w+\}/g, '');
    const lines = t => new Set(t.split('\n').filter(l => /^[\d*]/.test(l)).map(key));
    const want = lines((await src('scripts/setup-crontab.sh')).split('<<EOF')[1].split('\nEOF')[0]), have = lines(inst);
    const miss = [...want].filter(x => !have.has(x)), extra = [...have].filter(x => !want.has(x));
    return miss.length || extra.length ? bad(`${miss.length} lipsesc, ${extra.length} în plus față de cod`) : ok(`${have.size} programări, la fel ca în cod (${NOT_JOBS.length} sunt paza serverului)`);
  },
  'Formule': async () => {   // greutățile citite din cod, nu copiate aici
    const e = await src('api/enrich.js'), i = e.indexOf('export function calcConfidencePreMatch'), body = e.slice(i, e.indexOf('_finalizeConfidence', i));
    const w = Object.fromEntries([...body.matchAll(/score:\s*(score\d),\s*w:\s*([\d.]+)/g)].map(m => [m[1], Number(m[2])]));
    const want = { score1: .30, score2: .25, score3: .15, score7: .25, score6: .05 };
    const wrong = Object.keys(want).filter(k => w[k] !== want[k]);
    if (i < 0 || wrong.length || Object.keys(w).length !== 5) return bad('greutățile din cod diferă de cele stabilite: ' + (wrong.join(', ') || 'număr diferit'));
    return /simCount\s*=\s*10000\b/.test(await src('api/monte-carlo.js')) ? ok('greutăți 30/25/25/15/5 și 10.000 de simulări, neschimbate') : bad('numărul de simulări s-a schimbat');
  },
  'Scanner live': async () => {
    const d = global.lastLiveData;
    if (apiOffNow() && !goalOnNow()) return warn('API-Football e oprit din admin (Unelte)');
    if (!d?.ts) return warn('încă nu a citit nimic de la pornire');
    const s = Math.round((Date.now() - d.ts) / 1000);
    return s > 60 ? bad(`ultima citire acum ${s} s`) : ok(`${d.matches.length} meciuri · citit acum ${s} s`);
  },
  'Ponturi și λ': async () => {
    const p = JSON.parse(await src('public/daily_picks.json')), age = (Date.now() - Date.parse(p.generated_at)) / 60_000;
    const { rows } = await query(`SELECT count(*)::int n, count(v.fixture_id)::int l FROM fixtures f LEFT JOIN lambda_v2 v ON v.fixture_id=f.fixture_id
                                   WHERE f.status_short='NS' AND f.league_id<>10 AND f.match_date BETWEEN NOW() AND NOW()+INTERVAL '24 hours'`);
    const m = `${p.picks.length} ponturi · λ la ${rows[0].l} din ${rows[0].n} meciuri în 24 h`;
    return age > 30 ? bad(`ponturile sunt vechi de ${Math.round(age)} minute`) : rows[0].n && rows[0].l / rows[0].n < .9 ? warn(m) : ok(m);
  },
  'Trimitere la bot': async () => {
    if (!process.env.TRANSMIT_BASE_URL || !process.env.TRANSMIT_TOKEN) return bad('adresa sau cheia botului lipsesc');
    const { rows } = await query(`SELECT count(*)::int n, count(*) FILTER (WHERE bot)::int b, count(*) FILTER (WHERE last_error IS NOT NULL)::int e, max(last_error) err FROM transmit_matches WHERE state='active' AND kickoff > NOW() - INTERVAL '3 hours'`);
    const r = rows[0];
    const l = botLink(global.botLink?.());
    if (l.up === false) return bad(`botul nu răspunde: ${l.text}${l.error ? ' · ' + l.error : ''}`);
    if (r.e) return bad(`${r.e} meciuri nu ajung la bot: ${r.err}`);
    return (l.state === 'în eroare' ? bad : l.up ? ok : warn)([`${r.b} la bot din ${r.n} alese`, l.text, l.state && 'botul e ' + l.state, l.limits].filter(Boolean).join(' · '));
  },
  'Copia de rezervă': async () => {
    return backupState(JSON.parse(await readFile(BACKUP_STATE, 'utf8').catch(() => { throw new Error('nu s-a făcut încă nicio copie cu scriptul nou'); })));
  },
  'Alerte pe telefon': async () => {   // scris de scripts/alerts.mjs, la 5 minute
    const s = JSON.parse(await readFile('/root/.alohascan-alerts.json', 'utf8').catch(() => { throw new Error('verificarea nu a rulat încă'); })), min = Math.round((Date.now() - s.at) / 60_000);
    if (!s.configured) return warn('Telegram nu e legat încă');
    if (min > 15) return bad(`verificarea nu a mai rulat de ${min} minute`);
    return s.error ? bad(s.error) : ok(`verificat acum ${min} min`);
  },
  'Disc': async () => {
    const d = await statfs('/'), used = 1 - d.bavail / d.blocks, m = `${Math.round(used * 100)}% ocupat, ${Math.round(d.bavail * d.bsize / 1e9)} GB liberi`;
    return (used > .95 ? bad : used > .9 ? warn : ok)(m);
  },
};

export default async function handler(req, res) {
  // pe rând, nu toate odată: serverul are 2 GB de memorie și tabelele mari se citesc greu
  const tests = [];
  for (const [name, fn] of Object.entries(TESTS)) {
    let timer;
    const r = await Promise.race([fn(), new Promise((_, n) => { timer = setTimeout(() => n(new Error('nu a răspuns în 40 s')), 40_000); })])
      .catch(e => bad(e.message)).finally(() => clearTimeout(timer));
    tests.push({ name, ...r });
  }
  const n = s => tests.filter(t => t.status === s).length;
  res.status(200).json({ ok: true, ts: Date.now(), tests, summary: { ok: n('ok'), warn: n('warn'), error: n('error') } });
}
