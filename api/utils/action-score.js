// Actiunea unui meci: sut pe poarta = 3, alt sut (pe langa sau blocat) = 1, corner = 1, ambele echipe la un loc.
// Punctele se vad doar pe ecran. Cine e primul hotaraste λ (Vlad, 01.01.2027): byLambda, aceeasi ordine ca in bot.
// Fara importuri: se poate testa singur (scripts/test-action-score.mjs).
export const POINTS = { onTarget: 3, otherShot: 1, corner: 1 };
export const MIN_DIVISOR = 15;
export const STATS_MAX_AGE_MS = 180_000;   // statistici mai vechi de 3 minute = fara actiune, nu cifre vechi
const PLAYING = new Set(['1H', 'HT', '2H']);

// Raspunsul /fixtures/statistics -> { onTarget, shots, corners, at }; null daca sursa nu are date pentru meci.
export function readAction(statistics, at) {
  if (!Array.isArray(statistics)) return null;
  let any = false;
  const sum = type => statistics.slice(0, 2).reduce((total, team) => {
    const raw = team?.statistics?.find(s => s.type === type)?.value, v = Number(raw);
    if (raw === null || raw === undefined || !Number.isFinite(v) || v < 0) return total;
    any = true;
    return total + v;
  }, 0);
  const onTarget = sum('Shots on Goal'), shots = Math.max(sum('Total Shots'), onTarget), corners = sum('Corner Kicks');
  return any ? { onTarget, shots, corners, at } : null;
}

export const pointsOf = read => POINTS.onTarget * read.onTarget + POINTS.otherShot * (read.shots - read.onTarget) + POINTS.corner * read.corners;

// Ordinea in care se cumpara, aceeasi in Aloha-Bot (entry_choice.py). x = { id, lambda, shots, minute }
// λ mai mare; aproape egal (aceeasi zecimala) = mai multe suturi pe poarta, apoi meciul mai nou.
const tenth = v => Math.round((v ?? 0) * 10 + 1e-9);
export const byLambda = (a, b) => tenth(b.lambda) - tenth(a.lambda) || (b.shots ?? 0) - (a.shots ?? 0) || (a.minute ?? 999) - (b.minute ?? 999) || (b.lambda ?? 0) - (a.lambda ?? 0) || a.id - b.id;

// Ce pleaca la bot, langa scor si minut; null = meci neinceput, terminat, fara statistici sau cu statistici vechi.
// recent = { last10, played } din action-history.js, doar de vazut.
export function actionOf(state, read, t, recent) {
  if (!read || t - (read.seen ?? read.at) > STATS_MAX_AGE_MS || !PLAYING.has(state.status_short) || !Number.isInteger(state.minute)) return null;
  const other = read.shots - read.onTarget, points = pointsOf(read);
  return { average: Math.round(100 * points / Math.max(state.minute, MIN_DIVISOR)) / 100, points,
           shots_on_target: read.onTarget, other_shots: other, corners: read.corners,
           last10: recent?.last10 ?? null, played: recent?.played ?? null };
}
