// Piata Over a unui meci pe Polymarket. Mutat neschimbat din api/polymarket-prices.js, folosit si de cron/polymarket-history.js.
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
export const overToken = (m) => {
  const ids = parse(m.clobTokenIds), outs = parse(m.outcomes);
  return ids?.[Math.max(0, (outs || []).findIndex(o => /over/i.test(o)))] || null;
};
// Linia O/U a unei piete pe MECI INTREG. Exclude reprizele ("1st Half O/U 0.5") si totalurile pe echipa ("<Echipa> O/U 0.5").
export function fullMatchLine(m) {
  const label = String(m.question || m.groupItemTitle || '');
  const x = /(.*?)O\/U\s+(\d+(?:\.\d+)?)\s*$/i.exec(label);
  if (!x) return null;
  const prefix = x[1];
  if (/1st|2nd|first|second|half|\b[12]h\b/i.test(prefix)) return null;
  const pre = prefix.replace(/[:\-–\s]+$/, '').trim();
  if (pre && !/\bvs\.?\b/i.test(pre)) return null;   // prefix = nume de echipa -> total pe echipa
  return Number(x[2]).toFixed(1);
}
