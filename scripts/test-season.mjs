// Sezonul salvat e al meciului, nu anul din calendar. Rulare: node --test scripts/test-season.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { seasonForDate } from '../api/utils/season.js';
const src = f => readFileSync(new URL('../api/' + f, import.meta.url), 'utf8');

test('data ca ultimă soluție: ianuarie 2027 e încă sezonul 2026', () => {
  assert.equal(seasonForDate('2027-01-02T15:00:00Z'), 2026);
  assert.equal(seasonForDate('2026-12-31T15:00:00Z'), 2026);
  assert.equal(seasonForDate('2027-08-20T15:00:00Z'), 2027);
});
test('nicăieri unde se scrie sau se cere un sezon nu mai intră anul din calendar', () => {
  for (const f of ['cron/scanner.js', 'today.js', 'match.js', 'simulate.js']) assert.doesNotMatch(src(f), /new Date\([^)]*\)\.getFullYear\(\)/, f);
  // întâi sezonul din meci, apoi cel din programul salvat, apoi data meciului
  assert.match(src('cron/scanner.js'), /m\.league\?\.season\s+\?\? \(await query\('SELECT season FROM fixtures[\s\S]{0,60}\?\? seasonForDate\(dt\)/);
});
