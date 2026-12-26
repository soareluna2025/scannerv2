// api/utils/scan-auth.js — AlohaScan se deschide cu aceeași cheie ca AlohaAdmin (ADMIN_API_KEY).
// Cheia se scrie o dată; serverul pune un cookie HttpOnly cu o semnătură (nu cheia), valabil cât cheia nu se schimbă.
// Cheia deschide aplicația; NU închide datele: /api și scorurile live se citesc ca înainte (cerut de Vlad, 26.12.2026).
import { createHmac, timingSafeEqual } from 'node:crypto';

const NAME = 'aloha_scan', MAX_AGE = 400 * 86_400;   // 400 de zile = maximul acceptat de browsere; se prelungește la fiecare deschidere
const env = k => (process.env[k] || '').trim();
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length > 0 && x.length === y.length && timingSafeEqual(x, y); };
const token = () => (env('ADMIN_API_KEY') ? createHmac('sha256', env('ADMIN_API_KEY')).update('aloha-scan-v1').digest('hex') : '');
const cookie = req => (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(NAME + '='))?.slice(NAME.length + 1);

// Adresa reală: antetul x-forwarded-for se crede doar când vine de la Nginx-ul de pe server; altfel oricine l-ar putea scrie
// ca să ocolească blocarea după 5 chei greșite.
export function clientIp(req) {
  const ip = req.socket?.remoteAddress || 'unknown';
  return /^(::1|127\.|::ffff:127\.)/.test(ip) ? (req.headers['x-forwarded-for'] || '').split(',').pop().trim() || ip : ip;
}

// 5 chei greșite → o oră de pauză pentru acea adresă (comun cu AlohaAdmin)
const fails = new Map();
export function blocked(ip) { const e = fails.get(ip); if (!e) return false; if (Date.now() < e.until) return true; if (e.until) fails.delete(ip); return false; }
export function fail(ip) { const e = fails.get(ip) || { n: 0, until: 0 }; e.n++; if (e.n >= 5) e.until = Date.now() + 3_600_000; fails.set(ip, e); return Math.max(0, 5 - e.n); }
export function success(ip) { fails.delete(ip); }

const setCookie = (res, value, age) => res.setHeader('Set-Cookie', `${NAME}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}`);
// GET = sunt conectat? · POST {key} = conectare · DELETE = deconectare
export function scanLogin(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'DELETE') { setCookie(res, '', 0); return res.status(200).json({ ok: true }); }
  if (req.method === 'GET') {
    const ok = same(cookie(req), token());
    if (ok) setCookie(res, token(), MAX_AGE);
    return res.status(200).json({ ok });
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Metodă nepermisă' });
  const ip = clientIp(req);
  if (blocked(ip)) return res.status(403).json({ ok: false, error: 'Prea multe chei greșite. Încearcă peste o oră.' });
  if (!same(String(req.body?.key || '').trim(), env('ADMIN_API_KEY'))) return res.status(401).json({ ok: false, attempts_left: fail(ip), error: 'Cheie greșită' });
  success(ip); setCookie(res, token(), MAX_AGE);
  return res.status(200).json({ ok: true });
}
