// Transmiterea ponturilor selectate manual către un serviciu extern.
// Fără importuri de DB/rețea: totul vine prin createTransmitter() (testabil izolat).
//   POST   {TRANSMIT_BASE_URL}/api/v1/integration/aloha/matches
//   DELETE {TRANSMIT_BASE_URL}/api/v1/integration/aloha/matches/{source_match_id}
import { createHash } from 'crypto';
import { actionOf } from './action-score.js';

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
// Mod automat/manual (implicit manual) si meciurile retrase de utilizator (automatul nu le mai trimite).
export const SETTINGS_SQL = `CREATE TABLE IF NOT EXISTS transmit_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), auto BOOLEAN NOT NULL DEFAULT FALSE)`;
export const BLOCKED_SQL = `CREATE TABLE IF NOT EXISTS transmit_blocked (
  fixture_id BIGINT PRIMARY KEY, blocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`;
// Pragul automatului, ales din Ponturi: λ minim, „fara cupe" (26.12.2026) si „fara risc 0-0" (27.12.2026). Implicit 2.9, cu cupe, cu risc.
// manual = trimis de mana (NULL la meciurile de dinainte de aceasta coloana): pragul nu il atinge.
export const AUTO_MIN_LAMBDA = 2.9;
export const MIN_LAMBDAS = [2.9, 3.0, 3.1, 3.3];
export const FILTER_SQL = `ALTER TABLE transmit_settings ADD COLUMN IF NOT EXISTS min_lambda NUMERIC NOT NULL DEFAULT ${AUTO_MIN_LAMBDA},
  ADD COLUMN IF NOT EXISTS no_cups BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS no_risk BOOLEAN NOT NULL DEFAULT FALSE`;
export const MANUAL_SQL = 'ALTER TABLE transmit_matches ADD COLUMN IF NOT EXISTS manual BOOLEAN';

// Regulile automatului: neinceput, lambda >= prag, liga cunoscuta. Cupele si ligile cu risc 0-0 se opresc
// doar daca se cere, fiecare cu comutatorul ei (cups / risk = listele de oprit, null = trec).
export function autoEligible(p, t, min = AUTO_MIN_LAMBDA, cups = null, risk = null) {
  return typeof p.lambda_total === 'number' && p.lambda_total >= min
    && Number.isInteger(p.league_id) && !cups?.has(p.league_id) && !risk?.has(p.league_id)
    && Date.parse(p.kickoff) > t;
}

