// api/utils/bot-link.js — legătura cu Aloha-Bot, așa cum o arată AlohaAdmin. Doar citește ce ține minte transmit-core.
// AlohaScan îi scrie botului cel puțin o dată pe minut, și fără meciuri; după LOST_MS fără răspuns, legătura e căzută.
export const LOST_MS = 100_000;
const ago = ms => { const s = Math.round(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60); return h >= 48 ? Math.floor(h / 24) + ' zile' : h ? h + ' h ' + (m % 60) + ' min' : m ? m + ' min' : s + ' s'; };
const cents = v => String(Math.round(v * 100) / 100).replace('.', ',') + '¢';

// link = { since, okAt, failAt, error, bot, rules }; since = de când rulează AlohaScan
export function botLink(link, now = Date.now()) {
  if (!link) return { up: null, text: 'se verifică' };
  const last = link.okAt ?? link.since, silent = now - last;
  const up = silent <= LOST_MS ? (link.okAt == null ? null : true) : false;
  const text = link.okAt == null ? (up === false ? `niciun răspuns de când a pornit AlohaScan, acum ${ago(silent)}` : 'se verifică') : `ultimul răspuns acum ${ago(silent)}`;
  const out = { up, text, error: up === false ? link.error || null : null, state: null, bots: null, limits: null };
  if (up !== true) return out;   // cât nu răspunde, ce știam despre el nu mai e sigur
  if (link.bot) {
    out.state = link.bot.engine === 'running' ? 'pornit' : link.bot.engine === 'stopping' ? 'se oprește' : link.bot.engine === 'error' ? 'în eroare' : 'oprit';
    const on = (link.bot.bots || []).filter(b => b.enabled).map(b => b.name), bets = (link.bot.bots || []).filter(b => b.bet).map(b => b.name);
    out.bots = (on.length ? 'porniți: ' + on.join(', ') : 'niciun bot pornit') + (bets.length ? ' · cu pariu: ' + bets.join(', ') : '');
  }
  const r = link.rules || {};
  if (r.minute != null && r.buy != null) out.limits = `cumpără între minutele ${r.first ?? 0} și ${r.minute}, ${r.steps?.length ? `după λ, între ${cents(Math.min(...r.steps.map(p => p.cents)))} și ${cents(r.buy)}` : `la cel mult ${cents(r.buy)}`}`;
  return out;
}
