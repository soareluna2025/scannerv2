// NGP Calibration Layer
//
// Bazat pe backtest pe 531 meciuri × 95.658 snapshot-uri (rulat 24.05.2026)
// Formula V1_sotDerived. Calibrare măsurată pe bucket-uri 10pp.
//
// Date observate (raw → real):
//   raw 70-80% → real 84.7%   (slight underestimate, OK)
//   raw 80-90% → real 83.9%   (calibrat aproape perfect)
//   raw 90-100% → real 80.8%  (SUPRAESTIMARE de 14pp — periculos pentru pariere)
//
// Strategie: pass-through pentru raw ≤ 80 (zonă necritică), compresie progresivă
// pentru 80-100 (forțare către max realist ~83). NU vom mai afișa niciodată
// peste ~83% — peste pragul ăsta, datele istorice nu confirmă încrederea.

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const NGP_MAX_DISPLAY = 83;

/**
 * Calibrează NGP brut pe baza datelor istorice măsurate.
 * @param {number} raw - valoarea brută calculată de calcNextGoal (3-97)
 * @returns {number} valoarea calibrată (3-83)
 */
export function calibrateNgp(raw) {
  if (typeof raw !== 'number' || isNaN(raw)) return 0;
  if (raw < 80) return raw;
  // 80-90: liniar către 83 (compresie ușoară)
  if (raw < 90) return Math.round(80 + (raw - 80) * 0.3);
  // 90-100: hard cap la 83
  return NGP_MAX_DISPLAY;
}

// ── [FEATURE_NGP_TIMEDECAY] Strat de serving flag-gated (default OFF) ──────────
// NU modifică calibrateNgp de mai sus (folosit și de api/football.js). Sunt helpere
// noi, PURE, apelate de scanner DOAR când flag-ul e ON și fixture-ul e în shadow.

/**
 * Selector shadow determinist pentru rollout gradual.
 * Același fixture_id întoarce MEREU același rezultat (necesar pt reproductibilitate).
 * Distribuție uniformă reală: id % 100 < procent (≈10% pt default).
 * @param {number} fixtureId
 * @param {number} shadowPercentage  (1-100, default 10)
 * @returns {boolean}
 */
export function isShadowFixture(fixtureId, shadowPercentage = 10) {
  const id = Number(fixtureId);
  if (!Number.isFinite(id)) return false;
  return (Math.abs(id) % 100) < shadowPercentage;
}

/**
 * Calibrare NGP cu time-decay (de-boost principial) — varianta din experimentul
 * ml/fix_ngp_timedecay.py (a). calcNextGoal aplică boost pe remXg: ×1.2 la 70-79',
 * ×1.15 la ≥80' → supra-încredere târziu. Aici INVERSĂM exact acel boost:
 *   p = raw/100 ; remXg = -ln(1-p) ; remXg' = remXg / boost ; p' = 1-exp(-remXg').
 * Apoi trecem rezultatul prin calibrateNgp existent (păstrează pragul de siguranță 83
 * și pass-through-ul <80). Sub minutul 70 nu există boost → comportament ca producția.
 * @param {number} raw      - NGP brut din calcNextGoal (3-97)
 * @param {number} elapsed  - minute jucate (f.mn)
 * @returns {number} NGP de-boostat, calibrat (0-83)
 */
export function calibrateNgpWithTimedecay(raw, elapsed) {
  if (typeof raw !== 'number' || isNaN(raw)) return 0;
  const mn = Number(elapsed) || 0;
  const boost = (mn >= 80) ? 1.15 : (mn >= 70) ? 1.2 : 1.0;
  if (boost === 1.0) return calibrateNgp(raw);           // fără boost de inversat
  const p = Math.max(0, Math.min(0.999999, raw / 100));
  const remXgBoosted = -Math.log(1 - p);
  const pDeBoosted   = 1 - Math.exp(-(remXgBoosted / boost));
  return calibrateNgp(Math.round(pDeBoosted * 100));
}

// ── [FEATURE_NGP_TABLE_LOG] Tabel empiric P(>=1 gol dupa minutul t) ────────────
// Sursa: api/data/ngp-table.json (generat din fixtures_history + match_events,
// test cronologic pe meciuri nevazute). Indexare: p_bucket[bucket_liga][minut-1].
// PURA si NEACTIVA implicit: nu e apelata nicaieri decat cand flag-ul de logare e ON.
let _ngpTable;                       // undefined = neincarcat, null = indisponibil
function loadNgpTable() {
  if (_ngpTable !== undefined) return _ngpTable;
  try {
    const f = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ngp-table.json');
    const t = JSON.parse(readFileSync(f, 'utf8'));
    const ok = Array.isArray(t.p_bucket) && t.p_bucket.length === 5 && t.p_bucket.every(r => Array.isArray(r) && r.length >= 85)
      && Array.isArray(t.lg_edges) && t.lg_edges.length === 4 && Number.isFinite(t.mu) && t.league_rate && typeof t.league_rate === 'object';
    _ngpTable = ok ? t : null;
  } catch (e) {
    _ngpTable = null;
  }
  return _ngpTable;
}

/**
 * NGP empiric din tabel: P(>=1 gol dupa minutul curent pana la final), in %, o zecimala.
 * Bucket de liga = numarul de limite <= rata ligii (identic cu np.digitize din export).
 * Liga necunoscuta -> rata medie (mu). Minut < 1 sau > 85 -> null (tabelul nu acopera finalul).
 * @param {number} elapsedMin
 * @param {number} leagueId
 * @returns {number|null}
 */
export function ngpFromTable(elapsedMin, leagueId) {
  const t = loadNgpTable();
  if (!t) return null;
  const mn = Math.floor(Number(elapsedMin));
  if (!Number.isFinite(mn) || mn < 1 || mn > 85) return null;
  const rate = t.league_rate[String(leagueId)];
  const r = Number.isFinite(rate) ? rate : t.mu;
  let b = 0;
  for (const e of t.lg_edges) if (r >= e) b++;
  const p = t.p_bucket[b][mn - 1];
  return Number.isFinite(p) ? Math.round(p * 1000) / 10 : null;
}

export { NGP_MAX_DISPLAY };
