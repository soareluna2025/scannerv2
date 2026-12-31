// scripts/alerts.mjs — mesaj pe Telegram când se oprește ceva la AlohaScan și când își revine. Cron, la 5 minute.
// Rulează separat de aplicație, ca să poată spune și că aplicația a căzut. Cheile: bash scripts/set-telegram.sh
import { readFile, writeFile, rename, statfs } from 'node:fs/promises';
import { step } from '../api/utils/alerts.js';

const E = process.env, FILE = E.ALERTS_STATE || '/root/.alohascan-alerts.json', FAILED = E.DEPLOY_FAILED || '/root/.auto-deploy-failed-why';
const BASE = E.ALERTS_BASE || 'http://localhost:3000', TG = E.TELEGRAM_API || 'https://api.telegram.org';
const DISK = 0.85;
const get = (path, ms, headers) => fetch(BASE + path, { headers, signal: AbortSignal.timeout(ms) });
const save = async s => { await writeFile(FILE + '.tmp', JSON.stringify(s), { mode: 0o600 }); await rename(FILE + '.tmp', FILE); };

async function look() {
  const seen = [], unread = [];
  const up = await get('/health', 8000).then(r => r.ok, () => false);
  if (!up) { seen.push({ id: 'app', name: 'Aplicația', text: 'nu răspunde; serverul încearcă singur să o repornească' }); unread.push('job:', 'test:', 'plan'); }
  else try {
    const r = await get('/api/alerts', 90_000, { 'x-cron-secret': E.CRON_SECRET || '' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json(); seen.push(...d.problems); unread.push(...d.unread);
  } catch (e) { console.log('nu pot citi /api/alerts:', e.message); unread.push('job:', 'test:', 'plan'); }
  try { const d = await statfs('/'), used = 1 - d.bavail / d.blocks; if (used > DISK) seen.push({ id: 'disc', name: 'Discul', text: `${Math.round(used * 100)}% ocupat, ${Math.round(d.bavail * d.bsize / 1e9)} GB liberi` }); } catch { unread.push('disc'); }
  const why = await readFile(FAILED, 'utf8').catch(() => '');
  if (why.trim()) seen.push({ id: 'deploy', name: 'Instalarea', text: why.trim(), now: true });
  return { seen, read: id => !unread.some(k => id.startsWith(k)) };
}

async function send(text) {   // adresa conține cheia: nu ajunge niciodată în jurnal
  const r = await fetch(`${TG}/bot${E.ALERT_TELEGRAM_TOKEN}/sendMessage`, { method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: E.ALERT_TELEGRAM_CHAT, text, disable_web_page_preview: true }) }).catch(() => null);
  if (!r?.ok) throw new Error('Telegram nu a primit mesajul' + (r ? ' (HTTP ' + r.status + ')' : ''));
}

const old = await readFile(FILE, 'utf8').then(JSON.parse).catch(() => ({}));
const base = { at: Date.now(), configured: !!(E.ALERT_TELEGRAM_TOKEN && E.ALERT_TELEGRAM_CHAT), error: null };
if (!base.configured) { await save({ ...old, ...base }); process.exit(0); }
const { seen, read } = await look(), r = step(old.problems || {}, seen, read);
try {
  if (r.message) { await send(r.message); console.log(new Date().toISOString(), r.message.replace(/\n+/g, ' ')); }
  await save({ ...base, problems: r.state });
} catch (e) {   // netrimis: starea rămâne cea veche, deci mesajul pleacă la următoarea verificare
  console.log(new Date().toISOString(), e.message);
  await save({ ...old, ...base, error: e.message });
}
