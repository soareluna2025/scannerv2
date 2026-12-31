// Alertele de pe telefon. Rulare: node --test scripts/test-alerts.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { step, jobProblems } from '../api/utils/alerts.js';

const P = { id: 'job:x', name: 'Jobul „X”', text: 'a picat' };
const play = rounds => { let s = {}; return rounds.map(([seen, read]) => { const r = step(s, seen, read); s = r.state; return r.message; }); };

test('un mesaj la cădere, unul la revenire, nimic între ele', () => {
  const m = play([[[P]], [[P]], [[P]], [[]], [[]], [[]]]);
  assert.deepEqual(m.map(Boolean), [false, true, false, false, true, false]);
  assert.match(m[1], /🔴[^]*Jobul „X”: a picat/); assert.match(m[4], /🟢[^]*Jobul „X”/);
});
test('o pâlpâire de o verificare nu trimite nimic', () => {
  assert.deepEqual(play([[[P]], [[]], [[P]], [[]]]), [null, null, null, null]);
  assert.deepEqual(play([[[P]], [[P]], [[]], [[P]], [[]], [[P]]]).map(Boolean), [false, true, false, false, false, false]);
});
test('sursa necitită nu înseamnă „și-a revenit”; instalarea picată se spune imediat', () => {
  assert.deepEqual(play([[[P]], [[P]], [[], () => false], [[], () => false], [[], () => false]]).map(Boolean), [false, true, false, false, false]);
  assert.ok(play([[[{ ...P, now: true }]]])[0]);
});
test('joburile oprite cu bună știință nu dau alarmă', () => {
  const j = (id, state, error) => ({ id, name: id, state, error });
  const l = jobProblems([j('a', 'error', 'API-Football refuză cererile — API-Football stă cât merge GOAL API'), j('b', 'error', 'API-Football e oprit din admin'), j('c', 'error', 'baza a căzut'), j('d', 'late'), j('e', 'ok'), j('f', 'never'), j('g', 'warn', 'x'), j('backup', 'late')]);
  assert.deepEqual(l.map(p => p.id), ['job:c', 'job:d']);
});
test('cap-coadă: aplicația cade și revine; un mesaj netrimis pleacă data viitoare; cheia nu ajunge în jurnal', async () => {
  const dir = await mkdtemp(tmpdir() + '/alerte-'), sent = [];
  let up = true, tg = true;
  const srv = createServer((q, r) => {
    if (q.url.startsWith('/botSECRET/')) { let b = ''; q.on('data', c => b += c).on('end', () => { if (tg) sent.push(JSON.parse(b)); r.writeHead(tg ? 200 : 500).end('{"ok":true}'); }); return; }
    if (!up) return void r.writeHead(503).end();
    if (q.url === '/api/alerts') return void r.writeHead(q.headers['x-cron-secret'] === 'c' ? 200 : 401).end('{"problems":[],"unread":[]}');
    r.end('{}');
  });
  await new Promise(y => srv.listen(0, '127.0.0.1', y));
  const base = 'http://127.0.0.1:' + srv.address().port, FILE = dir + '/s.json';
  const run = (x = {}) => new Promise((y, n) => execFile(process.execPath, [fileURLToPath(new URL('./alerts.mjs', import.meta.url))],
    { env: { ALERTS_STATE: FILE, DEPLOY_FAILED: dir + '/why', ALERTS_BASE: base, TELEGRAM_API: base, CRON_SECRET: 'c', ALERT_TELEGRAM_TOKEN: 'SECRET', ALERT_TELEGRAM_CHAT: '7', ...x } }, (e, o, er) => e ? n(e) : y(o + er)));
  const mine = () => sent.filter(m => !/Discul/.test(m.text));   // discul mașinii pe care rulează testul nu ne privește
  try {
    await run({ ALERT_TELEGRAM_TOKEN: '' }); assert.equal(JSON.parse(await readFile(FILE)).configured, false);
    await run(); await run(); assert.equal(mine().length, 0);
    up = false; await run(); tg = false;
    assert.doesNotMatch(await run(), /SECRET/); assert.ok(JSON.parse(await readFile(FILE)).error);
    tg = true; await run(); assert.equal(mine().length, 1); assert.match(mine()[0].text, /Aplicația: nu răspunde/); assert.equal(mine()[0].chat_id, '7');
    up = true; await run(); await run(); assert.equal(mine().length, 2); assert.match(mine()[1].text, /merge din nou[^]*Aplicația/);
    await writeFile(dir + '/why', 'versiunea abc nu a pornit'); await run(); assert.match(mine()[2].text, /Instalarea: versiunea abc/);
  } finally { srv.close(); await rm(dir, { recursive: true, force: true }); }
});
