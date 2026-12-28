// api/utils/api-gate.js — o singură poartă spre API-Football, pentru tot serverul.
// Planul are o limită pe MINUT (Custom: 1.200/min, 20/s), nu doar una pe zi. Backfill-ul trecea de ea, iar API-ul refuza
// atunci TOATE cererile, și pe cele live. Aici fiecare cerere are o prioritate:
//   0 = live și bot (trec mereu, fără coadă) · 1 = aplicația și cron-urile · 2 = backfill (doar ce rămâne liber)
// Limitele vin din antetele răspunsurilor API, deci se potrivesc singure la alt plan.
const now = () => Date.now(), utcDay = () => new Date().toISOString().slice(0, 10);
const L = { perMin: 1200, day: 300_000, minLeft: null, minAt: 0, dayLeft: null, dayKey: '' };
const BACK_MAX = 10;            // cereri/s pentru backfill: termină cota zilei în ~6 ore, fără să simtă live-ul
const LIVE_SHARE = 1 / 3;       // cât din cota zilei rămâne pentru live, bot, aplicație și cron-uri
let tokens = 7, back = 1, last = now(), hold = 0, holdBack = 0, lag = 0, timer = null;
const q1 = [], q2 = [], sent = { 0: [], 1: [], 2: [] };

const rate = () => L.perMin / 60 * 0.9;
const burst = () => Math.max(1, rate() * 0.4);   // cel mult atâtea cereri odată, fără vârfuri; minim 1, altfel pe un plan mic (Free, 10/min) nu mai trece NICIUNA
const backRate = () => Math.min(BACK_MAX, rate() * 0.55);
function refill() {
  const t = now(), s = (t - last) / 1000; last = t;
  tokens = Math.min(burst(), tokens + s * rate());
  back = Math.min(3, back + s * backRate());
}
function sentNow(p) { const t = now(), a = sent[p]; a.push(t); while (a.length && a[0] < t - 60_000) a.shift(); }

// Câte cereri păstrăm din cota zilei: scade spre miezul nopții (UTC), ca să nu rămână nefolosite.
export function dayReserve(t = now()) {
  const left = 1 - (t % 86_400_000) / 86_400_000;
  return Math.round(L.day * Math.max(0.02, LIVE_SHARE * left));
}
// De ce stă backfill-ul acum (null = poate merge).
export function backfillBlock() {
  const t = now(), live = global.lastLiveData?.ts, age = live ? t - live : 0;
  if (t < Math.max(hold, holdBack)) return 'API-ul a cerut o pauză';
  if (L.dayKey === utcDay() && L.dayLeft != null && L.dayLeft < dayReserve(t)) return 'cota de azi e păstrată pentru live; continuă singur';
  if (L.minLeft != null && t - L.minAt < 15_000 && L.minLeft < L.perMin * 0.25) return 'limita pe minut e aproape atinsă';
  if (age > 8_000 && age < 120_000) return 'datele live întârzie, au prioritate';
  if (lag > 250) return 'serverul e încărcat';
  return null;
}
function pump() {
  timer = null; refill();
  const t = now();
  for (let i = q1.length - 1; i >= 0; i--) if (q1[i].stop?.()) q1.splice(i, 1)[0].no(Object.assign(new Error('oprit'), { stopped: true }));
  if (dayOver()) while (q1.length) q1.shift().ok();   // cota zilei e gata: nimeni nu mai așteaptă degeaba (fetch-api.js răspunde singur)
  while (q1.length && tokens >= 1 && t >= hold) { tokens--; sentNow(1); q1.shift().ok(); }
  for (let i = q2.length - 1; i >= 0; i--) if (q2[i].stop?.()) q2.splice(i, 1)[0].no(Object.assign(new Error('oprit'), { stopped: true }));
  while (q2.length && back >= 1 && tokens >= burst() * 0.4 && !q1.length && !backfillBlock()) { tokens--; back--; sentNow(2); q2.shift().ok(); }
  if (q1.length || q2.length) timer = setTimeout(pump, 50);
}
export function gate(prio = 1, stop) {
  if (prio === 0) { refill(); tokens = Math.max(-rate(), tokens - 1); sentNow(0); return Promise.resolve(); }
  if (prio === 1 && dayOver()) return Promise.resolve();
  return new Promise((ok, no) => { (prio === 2 ? q2 : q1).push({ ok, no, stop }); if (!timer) timer = setTimeout(pump, 0); });
}
// Antetele fiecărui răspuns: limitele reale și cât a mai rămas.
export function noteHeaders(h) {
  const n = k => { const v = Number(h?.get?.(k)); return h?.get?.(k) != null && Number.isFinite(v) ? v : null; };
  const pm = n('x-ratelimit-limit'), pl = n('x-ratelimit-remaining'), d = n('x-ratelimit-requests-limit'), dl = n('x-ratelimit-requests-remaining');
  if (pm > 0) L.perMin = pm;
  if (pl != null) { L.minLeft = pl; L.minAt = now(); }
  if (d > 0) { L.day = d; L.daySeen = d; }
  if (dl != null) { L.dayLeft = dl; L.dayKey = utcDay(); }
}
// Refuz pentru prea multe cereri: live-ul reîncearcă repede, restul așteaptă.
export function noteLimited() { hold = Math.max(hold, now() + 5_000); holdBack = Math.max(holdBack, now() + 60_000); }
export function noteDayOver() { L.dayLeft = 0; L.over = true; L.dayKey = utcDay(); }
export function noteDayOk() { if (L.over) { L.over = false; if (L.dayLeft === 0) L.dayLeft = null; } }   // API-ul servește din nou (zi nouă sau abonament reînnoit)
// API-ul a refuzat azi cu „limita zilei”; scanerul live încearcă în continuare și ridică el semnul.
export const dayOver = () => !!L.over && L.dayKey === utcDay();
export const planDay = () => L.daySeen ?? null;   // cererile pe zi ale planului, din antetele API; null = încă necitit
export function gateState() {
  const t = now(), n = p => sent[p].filter(x => x > t - 60_000).length;
  return { per_min: L.perMin, live: n(0), normal: n(1), backfill: n(2), waiting: q2.length, day_left: L.dayKey === utcDay() ? L.dayLeft : null, reserve: dayReserve(), block: backfillBlock() };
}
let beat = now();
setInterval(() => { const t = now(); lag = Math.max(t - beat - 250, lag * 0.7); beat = t; }, 250).unref();
