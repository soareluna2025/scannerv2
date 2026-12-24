// http-speed.js — răspunsuri comprimate (gzip) fără dependențe noi (doar zlib din Node).
//   compressResponses()  → JSON/text generat de API
//   staticFiles(roots)   → HTML/JS/CSS/JSON de pe disc: comprimate o singură dată, ținute în memorie,
//                          revalidate la fiecare cerere (neschimbat → 304, fără corp)
import { gzip as gzipCb } from 'zlib';
import { promisify } from 'util';
import { readFile, stat } from 'fs/promises';
import { extname, join, sep } from 'path';

const gzip = promisify(gzipCb);
const MIN_BYTES = 1024;
const TEXT = /json|text|javascript|xml/i;
const acceptsGzip = (req) => /\bgzip\b/i.test(req.headers['accept-encoding'] || '');

function varyEncoding(res) {
  const vary = String(res.getHeader('Vary') || '');
  if (!/accept-encoding/i.test(vary)) res.setHeader('Vary', vary ? vary + ', Accept-Encoding' : 'Accept-Encoding');
}

export function compressResponses() {
  return (req, res, next) => {
    if (req.method === 'HEAD' || !acceptsGzip(req)) return next();
    const write = res.write, end = res.end;
    let streamed = false, ending = false;
    res.write = function (...args) { streamed = true; return write.apply(this, args); };
    res.end = function (chunk, encoding, cb) {
      if (ending) return this;
      const whole = !streamed && !res.headersSent && chunk != null && typeof chunk !== 'function'
        && ![204, 206, 304].includes(res.statusCode) && !res.getHeader('Content-Encoding')
        && TEXT.test(String(res.getHeader('Content-Type') || ''));
      const body = whole ? (typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8') : Buffer.from(chunk)) : null;
      if (!body || body.length < MIN_BYTES) return end.apply(this, arguments);
      ending = true;
      gzip(body, { level: 5 }).then((packed) => {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', packed.length);
        varyEncoding(res);
        return packed;
      }, () => body).then((out) => { if (!res.destroyed) end.call(res, out, typeof encoding === 'function' ? encoding : cb); })
        .catch((e) => { console.error('[http-speed]', e.message); res.destroy(); });
      return this;
    };
    next();
  };
}

const TYPES = {
  '.html': 'text/html; charset=UTF-8', '.js': 'application/javascript; charset=UTF-8',
  '.css': 'text/css; charset=UTF-8', '.json': 'application/json; charset=UTF-8', '.svg': 'image/svg+xml',
};
const MAX_FILE = 8 * 1024 * 1024, MAX_ENTRIES = 200;

export function staticFiles(roots, aliases = {}) {
  const cache = new Map();   // cale -> { etag, packed }
  return async (req, res, next) => {
    try {
      if ((req.method !== 'GET' && req.method !== 'HEAD') || req.headers.range || !acceptsGzip(req)) return next();
      let path = decodeURIComponent(req.path);
      path = aliases[path] || path;
      const type = TYPES[extname(path).toLowerCase()];
      if (!type || path.includes('\0') || path.includes('\\') || path.split('/').some((part) => part.startsWith('.'))) return next();
      for (const root of roots) {
        const file = join(root, path);
        if (!file.startsWith(root + sep)) return next();
        const info = await stat(file).catch(() => null);
        if (!info || !info.isFile()) continue;
        if (info.size > MAX_FILE) return next();
        const etag = `W/"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}-gz"`;
        res.setHeader('ETag', etag);
        res.setHeader('Cache-Control', 'no-cache');   // browserul întreabă mereu; un deploy ajunge imediat
        varyEncoding(res);
        if (String(req.headers['if-none-match'] || '').includes(etag)) return res.status(304).end();
        let hit = cache.get(file);
        if (!hit || hit.etag !== etag) {
          hit = { etag, packed: await gzip(await readFile(file), { level: 9 }) };
          if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value);
          cache.set(file, hit);
        }
        res.setHeader('Content-Type', type);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', hit.packed.length);
        return res.status(200).end(req.method === 'HEAD' ? undefined : hit.packed);
      }
      return next();
    } catch (e) {
      return res.headersSent ? next(e) : (['ETag', 'Cache-Control'].forEach((h) => res.removeHeader(h)), next());
    }
  };
}
