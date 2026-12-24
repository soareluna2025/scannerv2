import pkg from 'pg'
const { Pool } = pkg
const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  // Disc SSD: citirea prin index e aproape la fel de ieftină ca cea secvențială (implicit 4 = disc mecanic).
  // JIT oprit: la interogări scurte, compilarea durează mai mult decât interogarea.
  options: '-c random_page_cost=1.1 -c jit=off',
  max: 25,                        // era default 10 — epuizat sub backfill+stabilizare
  idleTimeoutMillis: 30000,       // închide conexiuni inactive după 30s
  connectionTimeoutMillis: 5000,  // eșuează rapid (5s) dacă pool-ul e plin, nu blochează
})
pool.on('error', (err) => {
  console.error('[db] Idle client error:', err.message);
})
export const query = (text, params) => pool.query(text, params)

// Helper: logheaza eroare in cron_logs (vizibila in admin -> Erori Recente)
// Folosit din ORICE endpoint, nu doar cron-uri
export async function logError(jobName, errorMsg) {
  try {
    await pool.query(
      `INSERT INTO cron_logs (job_name, ran_at, status, error_msg) VALUES ($1, NOW(), 'error', $2)`,
      [jobName, String(errorMsg).slice(0, 1000)]
    );
  } catch (_) { /* ignore — daca nu putem loga, nu vrem cascada */ }
}

export default pool
