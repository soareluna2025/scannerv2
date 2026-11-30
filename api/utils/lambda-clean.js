// λ CURAT pre-meci — strat de CALIBRARE aplicat DUPA formula λ. Formulele λ din productie (enrich.js etc.) raman NEATINSE;
// valorile din tabela predictions nu se modifica. Folosit doar la AFISARE (api/pre-lambda.js -> cartonase).
//
// Problema: λ pre-meci e prea „intins" (λ total 1.65 -> real 2.18; λ 4.70 -> real 3.39) si a urcat in timp (scripts/lambda-drift.js).
// Model (ml/lambda_clean_fit.py, varianta GLOBAL), validat OUT-OF-SAMPLE temporal (30.11.2026: 6507 meciuri vechi pentru antrenare,
// 2790 meciuri noi pentru test, ligi permise):
//     ln μ_echipa = a + b·ln(λ_echipa) + c·ln(λ_adversar) + d·[echipa e gazda]
// Test (ORIG -> CURAT): deviance Poisson 1.2755 -> 1.2134 · Brier Over 1.5 0.1876 -> 0.1829 · Over 2.5 0.2512 -> 0.2439 ·
//                       BTTS 0.2601 -> 0.2513 · bias λ total +0.279 -> +0.102 · Over 0.5 neschimbat (0.0598).
// Limita: ramane un bias de ~+0.10 goluri pe meciurile cele mai noi (drift); coeficientii se re-estimeaza periodic cu
// `python3 ml/lambda_clean_fit.py` si se actualizeaza AICI (o singura schimbare, o singura locatie).
// ZIDUL ANTI-COTE: nicio cota/pret in model — doar λ existent.
export const LAMBDA_CLEAN = Object.freeze({
  version: 'global-2026-11-30',
  a: 0.188, b: 0.478, c: -0.058, d: 0.03,
  floor: 0.05,
});

const K = LAMBDA_CLEAN;
const lg = x => Math.log(Math.max(Number(x), K.floor));

// [λ_gazda, λ_oaspete] originale -> [μ_gazda, μ_oaspete] curate (rotunjite la 3 zecimale). Intrare invalida -> null.
export function cleanLambda(lh, la) {
  const h = Number(lh), a = Number(la);
  if (!Number.isFinite(h) || !Number.isFinite(a) || h < 0 || a < 0) return null;
  const mh = Math.exp(K.a + K.b * lg(h) + K.c * lg(a) + K.d);
  const ma = Math.exp(K.a + K.b * lg(a) + K.c * lg(h));
  if (!Number.isFinite(mh) || !Number.isFinite(ma)) return null;
  return [Math.round(mh * 1000) / 1000, Math.round(ma * 1000) / 1000];
}
