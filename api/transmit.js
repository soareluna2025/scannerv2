import { readFile } from 'fs/promises';
import { query } from './db.js';
import { fetchApiFootball } from './utils/fetch-api.js';
import { createTransmitter } from './utils/transmit-core.js';

// GET (public) -> starea transmisiilor; POST {fixture_ids} / DELETE ?fixture_id -> protejate in server.js (x-api-key).
const PICKS = new URL('../public/daily_picks.json', import.meta.url);
// Aceeasi lista "risc 0-0" pe care o citeste frontend-ul; automatul foloseste doar ligile, nu si cupele.
const RISK = new URL('../public/over05_exclusions.json', import.meta.url);
const readJson = async url => JSON.parse(await readFile(url, 'utf8'));

const transmitter = createTransmitter({
  query,
  readPicks: async () => (await readJson(PICKS)).picks || [],
  readRiskLeagues: async () => ((await readJson(RISK)).risk_leagues || []).map(Number),
  // fluxul live existent (cron/scanner.js); daca s-a oprit, verificam direct prin /fixtures
  getLive: () => (Date.now() - (global.lastLiveData?.ts || 0) < 30_000 ? global.lastLiveData.matches || [] : []),
  fetchFixtures: async ids => {
    // Cel mult 10 s, cu tot cu reincercarile din fetchApiFootball: fara limita, o cerere agatata astepta pana la 5 minute.
    const signal = AbortSignal.timeout(10_000);
    const late = new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('fara raspuns in 10 s')), { once: true }));
    const d = await Promise.race([late, (async () => (await fetchApiFootball('/fixtures?ids=' + ids.join('-'), { signal })).json())()]);
    if (d.errors && Object.keys(d.errors).length) throw new Error(JSON.stringify(d.errors).slice(0, 160));
    return d.response || [];
  },
});

export function startTransmitter() {
  global.onLiveData = matches => transmitter.onLive(matches);
  transmitter.sync();
  setInterval(() => transmitter.sync(), 10_000);
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ configured: transmitter.configured(), auto: await transmitter.getAuto(), matches: await transmitter.list() });
    }
    if (req.method === 'POST' && typeof req.body?.auto === 'boolean') {
      const auto = await transmitter.setAuto(req.body.auto);
      transmitter.sync();
      return res.status(200).json({ ok: true, auto });
    }
    if (req.method === 'POST') {
      const ids = new Set((Array.isArray(req.body?.fixture_ids) ? req.body.fixture_ids : []).slice(0, 500).map(Number));
      if (!ids.size) return res.status(400).json({ ok: false, error: 'fixture_ids obligatoriu' });
      // Datele se iau de pe server, din ponturi - nu din ce trimite browserul.
      const picks = (JSON.parse(await readFile(PICKS, 'utf8')).picks || []).filter(p => ids.has(Number(p.fixture_id)));
      const added = await transmitter.add(picks);
      transmitter.sync();
      return res.status(200).json({ ok: true, added, missing: ids.size - picks.length, configured: transmitter.configured() });
    }
    // Stergere din lista „La bot": terminate -> ascunse, neincepute -> retrase, live -> neatinse.
    if (req.method === 'DELETE' && req.query?.fixture_ids) {
      const out = await transmitter.clear(String(req.query.fixture_ids).split(',').slice(0, 500));
      transmitter.sync();
      return res.status(200).json({ ok: true, ...out });
    }
    if (req.method === 'DELETE') {
      const fid = parseInt(req.query?.fixture_id, 10);
      if (!fid) return res.status(400).json({ ok: false, error: 'fixture_id obligatoriu' });
      const removed = await transmitter.remove(fid);
      transmitter.sync();
      return res.status(200).json({ ok: true, removed });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
