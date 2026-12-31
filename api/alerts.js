// api/alerts.js — problemele de acum, văzute din aplicație, pentru scripts/alerts.mjs. Doar citește. Protejat (server.js).
import { cronHealth } from './admin.js';
import { TESTS } from './health-check.js';
import { refreshApiUsage } from './utils/api-usage.js';
import { apiOff } from './utils/api-switch.js';
import { jobProblems } from './utils/alerts.js';

const WATCH = ['Scanner live', 'Ponturi și λ', 'Trimitere la bot', 'Copia de rezervă'];

export default async function handler(req, res) {
  const problems = [], unread = [];
  const part = async (key, fn) => { try { problems.push(...await fn()); } catch (e) { unread.push(key); console.warn('[alerte]', key, e.message); } };
  await part('job:', async () => jobProblems(await cronHealth()));
  for (const name of WATCH) await part('test:' + name, async () => {
    const r = await TESTS[name]();
    return r.status === 'error' ? [{ id: 'test:' + name, name, text: r.message }] : [];
  });
  await part('plan', async () => {
    if (await apiOff()) return [];   // GOAL API pornit sau API-Football oprit din admin: planul nu contează acum
    const a = await refreshApiUsage(9 * 60_000);
    if (!a.ok) throw new Error(a.error);
    return a.expired ? [{ id: 'plan', name: 'Planul API-Football', text: 'a expirat' }]
      : a.days_left != null && a.days_left < 3 ? [{ id: 'plan', name: 'Planul API-Football', text: `mai ține ${a.days_left < 1 ? 'mai puțin de o zi' : a.days_left === 1 ? 'o zi' : a.days_left + ' zile'}` }] : [];
  });
  res.status(200).json({ ok: true, problems, unread });
}
