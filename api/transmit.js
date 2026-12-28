import { readFile } from 'fs/promises';
import { query } from './db.js';
import { fetchApiFootball } from './utils/fetch-api.js';
import { goalOnNow } from './utils/api-switch.js';
import { hasOver05 } from './polymarket-prices.js';
import { createTransmitter, HAND_MS } from './utils/transmit-core.js';

// GET (public) -> starea transmisiilor; POST {fixture_ids} / DELETE ?fixture_id -> protejate in server.js (x-api-key).
const PICKS = new URL('../public/daily_picks.json', import.meta.url);
// Aceeasi lista "risc 0-0" pe care o citeste frontend-ul; ligile cu risc le opreste „Fara risc 0-0”, cupele „Fara cupe”.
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
  hasMarket: hasOver05,
  onTop: ids => { global.botTop = new Map(ids.map((id, i) => [id, i + 1])); },   // cartonasele verzi din PolyMarket
  onMinute: minute => { global.botMinute = minute; },   // sliderul din bot: pana atunci cere scannerul suturi si cornere la MoviOdds
  onPolymarket: async id => (await query('SELECT 1 FROM polymarket_links WHERE fixture_id=$1', [id])).rows.length > 0,
  readSlugs: async ids => new Map((await query('SELECT fixture_id, slug FROM polymarket_links WHERE fixture_id = ANY($1::bigint[])',
    ['{' + ids.join(',') + '}'])).rows.map(r => [Number(r.fixture_id), r.slug])),
  readLogos: async () => new Map((await query('SELECT team_id, logo FROM team_logo_check WHERE fake')).rows.map(r => [Number(r.team_id), r.logo || null])),
  // fluxul live existent (cron/scanner.js); daca s-a oprit, verificam direct prin /fixtures
  getLive: () => (Date.now() - (global.lastLiveData?.ts || 0) < 30_000 ? global.lastLiveData.matches || [] : []),
  // suturi si cornere, citite de scanner la 10 s (scanLiveStats)
  getAction: id => global.liveAction?.get(id) || null,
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
  global.onLiveData = (matches, readAt) => transmitter.onLive(matches, readAt);
  transmitter.sync();
  setInterval(() => transmitter.sync(), 10_000);
  setTimeout(() => transmitter.rotate(), 30_000);
  setInterval(() => transmitter.rotate(), 60_000);   // cerut de Vlad: din 60 in 60 de secunde, la bot raman doar primele trei
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      // ?min=3.1&no_cups=0&no_risk=1 -> ce s-ar schimba cu acest prag (nu modifica nimic)
      if (req.query?.min) return res.status(200).json({ ok: true, plan: await transmitter.planFilter({ min: req.query.min, noCups: req.query.no_cups === '1', noRisk: req.query.no_risk == null ? undefined : req.query.no_risk === '1' }) });
      const filter = await transmitter.getFilter();
      return res.status(200).json({ configured: transmitter.configured(), auto: await transmitter.getAuto(), min_lambda: filter.min, no_cups: filter.noCups, no_risk: filter.noRisk, matches: await transmitter.list() });
    }
    if (req.method === 'POST' && typeof req.body?.auto === 'boolean') {
      const auto = await transmitter.setAuto(req.body.auto);
      transmitter.sync();
      return res.status(200).json({ ok: true, auto });
    }
    if (req.method === 'POST' && req.body?.filter) {
      const out = await transmitter.setFilter({ min: req.body.filter.min, noCups: req.body.filter.no_cups, noRisk: req.body.filter.no_risk });
      transmitter.sync();
      return res.status(200).json({ ok: true, ...out });
    }
    // Meci deja început, trimis de pe cartonașul live.
    if (req.method === 'POST' && req.body?.live_fixture_id) {
      const fid = Number(req.body.live_fixture_id);
      if (!Number.isSafeInteger(fid) || fid <= 0) return res.status(400).json({ ok: false, error: 'live_fixture_id greșit' });
      try { await transmitter.addLive(fid); setTimeout(() => transmitter.rotate(), HAND_MS + 500); }
      catch (e) { return res.status(409).json({ ok: false, error: e.message }); }
      transmitter.sync();
      return res.status(200).json({ ok: true, configured: transmitter.configured() });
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
      setTimeout(() => transmitter.rotate(), HAND_MS + 500);   // recalculat: se intoarce daca e bun
      transmitter.sync();
      return res.status(200).json({ ok: true, removed });
    }
    res.setHeader('Allow', 'GET, POST, DELETE');
    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
