import { readFile } from 'fs/promises';
import { query } from './db.js';
import { fetchApiFootball } from './utils/fetch-api.js';
import { goalOnNow } from './utils/api-switch.js';
import { over05 } from './polymarket-prices.js';
import { createTransmitter, ROTATE_MS } from './utils/transmit-core.js';

// GET (public) -> starea transmisiilor; POST {fixture_ids} / DELETE ?fixture_id -> protejate in server.js (x-api-key).
const PICKS = new URL('../public/daily_picks.json', import.meta.url);
// Aceeasi lista "risc 0-0" pe care o citeste frontend-ul; aici pentru cartonasele verzi din PolyMarket si pentru ce intra singur in Alese.
const RISK = new URL('../public/over05_exclusions.json', import.meta.url);
const readJson = async url => JSON.parse(await readFile(url, 'utf8'));

const transmitter = createTransmitter({
  query,
  readPicks: async () => (await readJson(PICKS)).picks || [],
  readRiskLeagues: async () => ((await readJson(RISK)).risk_leagues || []).map(Number),
  readCups: async () => ((await readJson(RISK)).cups || []).map(Number),
  readLambda: async id => {
    const r = (await query('SELECT lambda_home + lambda_away AS lam FROM lambda_v2 WHERE fixture_id=$1', [id])).rows[0];
    const v = Number(r?.lam);
    return v > 0 ? Math.round(v * 100) / 100 : null;   // λ v2, ca pe cartonaș
  },
  priceOf: over05,
  onTop: ids => { global.botTop = new Map(ids.map((id, i) => [id, i + 1])); },   // cartonasele verzi din PolyMarket
  onMinute: minute => { global.botMinute = minute; },   // sliderul din bot: pana atunci cere scannerul suturi si cornere la MoviOdds
  onPolymarket: async id => (await query('SELECT 1 FROM polymarket_links WHERE fixture_id=$1', [id])).rows.length > 0,
  readSlugs: async ids => new Map((await query('SELECT fixture_id, slug FROM polymarket_links WHERE fixture_id = ANY($1::bigint[])',
    ['{' + ids.join(',') + '}'])).rows.map(r => [Number(r.fixture_id), r.slug])),
  // FT din istoric are intaietate: in fixtures meciul poate ramane NS dupa final
  readStatus: async ids => new Map((await query(`SELECT f.fixture_id, CASE WHEN EXISTS (SELECT 1 FROM fixtures_history h WHERE h.fixture_id=f.fixture_id AND h.status_short='FT') THEN 'FT' ELSE f.status_short END AS s
    FROM fixtures f WHERE f.fixture_id = ANY($1::bigint[])`, ['{' + ids.join(',') + '}'])).rows.map(r => [Number(r.fixture_id), r.s])),
  // λ v2 de acum; starea si ora doar cat merge GOAL API (altfel vin direct din /fixtures, mai proaspete decat baza)
  readProgram: async ids => new Map((await query(`SELECT f.fixture_id, f.status_short, f.match_date, v.lambda_home + v.lambda_away AS lam
    FROM fixtures f LEFT JOIN lambda_v2 v ON v.fixture_id=f.fixture_id WHERE f.fixture_id = ANY($1::bigint[])`, ['{' + ids.join(',') + '}'])).rows
    .map(r => [Number(r.fixture_id), { lambda: Number(r.lam) > 0 ? Math.round(Number(r.lam) * 100) / 100 : null, ...(goalOnNow() ? { status: r.status_short, date: r.match_date } : {}) }])),
  readLogos: async () => new Map((await query('SELECT team_id, logo FROM team_logo_check WHERE fake')).rows.map(r => [Number(r.team_id), r.logo || null])),
  // fluxul live existent (cron/scanner.js); daca s-a oprit, verificam direct prin /fixtures
  getLive: () => (Date.now() - (global.lastLiveData?.ts || 0) < 30_000 ? global.lastLiveData.matches || [] : []),
  // suturi si cornere, citite de scanner la 10 s (scanLiveStats)
  getAction: id => global.liveAction?.get(id) || null,
  getRecent: id => global.recentAction?.(id) || null,   // punctele din ultimele 10 minute jucate (scanner.js)
  fetchFixtures: async ids => {
    if (goalOnNow()) return global.goalByIds?.(ids) || [];   // GOAL API: finalul și ce lipsește din Live, din memorie, fără cereri
    // Cel mult 10 s, cu tot cu reincercarile din fetchApiFootball: fara limita, o cerere agatata astepta pana la 5 minute.
    const signal = AbortSignal.timeout(10_000);
    const late = new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('fara raspuns in 10 s')), { once: true }));
    const d = await Promise.race([late, (async () => (await fetchApiFootball('/fixtures?ids=' + ids.join('-'), { signal })).json())()]);
    if (d.errors && Object.keys(d.errors).length) throw new Error(JSON.stringify(d.errors).slice(0, 160));
    return d.response || [];
  },
});

