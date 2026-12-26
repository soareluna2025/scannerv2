// api/utils/job-catalog.js — joburile REALE din scripts/setup-crontab.sh, cu numele lor, cât de des trebuie să ruleze
// și de unde știm că au rulat. AlohaAdmin arată exact lista asta. La un cron nou: adaugă-l și aici
// (scripts/check-admin.mjs spune ce lipsește).
//   max  = după câte ore e „întârziat” (intervalul lui + marjă), nu un prag la fel pentru toate
//   log  = numele din cron_logs · sql = ultima scriere în tabel · file = jurnal (rulare) · json = generated_at
//   run  = comanda butonului ▶ (lipsă = se pornește doar din crontab)
import { fileURLToPath } from 'node:url';

const APP = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const cron = (id, name, when, max, x = {}) => ({ id, name, when, max, log: id, run: '/api/cron/' + id, ...x });
const DAY = 27, WEEK = 8 * 24;

export const JOBS = [
  cron('prematch-enrichment', 'Date înainte de meci', 'la 5 minute', 1),
  cron('cazarma-router', 'Trimiterea datelor pe ligi', 'la 5 minute', 1),
  { id: 'daily-picks', name: 'Ponturi', when: 'la 10 minute', max: 1, json: APP + '/public/daily_picks.json', cmd: 'ml/daily_picks.py' },
  { id: 'polymarket-sync', name: 'Legături Polymarket', when: 'la 30 de minute', max: 6, sql: 'SELECT max(matched_at) t FROM polymarket_links', cmd: 'polymarket-sync.js' },
  { id: 'lambda-v2', name: 'λ', when: 'la 6 ore', max: 13, sql: 'SELECT max(updated_at) t FROM lambda_v2', cmd: 'ml/lambda_v2_daily.py' },
  { id: 'lambda-players', name: 'λ cu jucători', when: 'la 6 ore', max: 13, sql: 'SELECT max(updated_at) t FROM lambda_players', cmd: 'ml/lambda_players_daily.py' },
  cron('collect-finished', 'Meciuri terminate', 'zilnic 23:00', DAY),
  cron('auto-predict', 'Predicții', 'zilnic 00:30', DAY),
  cron('collect-top-scorers', 'Golgheteri', 'zilnic 01:00', DAY),
  cron('collect-players-season', 'Jucători pe sezon', 'zilnic 01:30', DAY),
  cron('update-results', 'Rezultate', 'zilnic 02:00', DAY, { run: '/api/update-results' }),
  cron('collect-squads', 'Loturi', 'zilnic 02:05', DAY),
  { id: 'pit-recompute', name: 'Date istorice pentru model', when: 'zilnic 02:30', max: DAY, file: APP + '/logs/pit-recompute-daily.log', cmd: 'pit-recompute.js' },
  { id: 'backup', name: 'Copie de rezervă', when: 'zilnic 03:30', max: DAY, file: '/var/log/alohascan-backup.log', cmd: 'backup-db.sh' },
  cron('learning-analysis', 'Învățare din rezultate', 'zilnic 03:30', DAY),
  cron('collect-venues', 'Stadioane', 'zilnic 03:30', DAY),
  cron('collect-coaches', 'Antrenori', 'zilnic 03:45', DAY),
  cron('league-stats', 'Statistici ligi', 'zilnic 04:00', DAY),
  cron('coach-stats', 'Statistici antrenori', 'zilnic 04:00', DAY),
  cron('referee-stats', 'Statistici arbitri', 'zilnic 04:30', DAY),
  cron('referee-extended', 'Arbitri, detaliat', 'zilnic 04:45', DAY, { run: '/api/cron/referee-extended?limit=200' }),
  cron('optimize-db', 'Optimizare', 'zilnic 04:45', DAY, { run: '/api/cron/optimize-db?mode=rapid' }),
  cron('build-elo', 'Elo', 'zilnic 05:00', DAY, { run: '/api/cron/build-elo?mode=backfill' }),
  cron('build-ml-features', 'Date pentru model', 'zilnic 05:00', DAY),
  cron('collect-wc-qualifiers', 'Calificări', 'zilnic 05:15', DAY),
  { id: 'train-model', name: 'Antrenare pre-meci', when: 'zilnic 05:30', max: DAY, file: APP + '/ml/train.log', cmd: 'ml/train_model.py' },
  cron('collect-daily', 'Meciuri și clasamente', 'zilnic 06:00', DAY),
  { id: 'train-live', name: 'Antrenare live', when: 'zilnic 06:30', max: DAY, file: '/root/.pm2/logs/train-live-v2.log', cmd: 'ml/train_live_v2.py' },
  { id: 'calibrate', name: 'Calibrarea modelelor', when: 'zilnic 06:50', max: DAY, file: APP + '/logs/calibrate.log', cmd: 'ml/calibrate.py' },
  cron('collect-teams-stats', 'Statistici echipe', 'zilnic 07:00', DAY),
  cron('collect-injuries', 'Indisponibili', '07:30 și 16:30', 18),
  { id: 'publish-report', name: 'Raport de stare', when: '07:10 și 19:10', max: 14, file: APP + '/logs/publish-report.log', cmd: 'publish-report.sh' },
  cron('recalibrate-tables', 'Calibrare pre-meci', 'duminica 05:00', WEEK),
  cron('calibrate-live', 'Calibrare live', 'duminica 05:30', WEEK),
  cron('collect-national-history', 'Istoric naționale', 'lunea 03:00', WEEK),
  { id: 'uefa', name: 'Coeficienți UEFA', when: 'vinerea 07:00', max: WEEK, file: APP + '/logs/uefa-coef.log', cmd: 'fetch-uefa-coefficients.js' },
  cron('cleanup-settings', 'Curățarea setărilor', 'pe 1 ale lunii', 32 * 24),
];
// În crontab, dar nu sunt joburi de date (paza serverului).
export const NOT_JOBS = ['auto-deploy.sh', 'watchdog.sh'];
