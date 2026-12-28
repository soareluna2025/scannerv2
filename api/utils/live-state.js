// api/utils/live-state.js — de ce nu vin scorurile live, pe înțelesul lui Vlad (28.12.2026). null = totul e bine.
// Scrie: cron/scanner.js (la fiecare citire live). Citesc: api/football.js și TICK-ul din server.js.
import { getApiUsage } from './api-usage.js';
import { planDay } from './api-gate.js';

const FREE_DAY = 100;          // planul Free = 100 de cereri pe zi: așa arată contul după ce expiră abonamentul
let failed = null, since = 0;

// Antetele API-ului sunt cele mai proaspete; /status rămâne pentru prima citire de după repornire.
export function planExpired() {
  const d = planDay();
  return d != null ? d <= FREE_DAY : getApiUsage().expired;
}
export function reasonOf(msg) {
  const s = String(msg || '');
  if (/^GOAL API/.test(s)) return s;
  if (/oprit din admin/i.test(s)) return 'API-Football e oprit din admin';
  if (planExpired()) return 'Abonament API-Football expirat';
  if (/request limit for the day|"requests"/i.test(s)) return 'Limita de cereri pe azi e atinsă';
  if (/suspended|"token"|"access"|HTTP 40[13]/i.test(s)) return 'Cheia API-Football e refuzată';
  return 'API-Football nu răspunde';
}
export function noteLiveOk() { failed = null; since = 0; }
export function noteLiveFail(msg, t = Date.now()) { since ||= t; failed = String(msg); }
// O singură citire ratată nu e o pană: motivul apare după 20 de secunde.
export const liveWhy = (t = Date.now()) => (failed && t - since > 20_000 ? reasonOf(failed) : null);
