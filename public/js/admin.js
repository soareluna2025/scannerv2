// AlohaAdmin (26.12.2026). Patru pagini: Acasă, Date, Unelte, Analize; fiecare își cere doar datele ei, când o deschizi.
// Sincronizarea cu serverul și cu crontab-ul o verifică scripts/check-admin.mjs.
(function () {
'use strict';
var KEY = 'aloha_admin_key', key = '', timer = null, turn = 0, page = '';
try { key = localStorage.getItem(KEY) || ''; } catch (e) {}
var $ = function (id) { return document.getElementById(id); }, P = $('p');
var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
var num = function (n) { return n == null ? '—' : Number(n).toLocaleString('ro-RO'); };
var pct = function (n) { return n == null ? '—' : String(n).replace('.', ',') + '%'; };
var TZ = { timeZone: 'Europe/Berlin' };
var hour = function (t) { return new Date(t).toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit', timeZone: TZ.timeZone }); };
var dayKey = function (t) { return new Date(t).toLocaleDateString('sv', TZ); };
function when(t) {
  if (!t) return '—';
  var d = Math.round((Date.parse(dayKey(t)) - Date.parse(dayKey(Date.now()))) / 864e5);
  return (d === 0 ? 'azi' : d === -1 ? 'ieri' : d === 1 ? 'mâine' : new Date(t).toLocaleDateString('ro-RO', { day: '2-digit', month: '2-digit', timeZone: TZ.timeZone })) + ', ' + hour(t);
}
function dur(ms) { var s = Math.round((ms || 0) / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60); return h >= 24 ? Math.floor(h / 24) + ' zile' : h ? h + ' h ' + (m % 60) + ' min' : m ? m + ' min' : s + ' s'; }
function size(b) { return b > 1e9 ? (b / 1e9).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB'; }

// ── server ──
function api(path, method, body) {
  return fetch(path, { method: method || 'GET', cache: 'no-store', headers: Object.assign({ 'X-Api-Key': key }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined })
    .then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        // o singură cheie greșită oprește totul: 5 greșeli blochează adresa o oră
        if (r.status === 401) { key = ''; try { localStorage.removeItem(KEY); } catch (e) {} login(d.attempts_left != null ? 'Cheie greșită. Mai ai ' + d.attempts_left + ' încercări.' : 'Cheie greșită.'); throw new Error('401'); }
        if (!r.ok || d.ok === false || d.error && d.ok !== true) { var e = new Error(d.error || 'HTTP ' + r.status); e.data = d; throw e; }
        return d;
      });
    }, function () { throw new Error('Serverul nu răspunde'); });
}
var tt;
function toast(m, cls) { var t = $('toast'); t.textContent = m; t.className = cls || ''; t.hidden = false; clearTimeout(tt); tt = setTimeout(function () { t.hidden = true; }, 5000); }
var oops = function (e) { if (e.message !== '401') toast(e.message, 'e'); };
// Întrebare înainte de orice comandă. opts: [[text, valoare, clasă]]; întoarce valoarea sau null.
function ask(title, text, opts) {
  return new Promise(function (ok) {
    var a = $('ask'), last = document.activeElement;
    $('toast').hidden = true;
    a.innerHTML = '<div role="dialog" aria-modal="true" aria-label="' + esc(title) + '"><b>' + esc(title) + '</b><p>' + esc(text) + '</p><div class="bs">' +
      opts.map(function (o, i) { return '<button class="b f ' + (o[2] || '') + '" data-o="' + i + '">' + esc(o[0]) + '</button>'; }).join('') + '<button class="b" data-o="-1">Renunță</button></div></div>';
    a.hidden = false; a.querySelector('[data-o="-1"]').focus();
    function done(v) { a.hidden = true; document.removeEventListener('keydown', k); if (last && last.focus) last.focus(); ok(v); }
    function k(e) { if (e.key === 'Escape') done(null); }
    document.addEventListener('keydown', k);
    a.onclick = function (e) { var o = e.target.getAttribute('data-o'); if (o != null) done(opts[o] ? opts[o][1] : null); else if (e.target === a) done(null); };
  });
}

// ── bucăți de pagină ──
function row(o) {   // t titlu, s detaliu, v valoare, vc clasă valoare, d bulină, go pagină, b buton [text, acțiune, clasă, arg], sw comutator [pornit, acțiune]
  var x = (o.d ? '<i class="' + o.d + '"></i>' : '') + '<div>' + esc(o.t) + (o.s ? '<small>' + esc(o.s) + '</small>' : '') + (o.e ? '<small class="' + (o.ec || 'e') + '">' + esc(o.e) + '</small>' : '') + '</div>' +
    (o.v != null ? '<em class="' + (o.vc || '') + '">' + esc(o.v) + '</em>' : '');
  if (o.go) return '<a class="r" href="#' + o.go + '">' + x + '<u>›</u></a>';
  if (o.b) x += '<button class="b ' + (o.b[2] || '') + '" data-a="' + o.b[1] + '" data-x="' + esc(o.b[3] || '') + '" aria-label="' + esc(o.b[0] + ' ' + o.t) + '">' + esc(o.b[0]) + '</button>';
  if (o.sw) x += '<button class="sw" role="switch" aria-checked="' + !!o.sw[0] + '" data-a="' + o.sw[1] + '" data-x="' + (o.sw[0] ? '' : '1') + '" aria-label="' + esc(o.t) + '"><i></i></button>';
  return '<div class="r">' + x + '</div>';
}
var card = function (h) { return '<div class="c">' + h + '</div>'; }, sec = function (t, h) { return '<h2>' + esc(t) + '</h2>' + card(h); };
var bar = function (p) { return '<div class="bar"><s style="width:' + Math.max(0, Math.min(100, p || 0)) + '%"></s></div>'; };
var note = function (m, e) { return '<div class="no' + (e ? ' e' : '') + '">' + esc(m) + '</div>'; };
var title = function (t, s) { return '<div class="t"><h1>' + esc(t) + '</h1><small>' + esc(s || '') + '</small></div>'; };
var seg = function (list, on) { return '<div class="seg">' + list.map(function (d) { return '<button data-a="days" data-x="' + d + '" aria-pressed="' + (d === on) + '" class="' + (d === on ? 'on' : '') + '">' + d + (d === 1 ? ' zi' : d < 20 ? ' zile' : ' de zile') + '</button>'; }).join('') + '</div>'; };
var ST = { ok: 'OK', warn: 'Parțial', error: 'Eroare', late: 'Întârziat', never: 'N-a rulat', paused: 'În pauză', running: 'Rulează' }, VC = { ok: '', running: '', error: 'e' };
var days = {};

// Același număr de meciuri ca în Pre-meci; citit cel mult o dată la 10 minute.
var tc = { at: 0, n: null };
function todayCount() {
  if (Date.now() - tc.at < 6e5) return Promise.resolve(tc.n);
  return fetch('/api/today', { headers: { 'X-Api-Key': key } }).then(function (r) { return r.json(); }).then(function (d) { tc = { at: Date.now(), n: (d.response || []).filter(function (m) { return m.fixture && dayKey(m.fixture.date) === dayKey(Date.now()); }).length }; return tc.n; }).catch(function () { return tc.n; });
}
// Apelurile unui API: totalul față de limită, apoi fiecare zi (aceeași pagină la API-Football și la MoviOdds).
function calls(name, on, what, used, limit, days, today) {
  var ks = Object.keys(days).sort(), list = [], end = Date.parse(today), max = 1;
  for (var t = ks.length ? Date.parse(ks[0]) : end + 1; t <= end; t += 864e5) { var n = days[new Date(t).toISOString().slice(0, 10)] || 0; max = Math.max(max, n); list.unshift([t, n]); }
  return title(name, on ? 'pornit' : 'oprit') + card(row({ t: what, s: 'din ' + num(limit), v: num(used), vc: used >= limit ? 'e' : used > limit * .8 ? 'w' : 'n' }) + bar(used / limit * 100)) +
    '<h2>Pe zile</h2>' + card(list.length ? list.slice(0, 31).map(function (x) { return '<div class="v"><span>' + (x[0] === end ? 'azi, ' : '') + new Date(x[0]).toLocaleDateString('ro-RO', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' }) + '</span><span>' + num(x[1]) + '</span>' + bar(x[1] / max * 100) + '</div>'; }).join('') : note('Încă niciun apel.'));
}
// ── pagini: load() cere datele, view(d) le desenează, every = la câte secunde se reîmprospătează ──
var PAGES = {
  acasa: { nav: 'acasa', every: function () { return 30; },
    load: function () { return Promise.all([api('/api/admin/home'), todayCount()]); },
    view: function (a) {
      var d = a[0], s = d.scanner, b = d.bot, k = b.link || {}, p = d.problems || {}, u = d.api || {}, go = d.goal || {}, off = !d.api_on && !go.on, h = title('Acasă', 'actualizat ' + hour(d.ts));
      // Cât merge GOAL API, planul expirat nu oprește nimic: o notă liniștită. Alarmă doar când chiar nu mai vin date.
      if (go.on) {
        if (go.error) h += alarm('GOAL API nu răspunde', go.error + '. Nu mai vin scoruri live.', 1);
        else h += card(row({ t: u.expired ? 'Plan gratuit API-Football' : 'Scorurile vin de la GOAL API', s: u.expired && d.api_on ? 'scorurile vin de la GOAL API, calendarul merge' : d.api_on ? 'calendarul vine de la API-Football' : 'calendarul e oprit din Unelte', d: d.api_on ? 'paused' : 'warn', go: 'unelte' }));
      } else if (u.expired) h += alarm('Planul API a expirat', 'Nu mai vin meciuri și scoruri. Prelungește-l pe api-football.com.', 1);
      else if (u.days_left != null && u.days_left < 5) h += alarm('Planul API expiră ' + (u.days_left < 1 && dayKey(u.plan_end) === dayKey(Date.now()) ? 'azi, ' + hour(u.plan_end) : when(u.plan_end)), 'Fără el nu mai vin meciuri și scoruri.', u.days_left < 1);
      if (!u.ok && !u.expired && !go.on) h += alarm('API-Football nu răspunde', u.error || '', 1);
      if (off) h += alarm('API-Football e oprit', 'Nu mai vin meciuri, scoruri și statistici. Îl pornești din Unelte.');
      if (d.stabilize) h += card(row({ t: 'Stabilizare în curs', s: 'pasul ' + d.stabilize.step + ' din ' + d.stabilize.total, d: 'running', go: 'stabilizare' }));
      var live = s.age_s != null && s.age_s < 60, n = p.errors || 0, w = p.warns || 0;
      h += sec('Stare acum',
        row({ t: 'Server', s: 'pornit de ' + dur(d.server.uptime_s * 1000) + (d.server.commit ? ' · versiunea ' + d.server.commit : ''), v: d.server.db ? 'Merge' : 'Fără bază', vc: d.server.db ? '' : 'e', d: d.server.db ? 'ok' : 'error' }) +
        row({ t: 'Scanner live', s: off ? 'API-Football e oprit din Unelte' : live ? s.live + (s.live === 1 ? ' meci' : ' meciuri') + ' în desfășurare' : 'nu a mai citit de ' + (s.age_s == null ? 'la pornire' : dur(s.age_s * 1000)), v: off ? 'Oprit' : live ? 'Pornit' : 'Blocat', vc: off ? 'w' : live ? '' : 'e', d: off ? 'warn' : live ? 'ok' : 'error', go: 'unelte' }) +
        row({ t: 'Bot', s: !b.configured ? 'adresa sau cheia lipsesc' : [k.text, k.bots, k.limits].filter(Boolean).join(' · '), e: k.error || '', v: !b.configured ? 'Nelegat' : k.up === false ? 'Nu răspunde' : k.up == null ? '…' : k.state === 'pornit' ? 'Pornit' : k.state === 'se oprește' ? 'Se oprește' : k.state === 'în eroare' ? 'Eroare' : k.state ? 'Oprit' : 'Răspunde', vc: !b.configured || k.up === false || k.state === 'în eroare' ? 'e' : k.up && k.state === 'oprit' ? 'w' : '', d: !b.configured || k.up === false || k.state === 'în eroare' ? 'error' : k.up == null || k.state === 'oprit' ? 'warn' : 'ok' }) +
        row({ t: 'Trimitere la bot', s: !b.known ? 'nu pot citi starea' : (b.auto ? 'automat, toate meciurile live din Alese' : 'manual, trimiți tu'), e: b.failing ? b.failing + ' meciuri nu ajung: ' + b.last_error : '', v: !b.configured || !b.known ? 'Nelegat' : k.up === false ? 'Oprită' : b.failing ? 'Eroare' : k.up == null ? '…' : 'Merge', vc: !b.configured || !b.known || b.failing || k.up === false ? 'e' : '', d: !b.configured || !b.known || b.failing || k.up === false ? 'error' : k.up == null ? 'warn' : 'ok' }) +
        jobsRow(p, d.problems));
      h += sec('API-Football azi', row({ t: num(u.requests_today) + ' cereri', s: 'din ' + num(u.limit_day), v: pct(u.pct_used), vc: u.pct_used > 90 ? 'e' : '', go: 'trend' }) + bar(u.pct_used));
      return h + '<h2>Azi</h2>' + card('<div class="q"><div><b>' + num(a[1]) + '</b><small>meciuri</small></div><div><b>' + num(d.today.picks) + '</b><small>ponturi</small></div><div><b>' + num(d.today.bot) + '</b><small>alese</small></div></div>');
    } },
  erori: { nav: 'unelte', up: 'joburi', days: [1, 7, 30],
    load: function (d) { return api('/api/admin/errors?days=' + d); },
    view: function (d, n) {
      return title('Probleme', 'doar joburile care n-au mers') + seg([1, 7, 30], n) + (d.errors.length ? card(d.errors.map(function (e) {
        return row({ t: e.name, s: when(e.last) + (e.n > 1 ? ' · de ' + e.n + ' ori' : ''), e: e.status === 'paused' ? 'în pauză, cât merge GOAL API' : e.msg, ec: e.status === 'error' ? 'e' : 'w', d: e.status });
      }).join('')) + card('<div class="bs"><button class="b y" data-a="clr" data-x="7">Șterge peste 7 zile</button><button class="b d" data-a="clr" data-x="all">Șterge toate</button></div>') : card(note('Nicio problemă în acest interval.')));
    } },
  date: { nav: 'date', every: function (d) { return d[0].running || d[1].running ? 5 : 0; },
    load: function () { return Promise.all([api('/api/backfill/status'), api('/api/admin/backfill-players?action=status')]); },
    view: function (a) {
      var b = a[0], p = a[1], tg = b.target;
      return title('Date') + sec('Tabele', row({ t: 'Prospețime', s: 'ultima scriere în fiecare tabel', go: 'tabele' }) + row({ t: 'Mărime', s: 'câte rânduri și cât loc ocupă', go: 'marime' })) +
        sec('Backfill meciuri', b.running ?
          row({ t: b.stopping ? 'Se oprește…' : tg ? 'Rulează doar ' + [tg.leagueId ? 'liga ' + tg.leagueId : '', tg.season ? 'sezonul ' + tg.season : ''].filter(Boolean).join(', ') : 'Rulează', d: 'running', s: ((b.currentLeague && (b.currentLeague.name || 'liga ' + b.currentLeague.id)) || '') + ' ' + b.currentSeason + ' · meciul ' + b.currentFixtureIndex + ' din ' + b.totalFixtures + (b.speedPerMin ? ' · ' + b.speedPerMin + '/min' : ''), e: b.gate && b.gate.block && 'Așteaptă: ' + b.gate.block, ec: 'w', b: ['Oprește', 'bfstop', 'y'] }) + (tg ? '' : bar(b.progressPct)) :
          row({ t: 'Toate ligile', s: b.completedLeagues ? pct(b.progressPct) + ' parcurs, continuă de unde a rămas' : 'de la început', e: b.halted && 'S-a oprit singur: ' + b.halted, b: ['Pornește', 'bf'] }) +
          '<div class="in"><input id="bl" inputmode="numeric" placeholder="ID ligă" aria-label="ID ligă"><input id="bs" inputmode="numeric" placeholder="Sezon" aria-label="Sezon"></div><div class="bs"><button class="b" data-a="bf1">Doar liga sau sezonul scris</button></div>') +
        sec('Backfill jucători', p.running ? row({ t: 'Rulează', d: 'running', s: p.teamsTotal ? num(p.teamsDone) + ' din ' + num(p.teamsTotal) + ' echipe · ' + num(p.inserted) + ' jucători' : 'Caută echipele…', e: p.gate && p.gate.block && 'Așteaptă: ' + p.gate.block, ec: 'w', b: ['Oprește', 'bpstop', 'y'] }) + bar(p.teamsTotal ? p.teamsDone / p.teamsTotal * 100 : 0) :
          row({ t: 'Echipele fără jucători', s: !p.finishedAt || p.error ? 'doar cele care mai lipsesc' : p.teamsTotal ? 'ultima rulare: ' + num(p.teamsDone) + ' din ' + num(p.teamsTotal) + ' echipe · ' + num(p.inserted) + ' jucători' + (p.noData ? ' · ' + num(p.noData) + ' fără date la API' : '') : 'nimic de făcut: ' + num(p.marked) + ' echipe nu au jucători la API', e: p.error, b: ['Pornește', 'bp'] })) +
        sec('O singură echipă', row({ t: 'Caută și extrage', s: 'jucători, meciuri, clasamente', go: 'echipa' }));
    } },
  tabele: { nav: 'date', up: 'date', slow: 'Verific tabelele, durează câteva secunde…',
    load: function () { return api('/api/admin/table-freshness'); },
    view: function (d) {
      var o = { ERR: 0, STALE: 1, EMPTY: 2, OK: 3, PAUSED: 4 }, st = { OK: 'ok', PAUSED: 'paused', STALE: 'warn', EMPTY: 'warn', ERR: 'error' };
      return title('Prospețime', d.summary.ok + ' din ' + d.summary.total + ' la zi' + (d.summary.paused ? ', ' + d.summary.paused + ' în pauză' : '')) + card(d.tables.slice().sort(function (a, b) { return o[a.status] - o[b.status]; }).map(function (t) {
        var h = t.age_hours, l = t.max_hours;
        return row({ t: t.table, d: st[t.status], s: (t.note || '') + (h == null ? '' : ' · acum ' + dur(h * 36e5)) + (t.rows_24h != null ? ' · ' + num(t.rows_24h) + ' în 24 h' : ''), e: t.status === 'STALE' ? 'trebuia scris în ' + (l < 48 ? l + ' ore' : l / 24 + ' zile') : t.detail, ec: 'w', v: { OK: 'La zi', STALE: 'Vechi', PAUSED: 'În pauză', EMPTY: 'Gol', ERR: 'Eroare' }[t.status], vc: { STALE: 'w', EMPTY: 'w', ERR: 'e' }[t.status] });
      }).join(''));
    } },
  marime: { nav: 'date', up: 'date', load: function () { return api('/api/admin/db-stats'); },
    view: function (d) { return title('Mărime', size(d.size_bytes) + ' în total') + card(d.tables.slice(0, 40).map(function (t) { return '<div class="v"><span>' + esc(t.name) + '</span><span>' + size(t.bytes) + '</span><small>' + num(t.rows) + ' rânduri</small>' + bar(t.bytes / d.tables[0].bytes * 100) + '</div>'; }).join('')) + note('Rândurile sunt estimarea bazei de date, actualizată la optimizare.'); } },
  echipa: { nav: 'date', up: 'date', keep: true, every: function (d) { return d.status && d.status.running ? 3 : 0; },
    load: function () { return api('/api/admin/extract-team?status=1'); },
    view: function (d) {
      var s = d.status, sum = s ? num((s.players_S || 0) + (s.players_S1 || 0)) + ' jucători · ' + num((s.fixtures_S || 0) + (s.fixtures_S1 || 0)) + ' meciuri · ' + num(s.standings) + ' clasamente' : '';
      return title('O singură echipă') + (s && s.running ? card(row({ t: s.team_name || 'Echipa ' + s.team_id, d: 'running', s: sum })) :
        card('<div class="in"><input id="tq" placeholder="Numele sau ID-ul echipei" aria-label="Numele sau ID-ul echipei" enterkeyhint="search"><button class="b" data-a="find">Caută</button></div><div id="tr" style="padding-bottom:12px"></div>') +
        (s && (s.done || s.error) ? sec('Ultima extragere', row({ t: s.team_name || 'Echipa ' + (s.team_id || ''), s: sum, e: s.error, d: s.error ? 'error' : 'ok' })) : ''));
    } },
  unelte: { nav: 'unelte', load: function () { return Promise.all([api('/api/admin/cron-health'), api('/api/admin/home'), api('/api/admin/stabilize-status')]); },
    every: function (a) { return a[2].running || a[0].jobs.some(function (j) { return j.state === 'running'; }) ? 5 : 0; },
    view: function (a) {
      var j = a[0].jobs, cnt = function (re) { return j.filter(function (x) { return re.test(x.state); }).length; }, on = a[1].api_on, u = a[1].api || {}, go = a[1].goal || {}, mo = a[1].moviodds, st = a[2], op = j.filter(function (x) { return x.id === 'optimize-db'; })[0] || {};
      return title('Unelte', 'orice pornire cere confirmare') + sec('Programate', jobsRow({ total: j.length, errors: cnt(/error/), warns: cnt(/late|never|warn/), paused: cnt(/paused/) }, true)) +
        sec('Întreținere', row({ t: 'Optimizare', s: op.state === 'running' ? 'rulează acum' : 'câteva minute · ultima ' + when(op.last), b: op.state === 'running' || st.running ? null : ['Rulează', 'run', '', 'optimize-db'], d: op.state === 'running' ? 'running' : null }) +
          (st.running ? row({ t: 'Stabilizare în curs', s: 'pasul ' + st.currentStep + ' din ' + st.total, d: 'running', go: 'stabilizare' }) : row({ t: 'Stabilizare rapidă', s: '8 pași, 30 de minute', b: ['Rulează', 'stab', '', 'rapid'] }) + row({ t: 'Stabilizare completă', s: '17 pași, 40–50 de minute', b: ['Rulează', 'stab', 'y', 'complet'] }) + (st.startedAt ? row({ t: 'Ultima stabilizare', s: when(st.startedAt) + (st.interrupted ? ' · întreruptă la pasul ' + st.currentStep : ''), go: 'stabilizare' }) : '')) +
          row({ t: 'Curățare jurnale', s: 'vezi întâi ce se șterge', go: 'curatare' })) +
        sec('Control', row({ t: 'API-Football', s: go.on ? 'doar calendarul, cât merge GOAL API' : on ? 'pornit: meciuri, scoruri live, statistici' : 'oprit, niciun apel', sw: [on, 'apisw'] }) +
          row({ t: 'GOAL API', s: !go.key ? 'cheia nu e pusă pe server' : go.on ? (go.error ? go.error : go.linked + ' live · ' + go.on_channel + ' pe canal' + (go.channel_error ? ' (' + go.channel_error + ')' : '') + (go.missing && go.missing.length ? ' · negăsite: ' + go.missing.length : '')) : 'oprit · provizoriu, doar meciurile Polymarket', sw: go.key ? [go.on, 'goal'] : null }) +
          (go.on && go.poly ? row({ t: 'Scor Polymarket', s: go.poly.channel ? 'canal deschis · ' + go.poly.scores + (go.poly.scores === 1 ? ' meci' : ' meciuri') + ' cu scor' : 'fără meciuri în joc sau canal închis' }) : '') +
          (go.on && go.left != null ? row({ t: 'Cereri GOAL API rămase azi', v: num(go.left) + ' din ' + num(go.limit) }) : '') + (go.on && go.missing && go.missing.length ? row({ t: 'Negăsite la GOAL API', s: go.missing.join(', ') }) : '') +
          row({ t: 'Apeluri API-Football', s: 'azi ' + num(u.requests_today) + ' din ' + num(u.limit_day), go: 'trend' }) +
          (!mo ? row({ t: 'MoviOdds', s: 'nu pot citi starea' }) : !mo.key ? row({ t: 'MoviOdds', s: 'cheia nu e pusă pe server' }) : row({ t: 'MoviOdds', s: mo.on ? 'pornit, când ' + (go.on ? 'GOAL API' : 'API-Football') + ' nu are statistici' : 'oprit, niciun apel', sw: [mo.on, 'movi'] }) + row({ t: 'Apeluri MoviOdds', s: 'azi ' + num(mo.today) + ' · luna asta ' + num(mo.used) + ' din ' + num(mo.limit), go: 'moviodds' })) +
          row({ t: 'Test complet', s: 'verifică tot sistemul', go: 'test' }) + row({ t: 'Iconița pe ecran', s: 'pune AlohaAdmin pe telefon, copiază cheia', go: 'ecran' }) + row({ t: 'Cheile serverului', s: 'care sunt puse', go: 'chei' }) + row({ t: 'Deconectare', b: ['Ieși', 'out', 'y'] }));
    } },
  moviodds: { nav: 'unelte', up: 'unelte', every: function () { return 60; },
    load: function () { return api('/api/admin/home'); },
    view: function (d) {
      var m = d.moviodds; if (!m) return title('Apeluri MoviOdds') + card(note('Nu pot citi numărătoarea.', 1));
      return calls('Apeluri MoviOdds', m.on, 'Luna asta', m.used, m.limit, m.days, dayKey(d.ts));
    } },
  trend: { nav: 'unelte', up: 'unelte', every: function () { return 60; },
    load: function () { return api('/api/admin/api-trend'); },
    view: function (d) {
      var days = {}; d.data.forEach(function (r) { days[r.day] = r.used; }); if (d.used != null) days[d.today] = Math.max(d.used, days[d.today] || 0);
      return calls('Apeluri API-Football', d.on, 'Azi', d.used, d.limit, days, d.today) + note('Măsurat de pe 26.12.2026. Ziua API începe la 01:00, ora Germaniei (02:00 vara).');
    } },
  joburi: { nav: 'unelte', up: 'unelte', load: function () { return api('/api/admin/cron-health'); }, every: function (d) { return d.jobs.some(function (j) { return j.state === 'running'; }) ? 4 : 0; },
    view: function (d) {
      var o = { running: 0, error: 1, late: 2, never: 2, warn: 3, ok: 4, paused: 5 }, g = [['Rulează acum', 0], ['De verificat', 1, 2, 3], ['În regulă', 4], ['În pauză', 5]];
      return title('Joburi', d.jobs.length + ' programate') + g.map(function (x) {
        var l = d.jobs.filter(function (j) { return x.indexOf(o[j.state]) > 0; }).sort(function (a, b) { return o[a.state] - o[b.state]; });
        return l.length ? sec(x[0], l.map(function (j) { return row({ t: j.name, d: j.state, s: (/^(ok|running|paused)$/.test(j.state) ? '' : ST[j.state] + ' · ') + j.when + (j.last ? ' · ultima ' + when(j.last) : ''), e: j.state === 'paused' ? '' : j.error, ec: j.state === 'warn' ? 'w' : 'e', b: j.can_run && !/^(running|paused)$/.test(j.state) ? ['▶', 'run', '', j.id] : null }); }).join('') + (x[1] === 5 ? note('Au nevoie de API-Football. Pornesc singure, după program, când oprești GOAL API.') : '')) : '';
      }).join('') + card(row({ t: 'Istoric probleme', s: 'pe zile', go: 'erori' })) + note('Joburile fără buton pornesc doar singure, după program.');
    } },
  stabilizare: { nav: 'unelte', up: 'unelte', load: function () { return api('/api/admin/stabilize-status'); }, every: function (d) { return d.running ? 3 : 0; },
    view: function (d) {
      if (!d.startedAt) return title('Stabilizare') + card(note('Nu a rulat încă.'));
      return title('Stabilizare', (d.mode === 'rapid' ? 'rapidă' : 'completă') + ' · ' + when(d.startedAt)) + card(row({ t: d.running ? d.currentLabel || d.currentName || 'pornește' : d.interrupted ? 'Întreruptă de repornirea serverului' : d.stop ? 'Oprită' : 'Terminată', d: d.running ? 'running' : d.interrupted ? 'error' : 'ok', s: 'pasul ' + d.currentStep + ' din ' + d.total + (d.interrupted ? '' : ' · ' + dur(d.totalMs)) + (d.resumed ? ' · a continuat singură după repornire' : ''), b: d.running && !d.stop ? ['Oprește', 'stabstop', 'y'] : null }) + bar(d.steps.length / d.total * 100)) +
        (d.steps.length ? sec('Pași', d.steps.map(function (s) { return row({ t: s.label || s.name, d: s.status || (s.ok ? 'ok' : 'error'), s: dur(s.durMs), e: s.error, ec: s.status === 'warn' ? 'w' : 'e' }); }).join('')) : '') + (d.stop && d.running ? note('Se oprește după pasul curent.') : '');
    } },
  curatare: { nav: 'unelte', up: 'unelte', load: function () { return api('/api/admin/db-cleanup-preview'); },
    view: function (d) { return title('Curățare jurnale', 'mai vechi de 90 de zile') + card(d.tables.map(function (t) { return row({ t: t.label, s: t.error ? '' : num(t.old90) + ' de șters din ' + num(t.total), e: t.error, b: t.old90 ? ['Șterge', 'clean', 'd', t.table] : null }); }).join('')) + note('Predicțiile și datele live nu se pot șterge de aici: din ele învață modelul.'); } },
  test: { nav: 'unelte', up: 'unelte', slow: 'Verific tot sistemul, durează până la un minut…', load: function () { return api('/api/health-check'); },
    view: function (d) { var s = d.summary; return title('Test complet', s.error ? s.error + ' cu probleme' : s.warn ? s.warn + ' de urmărit' : 'totul merge') + card(d.tests.map(function (t) { return row({ t: t.name, d: t.status, s: t.message, v: { ok: 'OK', warn: 'Atenție', error: 'Problemă' }[t.status], vc: { warn: 'w', error: 'e' }[t.status] }); }).join('')) + card('<div class="bs"><button class="b" data-a="again">Verifică din nou</button></div>'); } },
  // iPhone-ul nu lasă o pagină să pună singură iconița: se face din Safari, Distribuie. Aplicația de pe ecran are memoria ei,
  // separată de Safari, deci cere cheia o dată; de aceea cheia se copiază de aici, înainte de a șterge iconița veche.
  ecran: { nav: 'unelte', up: 'unelte', open: true, load: function () { return Promise.resolve(); },
    view: function () {
      var app = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches, n = 0, st = function (t, s, b) { return row({ t: ++n + '. ' + t, s: s, b: b }); };
      return title('Iconița pe ecran') + card((app ? st('Copiază adresa', 'apoi lipește-o în Safari', ['Copiază', 'copy', '', 'url']) : '') +
        st('În Safari, apasă Distribuie', 'pătratul cu săgeată în sus') + st('Alege „Adaugă la ecranul principal”', 'în engleză: Add to Home Screen') +
        (key ? st('Întoarce-te aici și copiază cheia', 'n-o trimite nimănui', ['Copiază cheia', 'copy', 'y', 'key']) : '') +
        st('Deschide iconița nouă și lipește cheia', 'o ține minte, nu o mai cere') + st('Abia acum șterge iconița veche', 'când cea nouă merge')) +
        note(key ? 'Aplicația de pe ecran nu vede cheia salvată în altă parte, de aceea o cere o dată.' : 'Nu mai ai cheia? E pe server, în fișierul .env, la ADMIN_API_KEY.');
    } },
  chei: { nav: 'unelte', up: 'unelte', load: function () { return api('/api/admin/status'); },
    view: function (d) { return title('Cheile serverului', 'valorile nu se afișează') + card(d.env_keys.map(function (k) { return row({ t: k.key, v: k.set ? 'Pusă' : 'Lipsă', vc: k.set ? '' : 'e', d: k.set ? 'ok' : 'error' }); }).join('')) + sec('Server', row({ t: 'Node', v: d.node, vc: 'n' }) + row({ t: 'Memorie folosită', v: d.memory_mb + ' MB', vc: 'n' })); } },
  analize: { nav: 'analize', load: function () { return Promise.resolve(); },
    view: function () { return title('Analize') + sec('Predicții', row({ t: 'Rata de reușită', s: 'Over 1.5, pe procent, încredere și ligă', go: 'reusita' }) + row({ t: 'Calibrare', s: 'când s-au refăcut tabelele și cât de exacte sunt', go: 'calibrare' }) + row({ t: 'Noi și API-Football', s: 'fiecare față de reperul lui', go: 'vs' }) + row({ t: 'Ligi', s: 'cât am prezis și cât a ieșit', go: 'ligi' })); } },
  reusita: { nav: 'analize', up: 'analize', days: [7, 30, 90], def: 30, load: function (n) { return api('/api/admin/win-rate-patterns?minSamples=5&days=' + n); },
    view: function (d, n) {
      var o = d.overall, V = function (l, f) { return l && l.length ? l.map(function (b) { return '<div class="v"><span>' + esc(f(b)) + '</span><span>' + pct(b.winRate) + '</span><small>' + b.wins + ' din ' + b.n + (b.n < 30 ? ' · puține meciuri' : '') + '</small>' + bar(b.winRate) + '</div>'; }).join('') : note('Nu sunt destule meciuri.'); };
      return title('Rata de reușită', 'a ieșit Over 1.5?') + seg([7, 30, 90], n) + card('<div class="q"><div><b>' + pct(o.winRate) + '</b><small>reușită</small></div><div><b>' + num(o.resolved) + '</b><small>terminate</small></div><div><b>' + num(o.pending) + '</b><small>în așteptare</small></div></div>') +
        sec('Procentul prezis și cât a ieșit', V(d.byNgpBucket, function (b) { return 'prezis ' + b.range + '%'; })) + sec('După scorul de încredere', V(d.byScoreState, function (b) { return b.state.replace('confidence', 'încredere'); })) + sec('Ligi', V(d.byLeague, function (b) { return b.league; }));
    } },
  calibrare: { nav: 'analize', up: 'analize', load: function () { return api('/api/admin/calibration'); },
    view: function (d) {
      return title('Calibrare') + sec('Pre-meci', d.pre.length ? d.pre.map(function (r) { return row({ t: r.module, s: num(r.sample_size) + ' meciuri · ' + when(r.updated), v: r.brier == null ? '—' : r.brier.toFixed(3).replace('.', ','), vc: 'n' }); }).join('') : note('Tabela e goală.')) +
        sec('Live', d.live.length ? d.live.map(function (r) { return row({ t: r.market, s: num(r.samples) + ' meciuri · ' + when(r.updated) }); }).join('') : note('Tabela e goală.')) + note('Numărul din dreapta e eroarea (Brier): mai mic e mai bine. Compară doar aceeași piață în timp, nu piețele între ele. Se reface duminica.');
    } },
  vs: { nav: 'analize', up: 'analize', days: [30, 90, 180], def: 90, load: function (n) { return api('/api/admin/vs-api?days=' + n); },
    view: function (d, n) {
      var B = function (t, x, how) { var g = x.accuracy == null || x.base == null ? null : +(x.accuracy - x.base).toFixed(1); return sec(t, row({ t: 'Nimerite', s: num(x.wins) + ' din ' + num(x.total), v: pct(x.accuracy), vc: 'n' }) + row({ t: 'Reper', s: how, v: pct(x.base), vc: 'n' }) + row({ t: 'Peste reper', s: 'cât aduce predicția în plus', v: g == null ? '—' : (g > 0 ? '+' : '') + String(g).replace('.', ',') + ' p', vc: g > 0 ? '' : 'w' })); };
      return title('Noi și API-Football') + seg([30, 90, 180], n) + B('Noi, Over 1.5', d.our, 'dacă ai spune mereu Over 1.5') + B('API-Football, 1X2', d.api, 'dacă ai alege mereu gazdele') + note('Sunt piețe diferite, deci procentele nu se compară între ele: Over 1.5 iese oricum mai des decât un rezultat 1X2. Contează cât trece fiecare peste reperul lui.') +
        (d.self_corrections.length ? sec('Corecții automate pe ligi', d.self_corrections.map(function (r) { return row({ t: 'Liga ' + r.league_id, s: num(r.samples) + ' meciuri', v: (r.pct_change > 0 ? '+' : '') + r.pct_change + '%', vc: 'n' }); }).join('')) : '');
    } },
  ligi: { nav: 'analize', up: 'analize', load: function () { return api('/api/admin/leagues-insights'); },
    view: function (d) { return title('Ligi', 'Over 1.5, 180 de zile') + (d.leagues.length ? card(d.leagues.map(function (l) { var g = +(l.winRate - l.avgPredicted).toFixed(1); return '<div class="v"><span>' + esc(l.league) + '</span><span>' + pct(l.winRate) + '</span><small>' + esc(l.country) + ' · ' + l.total + ' meciuri' + (l.total < 100 ? ' · puține' : '') + '</small><small>prezis ' + pct(l.avgPredicted) + ' (' + (g > 0 ? '+' : '') + String(g).replace('.', ',') + ')</small></div>'; }).join('')) : card(note('Nu sunt destule meciuri.'))) + note('Doar meciurile la care am prezis cel puțin 70%. Sub 100 de meciuri, diferența e mai mult noroc.'); } }
};
// Rândul „Joburi”, același pe Acasă și în Unelte.
function jobsRow(p, known) {
  var n = p.errors, w = p.warns, z = p.paused, rest = p.total - n - w - z;
  if (!known) return row({ t: 'Joburi', s: 'nu pot citi starea', v: '—', vc: 'n', go: 'joburi' });
  return row({ t: 'Joburi', s: rest + ' merg' + (w ? ' · ' + w + ' de verificat' : '') + (z ? ' · ' + z + ' în pauză' : ''), v: n ? n + (n === 1 ? ' cu eroare' : ' cu erori') : w ? 'De verificat' : 'Merg', vc: n ? 'e' : w ? 'w' : '', d: n ? 'error' : w ? 'warn' : 'ok', go: 'joburi' });
}
function alarm(t, s, er) { return '<div class="c al' + (er ? ' er' : '') + '"><svg viewBox="0 0 24 24"><path d="M12 4 21 20H3z"/><path d="M12 10v4M12 17v.5"/></svg><div><b>' + esc(t) + '</b><small>' + esc(s) + '</small></div></div>'; }

// ── navigare ──
var NAV = [['acasa', 'Acasă', '<path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"/>'], ['date', 'Date', '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>'],
  ['unelte', 'Unelte', '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'], ['analize', 'Analize', '<path d="M4 20h16M4 15l5-5 4 3 7-8M15 5h5v5"/>']];
function show(id, soft) {
  var pg = PAGES[id] || PAGES.acasa;
  if (!key && !pg.open) return login();
  var my = ++turn, n = days[id] || pg.def || (pg.days && pg.days[0]);
  if (!PAGES[id]) id = 'acasa';
  document.body.className = '';
  clearTimeout(timer); page = id; $('n').hidden = !key; $('back').hidden = !pg.up;
  $('n').innerHTML = NAV.map(function (x) { return '<a href="#' + x[0] + '" aria-label="' + x[1] + '"' + (x[0] === pg.nav ? ' class="on" aria-current="page"' : '') + '><svg viewBox="0 0 24 24">' + x[2] + '</svg><span>' + x[1] + '</span></a>'; }).join('');
  if (!soft) { P.innerHTML = note(pg.slow || 'Se încarcă…'); P.scrollTop = 0; }
  return pg.load(n).then(function (d) {
    if (my !== turn) return;
    var a = document.activeElement, typing = soft && a && a.tagName === 'INPUT' && P.contains(a);
    if (!typing) P.innerHTML = pg.view(d, n);
    var s = pg.every ? pg.every(d) : 0;
    if (s) timer = setTimeout(function () { again(); }, s * 1000);
  }).catch(function (e) {
    if (my !== turn || e.message === '401') return;
    if (soft) toast(e.message, 'e'); else P.innerHTML = card(note(e.message, 1) + '<div class="bs"><button class="b" data-a="again">Încearcă din nou</button></div>');
    if (pg.every) timer = setTimeout(again, 15000);   // serverul repornește (deploy)? revine singur
  });
}
function again() { if (document.hidden) return; return show(page, true); }
document.addEventListener('visibilitychange', function () { if (!document.hidden && key && PAGES[page] && PAGES[page].every) again(); });
addEventListener('hashchange', function () { show(location.hash.slice(1) || 'acasa'); });
$('back').onclick = function () { location.hash = (PAGES[page] && PAGES[page].up) || 'acasa'; };

function login(msg) {
  turn++; clearTimeout(timer); $('n').hidden = true; $('back').hidden = true; $('ask').hidden = true;
  document.body.className = 'start';   // pagina de pornire: imaginea lui Vlad în loc de antet
  P.innerHTML = '<img class="st" src="/img/start-admin.jpg" alt="AlohaAdmin Project" width="1077" height="680"><form class="lo" id="lf"><div class="in"><input id="k" type="password" autocomplete="current-password" placeholder="Cheia de administrator" aria-label="Cheia de administrator"></div><div class="bs"><button class="b f">Conectare</button></div>' + (msg ? note(msg, 1) : '') + '</form>';
  $('lf').onsubmit = function (e) {
    e.preventDefault(); var v = $('k').value.trim(); if (!v) return;
    key = v;
    api('/api/admin/status').then(function () { try { localStorage.setItem(KEY, v); } catch (x) {} show(location.hash.slice(1) || 'acasa'); }).catch(function (x) { if (x.message !== '401') { key = ''; login(x.message); } });
  };
}

// ── comenzi: întrebare → server → mesajul adevărat al serverului ──
function cmd(q, call, okMsg) {
  return ask(q[0], q[1], [[q[2], true, q[3]]]).then(function (y) { return y ? call().then(function (d) { toast(typeof okMsg === 'function' ? okMsg(d) : okMsg); again(); }).catch(oops) : null; });
}
var post = function (u, b) { return function () { return api(u, 'POST', b); }; };
// Pe http, Safari nu dă voie la navigator.clipboard: rămâne copierea clasică, dintr-un câmp ascuns.
function copy(text) {
  var t = document.createElement('textarea'), ok = false; t.value = text; t.readOnly = true; t.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px';
  document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
  try { ok = document.execCommand('copy'); } catch (e) {} t.remove(); return ok;
}
var ACT = {
  copy: function (x) { toast(copy(x === 'key' ? key : location.origin + '/admin') ? (x === 'key' ? 'Cheia e copiată. Lipește-o în iconița nouă.' : 'Adresa e copiată. Lipește-o în Safari.') : 'Nu am putut copia', ''); },
  again: function () { show(page); }, days: function (x) { days[page] = Number(x); show(page); },
  clr: function (x) { cmd(['Ștergi problemele?', x === 'all' ? 'Toate dispar din listă. Ultima rulare a fiecărui job rămâne.' : 'Doar cele mai vechi de 7 zile.', 'Șterge', 'd'], function () { return api('/api/admin/clear-errors?' + (x === 'all' ? 'all=1' : 'days=' + x), 'DELETE'); }, function (d) { return d.deleted + ' rânduri șterse'; }); },
  run: function (x, b) {
    ask('Pornești acum?', b.getAttribute('aria-label').replace(/^\S+ /, '') + ' rulează și singur, după program.', [['Pornește', true]]).then(function (y) {
      if (!y) return; b.disabled = true;
      api('/api/admin/trigger-cron', 'POST', { job: x }).then(function (d) { toast(d.status === 'running' ? d.name + ': a pornit, încă lucrează' : d.status === 'warn' ? d.name + ': gata, dar parțial — ' + d.error : d.name + ': gata', d.status === 'warn' ? 'w' : ''); }).catch(oops).then(again);
    });
  },
  bf: function () { cmd(['Pornești colectarea?', 'Toate ligile, de unde a rămas. Poate dura multe ore și consumă cereri API.', 'Pornește'], post('/api/backfill/start'), 'A pornit'); },
  bf1: function () {
    var l = $('bl').value.trim(), s = $('bs').value.trim();
    if (!l && !s) return toast('Scrie ID-ul ligii, sezonul sau amândouă', 'w');
    if (!/^\d*$/.test(l + s)) return toast('Doar cifre, te rog', 'w');
    cmd(['Pornești colectarea?', 'Doar ' + [l ? 'liga ' + l : '', s ? 'sezonul ' + s : ''].filter(Boolean).join(', ') + '. Colectarea generală își păstrează locul.', 'Pornește'], post('/api/backfill/start?league_id=' + l + '&season=' + s), 'A pornit');
  },
  bfstop: function () { api('/api/backfill/stop', 'POST').then(function () { toast('Se oprește după meciurile în lucru'); again(); }).catch(oops); },
  bp: function () { cmd(['Pornești colectarea jucătorilor?', 'Doar echipele cărora le lipsesc. Consumă cereri API.', 'Pornește'], post('/api/admin/backfill-players'), 'A pornit'); },
  bpstop: function () { api('/api/admin/backfill-players?action=stop', 'POST').then(function () { toast('Se oprește după echipa în lucru'); again(); }).catch(oops); },
  find: function () {
    var q = $('tq').value.trim(), box = $('tr'); if (q.length < 2) return toast('Scrie cel puțin 2 caractere', 'w');
    if (/^\d+$/.test(q)) return void (box.innerHTML = row({ t: 'Echipa cu ID ' + q, b: ['Extrage', 'team', '', q] }));
    box.innerHTML = note('Caut…');
    api('/api/admin/team-search?q=' + encodeURIComponent(q)).then(function (d) { box.innerHTML = d.results.length ? d.results.map(function (t) { return row({ t: t.name, s: (t.country || '') + ' · ID ' + t.id, b: ['Extrage', 'team', '', t.id] }); }).join('') : note('Nicio echipă găsită. API-ul caută numele în engleză, fără diacritice.'); }).catch(function (e) { box.innerHTML = note(e.message, 1); });
  },
  team: function (id, b) {
    var name = b.getAttribute('aria-label').replace(/^\S+ /, '');
    api('/api/admin/team-season?team_id=' + id).then(function (d) {
      if (!d.season) throw new Error('API-ul nu are niciun sezon pentru această echipă');
      return cmd(['Extragi ' + name + '?', 'Sezoanele ' + d.season + ' și ' + (d.season - 1) + ': jucători, meciuri, clasamente.', 'Extrage'], post('/api/admin/extract-team?team_id=' + id + '&season=' + d.season), function (r) { return r.already_running ? 'Altă extragere e deja în lucru' : 'A pornit'; });
    }).catch(oops);
  },
  stab: function (x) { cmd(['Pornești stabilizarea ' + (x === 'rapid' ? 'rapidă' : 'completă') + '?', x === 'rapid' ? '8 pași, cam 30 de minute. Poți închide pagina, continuă singură.' : '17 pași cu antrenarea modelelor, 40–50 de minute. Serverul va merge mai greu.', 'Pornește', x === 'rapid' ? '' : 'y'], post('/api/admin/stabilize?mode=' + x), function () { location.hash = 'stabilizare'; return 'Stabilizarea a pornit'; }); },
  stabstop: function () { cmd(['Oprești stabilizarea?', 'Termină pasul curent, apoi se oprește.', 'Oprește', 'y'], post('/api/admin/stabilize-stop'), 'Se oprește după pasul curent'); },
  clean: function (x, b) { cmd([b.getAttribute('aria-label') + '?', 'Rândurile mai vechi de 90 de zile se șterg definitiv.', 'Șterge', 'd'], post('/api/admin/db-cleanup', { table: x, days: 90 }), function (d) { return num(d.deleted) + ' rânduri șterse'; }); },
  apisw: function (x, b) {
    (x ? Promise.resolve(true) : ask('Oprești API-Football?', 'Nu mai vin meciuri, scoruri live și statistici, iar joburile programate vor da eroare. Botul nu mai primește scoruri: dacă are un pariu deschis, așteaptă să se închidă. Rămâne oprit până îl pornești tu.', [['Oprește', true, 'd']])).then(function (y) {
      if (!y) return; b.disabled = true; b.setAttribute('aria-checked', String(!!x));
      api('/api/admin/api-football', 'POST', { on: !!x }).then(function (d) { toast(d.on ? 'API-Football e pornit' : 'API-Football e oprit, nu mai pleacă niciun apel'); }).catch(oops).then(again);
    });
  },
  goal: function (x, b) {
    ask(x ? 'Pornești GOAL API?' : 'Oprești GOAL API?', x ? 'Scorurile live vin de la GOAL API, doar la meciurile de pe Polymarket. API-Football aduce doar calendarul, iar Pre-meciul se calculează din baza noastră.' : 'Aplicația revine la API-Football, ca înainte.', [[x ? 'Pornește' : 'Oprește', true, 'y']]).then(function (y) {
      if (!y) return; b.disabled = true; b.setAttribute('aria-checked', String(!!x));
      api('/api/admin/goal', 'POST', { on: !!x }).then(function (d) { toast(d.on ? 'GOAL API e pornit' : 'GOAL API e oprit, revine API-Football'); }).catch(oops).then(again);
    });
  },
  movi: function (x, b) {
    b.disabled = true; b.setAttribute('aria-checked', String(!!x));
    api('/api/admin/moviodds', 'POST', { on: !!x }).then(function (d) { toast(d.on ? 'MoviOdds e pornit' : 'MoviOdds e oprit, nu mai pleacă niciun apel'); }).catch(oops).then(again);
  },
  out: function () { ask('Te deconectezi?', 'Cheia se șterge din acest telefon. Va trebui s-o scrii din nou, și pentru trimiterea la bot din Ponturi.', [['Ieși', true, 'y']]).then(function (y) { if (y) { key = ''; try { localStorage.removeItem(KEY); localStorage.removeItem('aloha_cal_key'); } catch (e) {} fetch('/api/login', { method: 'DELETE' }).catch(function () {}); login(); } }); }
};
P.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-a]'); if (b && ACT[b.getAttribute('data-a')]) ACT[b.getAttribute('data-a')](b.getAttribute('data-x'), b); });
P.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.id === 'tq') ACT.find(); });
if (key) show(location.hash.slice(1) || 'acasa'); else login();
})();
