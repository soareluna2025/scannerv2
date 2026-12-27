// Sigle lipsa. Rulare: node --test scripts/test-logo-fix.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pickLogo, createLogoFix, FAKE, imageKey } from '../api/utils/logo-fix.js';
const S3 = 'https://polymarket-upload.s3.us-east-2.amazonaws.com/', BALL = S3 + 'soccer%20ball-bba4025f77.png';
const T = (n1, l1, n2, l2) => [{ name: n1, logo: l1 }, { name: n2, logo: l2 }];
test('perechile reale din verificarea de pe server', () => {
  const tiz = T('US Amal Tiznit', S3 + 'team_logos/mar1/us-amal-tiznit-5459.png', 'Raja Club Athletic', S3 + 'Raja Club Athletic-20b2ec18aa.png');
  assert.equal(pickLogo('Amal Tiznit', tiz), S3 + 'team_logos/mar1/us-amal-tiznit-5459.png');
  assert.match(pickLogo('Qatar SC', T('Qatar SC', S3 + 'team_logos/qat1/qatar-sc-25914.png', 'AL Wakrah SC', S3 + 'x.png')), /qatar-sc/);
  assert.match(pickLogo('Widad Témara', T('Wydad Sportif Témara', S3 + 'team_logos/mar1/wydad-sportif-tmara-5460.png', 'IR Tanger', S3 + 'IR.png')), /tmara/);
  assert.equal(pickLogo('Thionville Lusitanos', T('Football Bourg en Bresse Péronnas 01', S3 + 'b.png', 'US Thionville Lusitanos', S3 + 'US Thionville Lusitanos-65f7776e67.png')), S3 + 'US%20Thionville%20Lusitanos-65f7776e67.png');
  assert.match(pickLogo('Chassieu Décines', T('FC Saint-Paul-en-Jarez', BALL, 'Chassieu Décines FC', S3 + 'chassieu.png')), /chassieu/);
});
test('mingea generica, alta echipa, alt site sau date lipsa = initiale', () => {
  assert.equal(pickLogo('Rasi Salai United', T('Ratchaburi FC', S3 + 'r.png', 'Rasisalai United', BALL)), null);
  assert.equal(pickLogo('Pattani', T('Sisaket United FC', BALL, 'Pattani FC', S3 + 'soccer ball-bba4025f77.png')), null);
  assert.equal(pickLogo('Amal Tiznit', T('Raja', S3 + 'a.png', 'Wydad', S3 + 'b.png')), null);
  assert.equal(pickLogo('Amal Tiznit', T('Amal Tiznit', 'https://alt.site/a.png', 'Raja', S3 + 'b.png')), null);
  assert.equal(pickLogo('Amal Tiznit', T('Amal Tiznit', 'javascript:alert(1)', 'Raja', null)), null);
  assert.equal(pickLogo('A', undefined), null);
});
test('rularea: sigla buna ramane, cea falsa se inlocuieste, o eroare nu se tine minte', async () => {
  const fakeBytes = Buffer.from('poza falsa'); FAKE.add(imageKey(fakeBytes));
  const saved = {}, asked = [], rows = [{ id: 1, name: 'Raja Casablanca', slug: 's' }, { id: 2, name: 'Amal Tiznit', slug: 's' }, { id: 3, name: 'Pattani', slug: null }, { id: 4, name: 'Cazut', slug: 's' }, { id: 5, name: 'Veche', slug: null, logo: S3 + 'veche.png' }];
  const run = createLogoFix({ leagues: new Set([200]), log() {}, query: async (q, p) => { if (/^INSERT/.test(q)) saved[p[0]] = [p[1], p[2]]; return { rows: /^SELECT/.test(q) ? rows : [] }; },
    fetchFn: async u => { asked.push(u); const id = Number(/teams\/(\d+)/.exec(u)?.[1]);
      if (id === 4) return { ok: false, status: 503 };
      if (id) return { ok: true, arrayBuffer: async () => (id === 1 ? Buffer.from('raja') : fakeBytes) };
      return { ok: true, json: async () => ({ teams: T('US Amal Tiznit', S3 + 'tiznit.png', 'Raja Club Athletic', S3 + 'raja.png') }) }; } });
  assert.deepEqual(await run(), { checked: 4, fake: 3, found: 2, failed: 1 });
  assert.deepEqual(saved, { 1: [false, null], 2: [true, S3 + 'tiznit.png'], 3: [true, null], 5: [true, S3 + 'veche.png'] });
  assert.equal(asked.filter(u => /gamma/.test(u)).length, 1);
  assert.ok(asked.every(u => !/v3\.football/.test(u)));
});
test('pe ecran: sigla de la Polymarket, initialele sau sigla obisnuita', () => {
  const src = readFileSync(new URL('../public/js/app-state.js', import.meta.url), 'utf8');
  const part = src.slice(src.indexOf('function teamInitials'), src.indexOf('// [P06]'));
  const { tLogo, setLogoFix } = new Function('localStorage', part + ';return {tLogo,setLogoFix};')({ getItem: () => null, setItem() {} });
  const A = id => 'https://media.api-sports.io/football/teams/' + id + '.png';
  setLogoFix({ 18753: S3 + 't.png', 6582: '' });
  assert.match(tLogo({ id: 18753, name: 'Amal Tiznit', logo: A(18753) }, 48), /amazonaws\.com\/t\.png/);
  assert.match(tLogo({ id: 6582, name: 'Pattani FC', logo: A(6582) }, 48), />PF</);
  assert.match(tLogo({ id: 1, name: 'Raja', logo: A(1) }, 48), /teams\/1\.png/);
  setLogoFix(undefined);
  assert.match(tLogo({ id: 18753, name: 'x', logo: A(18753) }, 48), /amazonaws/);
});
