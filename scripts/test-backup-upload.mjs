// Copia de rezervă: urcarea pe GitHub și ce scrie AlohaAdmin. Rulare: node --test scripts/test-backup-upload.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupState } from '../api/utils/backup-state.js';

const SCRIPT = new URL('./backup_upload.py', import.meta.url).pathname;
async function github(assets = [], mode = {}) {   // un GitHub de probă
  const s = { assets: assets.map((name, i) => ({ id: i + 1, name, size: 1, state: 'uploaded' })), release: assets.length ? { id: 9 } : null, calls: [], auth: new Set() };
  const server = http.createServer(async (q, r) => {
    let n = 0; const parts = []; for await (const c of q) { n += c.length; if (n < 1e4) parts.push(c); }
    s.calls.push(q.method + ' ' + q.url.split('?')[0]); s.auth.add(q.headers.authorization);
    const send = (code, body) => { r.writeHead(code); r.end(body === undefined ? '' : JSON.stringify(body)); };
    if (mode.code) return send(mode.code, { message: 'nu' });
    if (q.url.endsWith('/releases/tags/copii-baza')) return s.release ? send(200, s.release) : send(404, {});
    if (q.method === 'POST' && q.url.endsWith('/releases')) { s.release = { id: 9 }; return send(201, s.release); }
    if (q.method === 'POST') { const a = { id: 99, name: new URL(q.url, 'http://x').searchParams.get('name'), size: mode.short ? n - 1 : n, state: 'uploaded' }; s.assets.push(a); return send(201, a); }
    if (q.method === 'DELETE') { if (mode.nodelete) return send(500, {}); s.assets = s.assets.filter(a => a.id !== Number(q.url.split('/').pop())); return send(204); }
    send(200, s.assets);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  s.close = () => server.close(); s.url = 'http://127.0.0.1:' + server.address().port;
  return s;
}
const dir = mkdtempSync(join(tmpdir(), 'copie-')), key = join(dir, 'token'); writeFileSync(key, 'ghp_SECRET\n');
const run = (args, url = 'http://127.0.0.1:9', token = key) => new Promise(ok => execFile('python3', [SCRIPT, ...args], { env: { ...process.env, no_proxy: '127.0.0.1', BACKUP_API: url, BACKUP_UPLOADS: url, BACKUP_TOKEN_FILE: token } }, (e, out, err) => ok({ code: e?.code ?? 0, text: out + err })));
const file = (name, size = 1000) => { const p = join(dir, name); writeFileSync(p, Buffer.alloc(size, 7)); return p; };
const NEW = 'alohascan-2027-01-08-0330.dump', old = [1, 2, 3, 4, 5, 6, 7].map(d => `alohascan-2027-01-0${d}-0330.dump`);

test('urcă și un fișier de peste 100 MB; rămân ultimele 7, iar fișierele străine nu se ating', async () => {
  const g = await github([...old, 'altceva.txt']), r = await run(['upload', file(NEW, 130e6), '7'], g.url); g.close();
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(g.assets.map(a => a.name).sort(), [...old.slice(1), NEW, 'altceva.txt'].sort());
  assert.ok(g.calls.findIndex(c => c.startsWith('DELETE')) > g.calls.findIndex(c => c.endsWith('/9/assets') && c.startsWith('POST')));
  assert.deepEqual([...g.auth], ['Bearer ghp_SECRET']);
});
test('prima dată își face singur locul; o ștergere nereușită nu strică o copie bună', async () => {
  let g = await github(), r = await run(['upload', file(NEW), '7'], g.url); g.close();
  assert.equal(r.code, 0, r.text); assert.equal(g.assets.length, 1);
  g = await github(old, { nodelete: true }); r = await run(['upload', file(NEW), '7'], g.url); g.close();
  assert.equal(r.code, 0); assert.match(r.text, /nu s-a șters/);
});
test('orice eșec se vede, nu șterge nimic și nu arată tokenul', async () => {
  for (const [mode, says] of [[{ code: 401 }, /nu mai e valabil/], [{ code: 403 }, /nu are voie/], [{ code: 500 }, /răspuns 500/], [{ short: true }, /alt fișier/]]) {
    const g = await github(old, mode), r = await run(['upload', file(NEW), '7'], g.url); g.close();
    assert.notEqual(r.code, 0); assert.match(r.text, says); assert.doesNotMatch(r.text, /SECRET|Traceback/);
    assert.ok(old.every(n => g.assets.some(a => a.name === n)));
  }
  assert.match((await run(['upload', file(NEW), '7'])).text, /nu răspunde/);
  assert.match((await run(['upload', file(NEW), '7'], 'http://127.0.0.1:9', join(dir, 'nimic'))).text, /lipsește/);
});
test('AlohaAdmin: verde doar cu o copie întreagă, proaspătă, ajunsă și pe GitHub', async () => {
  const p = join(dir, 'stare.json'), read = () => JSON.parse(readFileSync(p, 'utf8'));
  await run(['state', p, 'ok', NEW, '500000000', '60']);
  assert.equal(backupState(read()).status, 'ok');
  const good = read().generated_at;
  await run(['state', p, 'local', NEW, '500000000', '60', 'pe GitHub nu a ajuns: x']);
  assert.equal(read().generated_at, good); assert.equal(backupState(read()).status, 'error'); assert.match(backupState(read()).message, /nu a ajuns/);
  await run(['state', p, 'error', 'arhiva nu se poate citi']);
  assert.equal(backupState(read()).status, 'error'); assert.ok(read().local_at);
  await run(['state', p, 'ok', NEW, '5', '60']);
  assert.equal(backupState(read()).status, 'ok');
  assert.equal(backupState(read(), Date.now() + 28 * 3600e3).status, 'error');
  assert.equal(backupState({}).status, 'error');
});
