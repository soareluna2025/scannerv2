// api/utils/table-freshness.js — verificare proaspătime tabele (READ-ONLY).
// Același set/praguri ca scripts/table-freshness.sh (ține-le sincronizate).
// Folosit de GET /api/admin/table-freshness (panoul Admin, secțiunea „Tabele").
// Identificatorii vin DOAR din lista de mai jos (nu din input) → fără risc de injecție.
import pool from '../db.js';
import { apiOff } from './api-switch.js';

// Se umplu doar din API-Football: cât e oprit din admin sau merge GOAL API, e normal să stea pe loc.
const FROM_API = new Set(['live_stats', 'odds', 'standings', 'player_stats', 'injuries', 'teams_stats', 'top_scorers', 'api_markers', 'prematch_data', 'prematch_enrichment_log', 'leagues', 'referee_stats']);

// [tabel, coloană-timp, prag maxim (ore), notă]
export const FRESHNESS_TABLES = [
  ['cron_logs',               'ran_at',       2,   'cron la ~5 min'],
  ['prematch_enrichment_log', 'executed_at',  6,   'enrichment prematch'],
  ['prematch_data',           'collected_at', 6,   'date prematch'],
  ['fixtures',                'updated_at',   30,  'meciuri viitoare'],
  ['fixtures_history',        'match_date',   72,  'meciuri terminate (umplere cu întârziere)'],
  ['live_stats',              'created_at',   48,  'statistici live'],
  ['match_snapshots',         'created_at',   30,  'scanner live'],
  ['predictions',             'created_at',   30,  'predicții zilnice'],
  ['prediction_log',          'created_at',   30,  'jurnal predicții'],
  ['pre_match_snapshots',     'created_at',   30,  'snapshot prematch'],
  ['ngp_shadow',              'created_at',   30,  'jurnal NGP în umbră'],
  ['odds',                    'collected_at', 48,  'cote'],
  ['standings',               'updated_at',   48,  'clasamente'],
  ['form_stats',              'updated_at',   48,  'formă'],
  ['league_stats',            'updated_at',   48,  'statistici ligă'],
  ['elo_ratings',             'updated_at',   72,  'Elo'],
  ['leagues',                 'updated_at',   48,  'ligi'],
  ['player_stats',            'created_at',   72,  'statistici jucători'],
  ['injuries',                'created_at',   168, 'indisponibili (rar: majoritatea meciurilor n-au)'],
  ['api_markers',             'created_at',   30,  'markeri API'],
  ['referee_stats',           'updated_at',   168, 'arbitri'],
  ['teams_stats',             'updated_at',   48,  'statistici echipe (zilnic, 07:00)'],
  ['top_scorers',             'updated_at',   168, 'golgheteri'],
  ['ml_features',             'computed_at',  168, 'feature-uri ML'],
];

const IDENT = /^[a-z_][a-z0-9_]*$/;
const TIMEOUT_MS = 8000;   // per tabel; tabelele mari pot fi lente (seq scan)

export async function checkTableFreshness() {
  const stopped = await apiOff(), client = await pool.connect();
  const out = [];
  try {
    await client.query(`SET statement_timeout = ${TIMEOUT_MS}`);
    for (const [tbl, col, maxH, note] of FRESHNESS_TABLES) {
      const row = { table: tbl, column: col, max_hours: maxH, note, status: 'ERR', age_hours: null, rows_24h: null, detail: null };
      try {
        if (!IDENT.test(tbl) || !IDENT.test(col)) throw new Error('identificator invalid');
        const r = await client.query(
          `SELECT round((extract(epoch FROM (now() - max(${col}::timestamptz) FILTER (WHERE ${col}::timestamptz <= now())))/3600)::numeric, 1) AS age_h,
                  count(*) FILTER (WHERE ${col}::timestamptz > now() - interval '24 hours')::int AS n24,
                  EXISTS (SELECT 1 FROM ${tbl} LIMIT 1) AS has_rows
             FROM ${tbl}`);
        const x = r.rows[0];
        row.rows_24h = x.n24;
        if (!x.has_rows || x.age_h === null) { row.status = 'EMPTY'; }
        else {
          row.age_hours = Number(x.age_h);
          row.status = row.age_hours <= maxH ? 'OK' : stopped && FROM_API.has(tbl) ? 'PAUSED' : 'STALE';
        }
      } catch (e) {
        row.status = 'ERR';
        row.detail = e.code === '57014' ? 'timeout (tabel mare)'
                   : e.code === '42P01' ? 'tabel inexistent (încă nescris)'
                   : e.code === '42703' ? 'coloană inexistentă'
                   : String(e.message || e).slice(0, 120);
        // după un timeout, conexiunea rămâne utilizabilă (statement anulat), continuăm
      }
      out.push(row);
    }
  } finally {
    try { await client.query('RESET statement_timeout'); } catch (_) {}
    client.release();
  }
  const count = (s) => out.filter(r => r.status === s).length;
  return { summary: { ok: count('OK'), stale: count('STALE'), empty: count('EMPTY'), err: count('ERR'), paused: count('PAUSED'), total: out.length }, tables: out };
}