// Botul tine DOAR primele trei medii live dintre meciurile alese: ponturile trecute de filtre + ce a trimis Vlad de mana (28.12.2026).
// Restul raman aici, urmarite la fel, si isi asteapta randul. Alegerea se reface la 60 s.
// bot: TRUE = trebuie sa fie la bot, FALSE = asteapta aici, NULL = rand de dinainte (ramane unde e pana la prima alegere). attempted = poate fi la bot acum.
export const TOP_MIN_LAMBDA = 2.75, TOP_COUNT = 3;   // λ minim: doar pentru cartonasele verzi din PolyMarket
export const HAND_MS = 60_000;   // trimis de mana dintr-un meci live: sta la bot cel putin atat, apoi ramane doar daca e intre primele trei
const HELD_MS = 10 * 60_000;     // meci pe care botul are pariu sau ordin: nu mai cerem scoaterea o vreme
const LOST_MS = 3 * 3600_000;    // meci live disparut din fluxul live: il lasam la bot cel mult atat de la start
export const BOT_SQL = 'ALTER TABLE transmit_matches ADD COLUMN IF NOT EXISTS bot BOOLEAN';
export const SOFT_SQL = 'ALTER TABLE transmit_matches ADD COLUMN IF NOT EXISTS soft BOOLEAN NOT NULL DEFAULT FALSE';   // folosita doar de schimbul din 28.12.2026, inlocuit in aceeasi zi
const hasRed = m => (m.events || []).some(e => e.type === 'Card' && /red|second yellow/i.test(e.detail || ''));
const nilNil = m => ['1H', 'HT', '2H'].includes(m.fixture?.status?.short) && (m.goals?.home ?? 0) === 0 && (m.goals?.away ?? 0) === 0;
// De ce nu poate intra un meci live, dupa regulile lui Vlad; null = poate. x = { lambda, average, linked, cups, risk }
export function playReason(m, x) {   // tine de joc: valabil si pentru meciurile alese
  const minute = m.fixture?.status?.elapsed;
  // lastMinute = sliderul din bot, singurul loc unde se alege minutul
  if (!nilNil(m)) return 'nu e 0-0 in joc';
  if (!Number.isInteger(minute) || minute >= (x.lastMinute ?? 90)) return 'minut';
  if (m._src === 'goal-api-no-cards') return 'cartonase necunoscute';
  if (hasRed(m)) return 'cartonas rosu';
  if (!x.linked) return 'nu e pe Polymarket';
  return x.average == null ? 'fara medie' : null;
}
export function topReason(m, x) {   // cartonasele verzi din PolyMarket: si regulile din Ponturi, plus λ minim
  if (!(x.lambda >= TOP_MIN_LAMBDA)) return 'lambda';
  if (x.cups?.has(m.league?.id) || x.risk?.has(m.league?.id)) return 'liga oprita';
  return playReason(m, x);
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

export function createTransmitter({ query, fetchFixtures, getLive, getAction = () => null, readPicks, readRiskLeagues, readCups = async () => [], readLambda = async () => null, hasMarket = async () => true, onTop = () => {}, onMinute = () => {}, onPolymarket = async () => false, readSlugs = async () => null, readLogos = async () => null, fetchFn = fetch, env = process.env, now = () => Date.now() }) {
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
  // Starea meciului + media de actiune la minutul ei. Sigla falsa din fluxul live nu trece peste cea buna.
  const applyLive = (prev, m) => {
    const next = withLogos(applyFixture(prev, m));
    return { ...next, action: actionOf(next, getAction(Number(m.fixture?.id)), now()) };
  };
  let ready = null, running = null, again = false;
  let asking = null, askFailedAt = -Infinity, answers = new Map();   // verificarea /fixtures ruleaza separat de trimitere
  let confirmed = new Map(), pulsing = null, pulseAt = 0;   // ce a primit botul la meciurile live (doar in memorie)
  let lastMinute = null;   // „pana la minutul” din bot, primit la fiecare raspuns; necunoscut inca = fara limita aici, botul o aplica oricum
  let helloAt = 0;   // ultima lista goala trimisa
  let tracked = new Map();   // id meci activ -> ultima semnatura vazuta in fluxul live

  const ensureTable = () => (ready ||= (async () => {
    await query(TABLE_SQL);
    // Doar pentru lista afisata: daca esueaza, transmiterea spre bot merge mai departe.
    await query(HIDDEN_SQL).catch(e => console.error('[transmit] coloana hidden:', e.message));
    await query(SETTINGS_SQL);
    await query(BLOCKED_SQL);
    await query(FILTER_SQL);
    await query(MANUAL_SQL);
    await query(SOFT_SQL);
    await query(BOT_SQL);
    await query("UPDATE transmit_matches SET state='active', soft=FALSE, bot=FALSE WHERE soft");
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

  // Selectia manuala ridica blocarea pusa de o retragere anterioara.
  async function add(picks) {
    await ensureTable();
    const ids = picks.map(p => Number(p.fixture_id)).filter(Boolean);
    if (ids.length) await query('DELETE FROM transmit_blocked WHERE fixture_id = ANY($1::bigint[])', ['{' + ids.join(',') + '}']);
    return insert(picks, false);
  }

  async function getAuto() {
    await ensureTable();
    return (await query('SELECT auto FROM transmit_settings WHERE id=1')).rows[0]?.auto === true;
  }

  async function getFilter() {
    await ensureTable();
    const r = (await query('SELECT min_lambda, no_cups, no_risk FROM transmit_settings WHERE id=1')).rows[0];
    return { min: r ? Number(r.min_lambda) : AUTO_MIN_LAMBDA, noCups: r?.no_cups === true, noRisk: r?.no_risk === true };
  }

  // noRisk lipsa (pagina veche, ramasa in memoria telefonului) -> ramane cum e salvat.
  async function checkFilter(f) {
    const min = Number(f?.min), noRisk = f?.noRisk ?? (await getFilter()).noRisk;
    if (!MIN_LAMBDAS.includes(min) || typeof f?.noCups !== 'boolean' || typeof noRisk !== 'boolean') throw new Error('prag necunoscut');
    return { min, noCups: f.noCups, noRisk };
  }

  // Ce s-ar schimba la bot cu un prag: doar meciuri neincepute, trimise de automat. Nu modifica nimic.
  async function planFilter(f) {
    const { min, noCups, noRisk } = await checkFilter(f);
    await ensureTable();
    const risk = new Set(await readRiskLeagues()), cups = new Set(await readCups()), t = now();
    const rows = (await query("SELECT fixture_id, state, manual, data FROM transmit_matches WHERE state='active'")).rows;
    const remove = [];
    let keep = 0;
    for (const r of rows) {
      const d = r.data, lam = d.lambda_total, league = d.competition?.id;
      if (TERMINAL.has(d.status_short)) continue;
      const hand = r.manual ?? !(lam >= AUTO_MIN_LAMBDA && !risk.has(league));   // vechi, fara origine: automatul nu l-ar fi trimis
      const waiting = d.status === 'scheduled' && Date.parse(d.kickoff_utc) > t;
      if (waiting && !hand && (!(lam >= min) || (noCups && cups.has(league)) || (noRisk && risk.has(league)))) remove.push(Number(r.fixture_id)); else keep++;
    }
    const have = new Set(rows.map(r => Number(r.fixture_id)));
    const blocked = new Set((await query('SELECT fixture_id FROM transmit_blocked')).rows.map(r => Number(r.fixture_id)));
    const add = (await readPicks()).filter(p => autoEligible(p, t, min, noCups ? cups : null, noRisk ? risk : null)
      && !have.has(Number(p.fixture_id)) && !blocked.has(Number(p.fixture_id))).length;
    return { min, noCups, noRisk, keep, add, remove };
  }

  // Aplica pragul. Meciurile scoase de prag NU se blocheaza (spre deosebire de ✕): la un prag mai mic, automatul le trimite din nou.
  // Pragul se salveaza primul, ca automatul sa nu le readauge intre timp.
  async function setFilter(f) {
    const { min, noCups, noRisk } = await checkFilter(f);
    if (!(await getAuto())) throw new Error('pragul se schimba doar pe Automat');
    await query('UPDATE transmit_settings SET min_lambda=$1::numeric, no_cups=$2, no_risk=$3 WHERE id=1', [min, noCups, noRisk]);
    const plan = await planFilter({ min, noCups, noRisk });
    if (plan.remove.length) {
      const ids = '{' + plan.remove.join(',') + '}';
      await query("DELETE FROM transmit_matches WHERE state='active' AND attempted=FALSE AND fixture_id = ANY($1::bigint[])", [ids]);
      await query("UPDATE transmit_matches SET state='removing', attempts=0, next_try_at=NULL, last_error=NULL WHERE state='active' AND fixture_id = ANY($1::bigint[])", [ids]);
    }
    return { min, noCups, noRisk, removed: plan.remove.length, kept: plan.keep };
  }

  // Trecerea intre automat si manual nu retrage nimic.
  async function setAuto(on) {
    await ensureTable();
    await query('INSERT INTO transmit_settings (id, auto) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET auto=$1', [on === true]);
    return on === true;
  }

  // Adauga doar meciuri noi; cele deja trimise (manual sau automat) raman neatinse.
  async function autoSelect() {
    if (!readPicks || !(await getAuto())) return 0;
    let picks, cups = null, risk = null, min;
    try {
      const f = await getFilter();
      [picks, min] = [await readPicks(), f.min];
      if (f.noCups && !(cups = new Set(await readCups())).size) throw new Error('lista de cupe este goala');
      if (f.noRisk && !(risk = new Set(await readRiskLeagues())).size) throw new Error('lista de ligi cu risc 0-0 este goala');
    } catch (e) {   // fara ponturi sau fara listele cerute nu trimitem nimic automat
      console.error('[transmit] auto:', e.message);
      return 0;
    }
    return insert(picks.filter(p => autoEligible(p, now(), min, cups, risk)), true, { min, noCups: !!cups, noRisk: !!risk });
  }

  async function insert(picks, auto, rule = null) {
    await ensureTable();
    let added = 0;
    for (const p of picks) {
      if (!p.fixture_id || !p.home || !p.away || isNaN(Date.parse(p.kickoff))) continue;
      const data = { ...fromPick(p), updated_at_utc: new Date(now()).toISOString() };
      // Retrimiterea unui meci in curs de retragere il reactiveaza.
      const r = await query(
        `INSERT INTO transmit_matches (fixture_id, kickoff, data, data_hash, manual, bot)
         SELECT $1::bigint, $2::timestamptz, $3::jsonb, $4::text, $5::boolean, FALSE
         ${auto ? `WHERE NOT EXISTS (SELECT 1 FROM transmit_blocked WHERE fixture_id=$1::bigint)
                     AND EXISTS (SELECT 1 FROM transmit_settings WHERE id=1 AND auto AND min_lambda=$6::numeric AND no_cups=$7::boolean AND no_risk=$8::boolean)` : ''}
         ON CONFLICT (fixture_id) DO UPDATE SET state='active', bot=FALSE, manual=EXCLUDED.manual, sent_hash=NULL, attempts=0, next_try_at=NULL, last_error=NULL
           WHERE transmit_matches.state='removing'
         RETURNING fixture_id`,
        [p.fixture_id, data.kickoff_utc, JSON.stringify(data), hashOf(data), !auto, ...(auto ? [rule.min, rule.noCups, rule.noRisk] : [])]);
      added += r.rows.length;
    }
    return added;
  }

  // Meci deja inceput, trimis de mana de pe cartonasul live. Starea vine din fluxul live al serverului, nu din browser.
  // Minutul pana la care se cumpara il hotaraste doar sliderul din bot.
  // Pleaca imediat la bot, in plus fata de cele trei; dupa HAND_MS concureaza ca oricare altul.
  // choose = Aloha il pune inapoi in lista aleasa (Vlad il scosese), nu direct la bot.
  async function addLive(fid, choose = false) {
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
    await query('DELETE FROM transmit_blocked WHERE fixture_id=$1', [fid]);
    await query(
      `INSERT INTO transmit_matches (fixture_id, kickoff, data, data_hash, manual, bot)
       VALUES ($1::bigint, $2::timestamptz, $3::jsonb, $4::text, $5::boolean, $5::boolean)
       ON CONFLICT (fixture_id) DO UPDATE SET state='active', bot=EXCLUDED.bot, manual=EXCLUDED.manual, kickoff=EXCLUDED.kickoff, data=EXCLUDED.data,
         data_hash=EXCLUDED.data_hash, sent_hash=NULL, attempts=0, next_try_at=NULL, last_error=NULL, hidden=FALSE`,
      [fid, data.kickoff_utc, JSON.stringify(data), hashOf(data), !choose]);
    out.delete(fid);
    if (!choose) hand.set(fid, now() + HAND_MS);
    return true;
  }

  const averageOf = (m, t = now()) => actionOf({ status_short: m.fixture?.status?.short, minute: m.fixture?.status?.elapsed }, getAction(Number(m.fixture?.id)), t)?.average ?? null;

  // Primele trei medii dintre meciurile live care trec de reason; ordinea e cea in care le-ar lua botul.
  async function pickTop(live, slugs, reason, lambdaOf) {
    const t = now(), good = [];
    for (const m of live) {
      const id = Number(m.fixture.id), linked = !!slugs.get(id), average = averageOf(m, t), lambda = linked ? await lambdaOf(id) : null;
      if (!reason(m, { average, linked, lambda, lastMinute })) good.push({ id, average, lambda });
    }
    good.sort((a, b) => b.average - a.average || (b.lambda ?? 0) - (a.lambda ?? 0));
    const top = [];
    for (const g of good) { if (top.length === TOP_COUNT) break; if (await hasMarket(g.id)) top.push(g.id); }
    return top;
  }

  // O trecere pe minut: cartonasele verzi din PolyMarket (toate meciurile, doar de vazut) si cele trei de la bot (doar din cele alese).
  const held = new Map(), hand = new Map(), out = new Map();   // out = scos de Vlad: recalculat dupa HAND_MS
  let rotating = false;
  async function rotate() {
    if (rotating) return null;
    rotating = true;
    try {
      await ensureTable();
      const live = (getLive() || []).filter(nilNil), ids = live.map(m => Number(m.fixture.id));
      const slugs = ids.length ? await readSlugs(ids) : new Map();
      if (!slugs) throw new Error('legaturile Polymarket nu se pot citi');
      const t = now();
      for (const map of [held, hand, out]) for (const [id, until] of map) if (until <= t) map.delete(id);
      await greenTop(live, slugs, ids).catch(e => console.error('[transmit] cartonase verzi:', e.message));

      const rows = (await query("SELECT fixture_id, kickoff, data, bot, attempted FROM transmit_matches WHERE state='active' AND kickoff > now() - interval '7 days'")).rows
        .filter(r => !TERMINAL.has(r.data.status_short)).map(r => ({ ...r, id: Number(r.fixture_id) }));
      const lam = new Map(rows.map(r => [r.id, r.data.lambda_total ?? null]));
      const top = await pickTop(live.filter(m => lam.has(Number(m.fixture.id)) && !out.has(Number(m.fixture.id))), slugs, playReason, async id => lam.get(id));
      const here = new Set((getLive() || []).map(m => Number(m.fixture?.id)));
      const added = [], removed = [];
      for (const r of rows) {
        const at = r.bot ?? r.attempted;
        if (top.includes(r.id)) { if (!at) added.push(r.id); continue; }
        if (!at || held.has(r.id) || hand.has(r.id)) continue;
        // Fluxul live a tacut: nu golim botul din cauza asta.
        if (LIVE.has(r.data.status) && !here.has(r.id) && t - new Date(r.kickoff).getTime() < LOST_MS) continue;
        removed.push(r.id);
      }
      const mark = (list, on) => list.length && query(`UPDATE transmit_matches SET bot=${on}, sent_hash=NULL, attempts=0, next_try_at=NULL, last_error=NULL WHERE state='active' AND fixture_id = ANY($1::bigint[])`, ['{' + list.join(',') + '}']);
      removed.forEach(id => confirmed.delete(id));   // unul scos nu se mai confirma
      await mark(removed, 'FALSE'); await mark(added, 'TRUE');
      if (added.length || removed.length) { console.log(`[transmit] la bot: intra ${added.join(', ') || '-'} | ies ${removed.join(', ') || '-'}`); sync(); }
      return { top, added, removed };
    } catch (e) { console.error('[transmit] primele trei:', e.message); return null; }
    finally { rotating = false; }
  }

  async function greenTop(live, slugs, ids) {
    if (!ids.length) return onTop([]);
    const f = await getFilter(), cups = f.noCups ? new Set(await readCups()) : null, risk = f.noRisk ? new Set(await readRiskLeagues()) : null;
    if ((cups && !cups.size) || (risk && !risk.size)) throw new Error('lista de cupe sau de risc 0-0 este goala');
    onTop(await pickTop(live, slugs, (m, x) => topReason(m, { ...x, cups, risk }), readLambda));
    // Scos de Vlad, dar acum live si trece de filtre: se intoarce in lista aleasa (28.12.2026). Doar pe Automat.
    if (!(await getAuto())) return;
    const gone = (await query('SELECT fixture_id FROM transmit_blocked WHERE fixture_id = ANY($1::bigint[])', ['{' + ids.join(',') + '}'])).rows.map(r => Number(r.fixture_id));
    for (const m of live) {
      const id = Number(m.fixture.id);
      if (!gone.includes(id) || out.has(id)) continue;
      const lambda = await readLambda(id);
      if (lambda >= f.min && !topReason(m, { lambda, average: averageOf(m), linked: !!slugs.get(id), cups, risk, lastMinute })) await addLive(id, true).catch(e => console.error('[transmit] inapoi:', id, e.message));
    }
  }

  async function remove(fid) {
    confirmed.delete(Number(fid));   // un meci retras nu se mai confirma
    await ensureTable();
    out.set(Number(fid), now() + HAND_MS);
    hand.delete(Number(fid));
    // E la bot: iese doar de acolo si ramane ales; dupa HAND_MS se intoarce daca e iar intre primele trei. Cu pariu deschis, botul il pastreaza.
    const soft = await query(`UPDATE transmit_matches SET bot=FALSE, sent_hash=NULL, attempts=0, next_try_at=NULL, last_error=NULL
      WHERE fixture_id=$1 AND state='active' AND (bot OR (bot IS NULL AND attempted)) AND kickoff <= $2::timestamptz RETURNING fixture_id`, [fid, new Date(now()).toISOString()]);
    if (soft.rows.length) return true;
    // Altfel iese din lista. Intai blocarea, ca automatul sa nu il readauge intre timp.
    await query('INSERT INTO transmit_blocked (fixture_id) VALUES ($1) ON CONFLICT DO NOTHING', [fid]);
    // Netransmis niciodata -> dispare local; altfel ramane pana confirma serviciul extern DELETE-ul.
    const d = await query('DELETE FROM transmit_matches WHERE fixture_id=$1 AND attempted=FALSE RETURNING fixture_id', [fid]);
    if (d.rows.length) return true;
    const u = await query("UPDATE transmit_matches SET state='removing', attempts=0, next_try_at=NULL, last_error=NULL WHERE fixture_id=$1 RETURNING fixture_id", [fid]);
    return u.rows.length > 0;
  }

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
              COALESCE((to_jsonb(transmit_matches)->>'hidden')::boolean, FALSE) AS hidden, bot, attempted
         FROM transmit_matches WHERE kickoff > now() - interval '14 days' OR state='removing' ORDER BY kickoff`);
    return r.rows.map(x => ({
      fixture_id: Number(x.fixture_id), home: x.data.home_team.name, away: x.data.away_team.name,
      home_id: x.data.home_team.id ?? null, away_id: x.data.away_team.id ?? null,
      kickoff: x.data.kickoff_utc, status: x.data.status, score: x.data.score, minute: x.data.minute ?? null,
      lambda: x.data.lambda_total ?? null, prob: x.data.pick?.probability ?? null, market: x.data.pick?.market ?? null,
      league_id: x.data.competition?.id ?? null, league_name: x.data.competition?.name ?? null, country: x.data.competition?.country ?? null,
      home_logo: x.data.home_team.logo ?? null, away_logo: x.data.away_team.logo ?? null,
      over: TERMINAL.has(x.data.status_short), hidden: x.hidden === true,
      bot: x.state === 'active' && (x.bot ?? x.attempted) === true,   // e (sau pleaca acum) la bot; altfel e doar ales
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

  // Actualizeaza starea meciurilor: intai din fluxul live existent; ce lipseste de acolo
  // (final, amanare, meci ascuns din live) se verifica tintit prin /fixtures?ids=.
  async function refresh() {
    const rows = (await query("SELECT fixture_id, data, checked_at, sent_hash, sent_at, bot, attempted FROM transmit_matches WHERE state='active' AND kickoff > now() - interval '7 days'")).rows;
    tracked = new Map(rows.filter(r => !TERMINAL.has(r.data.status_short))
      .map(r => [Number(r.fixture_id), tracked.get(Number(r.fixture_id))]));
    for (const id of confirmed.keys()) if (!tracked.has(id)) confirmed.delete(id);
    await addSlugs(rows);
    await addLogos(rows);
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

  async function call(cfg, method, path, body, timeout = 10_000) {
    const r = await fetchFn(cfg.base + path, {
      method, signal: AbortSignal.timeout(timeout), redirect: 'error',
      headers: { Authorization: 'Bearer ' + cfg.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!r.ok && !(method === 'DELETE' && r.status === 404)) throw new Error('HTTP ' + r.status);
    const minute = method === 'POST' && r.json ? (await r.json().catch(() => null))?.exclude_minute : null;
    if (Number.isInteger(minute) && minute !== lastMinute) { lastMinute = minute; onMinute(minute); console.log('[transmit] minutul din bot: ' + minute); setTimeout(rotate, 0); }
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
    // removing = retras de tot; bot=FALSE = ales, dar iese dintre cele trei: pleaca doar de la bot.
    const del = (await query("SELECT fixture_id, state FROM transmit_matches WHERE (state='removing' OR (state='active' AND bot=FALSE AND attempted)) AND (next_try_at IS NULL OR next_try_at <= $1)", [at])).rows;
    if (del.length && pulsing) await pulsing;   // o confirmare ajunsa dupa retragere ar readuce meciul la bot
    for (const r of del) {
      const soft = r.state === 'active';
      try {
        await call(cfg, 'DELETE', PATH + '/' + encodeURIComponent(r.fixture_id) + (soft ? '?provisional=true' : ''));
        if (soft) await query("UPDATE transmit_matches SET attempted=FALSE, sent_hash=NULL, sent_at=NULL, attempts=0, next_try_at=NULL, last_error=NULL WHERE fixture_id=$1", [r.fixture_id]);
        else await query("DELETE FROM transmit_matches WHERE fixture_id=$1 AND state='removing'", [r.fixture_id]);
      } catch (e) {
        // Botul are pariu sau ordin pe el: meciul ramane acolo si se actualizeaza in continuare.
        if (soft && e.message === 'HTTP 409') { held.set(Number(r.fixture_id), now() + HELD_MS); await query("UPDATE transmit_matches SET bot=TRUE, sent_hash=NULL, last_error=NULL WHERE fixture_id=$1 AND state='active'", [r.fixture_id]); }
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
      try {
        await call(cfg, 'POST', PATH, { schema_version: '1.0', generated_at_utc: new Date(now()).toISOString(), matches: batch.map(r => r.data) });
        for (const r of batch) {
          const u = await query('UPDATE transmit_matches SET sent_hash=$2, sent_at=$3, attempts=0, next_try_at=NULL, last_error=NULL WHERE fixture_id=$1 RETURNING state, bot',
            [r.fixture_id, r.data_hash, at]);
          const id = Number(r.fixture_id);
          if (LIVE.has(r.data.status) && u.rows[0]?.state === 'active' && u.rows[0].bot !== false) confirmed.set(id, { data: r.data, hash: hashOf(r.data) });
          else confirmed.delete(id);
        }
      } catch (e) { await fail(ids, e); }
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
        do { again = false; await timed('selectie', autoSelect); await timed('stare', refresh); await timed('trimitere', push); } while (again);
      } catch (e) { console.error('[transmit]', e.message); }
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

  return { add, addLive, remove, clear, list, sync, onLive, rotate, getAuto, setAuto, getFilter, planFilter, setFilter, configured: () => !!config() };
}
