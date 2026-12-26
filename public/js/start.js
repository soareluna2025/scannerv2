// AlohaScan — pagina de pornire (26.12.2026): aceeași cheie ca la AlohaAdmin, scrisă o singură dată.
// Conectat → intră direct în aplicație. Cheia o verifică serverul (api/utils/scan-auth.js); datele din /api rămân deschise, ca înainte.
(function () {
  'use strict';
  var KEYS = ['aloha_admin_key', 'aloha_cal_key'], f = document.getElementById('st-f'), k = document.getElementById('st-k'), m = document.getElementById('st-m');
  function saved() { try { return localStorage.getItem(KEYS[0]) || localStorage.getItem(KEYS[1]) || ''; } catch (e) { return ''; } }
  function form(msg) { f.hidden = false; m.textContent = msg || ''; }
  function login(key) {
    return fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: key }) })
      .then(function (r) { return r.json().then(function (d) { d.status = r.status; return d; }); });
  }
  fetch('/api/login', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) {
    if (d.ok) return splashTap();
    var key = saved();
    if (!key) return form();
    // cheia salvată deja (pentru trimiterea la bot sau din AlohaAdmin): nu o mai cerem
    return login(key).then(function (x) {
      if (x.ok) return splashTap();
      if (x.status === 401) try { KEYS.forEach(function (n) { localStorage.removeItem(n); }); } catch (e) {}
      form(x.status === 401 ? '' : x.error);
    });
  }).catch(function () { form('Serverul nu răspunde. Mai încearcă o dată.'); });
  f.onsubmit = function (e) {
    e.preventDefault(); var key = k.value.trim(); if (!key) return;
    m.textContent = '';
    login(key).then(function (d) {
      if (!d.ok) { k.value = ''; return form(d.attempts_left > 0 ? 'Cheie greșită. Mai ai ' + d.attempts_left + ' încercări.' : d.attempts_left === 0 ? 'Prea multe chei greșite. Încearcă peste o oră.' : d.error); }
      try { localStorage.setItem(KEYS[0], key); localStorage.removeItem(KEYS[1]); } catch (x) {}
      f.hidden = true; k.blur(); splashTap();
    }).catch(function () { form('Serverul nu răspunde. Mai încearcă o dată.'); });
  };
  // Cheia schimbată pe server între timp: la revenirea în aplicație apare pagina de conectare.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !f.hidden) return;
    fetch('/api/login', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (d) { if (d.ok === false) location.reload(); }).catch(function () {});
  });
})();
