// api/utils/api-watch.js — cine a cerut ce de la API-Football, în timpul unui job.
// API-Football răspunde cu HTTP 200 și `errors` când refuză cererea (limită, plan expirat, cheie). Fără acest
// fișier, un cron cu toate cererile refuzate apărea ca „ok”. runWatched() urmărește cererile făcute prin
// fetchApiFootball() cât rulează jobul; judge() dă starea reală: ok | warn | error.
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();
// Chei din `errors` care înseamnă „API-ul nu mai servește contul”, nu „o cerere greșită”.
const FATAL = /^(token|access|requests|plan)$/i;

export function newWatch() { return { calls: 0, failed: 0, fatal: null, last: null }; }
export async function runWatched(watch, fn) { return als.run(watch, fn); }

export function noteCall() { const w = als.getStore(); if (w) w.calls++; }
export function noteFail(msg, fatal = false) {
  const w = als.getStore();
  if (!w) return;
  w.failed++;
  w.last = String(msg).slice(0, 200);
  if (fatal) w.fatal = w.last;
}
// `errors` vine [] când totul e bine, obiect {cheie: mesaj} când nu.
export function noteApiErrors(errors) {
  if (!errors) return;
  const e = Array.isArray(errors) ? errors.map((v, i) => [String(i), v]) : typeof errors === 'object' ? Object.entries(errors) : [['', errors]];
  if (!e.length) return;
  noteFail(e.map(([k, v]) => (k && !/^\d+$/.test(k) ? k + ': ' : '') + (typeof v === 'string' ? v : JSON.stringify(v))).join('; '), e.some(([k]) => FATAL.test(k)));
}

const list = v => (Array.isArray(v) ? v.filter(Boolean).map(x => (typeof x === 'string' ? x : JSON.stringify(x))) : []);

// Starea reală a unei rulări, din codul HTTP + răspunsul jobului + cererile API.
export function judge(httpStatus, body, w = newWatch()) {
  const b = body && typeof body === 'object' ? body : {};
  const own = typeof b.error === 'string' ? b.error : null;
  const last = typeof b.output === 'string' ? b.output.trim().split('\n').pop() : '';   // scripturile Python: ultimul rând spune de ce
  if (own && last) return { status: 'error', error: `${own} — ${last}`.slice(0, 500) };
  if (httpStatus >= 400 || own || b.ok === false || b.success === false) return { status: 'error', error: own || w.last || `HTTP ${httpStatus}` };
  if (w.fatal) return { status: 'error', error: `API-Football refuză cererile — ${w.fatal}` };
  if (w.failed && w.failed >= w.calls) return { status: 'error', error: `toate cele ${w.calls} cereri API au eșuat — ${w.last}` };
  const notes = [...list(b.errors), ...list(b.stats?.errors), ...list(b.api_errors)];
  if (w.failed) notes.unshift(`${w.failed} din ${w.calls} cereri API au eșuat — ${w.last}`);
  if (typeof b.errors === 'number' && b.errors > 0) notes.push(`${b.errors} erori în timpul rulării`);
  return notes.length ? { status: 'warn', error: notes.slice(0, 3).join(' | ').slice(0, 500) } : { status: 'ok', error: null };
}
