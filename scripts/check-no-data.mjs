// scripts/check-no-data.mjs — meciuri marcate „fără date” din greșeală. Când API-ul refuza cererile (prea multe pe minut),
// backfill-ul credea că meciul nu are date și îl sărea definitiv. Suspect = marcat, deși în aceeași ligă și același sezon
// cel puțin 80% dintre meciuri au date. Doar citește; cu --repara șterge marcajele suspecte, iar backfill-ul le ia din nou.
//   node --env-file=.env scripts/check-no-data.mjs [--repara]
import pg from 'pg';
const fix = process.argv.includes('--repara'), db = new pg.Client({ connectionString: process.env.POSTGRES_URL });
await db.connect();
await db.query("SET statement_timeout='15min'; SET work_mem='64MB'");
for (const [kind, table, name] of [['no_data:stats', 'match_stats', 'statistici'], ['no_data:events', 'match_events', 'evenimente'], ['no_data:players', 'player_stats', 'jucatori']]) {
  await db.query('DROP TABLE IF EXISTS _mk');
  await db.query(`CREATE TEMP TABLE _mk AS SELECT ref_key, ref_key::bigint AS id, created_at FROM api_markers WHERE kind=$1 AND ref_key ~ '^[0-9]+$'`, [kind]);
  await db.query('DROP TABLE IF EXISTS _sus');
  await db.query(`CREATE TEMP TABLE _sus AS
    WITH m AS (SELECT k.ref_key, k.created_at, f.fixture_id, f.league_id, f.season FROM _mk k JOIN fixtures_history f ON f.fixture_id=k.id),
         ls AS (SELECT league_id, season, count(*) marked FROM m GROUP BY 1,2),
         has AS (SELECT DISTINCT fixture_id FROM ${table}),
         cov AS (SELECT f.league_id, f.season, count(*) total, count(h.fixture_id) ok FROM fixtures_history f JOIN ls USING (league_id, season)
                   LEFT JOIN has h ON h.fixture_id=f.fixture_id WHERE f.status_short='FT' GROUP BY 1,2)
    SELECT m.* FROM m JOIN cov c USING (league_id, season) WHERE c.total>=20 AND c.ok::float/c.total>=0.8
       AND NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.fixture_id=m.fixture_id)`);
  const r = (await db.query('SELECT (SELECT count(*) FROM _mk) marked, count(*) sus, count(DISTINCT (league_id,season)) ls, min(created_at)::date a, max(created_at)::date b FROM _sus')).rows[0];
  console.log(`${name}: ${r.marked} marcate, ${r.sus} suspecte (${r.ls} ligi-sezoane${+r.sus ? `, ${r.a.toISOString().slice(0, 10)} - ${r.b.toISOString().slice(0, 10)}` : ''})`);
  if (fix && +r.sus) console.log(`  sterse: ${(await db.query('DELETE FROM api_markers a USING _sus s WHERE a.kind=$1 AND a.ref_key=s.ref_key', [kind])).rowCount}`);
}
// Echipe marcate „fără jucători” (cheie echipă:sezon), deși aproape toate echipele din aceeași ligă și același sezon au jucători.
await db.query(`CREATE TEMP TABLE _fh AS SELECT DISTINCT league_id, season, t FROM (SELECT league_id, season, home_team_id t FROM fixtures_history
  UNION ALL SELECT league_id, season, away_team_id FROM fixtures_history) x WHERE t IS NOT NULL`);
await db.query(`CREATE TEMP TABLE _st AS
  WITH ps AS (SELECT DISTINCT team_id FROM players_season),
       cov AS (SELECT f.league_id, f.season, count(*) total, count(ps.team_id) ok FROM _fh f LEFT JOIN ps ON ps.team_id=f.t GROUP BY 1,2)
  SELECT DISTINCT m.ref_key, m.created_at FROM api_markers m JOIN _fh f ON m.ref_key = f.t||':'||f.season JOIN cov c USING (league_id, season)
   WHERE m.kind='no_data:players' AND c.total>=8 AND c.ok::float/c.total>=0.8 AND NOT EXISTS (SELECT 1 FROM ps WHERE ps.team_id=f.t)`);
const e = (await db.query(`SELECT (SELECT count(*) FROM api_markers WHERE kind='no_data:players' AND ref_key LIKE '%:%') marked, count(*) sus FROM _st`)).rows[0];
console.log(`echipe fara jucatori: ${e.marked} marcate, ${e.sus} suspecte`);
if (fix && +e.sus) console.log(`  sterse: ${(await db.query("DELETE FROM api_markers a USING _st s WHERE a.kind='no_data:players' AND a.ref_key=s.ref_key")).rowCount}`);
await db.end();
