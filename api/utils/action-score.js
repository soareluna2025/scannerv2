// Media de actiune (Vlad, 27.12.2026): puncte stranse / minutul meciului, ambele echipe la un loc.
// Sut pe poarta = 3, alt sut (pe langa sau blocat) = 1, corner = 1. Pana in minutul 15 se imparte la 15,
// ca un singur sut in minutul 2 sa nu bata orice meci. Botul cumpara meciul cu media cea mai mare; la egalitate, λ mai mare.
// Fara importuri: se poate testa singur (scripts/test-action-score.mjs).
export const POINTS = { onTarget: 3, otherShot: 1, corner: 1 };
export const MIN_DIVISOR = 15;
export const STATS_MAX_AGE_MS = 180_000;   // statistici mai vechi de 3 minute = „fara medie", nu o medie veche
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

// Ce pleaca la bot, langa scor si minut; null = „fara medie" (meci neinceput, terminat, fara statistici sau cu statistici vechi).
export function actionOf(state, read, t) {
  if (!read || t - read.at > STATS_MAX_AGE_MS || !PLAYING.has(state.status_short) || !Number.isInteger(state.minute)) return null;
  const other = read.shots - read.onTarget;
  const points = POINTS.onTarget * read.onTarget + POINTS.otherShot * other + POINTS.corner * read.corners;
  return { average: Math.round(100 * points / Math.max(state.minute, MIN_DIVISOR)) / 100, points,
           shots_on_target: read.onTarget, other_shots: other, corners: read.corners };
}
