// scripts/check-crons.mjs — cum merg de fapt joburile (doar citește): rulări, erori, durată, zile lipsă, cât acoperă.
//   node --env-file=.env scripts/check-crons.mjs
import pg from 'pg';
import { execSync } from 'node:child_process';
const db = new pg.Client({ connectionString: process.env.POSTGRES_URL }); await db.connect(); await db.query("SET statement_timeout='5min'");
const q = async s => { try { return (await db.query(s)).rows; } catch (e) { return [{ eroare: e.message }]; } };
const sh = c => { try { return execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };
console.log('job | rulari 14 zile | erori | medie s | max s | zile fara rulare');
for (const r of await q(`SELECT job_name j, count(*) n, count(*) FILTER (WHERE status='error') e, round(avg(duration_ms)/1000.0,1) a, round(max(duration_ms)/1000.0) m,
   (SELECT string_agg(to_char(d,'DD'),',') FROM generate_series(current_date-13,current_date-1,'1 day') d WHERE NOT EXISTS (SELECT 1 FROM cron_logs c WHERE c.job_name=l.job_name AND (c.ran_at AT TIME ZONE 'Europe/Berlin')::date=d::date)) z
   FROM cron_logs l WHERE ran_at>now()-interval '14 days' GROUP BY 1 ORDER BY 1`)) console.log([r.j, r.n, r.e, r.a, r.m, r.z || '-'].join(' | '));
console.log('\nElo, ultimele rulari:', (await q(`SELECT to_char(ran_at AT TIME ZONE 'Europe/Berlin','DD.MM HH24:MI') t, status s, round(duration_ms/1000.0) d, left(error_msg,80) e FROM cron_logs WHERE job_name LIKE '%build-elo' ORDER BY ran_at DESC LIMIT 8`)).map(r => `${r.t} ${r.s} ${r.d ?? '?'}s ${r.e || ''}`).join(' ; '));
for (const [n, t, src] of [['loturi', 'squads', ''], ['jucatori sezon', 'players_season', ' UNION SELECT team_id FROM standings']]) console.log(n + ':', JSON.stringify((await q(`WITH t AS (SELECT home_team_id team_id FROM fixtures WHERE match_date BETWEEN now() AND now()+interval '30 days' UNION SELECT away_team_id FROM fixtures WHERE match_date BETWEEN now() AND now()+interval '30 days'${src})
   SELECT count(*) echipe, count(*) FILTER (WHERE x.u>now()-interval '2 days') in_2_zile, count(*) FILTER (WHERE x.u<now()-interval '30 days') peste_30_zile, count(*) FILTER (WHERE x.u IS NULL) niciodata FROM t LEFT JOIN (SELECT team_id, max(updated_at) u FROM ${t} GROUP BY 1) x USING (team_id) WHERE team_id IS NOT NULL`))[0]));
console.log('marimi:', (await q(`SELECT relname n, pg_size_pretty(pg_total_relation_size(relid)) s FROM pg_stat_user_tables WHERE relname IN ('cazarma_centrala','uefa_club_coefficients','api_markers','cron_logs') ORDER BY 1`)).map(r => r.n + ' ' + r.s).join(', '), '| logs', sh('du -sh logs | cut -f1'), '| pm2', sh('du -sh /root/.pm2/logs | cut -f1'));
console.log('refuzuri API in jurnal:', sh("cat /root/.pm2/logs/alohascan-*.log | grep -ciE 'rateLimit|429|too many req'") || 0, '| ultimul:', sh("cat /root/.pm2/logs/alohascan-*.log | grep -iE 'rateLimit|429|too many req' | tail -1").slice(0, 200));
console.log('reporniri 25.12 04:30-06:00:', sh("grep -E '2026-12-25T0[45]:' /root/.pm2/pm2.log | grep -iE 'exit|online|memory' | tail -6 | cut -c1-140") || 'niciuna in pm2.log');
await db.end();
