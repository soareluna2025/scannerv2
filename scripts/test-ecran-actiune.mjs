// Ce se vede pe cartonase: punctele din ultimele 10 minute, nu media. Rulare: node --test scripts/test-ecran-actiune.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL('../public/js/' + f, import.meta.url), 'utf8');
const card = new Function('window', 'matchTimeBadge', 'liveGoalPct', '_lamV2Total', 'tLogo', 'htmlEsc', read('preferate.js').match(/function lvCardHtml\([\s\S]*?\n\}/)[0] + ';return lvCardHtml;')(
  {}, () => ({ c: '#fff', t: "24'" }), () => null, () => null, () => '', x => x);
const m = act => ({ fixture: { id: 1, status: { short: '1H', elapsed: 24 } }, league: {}, teams: { home: { name: 'A' }, away: { name: 'B' } }, goals: {}, events: [], _act: act && { average: 0.44, points: 12, shots_on_target: 3, other_shots: 9, corners: 12, ...act } });
const shown = (act, on, top) => card(m(act), '', false, on, top).match(/<div class="lv-act">(.*?)<\/div>/)?.[1].replace(/<[^>]+>/g, '|');
test('cartonasul live: „Ultimele 10 min", cu locul; fara 10 minute de date e „—", iar unde nu aparea media nu apare nimic', () => {
  assert.equal(shown({ last10: 14, played: 24 }, true, 1), '|Ultimele 10 min||14| · locul 1||');
  assert.equal(shown({ last10: 0, played: 24 }, true, 0), '|Ultimele 10 min||0|');
  assert.equal(shown({ last10: null, played: 8 }, true, 0), '|Ultimele 10 min||—|');
  assert.equal(shown(null, true, 0), '|Ultimele 10 min||—|');
  assert.equal(shown({ last10: 14, played: 24 }, false, 0), undefined);
});
test('Alese: motivele noi, pe intelesul lui Vlad', () => {
  const src = read('transmit.js'), why = new Function(src.match(/var WHY=.*;/)[0] + src.match(/function why\(m\)\{[\s\S]*?\n\}/)[0] + ';return why;')();
  assert.deepEqual([{ why: 'se aduna date' }, { why: 'fara actiune acum', place: 4 }, { why: 'asteapta minutul 15' }, { why: 'fara statistici' }, { lost: [[4, 60], [9, 20]] }, { lost: [[9, 60], [9, 20]] }, { lost: [[9, 20], [9, 20]] }].map(why),
    ['se adună date', 'fără acțiune acum', 'așteaptă minutul 15', 'fără șuturi încă', 'locuri ocupate: 4 sub 9', 'puncte egale, meci mai vechi', 'puncte egale, λ mai mic']);
  assert.ok(!/\b(media|medii|medie)\b/i.test(src), 'a ramas media pe ecran');
});
