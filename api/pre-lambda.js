import { query } from './db.js';

// λ DE DINAINTE DE MECI, per fixture (read-only), pentru cartonasele LIVE / Polymarket.
// GET /api/pre-lambda?ids=1,2,3  ->  { ok, lam: { "<fixture_id>": [lambdaGazda, lambdaOaspete] } }
// Sursa: tabela predictions (scrisa pre-meci de collect-daily/enrich/match; upsert-urile ei sunt blocate dupa ora meciului,
// deci valoarea ramane cea de la start). Un rand creat DUPA ora meciului (λ calculat in live) NU se returneaza.
export default async function handler(req, res) {
  try {
    const ids = String(req.query?.ids || '').split(',').map(Number).filter(Number.isInteger).slice(0, 300);
    if (!ids.length) return res.status(200).json({ ok: true, lam: {} });
    const r = await query(
      `SELECT fixture_id, lambda_home, lambda_away FROM predictions
       WHERE fixture_id = ANY($1) AND lambda_home IS NOT NULL AND lambda_away IS NOT NULL
         AND (match_date IS NULL OR created_at IS NULL OR created_at <= match_date)`,
      [ids]
    );
    const lam = {};
    r.rows.forEach(x => { lam[x.fixture_id] = [Number(x.lambda_home), Number(x.lambda_away)]; });
    res.setHeader('Cache-Control', 'public, max-age=60');
    return res.status(200).json({ ok: true, lam });
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message });
  }
}
