// scripts/check-admin.mjs — AlohaAdmin și sistemul sunt sincronizate? Rulează local: node scripts/check-admin.mjs
// 1) fiecare job din crontab e în job-catalog.js și invers; 2) fiecare comandă din public/js/admin.js există pe server;
// 3) fiecare buton ▶ duce la o rută care există.
import { readFileSync } from 'node:fs';
import { JOBS, NOT_JOBS } from '../api/utils/job-catalog.js';
const f = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const bad = [];
const cron = f('scripts/setup-crontab.sh').split('<<EOF')[1].split('\nEOF')[0].split('\n').filter(l => /^[\d*]/.test(l) && !NOT_JOBS.some(n => l.includes(n)));
const hit = (j, l) => (j.cmd ? l.includes(j.cmd) : new RegExp(`/api/(cron/)?${j.id}(?![\\w-])`).test(l));
for (const l of cron) if (!JOBS.some(j => hit(j, l))) bad.push('job fără rând în panou: ' + l.slice(0, 140));
for (const j of JOBS) if (!cron.some(l => hit(j, l))) bad.push('rând în panou fără job: ' + j.id);
const server = f('server.js'), routes = new Set([...f('api/admin.js').matchAll(/router\.(get|post|delete|all)\('([^']+)'/g)].map(m => '/api/admin' + m[2]));
for (const m of server.matchAll(/app\.(get|post|all)\('(\/api\/[^']+)'/g)) routes.add(m[2]);
for (const [pre, list] of [['/api/', 'apiFiles'], ['/api/cron/', 'cronFiles']])
  for (const m of server.match(new RegExp(`const ${list} = \\[([^\\]]+)\\]`))[1].matchAll(/'([^']+)'/g)) routes.add(pre + m[1]);
for (const m of f('public/js/admin.js').matchAll(/['"`](\/api\/[\w/-]+)/g)) if (!routes.has(m[1])) bad.push('comandă din panou care nu există pe server: ' + m[1]);
for (const j of JOBS) if (j.run && !routes.has(j.run.split('?')[0])) bad.push('buton fără rută: ' + j.id);
console.log(bad.length ? bad.join('\n') : `OK: ${JOBS.length} joburi, ${routes.size} rute, totul se potrivește`);
process.exit(bad.length ? 1 : 0);