export function startTransmitter() {
  global.botLink = () => (transmitter.configured() ? transmitter.link() : null);   // pentru AlohaAdmin
  global.botPriority = () => transmitter.priority();   // cine are întâietate la locurile de pe canalul GOAL (scanner.js)
  global.onLiveData = (matches, readAt) => transmitter.onLive(matches, readAt);
  transmitter.sync();
  setInterval(() => transmitter.sync(), 10_000);
  setTimeout(() => transmitter.rotate(), 30_000);
  setInterval(() => transmitter.rotate(), ROTATE_MS);   // un meci nou din Alese pleaca la bot, unul incheiat iese
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      const filter = await transmitter.getFilter();
      return res.status(200).json({ configured: transmitter.configured(), auto: await transmitter.getAuto(), min_lambda: filter.min, no_cups: filter.noCups, no_risk: filter.noRisk, ...(({ first, minute, buy, steps, sell, nextIn }) => ({ buy_steps: steps, first_minute: first, last_minute: minute, buy_cents: buy, sell_cents: sell, next_in: nextIn }))(transmitter.rules()), matches: await transmitter.list() });
    }
    if (req.method === 'POST' && typeof req.body?.auto === 'boolean') {
      const auto = await transmitter.setAuto(req.body.auto);
      transmitter.rotate();
      return res.status(200).json({ ok: true, auto });
    }
    if (req.method === 'POST' && req.body?.filter) {
      const out = await transmitter.setFilter({ min: Number(req.body.filter.min), noCups: req.body.filter.no_cups, noRisk: req.body.filter.no_risk });
      return res.status(200).json({ ok: true, ...out });
    }
    // Meci deja început, trimis de pe cartonașul live.
    if (req.method === 'POST' && req.body?.live_fixture_id) {
      const fid = Number(req.body.live_fixture_id);
      if (!Number.isSafeInteger(fid) || fid <= 0) return res.status(400).json({ ok: false, error: 'live_fixture_id greșit' });
      try { await transmitter.addLive(fid); await transmitter.rotate(); }   // recalculat pe loc
     
      catch (e) { return res.status(409).json({ ok: false, error: e.message }); }
      transmitter.sync();
      return res.status(200).json({ ok: true, configured: transmitter.configured() });
    }
    if (req.method === 'POST') {
      const ids = new Set((Array.isArray(req.body?.fixture_ids) ? req.body.fixture_ids : []).slice(0, 500).map(Number));
      if (!ids.size) return res.status(400).json({ ok: false, error: 'fixture_ids obligatoriu' });
      // Datele se iau de pe server, din ponturi - nu din ce trimite browserul.
      const picks = (JSON.parse(await readFile(PICKS, 'utf8')).picks || []).filter(p => ids.has(Number(p.fixture_id)));
      const added = await transmitter.add(picks, req.body.was_auto === true);   // was_auto: „Anulează” după X pe unul adăugat automat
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
      const removed = req.query.bot === '1' ? await transmitter.withdraw(fid) : await transmitter.remove(fid);
      transmitter.sync();
      transmitter.rotate();   // lista se reface imediat
      return res.status(200).json({ ok: true, removed });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
