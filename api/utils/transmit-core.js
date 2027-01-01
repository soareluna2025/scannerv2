// Transmiterea ponturilor selectate manual către un serviciu extern.
// Fără importuri de DB/rețea: totul vine prin createTransmitter() (testabil izolat).
//   POST   {TRANSMIT_BASE_URL}/api/v1/integration/aloha/matches
//   DELETE {TRANSMIT_BASE_URL}/api/v1/integration/aloha/matches/{source_match_id}
import { createHash } from 'crypto';
import { actionOf, byAction } from './action-score.js';
import '../../public/js/filtru-ponturi.js';   // pontKinds, pontPasses: acelasi filtru ca pe ecran
const { pontKinds, pontPasses } = globalThis;

export const TABLE_SQL = `CREATE TABLE IF NOT EXISTS transmit_matches (
  fixture_id  BIGINT PRIMARY KEY,
  state       TEXT NOT NULL DEFAULT 'active',   -- active | removing
  kickoff     TIMESTAMPTZ NOT NULL,
  data        JSONB NOT NULL,                   -- ultima stare cunoscuta a meciului
  data_hash   TEXT,
  sent_hash   TEXT,                             -- ce a confirmat serviciul extern
  attempted   BOOLEAN NOT NULL DEFAULT FALSE,   -- s-a incercat macar un POST (atunci retragerea cere DELETE)
  sent_at     TIMESTAMPTZ,
  checked_at  TIMESTAMPTZ,                      -- ultima verificare /fixtures
  attempts    INTEGER NOT NULL DEFAULT 0,
  next_try_at TIMESTAMPTZ,
  last_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;

// Ascuns = scos doar din lista afisata (meci terminat sters de utilizator); botul nu e anuntat, datele raman pentru numaratoarea 0-0.
export const HIDDEN_SQL = 'ALTER TABLE transmit_matches ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT FALSE';
// Ponturi are trei containere (Vlad, 28.12.2026): Toate = ponturile care trec de filtre; Alese = randurile din transmit_matches; Nealese = restul.
// Automat = tot ce trece de filtrele din Toate intra singur in Alese (fill), iar Aloha tine la bot cele mai bune sase din Alese, refacute la 30 s. Manual = trimite si retrage el; Aloha scoate doar ce nu mai are voie.
export const SETTINGS_SQL = `CREATE TABLE IF NOT EXISTS transmit_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), auto BOOLEAN NOT NULL DEFAULT FALSE)`;
// Filtrele containerului Toate: λ minim, „fara cupe" si „fara risc 0-0". Pe Automat hotarasc si ce intra singur in Alese; ce a ales Vlad ramane ales.
export const MIN_LAMBDAS = [2.75, 2.9, 3.0, 3.1, 3.3];
export const FILTER_SQL = `ALTER TABLE transmit_settings ADD COLUMN IF NOT EXISTS min_lambda NUMERIC NOT NULL DEFAULT 2.9,
  ADD COLUMN IF NOT EXISTS no_cups BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS no_risk BOOLEAN NOT NULL DEFAULT FALSE`;
// Botul tine DOAR primele sase meciuri live din Alese (byAction, action-score.js), la preturi pe care le poate cumpara. Restul raman aici, urmarite la fel, si isi asteapta randul.
// bot: TRUE = trebuie sa fie la bot, FALSE = asteapta aici, NULL = rand de dinainte (ramane unde e pana la prima alegere). attempted = poate fi la bot acum.
export const BOT_COUNT = 6;                            // cate meciuri din Alese stau la bot, in afara celor cu pariu sau ordin
export const TOP_MIN_LAMBDA = 2.75, TOP_COUNT = 3;   // doar pentru cartonasele verzi din PolyMarket
const HELD_MS = 60_000;          // botul tocmai a refuzat scoaterea (pariu sau ordin); apoi ne spune el, in lista held
export const ROTATE_MS = 30_000;
const PRICE_KEEP_MS = 115_000;   // un meci de la bot ramane cel mult 2 minute fara pret, oricat de des se reface lista
const HARD = new Set(['nu e 0-0 in joc', 'minut', 'cartonas rosu']);   // dupa ele meciul nu mai are voie la bot
const LOST_MS = 3 * 3600_000;    // meci live disparut din fluxul live: il lasam la bot cel mult atat de la start
export const BOT_SQL = 'ALTER TABLE transmit_matches ADD COLUMN IF NOT EXISTS bot BOOLEAN';
// auto_added: TRUE = pus de Aloha pe Automat, FALSE = ales de Vlad (si tot ce era in Alese inainte). transmit_skipped = scos de Vlad cu X: nu mai intra singur, doar daca il alege el.
export const AUTO_SQL = 'ALTER TABLE transmit_matches ADD COLUMN IF NOT EXISTS auto_added BOOLEAN NOT NULL DEFAULT FALSE';
export const SKIP_SQL = 'CREATE TABLE IF NOT EXISTS transmit_skipped (fixture_id BIGINT PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())';
// pulled: retras de Vlad de la bot, cu punctele din ultimele 10 minute de atunci; se tine in baza, ca o repornire sa nu trimita meciul inapoi.
export const PULL_SQL = 'ALTER TABLE transmit_matches ADD COLUMN IF NOT EXISTS pulled INTEGER';
const hasRed = m => (m.events || []).some(e => e.type === 'Card' && /red|second yellow/i.test(e.detail || ''));
const nilNil = m => ['1H', 'HT', '2H'].includes(m.fixture?.status?.short) && (m.goals?.home ?? 0) === 0 && (m.goals?.away ?? 0) === 0;
// De ce nu poate intra un meci live, dupa regulile lui Vlad; null = poate. x = { lambda, action, linked, cups, risk }
export function playReason(m, x) {   // tine de joc: valabil si pentru meciurile alese
  const minute = m.fixture?.status?.elapsed;
  // firstMinute, lastMinute = sliderele din bot, singurul loc unde se aleg minutele
  if (!nilNil(m)) return 'nu e 0-0 in joc';
  if (!Number.isInteger(minute) || minute >= (x.lastMinute ?? 90)) return 'minut';
  if (m._src === 'goal-api-no-cards') return 'cartonase necunoscute';
  if (hasRed(m)) return 'cartonas rosu';
  if (minute < (x.firstMinute ?? 0)) return 'asteapta minutul ' + x.firstMinute;   // sta in Alese, cu prioritate la date, si intra singur la minutul lui
  if (!x.linked) return 'nu e pe Polymarket';
  if (!x.action) return 'fara statistici';
  return x.action.last10 == null ? 'se aduna date' : null;
}
export function topReason(m, x) {   // cartonasele verzi din PolyMarket: si regulile din Ponturi, plus λ minim
  if (!(x.lambda >= TOP_MIN_LAMBDA)) return 'lambda';
  if (x.cups?.has(m.league?.id) || x.risk?.has(m.league?.id)) return 'liga oprita';
  return playReason(m, x) || (x.action.last10 > 0 ? null : 'fara actiune acum');   // zero puncte = nu se cumpara, deci nu e verde
}

const PATH = '/api/v1/integration/aloha/matches';
// Stari in care meciul nu se mai poate schimba.
// Botul respinge datele mai vechi de 30s: un meci live verificat si neschimbat se reconfirma (retrimite).
const LIVE = new Set(['live', 'half_time', 'interrupted']);
const HEARTBEAT_MS = 8_000;      // meci live: ora salvata in baza se improspateaza la fiecare trecere de 10 s (sub 10 s, ca sa nu sara una)
const PULSE_TIMEOUT_MS = 4_000;  // confirmarea de la fiecare citire live: daca intarzie, vine oricum urmatoarea
const LIVE_CHECK_MS = 15_000;    // meci live care nu e in fluxul live: verificare /fixtures
const KEEPALIVE_MS = 60_000;     // fara meciuri live: botul declara API-ul deconectat dupa 90s
const ASK_RETRY_MS = 15_000;     // dupa o verificare /fixtures esuata
const ASK_FRESH_MS = 20_000;     // un raspuns /fixtures mai vechi nu se mai foloseste
const PROGRAM_MS = 60_000;       // λ, amanarile si orele noi din baza
const SLOW_MS = 15_000;          // o etapa mai lunga apare in jurnal, ca o pauza sa aiba explicatie
const TERMINAL = new Set(['FT', 'AET', 'PEN', 'CANC', 'ABD', 'AWD', 'WO']);

export function mapStatus(short) {
  if (['1H', '2H', 'ET', 'P', 'LIVE'].includes(short)) return 'live';
  if (['HT', 'BT'].includes(short)) return 'half_time';
  if (['FT', 'AET', 'PEN', 'AWD', 'WO'].includes(short)) return 'finished';
  if (['SUSP', 'INT', 'ABD'].includes(short)) return 'interrupted';
  if (short === 'PST') return 'postponed';
  if (short === 'CANC') return 'cancelled';
  return 'scheduled';   // NS, TBD
}

function cardsAndGoals(events, homeId, score) {
  const cards = { home_yellow: 0, away_yellow: 0, home_red: 0, away_red: 0 };
  let goals = [];
  const varCancelled = [];
  for (const e of events) {
    const side = e.team?.id === homeId ? 'home' : 'away';
    const detail = e.detail || '';
    if (e.comments === 'Penalty Shootout') continue;
    if (e.type === 'Card') {
      if (/^yellow card/i.test(detail)) cards[side + '_yellow']++;
      else if (/red|second yellow/i.test(detail)) cards[side + '_red']++;
    } else if (e.type === 'Goal' && !/missed/i.test(detail)) {
      goals.push({ team: side, player: e.player?.name || null, minute: e.time?.elapsed ?? null,
                   extra_minute: e.time?.extra ?? null, type: detail || null });
    } else if (e.type === 'Var' && /goal (cancelled|disallowed)/i.test(detail)) {
      varCancelled.push({ side, minute: e.time?.elapsed ?? 0 });
    }
  }
  // Un gol anulat de VAR se scoate doar daca lista depaseste scorul oficial (API-ul il scoate uneori singur).
  for (const v of varCancelled) {
    if (goals.filter(g => g.team === v.side).length <= (score[v.side] ?? 0)) continue;
    for (let i = goals.length - 1; i >= 0; i--) {
      const g = goals[i];
      if (g.team === v.side && g.minute <= v.minute && v.minute - g.minute <= 5) { goals.splice(i, 1); break; }
    }
  }
  return { cards, goals };
}

// Starea initiala, din pont (daily_picks.json).
export function fromPick(p) {
  return {
    source_match_id: String(p.fixture_id),
    source: { provider: 'api-football', fixture_id: Number(p.fixture_id) },
    competition: { id: p.league_id ?? null, name: p.league_name || null, country: p.country || null },
    home_team: { id: p.home_id ?? null, name: p.home, logo: p.home_logo || null },
    away_team: { id: p.away_id ?? null, name: p.away, logo: p.away_logo || null },
    kickoff_utc: new Date(p.kickoff).toISOString(),
    pick: { market: p.market || null, probability: p.p_cal ?? null },
    lambda_total: p.lambda_total ?? null,
    status: 'scheduled', status_short: 'NS',
    score: { home: 0, away: 0 }, minute: null, added_time: null,
    cards: { home_yellow: 0, away_yellow: 0, home_red: 0, away_red: 0 },
    goals: [],
  };
}

// Aplica un meci in formatul API-Football peste starea cunoscuta.
export function applyFixture(prev, m) {
  const short = m.fixture?.status?.short || prev.status_short;
  const status = mapStatus(short);
  const notStarted = ['scheduled', 'postponed', 'cancelled'].includes(status);
  const score = { home: m.goals?.home ?? (notStarted ? 0 : prev.score.home),
                  away: m.goals?.away ?? (notStarted ? 0 : prev.score.away) };
  const next = {
    ...prev,
    kickoff_utc: m.fixture?.date ? new Date(m.fixture.date).toISOString() : prev.kickoff_utc,
    status, status_short: short, score,
    minute: (status === 'live' || status === 'half_time' || status === 'interrupted') ? (m.fixture?.status?.elapsed ?? null) : null,
    added_time: status === 'live' ? (m.fixture?.status?.extra ?? null) : null,
  };
  // Sursa provizorie (GOAL API) citeste cam o data pe minut: botul o stie si cere in plus canalul de scor Polymarket. API-Football = campul lipseste.
  if (m._src) next.live_source = m._src; else delete next.live_source;
  // Logo: daca pontul nu il are, il luam din fluxul API-Football.
  for (const [key, side] of [['home_team', 'home'], ['away_team', 'away']]) {
    const logo = m.teams?.[side]?.logo;
    if (logo && !next[key].logo) next[key] = { ...next[key], logo };
  }
  // Fara lista de evenimente pastram ce aveam: nu inventam zerouri peste date reale.
  if (Array.isArray(m.events) && m.events.length) {
    Object.assign(next, cardsAndGoals(m.events, m.teams?.home?.id ?? prev.home_team.id, score));
  }
  return next;
}

// Ordinea cheilor din JSONB nu e stabila -> serializare sortata.
const stable = v => Array.isArray(v) ? '[' + v.map(stable).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}'
  : JSON.stringify(v);
export const hashOf = data => {
  const { updated_at_utc, ...rest } = data;
  return createHash('sha1').update(stable(rest)).digest('hex');
};

// Ce urmeaza din Alese, doar ca sa se vada in bot (pagina „Cursa"): botul nu alege si nu cumpara din lista asta.
// Ramane in ea si meciul abia inceput, pana la minutul de la care poate ajunge la bot.
const NEXT_MS = 48 * 3600_000, NEXT_MAX = 60;
export function upcomingOf(rows, t, first) {
  const side = x => ({ name: x?.name || '?', logo: x?.logo || null });
  return rows.map(r => ({ id: Number(r.fixture_id), d: r.data, at: Date.parse(r.data.kickoff_utc) }))
    .filter(({ d, at }) => at < t + NEXT_MS && (d.status === 'scheduled' ? at > t - 30 * 60_000
      : d.status === 'live' && d.status_short === '1H' && d.score?.home === 0 && d.score?.away === 0 && d.minute != null && d.minute < (first ?? 0)))
    .sort((a, b) => a.at - b.at || a.id - b.id).slice(0, NEXT_MAX)
    .map(({ id, d }) => ({ id: String(id), home: side(d.home_team), away: side(d.away_team), competition: d.competition?.name || null,
      kickoff_utc: d.kickoff_utc, lambda_total: d.lambda_total ?? null, minute: d.minute ?? null }));
}

export function createTransmitter({ query, fetchFixtures, getLive, getAction = () => null, getRecent = () => null, readPicks, readRiskLeagues, readCups = async () => [], readLambda = async () => null, priceOf = async () => ({ market: true, cents: null, failed: false }), onTop = () => {}, onMinute = () => {}, onPolymarket = async () => false, readSlugs = async () => null, readStatus = async () => new Map(), readLogos = async () => null, readProgram = async () => null, fetchFn = fetch, env = process.env, now = () => Date.now() }) {
  // Siglele false de la API-Football („image not available”): id echipa -> sigla de la Polymarket, sau null = botul pune initialele.
  let logos = new Map(), logosAt = -Infinity;
  const withLogos = d => {
    let out = d;
    for (const key of ['home_team', 'away_team']) {
      const id = Number(d[key]?.id);
      if (id > 0 && logos.has(id) && (d[key].logo ?? null) !== logos.get(id)) out = { ...out, [key]: { ...d[key], logo: logos.get(id) } };
    }
    return out;
  };
  const actionFor = (state, id, t = now()) => actionOf(state, getAction(id), t, getRecent(id));
  // Starea meciului + actiunea lui. Sigla falsa din fluxul live nu trece peste cea buna.
  const applyLive = (prev, m) => {
    const next = withLogos(applyFixture(prev, m));
    const action = actionFor(next, Number(m.fixture?.id));
    // Campurile noi pleaca abia dupa ce botul a spus ca le cunoaste (min_minute in raspunsul lui). Botul vechi primeste exact ce primea.
    if (action && rules.first === null) { delete action.last10; delete action.played; }
    return { ...next, action };
  };
  let ready = null, running = null, again = false;
  let asking = null, askFailedAt = -Infinity, answers = new Map();   // verificarea /fixtures ruleaza separat de trimitere
  let confirmed = new Map(), pulsing = null, pulseAt = 0;   // ce a primit botul la meciurile live (doar in memorie)
  // Setarile din bot, primite la fiecare raspuns: primul si ultimul minut, BUY si pretul pana la care incearca. Necunoscute inca = fara limita aici, botul le aplica oricum.
  // held = meciul cu pariu sau ordin: sta separat (primul ecran al botului) si nu se numara intre cele sase.
  let rules = { first: null, minute: null, buy: null, sell: null, entry: null, held: [] };
  let helloAt = 0;   // ultima lista goala trimisa
  let nextList = null, nextSent = '', nextSentAt = 0;   // „ce urmeaza": pleaca odata cu un mesaj obisnuit, cand s-a schimbat sau o data pe minut
  let tracked = new Map(), listOk = false;   // id meci activ -> ultima semnatura vazuta in fluxul live; listOk = Alese s-a citit din baza

  const pulled = new Map();   // retras de Vlad: punctele din ultimele 10 minute de atunci; Aloha il ia din nou abia cand sunt mai multe
  const pull = async (id, points) => {   // points null = nu mai e retras
    if (points === null) { if (!pulled.delete(id)) return; } else pulled.set(id, points);
    await query('UPDATE transmit_matches SET pulled=$2::int WHERE fixture_id=$1::bigint', [id, points]);
  };

  const ensureTable = () => (ready ||= (async () => {
    await query(TABLE_SQL);
    // Doar pentru lista afisata: daca esueaza, transmiterea spre bot merge mai departe.
    await query(HIDDEN_SQL).catch(e => console.error('[transmit] coloana hidden:', e.message));
    await query(SETTINGS_SQL);
    await query(FILTER_SQL);
    await query(BOT_SQL);
    await query(AUTO_SQL);
    await query(SKIP_SQL);
    await query(PULL_SQL);
    for (const r of (await query('SELECT fixture_id, pulled FROM transmit_matches WHERE pulled IS NOT NULL')).rows) pulled.set(Number(r.fixture_id), Number(r.pulled));
  })().catch(e => { ready = null; throw e; }));

  function config() {
    const base = (env.TRANSMIT_BASE_URL || '').trim().replace(/\/+$/, '');
    const token = (env.TRANSMIT_TOKEN || '').trim();
    // HTTP este permis doar pe loopback sau pe reteaua privata Tailscale (100.64.0.0/10).
    const safe = /^https:\/\//i.test(base)
      || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(base)
      || /^http:\/\/100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)(?::\d+)?(?:\/|$)/i.test(base);
    return base && token && safe ? { base, token } : null;
  }

  // Ce schimba Alese merge pe rand: un X sau un filtru nou nu se incruciseaza cu completarea automata.
  let turn = Promise.resolve();
  const inOrder = step => (turn = turn.then(step, step));
  const idList = ids => '{' + ids.join(',') + '}';
  const skip = id => query('INSERT INTO transmit_skipped (fixture_id) VALUES ($1::bigint) ON CONFLICT DO NOTHING', [id]);
  const unskip = ids => query('DELETE FROM transmit_skipped WHERE fixture_id = ANY($1::bigint[])', [idList(ids)]);

  // „Alege": meciul intra in Alese, ales de Vlad. La bot ajunge abia cand e live. auto = „Anuleaza" dupa X pe unul adaugat automat: revine cum era.
  const add = (picks, auto = false) => inOrder(async () => {
    await ensureTable();
    const ids = picks.map(p => Number(p.fixture_id)).filter(n => n > 0);
    if (!ids.length) return 0;
    await unskip(ids);
    if (!auto) await query('UPDATE transmit_matches SET auto_added=FALSE WHERE auto_added AND fixture_id = ANY($1::bigint[])', [idList(ids)]);
    return put(picks, auto);
  });
  async function put(picks, auto) {
    let added = 0;
    for (const p of picks) {
      if (!p.fixture_id || !p.home || !p.away || isNaN(Date.parse(p.kickoff))) continue;
      // Amanat cu mai mult de o saptamana si reprogramat: randul vechi nu mai e urmarit de nimeni si l-ar tine pe dinafara.
      await query("DELETE FROM transmit_matches WHERE fixture_id=$1::bigint AND state='active' AND kickoff <= now() - interval '7 days'", [p.fixture_id]);
      const data = { ...fromPick(p), updated_at_utc: new Date(now()).toISOString() };
      // Ales din nou cat era in curs de scoatere: ramane.
      const r = await query(
        `INSERT INTO transmit_matches (fixture_id, kickoff, data, data_hash, bot, auto_added) VALUES ($1::bigint, $2::timestamptz, $3::jsonb, $4::text, FALSE, $5::boolean)
         ON CONFLICT (fixture_id) DO UPDATE SET state='active', auto_added=EXCLUDED.auto_added, bot=FALSE, sent_hash=NULL, attempts=0, next_try_at=NULL, last_error=NULL
           WHERE transmit_matches.state='removing'
         RETURNING fixture_id`, [p.fixture_id, data.kickoff_utc, JSON.stringify(data), hashOf(data), auto]);
      added += r.rows.length;
    }
    return added;
  }

  // Automat: tot ce trece de filtrele din Toate intra singur in Alese; ce a intrat singur si nu mai trece iese, daca nu a inceput si nu a fost la bot.
  // Intai se citeste tot, apoi se scrie: daca ceva nu se poate citi, la trecerea asta nu intra si nu iese nimic (null).
  let fillError = null;
  async function fill() {
    try {
      if (!(await getAuto())) return null;
      const filter = await getFilter(), [cups, risk, list] = await Promise.all([readCups(), readRiskLeagues(), readPicks()]);
      if (!cups?.length || !risk?.length) throw new Error('lista de cupe sau de risc 0-0 este goala');
      const kinds = pontKinds({ cups, risk_leagues: risk }), t = now(), picks = new Map(list.map(p => [Number(p.fixture_id), p]));
      const live = new Map((getLive() || []).map(m => [Number(m.fixture?.id), m]));
      const rows = (await query("SELECT fixture_id, auto_added, attempted, data FROM transmit_matches WHERE state='removing' OR kickoff > now() - interval '7 days'")).rows;
      const have = new Set(rows.map(r => Number(r.fixture_id))), out = [];
      for (const r of rows) {
        const id = Number(r.fixture_id), d = r.data;
        const started = live.has(id) || LIVE.has(d.status) || TERMINAL.has(d.status_short) || (d.status === 'scheduled' && Date.parse(d.kickoff_utc) <= t);
        if (!r.auto_added || r.attempted || started || isHeld(id)) continue;
        // λ de acum: din ponturi; un meci iesit din ponturi (λ mai mic, amanat) se judeca dupa λ din baza.
        const lambda = picks.get(id)?.lambda_total ?? await readLambda(id) ?? d.lambda_total;
        if (d.status === 'postponed' || !pontPasses({ lambda_total: lambda, league_id: d.competition?.id }, filter, kinds)) out.push(id);
      }
      // Neinceput sau live, dar inca bun de jucat, ca in Toate.
      const open = p => { const m = live.get(Number(p.fixture_id)); return m ? nilNil(m) && !hasRed(m) && !(m.fixture.status.elapsed >= rules.minute && rules.minute != null) : Date.parse(p.kickoff) > t; };
      let fresh = [...picks.values()].filter(p => !have.has(Number(p.fixture_id)) && pontPasses(p, filter, kinds) && open(p));
      if (fresh.length) {
        const ids = fresh.map(p => Number(p.fixture_id)), slugs = await readSlugs(ids), status = await readStatus(ids);
        if (!slugs || !status) throw new Error('legaturile sau starea meciurilor nu se pot citi');
        const skipped = new Set((await query('SELECT fixture_id FROM transmit_skipped WHERE fixture_id = ANY($1::bigint[])', [idList(ids)])).rows.map(r => Number(r.fixture_id)));
        fresh = fresh.filter(p => { const id = Number(p.fixture_id), s = status.get(id); return !skipped.has(id) && slugs.get(id) && s !== 'PST' && !TERMINAL.has(s); });
      }
      const removed = out.length ? (await query("DELETE FROM transmit_matches WHERE fixture_id = ANY($1::bigint[]) AND state='active' AND auto_added AND attempted=FALSE RETURNING fixture_id", [idList(out)])).rows.length : 0;
      const added = fresh.length ? await put(fresh, true) : 0;
      if (added || removed) console.log(`[transmit] Alese, automat: au intrat ${added}, au iesit ${removed}`);
      if (fillError) console.log('[transmit] Alese, automat: se citeste din nou');
      fillError = null;
      return { added, removed };
    } catch (e) {
      if (fillError !== e.message) console.error('[transmit] Alese, automat, nimic schimbat:', e.message);
      fillError = e.message;
      return null;
    }
  }

  async function getAuto() {
    await ensureTable();
    return (await query('SELECT auto FROM transmit_settings WHERE id=1')).rows[0]?.auto === true;
  }

  async function getFilter() {
    await ensureTable();
    const r = (await query('SELECT min_lambda, no_cups, no_risk FROM transmit_settings WHERE id=1')).rows[0];
    return { min: r ? Number(r.min_lambda) : 2.9, noCups: r?.no_cups === true, noRisk: r?.no_risk === true };
  }

  // moved = cate au intrat si cate au iesit din Alese (doar pe Automat; null = nu s-a putut citi, se reia la 30 s).
  async function setFilter({ min, noCups, noRisk }) {
    if (!MIN_LAMBDAS.includes(min) || typeof noCups !== 'boolean' || typeof noRisk !== 'boolean') throw new Error('filtru necunoscut');
    await ensureTable();
    const moved = await inOrder(async () => {
      await query(`INSERT INTO transmit_settings (id, min_lambda, no_cups, no_risk) VALUES (1, $1::numeric, $2, $3)
                 ON CONFLICT (id) DO UPDATE SET min_lambda=EXCLUDED.min_lambda, no_cups=EXCLUDED.no_cups, no_risk=EXCLUDED.no_risk`, [min, noCups, noRisk]);
      return fill();
    });
    return { min, noCups, noRisk, moved };
  }

  // Trecerea pe manual nu retrage si nu scoate nimic; pe automat, Alese se completeaza si alegerea se face imediat.
  async function setAuto(on) {
    await ensureTable();
    await inOrder(async () => {
      await query('INSERT INTO transmit_settings (id, auto) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET auto=$1', [on === true]);
      if (on === true) await fill();
    });
    return on === true;
  }

  // Meci deja inceput, trimis de mana de pe cartonasul live. Starea vine din fluxul live al serverului, nu din browser.
  // Minutul pana la care se cumpara il hotaraste doar sliderul din bot.
  // „Trimite": intra in Alese. Pe Automat, la bot ajunge doar prin alegerea primelor sase (rotate, pornit de api/transmit.js); pe Manual pleaca direct.
  async function addLive(fid) {
    const m = (getLive() || []).find(x => Number(x.fixture?.id) === fid);
    if (!m) throw new Error('meciul nu apare acum in scorurile live');
    if (!['1H', 'HT', '2H'].includes(m.fixture?.status?.short)) throw new Error('meciul nu este in desfasurare');
    if ((m.goals?.home ?? 0) !== 0 || (m.goals?.away ?? 0) !== 0) throw new Error('are deja gol, botul cumpara doar la 0-0');
    await ensureTable();
    if (!(await onPolymarket(fid))) throw new Error('meciul nu este pe Polymarket');
    const old = (await query('SELECT data FROM transmit_matches WHERE fixture_id=$1', [fid])).rows[0]?.data;
    const base = old || fromPick({
      fixture_id: fid, kickoff: m.fixture.date, lambda_total: await readLambda(fid),
      league_id: m.league?.id, league_name: m.league?.name, country: m.league?.country,
      home_id: m.teams?.home?.id, home: m.teams?.home?.name, home_logo: m.teams?.home?.logo,
      away_id: m.teams?.away?.id, away: m.teams?.away?.name, away_logo: m.teams?.away?.logo,
    });
    const data = { ...applyLive(base, m), updated_at_utc: new Date(now()).toISOString() };
    if (data.cards.home_red + data.cards.away_red > 0) throw new Error('are cartonas rosu, botul nu cumpara');
    if (!(await getAuto())) {
      if (m.fixture.status.elapsed < (rules.first ?? 0)) throw new Error(`botul cumpara de la minutul ${rules.first}. Trimite-l atunci`);
      const n = (await query("SELECT fixture_id, data, bot, attempted FROM transmit_matches WHERE state='active' AND fixture_id<>$1 AND kickoff > now() - interval '1 day'", [fid])).rows
        .filter(x => (x.bot ?? x.attempted) && !isHeld(Number(x.fixture_id)) && !TERMINAL.has(x.data.status_short)).length;
      if (n >= BOT_COUNT) throw new Error('la bot sunt deja sase meciuri. Retrage unul mai intai');
    }
    await query(
      `INSERT INTO transmit_matches (fixture_id, kickoff, data, data_hash, bot)
       VALUES ($1::bigint, $2::timestamptz, $3::jsonb, $4::text, $5::boolean)
       ON CONFLICT (fixture_id) DO UPDATE SET state='active', auto_added=FALSE, bot=EXCLUDED.bot OR (transmit_matches.state='active' AND transmit_matches.bot IS TRUE), kickoff=EXCLUDED.kickoff, data=EXCLUDED.data,
         data_hash=EXCLUDED.data_hash, sent_hash=NULL, attempts=0, next_try_at=NULL, last_error=NULL, hidden=FALSE`,
      [fid, data.kickoff_utc, JSON.stringify(data), hashOf(data), !(await getAuto())]);
    await unskip([fid]);
    await pull(Number(fid), null);
    return true;
  }

  const liveAction = (m, t = now()) => actionFor({ status_short: m.fixture?.status?.short, minute: m.fixture?.status?.elapsed }, Number(m.fixture?.id), t);

  // Meciurile live care trec de reason, in ordinea in care le-ar lua botul; opreste dupa max. why = de ce nu intra celelalte (pe cartonas).
  async function rankLive(live, slugs, reason, lambdaOf, max, why = new Map()) {
    const t = now(), good = [], ranked = [];
    for (const m of live) {
      const id = Number(m.fixture.id), linked = !!slugs.get(id), action = liveAction(m, t), lambda = linked ? await lambdaOf(id) : null;
      const no = reason(m, { action, linked, lambda, firstMinute: rules.first, lastMinute: rules.minute });
      if (no) { why.set(id, no); continue; }
      if (action.last10 === 0) why.set(id, 'fara actiune acum');   // ramane ultimul la rand: botul nu il cumpara cat e pe zero
      good.push({ id, last10: action.last10, played: action.played, lambda });
    }
    good.sort(byAction);
    for (const g of good) {
      if (ranked.length === max) break;
      const { market, cents, failed } = await priceOf(g.id);
      if (!market) why.set(g.id, 'fara piata');
      // Pretul necunoscut trece de aici: pentru bot hotaraste withPrice().
      else if (cents != null && rules.entry != null && cents > rules.entry) why.set(g.id, 'pret');
      else ranked.push({ ...g, cents: cents ?? null, failed: failed === true });
    }
    return ranked;
  }

  // Meciul fara pret cunoscut nu ocupa loc la bot si revine singur cand apare pretul. Doua exceptii: unul deja la bot ramane pana la 2 minute,
  // iar cand Polymarket nu raspunde pentru niciun meci, toate raman ca si cum pretul ar fi bun (botul il verifica oricum pe al lui).
  const pricedAt = new Map();   // id -> ultima trecere cu pret cunoscut
  let pricesDown = false;
  function withPrice(list, atBot, why) {
    const t = now(), down = list.length > 0 && list.every(g => g.cents == null && g.failed) && ![...why.values()].includes('pret');
    if (down !== pricesDown && (down || list.length)) {
      pricesDown = down;
      console.log(down ? '[transmit] preturi: Polymarket nu raspunde pentru niciun meci, alegerea merge fara pret' : '[transmit] preturi: Polymarket raspunde din nou');
    }
    return list.filter(g => {
      if (g.cents != null || down || !pricedAt.has(g.id)) pricedAt.set(g.id, t);
      if (g.cents != null || down || (atBot.has(g.id) && t - pricedAt.get(g.id) < PRICE_KEEP_MS)) return true;
      why.set(g.id, 'pret necunoscut');
      return false;
    });
  }

  // O trecere la 30 s: cartonasele verzi din PolyMarket (toate meciurile, doar de vazut) si ce sta la bot (doar din Alese).
  const held = new Map();
  const isHeld = id => held.has(id) || rules.held.includes(id);
  let seen = { place: new Map(), why: new Map(), lost: new Map(), alone: null }, rotating = false, nextAt = 0;
  async function rotate() {
    if (rotating) return null;
    rotating = true;
    nextAt = now() + ROTATE_MS;
    try {
      await ensureTable();
      await inOrder(fill);
      const all = getLive() || [], live = all.filter(nilNil), ids = live.map(m => Number(m.fixture.id));
      const slugs = ids.length ? await readSlugs(ids) : new Map();
      if (!slugs) throw new Error('legaturile Polymarket nu se pot citi');
      const t = now();
      for (const [id, until] of held) if (until <= t) held.delete(id);
      await greenTop(live, slugs).catch(e => console.error('[transmit] cartonase verzi:', e.message));

      const rows = (await query("SELECT fixture_id, kickoff, data, bot, attempted FROM transmit_matches WHERE state='active' AND kickoff > now() - interval '7 days'")).rows
        .filter(r => !TERMINAL.has(r.data.status_short)).map(r => ({ ...r, id: Number(r.fixture_id) }));
      const lam = new Map(rows.map(r => [r.id, r.data.lambda_total ?? null])), why = new Map(), auto = await getAuto();
      const found = await rankLive(live.filter(m => lam.has(Number(m.fixture.id)) && !isHeld(Number(m.fixture.id))), slugs, playReason, async id => lam.get(id), Infinity, why);
      for (const id of pricedAt.keys()) if (!ids.includes(id)) pricedAt.delete(id);
      const good = withPrice(found, new Set(rows.filter(r => r.bot ?? r.attempted).map(r => r.id)), why), ranked = good.map(g => g.id);
      seen = { place: new Map(ranked.map((id, i) => [id, i + 1])), why, lost: new Map(), alone: null };
      for (const m of live) { const id = Number(m.fixture.id); if (pulled.has(id) && (liveAction(m, t)?.last10 ?? -1) > pulled.get(id)) await pull(id, null); }
      const top = auto ? ranked.filter(id => !pulled.has(id)).slice(0, BOT_COUNT) : [], playing = new Set(ids);
      const added = [], removed = [];
      for (const r of rows) {
        const at = r.bot ?? r.attempted;
        if (top.includes(r.id)) { if (!at) added.push(r.id); continue; }
        if (!at || isHeld(r.id)) continue;
        // Pe Manual ramane ce a trimis Vlad, cat timp meciul mai are voie; pretul si lipsa statisticilor nu il scot.
        if (!auto && playing.has(r.id) && !HARD.has(why.get(r.id))) continue;
        // Tot fluxul live a tacut: nu golim botul din cauza asta. Un singur meci disparut iese: la bot sunt cel mult sase, plus cel cu pariu.
        if (LIVE.has(r.data.status) && !all.length && t - new Date(r.kickoff).getTime() < LOST_MS) continue;
        removed.push(r.id);
      }
      await mark(removed, false); await mark(added, true);
      // Botul cumpara doar cand are de ales intre doua meciuri: unul singur care trece tot asteapta al doilea.
      const atBot = new Set(auto ? top : rows.filter(r => r.bot ?? r.attempted).map(r => r.id)), pass = good.filter(g => atBot.has(g.id) && g.last10 > 0 && g.cents != null);
      if (pass.length === 1) seen.alone = pass[0].id;
      const last = good.find(g => g.id === top.at(-1));   // ultimul intrat: cu el se compara cele ramase pe dinafara
      if (auto) for (const g of good) if (!top.includes(g.id) && !pulled.has(g.id)) seen.lost.set(g.id, [[g.last10, g.played], [last.last10, last.played]]);
      if (all.length) logOut(rows.filter(r => !top.includes(r.id) && !isHeld(r.id) && (!(r.bot ?? r.attempted) || removed.includes(r.id))), all, auto);
      if (added.length || removed.length) { console.log(`[transmit] la bot: intra ${added.join(', ') || '-'} | ies ${removed.join(', ') || '-'}`); sync(); }
      return { top, added, removed };
    } catch (e) { console.error('[transmit] primele sase:', e.message); return null; }
    finally { rotating = false; }
  }
  // De ce nu e la bot fiecare meci live din Alese. Un rand in jurnal doar cand motivul se schimba.
  const SAY = { pret: 'pretul e peste BUY', minut: 'a trecut de minutul din bot', 'fara statistici': 'nu are inca suturi si cornere', 'se aduna date': 'se aduna date: inca nu are 10 minute de statistici' };
  let logged = new Map();   // id -> ultimul motiv scris
  function logOut(rows, all, auto) {
    const next = new Map();
    for (const r of rows) {
      const m = all.find(x => Number(x.fixture?.id) === r.id), lost = seen.lost.get(r.id);
      if (!m && !LIVE.has(r.data.status)) continue;   // inca neinceput
      const no = !m ? 'nu apare acum in scorurile live' : !nilNil(m) ? 'nu e 0-0 in joc' : seen.why.get(r.id) || (!auto ? 'manual: netrimis' : pulled.has(r.id) ? 'retras de Vlad' : lost ? 'locuri ocupate' : 'se verifica');
      next.set(r.id, no);
      if (logged.get(r.id) === no) continue;
      const [[mine, age], [other, otherAge]] = lost || [[], []];
      const how = !lost ? '' : mine !== other ? `: ${mine} puncte in ultimele 10 minute, ultimul intrat ${other}` : `: puncte egale (${mine}), a pierdut la ` + (age !== otherAge ? 'minut' : 'lambda');
      console.log(`[transmit] ${r.data.home_team.name} - ${r.data.away_team.name} (${r.id}) nu e la bot: ${SAY[no] || no}${no === 'locuri ocupate' ? how : ''}`);
    }
    logged = next;
  }
  const mark = async (list, on) => {
    if (!list.length) return;
    if (!on) list.forEach(id => confirmed.delete(id));   // unul scos nu se mai confirma
    await query(`UPDATE transmit_matches SET bot=${on ? 'TRUE' : 'FALSE'}, sent_hash=NULL, attempts=0, next_try_at=NULL, last_error=NULL WHERE state='active' AND fixture_id = ANY($1::bigint[])`, ['{' + list.join(',') + '}']);
  };

  async function greenTop(live, slugs) {
    if (!live.length) return onTop([]);
    const f = await getFilter(), cups = f.noCups ? new Set(await readCups()) : null, risk = f.noRisk ? new Set(await readRiskLeagues()) : null;
    if ((cups && !cups.size) || (risk && !risk.size)) throw new Error('lista de cupe sau de risc 0-0 este goala');
    onTop((await rankLive(live, slugs, (m, x) => topReason(m, { ...x, cups, risk }), readLambda, TOP_COUNT)).map(g => g.id));
  }

  // „Retrage": pleaca doar de la bot, ramane in Alese. Selectia lui Vlad nu se pierde.
  async function withdraw(fid) {
    await ensureTable();
    const m = (getLive() || []).find(x => Number(x.fixture?.id) === Number(fid));
    await pull(Number(fid), (m && liveAction(m)?.last10) ?? 0);
    await mark([Number(fid)], false);
    return true;
  }

  // X: iese din Alese, inapoi in Nealese, si nu mai intra singur. Netrimis niciodata -> dispare local; altfel ramane pana confirma botul.
  const remove = fid => inOrder(async () => {
    confirmed.delete(Number(fid));
    await ensureTable();
    await pull(Number(fid), null);
    await skip(Number(fid));
    const d = await query("DELETE FROM transmit_matches WHERE fixture_id=$1 AND attempted=FALSE RETURNING fixture_id", [fid]);
    if (d.rows.length) return true;
    const u = await query("UPDATE transmit_matches SET state='removing', attempts=0, next_try_at=NULL, last_error=NULL WHERE fixture_id=$1 RETURNING fixture_id", [fid]);
    return u.rows.length > 0;
  });

  // Stergerea din lista „La bot" (un rand terminat sau o zi intreaga). Terminat -> doar ascuns; neinceput -> retras de la bot;
  // live -> neatins. Starea se ia din baza, nu din browser (un meci poate incepe intre timp).
  async function clear(ids) {
    await ensureTable();
    const out = { hidden: 0, removed: 0, skipped: 0 };
    const list = [...new Set(ids.map(Number))].filter(n => Number.isSafeInteger(n) && n > 0);
    if (!list.length) return out;
    const rows = (await query("SELECT fixture_id, data FROM transmit_matches WHERE state='active' AND fixture_id = ANY($1::bigint[])", ['{' + list.join(',') + '}'])).rows;
    const over = rows.filter(r => TERMINAL.has(r.data.status_short)).map(r => r.fixture_id);
    if (over.length) {
      await query('UPDATE transmit_matches SET hidden=TRUE WHERE fixture_id = ANY($1::bigint[])', ['{' + over.join(',') + '}']);
      out.hidden = over.length;
    }
    for (const r of rows) {
      if (TERMINAL.has(r.data.status_short)) continue;
      // „scheduled" cu ora trecuta = probabil a inceput: il tratam ca live.
      if (LIVE.has(r.data.status) || (r.data.status === 'scheduled' && Date.parse(r.data.kickoff_utc) <= now())) { out.skipped++; continue; }
      if (await remove(Number(r.fixture_id))) out.removed++;
    }
    return out;
  }

  async function list() {
    await ensureTable();
    const r = await query(
      `SELECT fixture_id, state, kickoff, data, sent_hash, data_hash, sent_at, last_error,
              COALESCE((to_jsonb(transmit_matches)->>'hidden')::boolean, FALSE) AS hidden, bot, attempted, auto_added
         FROM transmit_matches WHERE kickoff > now() - interval '14 days' OR state='removing' ORDER BY kickoff`);
    return r.rows.map(x => ({
      fixture_id: Number(x.fixture_id), home: x.data.home_team.name, away: x.data.away_team.name,
      home_id: x.data.home_team.id ?? null, away_id: x.data.away_team.id ?? null,
      kickoff: x.data.kickoff_utc, status: x.data.status, score: x.data.score, minute: x.data.minute ?? null,
      lambda: x.data.lambda_total ?? null, prob: x.data.pick?.probability ?? null, market: x.data.pick?.market ?? null,
      league_id: x.data.competition?.id ?? null, league_name: x.data.competition?.name ?? null, country: x.data.competition?.country ?? null,
      home_logo: x.data.home_team.logo ?? null, away_logo: x.data.away_team.logo ?? null,
      auto: x.auto_added === true, over: TERMINAL.has(x.data.status_short), hidden: x.hidden === true,
      bot: x.state === 'active' && (x.bot ?? x.attempted) === true,   // e (sau pleaca acum) la bot; altfel e doar ales
      place: seen.place.get(Number(x.fixture_id)) ?? null, why: seen.why.get(Number(x.fixture_id)) ?? null, lost: seen.lost.get(Number(x.fixture_id)) ?? null, held: isHeld(Number(x.fixture_id)), alone: seen.alone === Number(x.fixture_id), pulled: pulled.has(Number(x.fixture_id)),
      red: (x.data.cards?.home_red || 0) + (x.data.cards?.away_red || 0) > 0,
      sync: x.state === 'removing' ? 'removing' : (x.bot ?? x.attempted) !== true ? 'waiting' : (x.sent_hash && x.sent_hash === x.data_hash ? 'sent' : (x.last_error ? 'error' : 'pending')),
      sent_at: x.sent_at, error: x.last_error,
    }));
  }

  // Verificarea /fixtures?ids= NU tine in loc trimiterea: raspunsul se aplica la trecerea pornita cand soseste.
  // Inainte era asteptata, iar un raspuns intarziat oprea si semnalul de viata, si golurile celorlalte meciuri.
  function askFixtures(ids) {
    if (asking || !ids.length || now() - askFailedAt < ASK_RETRY_MS) return;
    asking = (async () => {
      let got = false;
      try {
        for (let i = 0; i < ids.length; i += 20) {
          const batch = ids.slice(i, i + 20), list = await fetchFixtures(batch), at = now();
          for (const m of list) answers.set(Number(m.fixture?.id), { m, at: m._at || at });
          got = true;
          await query('UPDATE transmit_matches SET checked_at=$2 WHERE fixture_id = ANY($1::bigint[])', ['{' + batch.join(',') + '}', new Date(at).toISOString()]);
        }
      } catch (e) { askFailedAt = now(); console.error('[transmit] fixtures:', e.message); }
      finally { asking = null; }
      if (got) sync();
    })();
  }

  // Evenimentul Polymarket gasit de AlohaScan pleaca la bot, ca el sa nu il mai caute dupa nume (27.12.2026: „Vicenza Virtus" = „L.R. Vicenza").
  // Legatura apare sau se schimba dupa trimitere -> meciul pleaca din nou. Baza nu raspunde -> ramane ce era.
  async function addSlugs(rows) {
    const open = rows.filter(r => !TERMINAL.has(r.data.status_short));
    const slugs = open.length ? await readSlugs(open.map(r => Number(r.fixture_id))).catch(e => { console.error('[transmit] legaturi:', e.message); return null; }) : null;
    if (!slugs) return;
    for (const r of open) {
      const slug = slugs.get(Number(r.fixture_id)) || null;
      if ((r.data.polymarket_slug || null) === slug) continue;
      r.data = { ...r.data, polymarket_slug: slug };
      await query('UPDATE transmit_matches SET data=$2, data_hash=$3, kickoff=$4 WHERE fixture_id=$1',
        [r.fixture_id, JSON.stringify(r.data), hashOf(r.data), r.data.kickoff_utc]);
    }
  }

  // Sigla buna pleaca in pachet; gasita dupa trimitere -> meciul pleaca din nou. Baza nu raspunde -> ramane ce era.
  async function addLogos(rows) {
    if (now() - logosAt >= 60_000) {
      const m = await readLogos().catch(e => { console.error('[transmit] sigle:', e.message); return null; });
      if (m) { logos = m; logosAt = now(); }
    }
    for (const r of rows) {
      if (TERMINAL.has(r.data.status_short)) continue;
      const d = withLogos(r.data);
      if (d === r.data) continue;
      r.data = d;
      await query('UPDATE transmit_matches SET data=$2, data_hash=$3, kickoff=$4 WHERE fixture_id=$1',
        [r.fixture_id, JSON.stringify(d), hashOf(d), d.kickoff_utc]);
    }
  }

  // λ de acum si, cat programul nu vine prin /fixtures (GOAL API), amanarea si ora noua: o data pe minut, din baza.
  // λ v2 e inghetat in baza la start, deci nu se misca in timpul meciului. Baza nu raspunde -> ramane ce era.
  let programAt = -Infinity;
  async function addProgram(rows) {
    const open = rows.filter(r => !TERMINAL.has(r.data.status_short));
    if (!open.length || now() - programAt < PROGRAM_MS) return;
    const program = await readProgram(open.map(r => Number(r.fixture_id))).catch(e => { console.error('[transmit] program:', e.message); return null; });
    if (!program) return;
    programAt = now();
    const live = new Set((getLive() || []).map(m => Number(m.fixture?.id)));
    for (const r of open) {
      const id = Number(r.fixture_id), d = r.data, x = program.get(id), next = { ...d };
      if (!x) continue;
      if (x.lambda > 0) next.lambda_total = x.lambda;
      if (['scheduled', 'postponed'].includes(d.status) && !live.has(id) && ['NS', 'TBD', 'PST', 'CANC'].includes(x.status)) {
        next.status_short = x.status; next.status = mapStatus(x.status);
        const at = Date.parse(x.date);
        if (at && at !== Date.parse(d.kickoff_utc)) next.kickoff_utc = new Date(at).toISOString();
      }
      if (hashOf(next) === hashOf(d)) continue;
      next.updated_at_utc = new Date(Math.max(now(), Date.parse(d.updated_at_utc) || 0)).toISOString();
      r.data = next;
      await query('UPDATE transmit_matches SET data=$2, data_hash=$3, kickoff=$4 WHERE fixture_id=$1', [r.fixture_id, JSON.stringify(next), hashOf(next), next.kickoff_utc]);
    }
  }

  // Actualizeaza starea meciurilor: intai din fluxul live existent; ce lipseste de acolo
  // (final, amanare, meci ascuns din live) se verifica tintit prin /fixtures?ids=.
  async function refresh() {
    const rows = (await query("SELECT fixture_id, data, checked_at, sent_hash, sent_at, bot, attempted FROM transmit_matches WHERE state='active' AND kickoff > now() - interval '7 days' OR state='active' AND data->>'status'='postponed'")).rows;
    tracked = new Map(rows.filter(r => !TERMINAL.has(r.data.status_short))
      .map(r => [Number(r.fixture_id), tracked.get(Number(r.fixture_id))]));
    listOk = true;
    for (const id of confirmed.keys()) if (!tracked.has(id)) confirmed.delete(id);
    await addSlugs(rows);
    await addLogos(rows);
    await addProgram(rows);
    const live = new Map();
    for (const m of (getLive() || [])) if (m.fixture?.id) live.set(Number(m.fixture.id), m);
    const t = now(), found = new Map(), seen = new Map(), ask = [];   // seen: cand a fost vazuta starea
    const fresh = answers; answers = new Map();
    for (const r of rows) {
      const id = Number(r.fixture_id), d = r.data;
      if (TERMINAL.has(d.status_short)) continue;
      if (live.has(id)) { found.set(id, live.get(id)); seen.set(id, live.get(id)._at || t); continue; }   // _at (GOAL API) = când a venit cu adevărat citirea
      const got = fresh.get(id);
      if (got && t - got.at < ASK_FRESH_MS) { found.set(id, got.m); seen.set(id, got.at); continue; }
      const age = r.checked_at ? t - new Date(r.checked_at).getTime() : Infinity;
      const due = t >= Date.parse(d.kickoff_utc) - 5 * 60_000;
      if (age >= (LIVE.has(d.status) ? LIVE_CHECK_MS : due ? 30_000 : 30 * 60_000)) ask.push(id);
    }
    askFixtures(ask);
    try { nextList = upcomingOf(rows, t, rules.first); } catch (e) { nextList = null; console.error('[transmit] ce urmeaza:', e.message); }
    for (const r of rows) {
      const m = found.get(Number(r.fixture_id));
      if (!m) continue;
      const at = seen.get(Number(r.fixture_id));
      const next = applyLive(r.data, m);
      if (hashOf(next) === hashOf(r.data)) {
        // Doar pentru meciuri confirmate in aceasta trecere: ora nu se improspateaza pe date vechi.
        if (LIVE.has(next.status) && !(at - Date.parse(r.data.updated_at_utc) < HEARTBEAT_MS)) {
          await query('UPDATE transmit_matches SET data=$2, sent_hash=NULL WHERE fixture_id=$1',
            [r.fixture_id, JSON.stringify({ ...r.data, updated_at_utc: new Date(at).toISOString() })]);
        }
        continue;
      }
      next.updated_at_utc = new Date(Math.max(at, Date.parse(r.data.updated_at_utc) || 0)).toISOString();   // botul refuză o oră mai veche decât cea dinainte
      await query('UPDATE transmit_matches SET data=$2, data_hash=$3, kickoff=$4 WHERE fixture_id=$1',
        [r.fixture_id, JSON.stringify(next), hashOf(next), next.kickoff_utc]);
    }
    // Semnal de viata cand nu se trimite nimic: un singur meci, neschimbat.
    // Niciun meci la bot -> o lista goala, ca el sa stie ca AlohaScan e pornit.
    const sent = rows.filter(r => r.sent_at && r.bot !== false && r.attempted !== false);
    const last = Math.max(helloAt, ...sent.map(r => new Date(r.sent_at).getTime()));
    const idle = sent.find(r => !TERMINAL.has(r.data.status_short));
    if (idle && t - last >= KEEPALIVE_MS) {
      await query('UPDATE transmit_matches SET sent_hash=NULL WHERE fixture_id=$1', [idle.fixture_id]);
    } else if (!rows.some(r => (r.bot ?? r.attempted) !== false && !TERMINAL.has(r.data.status_short)) && t - last >= KEEPALIVE_MS && config()) {
      helloAt = t;
      await call(config(), 'POST', PATH, { schema_version: '1.0', generated_at_utc: new Date(t).toISOString(), matches: [] }).catch(e => { helloAt = 0; console.error('[transmit] semnal:', e.message); });
    }
  }

  // Ce stim despre legatura cu botul, pentru AlohaAdmin (utils/bot-link.js); nu hotaraste nimic aici.
  const link = { since: now(), okAt: null, failAt: null, error: null, bot: null };
  async function call(cfg, method, path, body, timeout) {
    try {
      const out = await send(cfg, method, path, body, timeout);
      link.okAt = now(); link.error = null;
      return out;
    } catch (e) {
      if (e.message === 'HTTP 409') { link.okAt = now(); link.error = null; }   // botul a raspuns: tine meciul
      else { link.failAt = now(); link.error = /^HTTP 40[13]/.test(e.message) ? 'botul nu recunoaște cheia' : /^HTTP/.test(e.message) ? 'botul a răspuns cu eroare (' + e.message + ')' : e.name === 'TimeoutError' ? 'botul nu răspunde la timp' : 'nu se poate ajunge la bot'; }
      throw e;
    }
  }

  async function send(cfg, method, path, body, timeout = 10_000) {
    const list = method === 'POST' && nextList ? JSON.stringify(nextList) : '', carry = list && (list !== nextSent || now() - nextSentAt >= KEEPALIVE_MS);
    if (carry) body = { ...body, upcoming: nextList };
    const r = await fetchFn(cfg.base + path, {
      method, signal: AbortSignal.timeout(timeout), redirect: 'error',
      headers: { Authorization: 'Bearer ' + cfg.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!r.ok && !(method === 'DELETE' && r.status === 404)) throw new Error('HTTP ' + r.status);
    if (carry) { nextSent = list; nextSentAt = now(); }
    const b = method === 'POST' && r.json ? await r.json().catch(() => null) : null;
    if (b?.bot && Array.isArray(b.bot.bots)) link.bot = b.bot;
    if (!Number.isInteger(b?.exclude_minute)) return;
    const told = { first: Number.isInteger(b.min_minute) ? b.min_minute : null, minute: b.exclude_minute, buy: b.buy_cents ?? null, sell: b.sell_cents ?? null, entry: b.max_entry_cents ?? null, held: (b.held_match_ids || []).map(Number) };
    if (JSON.stringify(told) === JSON.stringify(rules)) return;
    if (told.minute !== rules.minute) onMinute(told.minute);
    rules = told;
    console.log('[transmit] setarile din bot: ' + JSON.stringify(told));
    setTimeout(rotate, 0);
  }

  async function fail(ids, e) {
    // Reincercare: 30s, apoi la fiecare minut (datele live expira repede).
    await query(
      `UPDATE transmit_matches SET attempts=attempts+1, last_error=$2,
         next_try_at = $3::timestamptz + make_interval(secs => LEAST(60, 30 * POWER(2, LEAST(attempts, 5))))
       WHERE fixture_id = ANY($1::bigint[])`,
      ['{' + ids.join(',') + '}', String(e.message).slice(0, 200), new Date(now()).toISOString()]);
  }

  async function push() {
    const cfg = config();
    if (!cfg) return;
    const at = new Date(now()).toISOString();
    // removing = retras de tot; bot=FALSE = ales, dar iese dintre cele sase: pleaca doar de la bot.
    const del = (await query("SELECT fixture_id, state FROM transmit_matches WHERE (state='removing' OR (state='active' AND bot=FALSE AND attempted)) AND (next_try_at IS NULL OR next_try_at <= $1)", [at])).rows;
    if (del.length && pulsing) await pulsing;   // o confirmare ajunsa dupa retragere ar readuce meciul la bot
    for (const r of del) {
      const soft = r.state === 'active';
      try {
        await call(cfg, 'DELETE', PATH + '/' + encodeURIComponent(r.fixture_id) + '?provisional=true');   // botul refuza daca are pariu sau ordin pe el
        if (soft) await query("UPDATE transmit_matches SET attempted=FALSE, sent_hash=NULL, sent_at=NULL, attempts=0, next_try_at=NULL, last_error=NULL WHERE fixture_id=$1", [r.fixture_id]);
        else await query("DELETE FROM transmit_matches WHERE fixture_id=$1 AND state='removing'", [r.fixture_id]);
      } catch (e) {
        // Botul are pariu sau ordin pe el: meciul ramane acolo si se actualizeaza in continuare.
        if (e.message === 'HTTP 409') { held.set(Number(r.fixture_id), now() + HELD_MS); await query("UPDATE transmit_matches SET state='active', bot=TRUE, sent_hash=NULL, last_error=NULL WHERE fixture_id=$1", [r.fixture_id]); }
        else await fail([r.fixture_id], e);
      }
    }
    const rows = (await query(
      `SELECT fixture_id, data, data_hash FROM transmit_matches
        WHERE state='active' AND (bot OR (bot IS NULL AND attempted)) AND sent_hash IS DISTINCT FROM data_hash AND (next_try_at IS NULL OR next_try_at <= $1)
        ORDER BY kickoff`, [at])).rows;
    for (let i = 0; i < rows.length; i += 50) {
      const batch = rows.slice(i, i + 50), ids = batch.map(r => r.fixture_id);
      await query('UPDATE transmit_matches SET attempted=TRUE WHERE fixture_id = ANY($1::bigint[])', ['{' + ids.join(',') + '}']);
      const post = list => call(cfg, 'POST', PATH, { schema_version: '1.0', generated_at_utc: new Date(now()).toISOString(), matches: list.map(r => r.data) });
      const done = async list => {
        for (const r of list) {
          const u = await query('UPDATE transmit_matches SET sent_hash=$2, sent_at=$3, attempts=0, next_try_at=NULL, last_error=NULL WHERE fixture_id=$1 RETURNING state, bot',
            [r.fixture_id, r.data_hash, at]);
          const id = Number(r.fixture_id);
          if (LIVE.has(r.data.status) && u.rows[0]?.state === 'active' && u.rows[0].bot !== false) confirmed.set(id, { data: r.data, hash: hashOf(r.data) });
          else confirmed.delete(id);
        }
      };
      try { await post(batch); await done(batch); }
      catch (e) {
        if (e.message !== 'HTTP 422' || batch.length < 2) { await fail(ids, e); continue; }
        // Botul refuza tot grupul pentru un singur meci cu o valoare gresita: pleaca pe rand, ca celelalte sa nu ramana fara date.
        for (const r of batch) {
          try { await post([r]); await done([r]); }
          catch (one) { console.error('[transmit] refuzat de bot:', r.fixture_id, one.message); await fail([r.fixture_id], one); }
        }
      }
    }
  }

  async function timed(name, step) {
    const start = now();
    try { return await step(); }
    finally { const ms = now() - start; if (ms >= SLOW_MS) console.warn('[transmit] lent: ' + name + ' ' + Math.round(ms / 1000) + ' s'); }
  }

  // O singura rulare odata; un apel in timpul rularii cere inca o trecere.
  function sync() {
    if (running) { again = true; return running; }
    running = (async () => {
      try {
        await ensureTable();
        do { again = false; await timed('stare', refresh); await timed('trimitere', push); } while (again);
      } catch (e) { listOk = false; console.error('[transmit]', e.message); }
      finally { running = null; }
    })();
    return running;
  }

  // La fiecare citire live (2 s), meciurile neschimbate se confirma direct la bot, fara scrieri in baza.
  // Cele schimbate (si doar minutul) nu intra aici: intoarce true, iar onLive porneste imediat sync(). O singura confirmare in lucru; una pierduta e urmata de alta.
  function pulse(matches, readAt) {
    const cfg = config();
    if (!cfg || !(readAt > pulseAt)) return false;
    const at = new Date(readAt).toISOString(), out = [];
    let changed = false;
    for (const m of matches || []) {
      const c = confirmed.get(Number(m.fixture?.id));
      if (!c) continue;
      if (hashOf(applyLive(c.data, m)) === c.hash) out.push({ ...c.data, updated_at_utc: m._at ? new Date(Math.max(m._at, Date.parse(c.data.updated_at_utc) || 0)).toISOString() : at }); else changed = true;
    }
    if (!out.length || pulsing) return changed;
    pulseAt = readAt;
    pulsing = (async () => {
      try {
        for (let i = 0; i < out.length; i += 50) {
          await call(cfg, 'POST', PATH, { schema_version: '1.0', generated_at_utc: new Date(now()).toISOString(), matches: out.slice(i, i + 50) }, PULSE_TIMEOUT_MS);
        }
      } catch { /* trimiterea obisnuita raporteaza legatura cazuta */ }
      finally { pulsing = null; }
    })();
    return changed;
  }

  // Apelata la fiecare scanare live (2s): un gol, un cartonas sau o schimbare de status la un meci
  // transmis porneste imediat trimiterea, fara sa astepte trecerea de la 10s.
  function onLive(matches, readAt = now()) {
    let changed = pulse(matches, readAt);
    for (const m of matches || []) {
      const id = Number(m.fixture?.id);
      if (!tracked.has(id)) continue;
      const sig = [m.goals?.home, m.goals?.away, m.fixture?.status?.short,
        (m.events || []).filter(e => e.type === 'Card' || e.type === 'Goal' || e.type === 'Var').length].join('|');
      if (tracked.get(id) !== undefined && tracked.get(id) !== sig) changed = true;
      tracked.set(id, sig);
    }
    if (changed) sync();
    return changed;
  }

  // Pentru canalul GOAL: meciurile din Alese (null = nu se pot citi acum) si cele cu pariu sau ordin.
  const priority = () => ({ chosen: listOk ? new Set(tracked.keys()) : null, held: new Set([...rules.held, ...[...held].filter(([, until]) => until > now()).map(([id]) => id)]) });

  return { link: () => ({ ...link, rules: { first: rules.first, minute: rules.minute, buy: rules.buy } }), priority, add, addLive, remove, withdraw, clear, list, sync, onLive, rotate, getAuto, setAuto, getFilter, setFilter, rules: () => ({ ...rules, nextIn: Math.max(0, nextAt - now()) }), configured: () => !!config() };
}
