// AlohaScan — app-state.js
// Extras din index.html (Sprint 3 Pas 2, 28.05.2026)
// Config, helpers Poisson/NGP, calibrare, Win Rate, EV calculator, MATCH TIME BADGE
// Loaded FIRST — alte module depind de variabile/funcții de aici.
// NOTE: blocul CALIBRARE mutat ÎNAINTE de EV helpers pentru hoisting NGP_CAL_REST (var).


// ── SIGLĂ ECHIPĂ — renderer UNIC folosit peste tot (listă, live, H2H, detaliu) ──
// Logo real dacă URL există; altfel cerc cu INIȚIALELE echipei (2 litere, culoare
// stabilă derivată din team_id). Nu mai există cazul „nimic". Loaded FIRST → global.
function teamBadgeColor(id){ id=Math.abs(Number(id)||0); return 'hsl('+((id*47)%360)+',45%,40%)'; }
function teamInitials(name){
  name=String(name||'').trim().replace(/[<>&"]/g,''); if(!name) return '?';
  var p=name.split(/\s+/); var s=(p.length>1?(p[0].charAt(0)+p[1].charAt(0)):name.slice(0,2));
  return s.toUpperCase();
}
// Echipele fără siglă la API-Football (trimit poza „image not available”): {team_id: sigla de la Polymarket sau '' = inițiale}, din /api/polymarket-links.
var _logoFix={};try{_logoFix=JSON.parse(localStorage.getItem('logo_fix'))||{};}catch(e){}
function setLogoFix(m){if(!m)return;_logoFix=m;try{localStorage.setItem('logo_fix',JSON.stringify(m));}catch(e){}}
function fixLogo(u){var m=/\/teams\/(\d+)\.png/.exec(u||'');return m&&_logoFix[m[1]]!=null?_logoFix[m[1]]:u;}
function teamLogo(logo,name,id,sz){
  logo=fixLogo(logo);
  sz=sz||24; var fs=Math.max(8,Math.round(sz*0.42));
  // Logo LIBER — forma naturală (scut=scut), fără cerc/ramă/fundal/crop.
  if(logo){
    return '<img src="'+logo+'" style="height:'+sz+'px;width:auto;max-width:'+Math.round(sz*1.3)
      +'px;object-fit:contain;display:inline-block;vertical-align:middle;flex-shrink:0" '
      +'onerror="this.style.display=\'none\'">';
  }
  // Placeholder (fără logo): inițiale discrete ~sz, fără cercul gros/fundal.
  var ph='display:inline-flex;align-items:center;justify-content:center;height:'+sz+'px;min-width:'+sz
    +'px;flex-shrink:0;vertical-align:middle;color:var(--mu2);font-weight:800;font-size:'+fs+'px';
  return '<span style="'+ph+'">'+teamInitials(name)+'</span>';
}
function tLogo(team,sz){ if(!team) return teamLogo(null,'',0,sz); return teamLogo(team.logo,team.name,team.id,sz); }
// [P06] Formator procent uniform (ca pc() din tabul ML): valoare invalidă → "—",
// NICIODATĂ NaN/undefined/0% fals. Folosit oriunde un câmp posibil-null ajunge în UI.
function pctTxt(v){ var n=Number(v); return Number.isFinite(n)?Math.round(n)+'%':'—'; }
// 1/X/2 pentru AFIȘARE, cu total exact 100. Serverul ajustează după Poisson doar „1" (ELO, arbitru), fără X și 2,
// de aceea suma ieșea 103-104. Aici „1" rămâne cum vine, iar restul până la 100 se împarte la X și 2 în proporția lor.
// Nu schimbă datele primite, calculele sau ce se salvează.
function p1x2(e){
  if(!e||e.homeWin==null)return null;
  var h=Math.round(Math.max(0,Math.min(100,Number(e.homeWin)||0))),x=Number(e.draw),y=Number(e.awayWin);
  if(e.draw==null||e.awayWin==null||!(x+y>0))return {h:h,d:e.draw,a:e.awayWin};
  var d=Math.round((100-h)*x/(x+y));
  return {h:h,d:d,a:100-h-d};
}
// ── RÂND DE MECI UNIFICAT (3 coloane). home/away: {flag:'<html steag>', name:'text-escapat'}.
// center: HTML (folosește mrTime/mrScore). Geometrie unică pe toate cardurile de meci.
function mrRow(home,away,center){
  home=home||{}; away=away||{};
  return '<div class="match-row">'
    +'<div class="mr-team mr-home"><span class="mr-name">'+(home.name||'—')+'</span>'+(home.flag||'')+'</div>'
    +'<div class="mr-center">'+(center||'')+'</div>'
    +'<div class="mr-team mr-away">'+(away.flag||'')+'<span class="mr-name">'+(away.name||'—')+'</span></div>'
    +'</div>';
}
function mrTime(txt){ return '<span class="mr-time">'+(txt||'—')+'</span>'; }
function mrScore(hg,ag,sub,subColor){
  var hn=Number(hg), an=Number(ag);
  var hw=Number.isFinite(hn)&&Number.isFinite(an)&&hn>an;
  var aw=Number.isFinite(hn)&&Number.isFinite(an)&&an>hn;
  var s=sub?('<div class="mr-sub" style="color:'+(subColor||'var(--mu)')+'">'+sub+'</div>'):'';
  return s+'<span class="mr-score"><span'+(hw?' class="w"':'')+'>'+(hg!=null?hg:'-')+'</span> - <span'+(aw?' class="w"':'')+'>'+(ag!=null?ag:'-')+'</span></span>';
}
// ── CONFIG ──────────────────────────────────────────────────
var CFG={MC:80,MD:20,RI:30000};
var WR_KEY='alohascan_wr_v2';

var ST={ms:[],connected:false,ws:null,score:'all'};
// Liste de ligi cu performanta dovedita pe Over 1.5 (din /api/learning-leagues)
// GOOD_LEAGUES (WR >= 75%, n >= 5) → badge verde, foloseste-le
// BAD_LEAGUES  (WR <= 50%, n >= 5) → badge rosu, eviti pariurile aici
// Plus banner-ul "Alerte NGP" arata acum overall din DB (nu localStorage)
var GOOD_LEAGUES={};
var BAD_LEAGUES={};
function loadLearningLeagues(){
  try{
    fetch('/api/learning-leagues?ts='+Date.now()).then(function(r){return r.json();}).then(function(d){
      if(!d||!d.ok)return;
      GOOD_LEAGUES={};BAD_LEAGUES={};
      (d.good||[]).forEach(function(lg){GOOD_LEAGUES[lg.id]={name:lg.name,wr:lg.wr,n:lg.n};});
      (d.bad||[]).forEach(function(lg){BAD_LEAGUES[lg.id] ={name:lg.name,wr:lg.wr,n:lg.n};});
      // Bara header foloseste acum /api/model-accuracy (loadModelAccuracy);
      // learning-leagues ramane DOAR pentru badge-urile good/bad pe carduri.
    }).catch(function(){});
  }catch(e){}
}
loadLearningLeagues();
// ── RISC 0–0: ligi cu >=11% meciuri FT 0–0 in AMBII ani (2025 si 2026). Lista = /over05_exclusions.json
// (aceeasi pe care o citeste ml/daily_picks.py). Doar ETICHETA pe cartonase; nu ascunde nimic.
var RISK00_LEAGUES={};
function loadRisk00(){
  try{
    fetch('/over05_exclusions.json?ts='+Date.now()).then(function(r){return r.ok?r.json():null;}).then(function(d){
      if(!d||!Array.isArray(d.risk_leagues))return;
      RISK00_LEAGUES=pontKinds(d);   // filtru-ponturi.js: 1 = ligă, 2 = cupă
    }).catch(function(){});
  }catch(e){}
}
function risk00Badge(lgId){
  return RISK00_LEAGUES[lgId]?'<span class="risk00-badge" title="'+(RISK00_LEAGUES[lgId]===2?'Cupă: la 0–0 se merge în prelungiri, riscul nu e măsurat':'Ligă cu multe meciuri 0–0 din 2024 încoace: risc mai mare la Over 0.5')+'">⚠ risc 0–0</span>':'';
}
loadRisk00();
setInterval(loadRisk00, 30*60*1000);
// Refresh la 5 min sa fie sincronizat cu cache-ul server-side
setInterval(loadLearningLeagues, 5*60*1000);

// ── ACURATEȚE MODEL (header bar + modal detalii) ─────────────────
// Sursă: /api/model-accuracy (tabela predictions — 1 rând/meci). Acuratețe ONESTĂ
// pe predicțiile cu confidence ≥70 (main_accuracy), nu base-rate-ul inflamat.
var _maState={days:30};
function loadModelAccuracy(){
  try{
    fetch('/api/model-accuracy?days=30&ts='+Date.now())
      .then(function(r){return r.json();}).then(function(d){
        if(!d||!d.ok)return;
        var pe=document.getElementById('ma-pct');
        var se=document.getElementById('ma-sub');
        var mt=d.main_total||0;
        if(pe){
          if(mt>=50 && d.main_accuracy!=null){
            pe.textContent=d.main_accuracy+'%';
            pe.style.color=d.model_adds_value?'#22c55e':'#f59e0b';
          }else{pe.textContent='—';pe.style.color='';}
        }
        if(se){
          se.textContent = (mt>=50)
            ? ('Confidence ≥70 · '+mt+' meciuri · 30 zile')
            : 'Date insuficiente pentru confidence ≥70';
        }
      }).catch(function(){});
  }catch(e){}
}
// ── TICKER „Ponturile Zilei" — MEREU vizibil + pagină dedicată la tap ───────────
// Sursă /daily_picks.json. Cu ponturi → verde; gol/404 → „LIPSĂ PONTURI" roșu.
var _dpPicks=[];
function _dpEsc(s){return String(s==null?'':s)
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function loadDailyPicks(){
  try{
    (window._pmLinks?Promise.resolve():fetch('/api/polymarket-links').then(function(r){return r.json();}).then(function(d){if(d&&d.links){window._pmLinks=d.links;setLogoFix(d.logos);}}).catch(function(){})).then(function(){return fetch('/daily_picks.json?ts='+Date.now());})
      .then(function(r){return r.ok?r.json():null;}).then(function(d){
        _dpPicks=(d&&d.picks)||[];
        dpRenderTicker();
        var ov=document.getElementById('dp-overlay');
        if(ov&&ov.classList.contains('open'))dpRenderPage();
      }).catch(function(){ _dpPicks=[]; dpRenderTicker(); });
  }catch(e){}
}
// Ponturile propriu-zise. Sub 2,75 se văd doar în Ponturi, la butonul „1,5” (Vlad, 01.01.2027).
function _dpMain(p){return p.lambda_total>=2.75;}
function _dpTickerList(){var t=Date.now()-10*60e3;return _dpPolyOnly().filter(function(p){return _dpMain(p)&&!(_dpKo(p)<t);});}   // 10.12.2026: TOATE ponturile cu Polymarket (fara plafon 2/liga), ordine cronologica
// Banda ține în pagină doar două bucăți de câte 6 ponturi; când prima a ieșit din ecran, se adaugă următoarea (25.12.2026).
// Înainte erau toate, de două ori: la ~48 de ponturi banda ajungea la zeci de mii de pixeli și pe iPhone rămânea goală.
var _dpT={k:'',c:[],i:0};
function _dpTickerDraw(){
  var tr=document.getElementById('dp-track'),c=_dpT.c;if(!tr||!c.length)return;
  tr.innerHTML='<span>'+c[_dpT.i%c.length]+'</span><span>'+c[(_dpT.i+1)%c.length]+'</span>';
  var w=tr.firstChild.getBoundingClientRect().width||1800;
  tr.style.setProperty('--dpw',-w+'px');
  tr.style.animation='none';void tr.offsetWidth;          // fiecare bucată își pornește propria animație
  tr.style.animation='dp-scroll '+(w/55).toFixed(2)+'s linear 1 forwards';   // aceeași viteză, oricâte ponturi sunt
}
function dpRenderTicker(){
  var tk=document.getElementById('dp-ticker'), tr=document.getElementById('dp-track');
  if(!tk||!tr)return;
  var L=_dpTickerList(),sep='<span class="dp-sep">•</span>',it;
  tk.classList.toggle('dp-empty',!L.length);   // fără ponturi = roșu, cu ponturi = verde
  if(!L.length)it=['<span class="dp-item">LIPSĂ PONTURI</span>'];
  else it=L.map(function(p){
    var pct=Math.round((p.p_cal!=null?p.p_cal:0)*100);
    // Banda NU deschide meciul direct: tap oriunde pe bandă → pagina Ponturi (dpOpen, ca înainte);
    // meciul se alege apoi din cartonașele paginii Ponturi (dpMatch).
    return '<span class="dp-item">'+_dpEsc(p.home)+' vs '+_dpEsc(p.away)+' · '+_dpEsc(p.market)+' · '+pct+'%</span>';
  });
  var k=it.join('');if(k===_dpT.k)return;      // aceleași ponturi → banda merge mai departe, nu o ia de la capăt
  var min=L.length?6:12,all=it.slice();while(all.length<min)all=all.concat(it);
  var c=[];for(var i=0;i<all.length;i+=min)c.push(all.slice(i,i+min));
  if(c.length>1&&c[c.length-1].length<min){var r=c.pop();c[c.length-1]=c[c.length-1].concat(r);}   // restul intră în ultima bucată
  _dpT={k:k,c:c.map(function(x){return x.join(sep)+sep;}),i:0};
  if(!tr._dp){tr._dp=1;tr.addEventListener('animationend',function(){_dpT.i++;_dpTickerDraw();});}
  _dpTickerDraw();
}
// Pont → cartonașul meciului. Refolosește mdOpen (același cartonaș ca în Pre-meci, cu ← sus-stânga).
// md-overlay și dp-overlay au același z-index, iar dp-overlay e mai jos în DOM → ridicăm md-overlay
// peste el (resetat în mdClose). ← revine la pagina de dinainte (Ponturi sau pagina cu banda).
// Căutare după fixture_id (listele din bandă/pagină sunt filtrate și sortate, deci nu după index).
function _dpCanOpen(p){ return !!(p && p.fixture_id && p.home_id && p.away_id); }
function dpMatch(fid){
  var p=null; for(var i=0;i<_dpPicks.length;i++){ if(_dpPicks[i].fixture_id==fid){p=_dpPicks[i];break;} }
  if(!_dpCanOpen(p))return;
  mdOpen(p.fixture_id,p.home_id,p.away_id,null);
  var ov=document.getElementById('md-overlay'); if(ov)ov.style.zIndex='520';
}
// Steluță pe cartonașul din Ponturi → adaugă/scoate meciul din Favorite (același mecanism ca în Live/Pre-meci: _toggleFavCommon).
// Datele pontului sunt convertite în formatul API-Football cerut de renderFavs.
function toggleFavDp(fid,btn){
  var p=null; for(var i=0;i<_dpPicks.length;i++){ if(_dpPicks[i].fixture_id==fid){p=_dpPicks[i];break;} }
  if(!p&&window.txm)p=txm.sentPick(fid);   // la bot, dar nu mai e în ponturi
  if(!p)return;
  var http=function(u){return (u && /^https?:/i.test(u))?u:null;};
  var m={
    fixture:{id:fid,date:p.kickoff||null},
    teams:{
      home:{id:p.home_id||null,name:p.home||'?',logo:http(p.home_logo)},
      away:{id:p.away_id||null,name:p.away||'?',logo:http(p.away_logo)}
    },
    league:{id:p.league_id||null,name:p.league_name||'',flag:http(p.flag),logo:null},
    goals:{home:0,away:0}
  };
  var isLive=!!(ST&&ST.ms&&ST.ms.some(function(x){return x.fixture&&x.fixture.id==fid;}));
  var ctx=isFav(fid)?null:{market:p.market,minCota:null,cal:p.p_cal!=null?Math.round(p.p_cal*100):null,lambda:p.lambda_total!=null?Number(p.lambda_total):null};   // fără context când scoatem (altfel _toggleFavCommon doar actualizează)
  _toggleFavCommon(fid,isLive?'live':'pre',m,null,btn,ctx);
}
function dpOpen(){ var ov=document.getElementById('dp-overlay'); if(!ov)return; dpRenderPage(); ov.classList.add('open'); dpPxStart(); }
// ── Pret live Polymarket (Over 0.5, best ask in cenți) prin WebSocket REAL (wss://ws-subscriptions-clob.polymarket.com), doar citire publica.
// REST (/api/polymarket-prices) aduce tokenurile + preturile initiale si e plasa de siguranta cand WebSocket-ul pica. Punct in coltul cardului: verde = WS merge, rosu = nu merge.
var _dpPx={}, _dpPxT=null, _dpWs=null, _dpWsTok={}, _dpWsLast=0, _dpWsNext=0, _dpWsFail=0, _dpWsN=0, _dpRest=0;
var _dpWsDiag={close:null,reason:'',err:'',opens:0,msgs:0,connectAt:0};
var DP_WS_URL='wss://ws-subscriptions-clob.polymarket.com/ws/market';
// Prețul Polymarket, scris la fel peste tot și ca în bot: 87¢, iar cu zecimale 87,5¢.
function centTxt(c){return c==null?'—':String(Math.round(c*10)/10).replace('.',',')+'¢';}
// Cât dă botul cel mult pe un meci, după λ lui (treptele din bot); null = nu se știe.
function buyLimit(lam){var s=window._buyS,v=null;if(!s||!(lam>0))return null;s.forEach(function(p){if(lam>=p.from_lambda)v=p.cents;});return v;}
function _dpLam(fid){var p=_dpPicks.filter(function(x){return x.fixture_id==fid;})[0]||(window.txm&&txm.sentPick(fid));return p?p.lambda_total:null;}
function _dpPxClass(c,fid){var l=buyLimit(_dpLam(fid));return c==null?'dp-px na':(l!=null&&c<=l?'dp-px':'dp-px ov');}   // verde = la prețul treptei lui sau sub el, ca în bot; alb = peste
function _dpWsOk(){return !!(_dpWs&&_dpWs.readyState===1&&Date.now()-_dpWsLast<25000);}
function dpWsInfo(ev){
  if(ev&&ev.stopPropagation)ev.stopPropagation();
  var d=_dpWsDiag,st=_dpWs?['conectare…','conectat','se închide','închis'][_dpWs.readyState]:'fără conexiune';
  var ago=_dpWsLast?Math.round((Date.now()-_dpWsLast)/1000)+' s':'niciodată';
  try{alert('WebSocket Polymarket\nStare: '+st+(_dpWsOk()?' (OK)':' (NU merge)')+'\nTokenuri: '+Object.keys(_dpWsTok).length+'\nConectări reușite: '+d.opens+'\nMesaje primite: '+d.msgs+'\nUltimul mesaj: acum '+ago+'\nUltima închidere: '+(d.close==null?'—':d.close+' '+d.reason)+'\nEroare: '+(d.err||'—')+'\nÎncercări eșuate la rând: '+_dpWsFail);}catch(e){}
}
function _dpWsDotHtml(){var ok=_dpWsOk();return '<span class="dp-ws '+(ok?'ok':'bad')+'" data-ws onclick="dpWsInfo(event)" title="'+(ok?'WebSocket Polymarket: conectat':'WebSocket Polymarket: deconectat')+'"></span>';}
function _dpPxHtml(fid){var c=_dpPx[fid];return '<span class="'+_dpPxClass(c,fid)+'" data-px="'+fid+'" aria-label="Preț Polymarket">'+centTxt(c)+'</span>';}
function _dpPxPaint(){
  var els=document.querySelectorAll('#dp-page-body [data-px]');
  for(var i=0;i<els.length;i++){var k=els[i].getAttribute('data-px'),c=_dpPx[k];els[i].className=_dpPxClass(c,k);els[i].textContent=centTxt(c);}
  var ok=_dpWsOk(),ds=document.querySelectorAll('#dp-page-body [data-ws]');
  for(var j=0;j<ds.length;j++){ds[j].className='dp-ws '+(ok?'ok':'bad');ds[j].title=ok?'WebSocket Polymarket: conectat':'WebSocket Polymarket: deconectat';}
}
function _dpSetAsk(token,ask){
  var fids=_dpWsTok[token];if(!fids||ask==null||!isFinite(ask))return;
  var c=Math.round(Number(ask)*10000)/100;
  for(var i=0;i<fids.length;i++)_dpPx[fids[i]]=c;
}
function _dpWsMsg(m){
  if(!m||!m.event_type)return;
  if(m.event_type==='book'){var best=null;(m.asks||[]).forEach(function(a){var p=Number(a.price);if(isFinite(p)&&(best==null||p<best))best=p;});_dpSetAsk(m.asset_id,best);}
  else if(m.event_type==='price_change'){(m.price_changes||[]).forEach(function(c){if(c.best_ask!=null&&c.best_ask!=='')_dpSetAsk(c.asset_id,Number(c.best_ask));});}
  else if(m.event_type==='best_bid_ask'){_dpSetAsk(m.asset_id,Number(m.best_ask));}
}
function _dpWsConnect(){
  var toks=Object.keys(_dpWsTok);if(!toks.length||_dpWs||typeof WebSocket==='undefined')return;
  var ws;try{ws=new WebSocket(DP_WS_URL);}catch(e){_dpWsFail++;_dpWsNext=Date.now()+Math.min(30000,2000*_dpWsFail);return;}
  _dpWs=ws;
  ws.onopen=function(){_dpWsFail=0;_dpWsDiag.opens++;_dpWsLast=Date.now();try{ws.send(JSON.stringify({assets_ids:Object.keys(_dpWsTok),type:'market',custom_feature_enabled:true}));}catch(e){}_dpPxPaint();};
  ws.onmessage=function(ev){
    _dpWsLast=Date.now();_dpWsDiag.msgs++;
    if(ev.data==='PONG')return;
    try{var d=JSON.parse(ev.data);if(Array.isArray(d))d.forEach(_dpWsMsg);else _dpWsMsg(d);_dpPxPaint();}catch(e){}
  };
  var drop=function(ev){if(ev&&ev.code!=null){_dpWsDiag.close=ev.code;_dpWsDiag.reason=ev.reason||'';}if(_dpWs===ws){_dpWs=null;_dpWsFail++;_dpWsNext=Date.now()+Math.min(30000,2000*_dpWsFail);_dpPxPaint();}};
  ws.onclose=drop;ws.onerror=function(){_dpWsDiag.err='eroare de rețea sau refuzat (iOS/Polymarket)';try{ws.close();}catch(e){}drop();};
}
function _dpWsStop(){var w=_dpWs;_dpWs=null;if(w){try{w.onclose=null;w.onerror=null;w.close();}catch(e){}}}
function _dpRestFetch(){
  var all=_dpPolyOnly().filter(function(p){return _dpMain(p)||(window.txm&&txm.wide());}).map(function(p){return p.fixture_id;});
  if(window.txm)txm.ids().forEach(function(i){if(all.indexOf(i)<0)all.push(i);});
  if(!all.length)return;
  _dpRest=Date.now();
  for(var n=0;n<all.length;n+=40)_dpRestChunk(all.slice(n,n+40));   // endpointul accepta max 40 id-uri pe cerere
}
function _dpRestChunk(ids){
  fetch('/api/polymarket-prices?ids='+ids.join(',')).then(function(r){return r.json();}).then(function(d){
    if(!d||!d.ok||!d.prices)return;
    var fresh=[];
    Object.keys(d.prices).forEach(function(k){
      var it=d.prices[k];
      if(it.c!=null&&!_dpWsOk())_dpPx[k]=it.c;          // REST doar cand WS nu merge (altfel WS e sursa)
      if(it.t){if(!_dpWsTok[it.t]){_dpWsTok[it.t]=[];fresh.push(it.t);}if(_dpWsTok[it.t].indexOf(k)<0)_dpWsTok[it.t].push(k);}
    });
    if(!_dpWs&&Date.now()>=_dpWsNext)_dpWsConnect();
    if(fresh.length&&_dpWs&&_dpWs.readyState===1){try{_dpWs.send(JSON.stringify({assets_ids:fresh,operation:'subscribe'}));}catch(e){}}
    _dpPxPaint();
  }).catch(function(){});
}
function dpPxTick(){
  var ov=document.getElementById('dp-overlay');
  if(!ov||!ov.classList.contains('open')){clearInterval(_dpPxT);_dpPxT=null;_dpWsStop();return;}
  if(document.hidden)return;
  _dpWsN++;
  if(_dpWs&&_dpWs.readyState===1&&_dpWsN%2===0){try{_dpWs.send('PING');}catch(e){}}   // heartbeat la 10 s
  var ok=_dpWsOk();
  if(!ok&&_dpWs&&_dpWs.readyState===1&&Date.now()-_dpWsLast>=25000){_dpWsStop();_dpWsFail++;_dpWsNext=Date.now()+2000;}   // tacut >25 s = mort
  if(!ok&&!_dpWs&&Date.now()>=_dpWsNext)_dpWsConnect();
  if(!ok||!Object.keys(_dpWsTok).length||Date.now()-_dpRest>60000)_dpRestFetch();    // REST: plasa de siguranta + tokenuri noi
  _dpPxPaint();
}
function dpPxStart(){dpPxTick();if(!_dpPxT)_dpPxT=setInterval(dpPxTick,5000);_dpRestFetch();}
function dpClose(){ var ov=document.getElementById('dp-overlay'); if(ov)ov.classList.remove('open'); }
function _dpKo(p){return p.kickoff?Date.parse(p.kickoff):NaN;}
function _dpCd(d){var s=Math.max(0,Math.floor(d/1000));var h=Math.floor(s/3600);var m=Math.floor(s%3600/60);s=s%60;var f=function(n){return (n<10?"0":"")+n;};return f(h)+":"+f(m)+":"+f(s);}
function _dpTimeHtml(p){var t=_dpKo(p);if(isNaN(t))return "";var d=t-Date.now();var st="font-size:22px;font-weight:800;line-height:1;text-align:center;width:100%;";if(d<=0)return "<div style="+st+"color:#ef4444>LIVE</div>";var c=d<1800000?"#ef4444":"#3b82f6";return "<div class=dp-cd data-ko="+t+" style="+st+"color:"+c+">"+_dpCd(d)+"</div>";}
function _dpPolyOnly(){var m=window._pmLinks||{};return _dpPicks.filter(function(q){return m[q.fixture_id];}).sort(function(a,b){return (_dpKo(a)||9e15)-(_dpKo(b)||9e15);});}   // ordine cronologica: cele care incep mai repede sunt primele
// Cartonașul din Ponturi, același în Toate, Alese și Nealese (transmit.js trimite în o ce diferă: scor, stare, buton, colț).
// Sus ligă + steluță; mijloc echipe | preț live; jos countdown + Polymarket | transmitere | procent (live: scorul) + piață + λ (public/css/ponturi.css).
// Meciul încheiat nu mai are preț: scorul rămâne sus și rezultatul (o.px) jos.
function dpCardHtml(p,o){
  o=o||{};var open=o.open!=null?o.open:_dpCanOpen(p)?'dpMatch('+p.fixture_id+')':'';
  // Logo (img doar dacă URL http; lipsă → nimic). onerror ascunde img-ul stricat.
  var logo=function(u,n){
    var fx=fixLogo(u);if(u&&!fx)return teamLogo(null,n,0,28);u=fx;
    return (u && /^https?:/i.test(u))
      ? '<img class="dp-logo" src="'+_dpEsc(u)+'" onerror="this.style.display=\'none\'">' : '';
  };
  // Steag: URL http → <img>; emoji/text → direct; lipsă → derivă din țară
  // (REFOLOSEȘTE countryToFlag din app-ui.js; '🏳️'/necunoscut → fără steag).
  var flagHtml=function(f, country){
    if(f){
      return /^https?:/i.test(f)
        ? '<img class="dp-flag" src="'+_dpEsc(f)+'" onerror="this.style.display=\'none\'">'
        : (_dpEsc(f)+' ');
    }
    if(country && typeof countryToFlag==='function'){
      var e=countryToFlag(country);
      if(e && e!=='🏳️') return e+' ';
    }
    return '';
  };
  var team=function(u,n){return '<div class="pk-team"><span class="pk-ico">'+logo(u,n)+'</span><span>'+_dpEsc(n)+'</span></div>';};
  var conf=(p.confidence!=null?Math.round(p.confidence)+'%':'—');
  var lam=typeof _lamV2Span==='function'?_lamV2Span(p.fixture_id,'','\u00a0 λ ',p.lambda_total!=null?'\u00a0 λ '+Number(p.lambda_total).toFixed(2):''):'';
  var lg=p.league_name?('<div class="dp-league">'+flagHtml(p.flag,p.country)+'<span class="pk-lg">'+_dpEsc(p.league_name)+(p.country?' · '+_dpEsc(p.country):'')+'</span></div>'):'';
  var fv=(typeof isFav==='function')&&isFav(p.fixture_id);
  var pr='<div class="pk-pr">'+(o.big||'<b>'+conf+'</b>')+'<small>'+_dpEsc(p.market)+lam+'</small></div>',px='<div class="pk-px">'+(o.px||_dpWsDotHtml()+_dpPxHtml(p.fixture_id))+'</div>';
  return '<div class="wc-pont pk'+(o.cls||'')+'"'+(open?' onclick="'+open+'" style="cursor:pointer"':'')+'>'
    +'<div class="pk-top">'+lg+(typeof risk00Badge==='function'?risk00Badge(p.league_id):'')
      +(o.tag||'')+(o.corner||'<button class="star-btn'+(fv?' active':'')+'" onclick="event.stopPropagation();toggleFavDp('+p.fixture_id+',this)">'+(fv?'⭐':'☆')+'</button>')+'</div>'
    +'<div class="pk-mid"><div class="pk-teams">'+team(p.home_logo,p.home)+team(p.away_logo,p.away)+'</div>'+(o.px?pr:px)+'</div>'
    +'<div class="pk-bot"><div class="pk-time">'+(o.time||_dpTimeHtml(p))+(o.pm!=null?o.pm:typeof _pmInline==='function'?_pmInline(p.fixture_id):'')+'</div>'
      +(o.btn||'<span></span>')
      +(o.px?px:pr)+'</div>'
    +'</div>';
}
function dpRenderPage(){
  var body=document.getElementById('dp-page-body');
  if(body&&window.txm)body.innerHTML=txm.page();   // cele trei containere: transmit.js
}
loadDailyPicks();
setInterval(loadDailyPicks, 10*60*1000);

function maColor(p){return p==null?'#888':p>=70?'#22c55e':p>=55?'#f59e0b':'#ef4444';}
function maOpen(){var ov=document.getElementById('ma-overlay');if(ov){ov.style.display='flex';maRender();}}
function maClose(){var ov=document.getElementById('ma-overlay');if(ov)ov.style.display='none';}
function maSetPeriod(d){_maState.days=d;maRender();}
function maRender(){
  var body=document.getElementById('ma-body');if(!body)return;
  body.innerHTML='<div class="spinner"><div class="spin"></div></div>';
  fetch('/api/model-accuracy?days='+_maState.days+'&ts='+Date.now())
    .then(function(r){return r.json();}).then(function(d){
      if(!d||!d.ok){body.innerHTML='<div class="empty"><div class="empty-t">Eroare</div></div>';return;}
      body.innerHTML=maBuildHtml(d);
      requestAnimationFrame(function(){
        var bars=body.querySelectorAll('.ma-fill');
        for(var i=0;i<bars.length;i++)bars[i].style.width=bars[i].getAttribute('data-w')+'%';
      });
    }).catch(function(){body.innerHTML='<div class="empty"><div class="empty-t">Eroare rețea</div></div>';});
}
function maBuildHtml(d){
  var bc=d.by_confidence||{};
  var main=d.main_accuracy;
  var base=d.base_rate;
  var pct=main==null?'—':main+'%';
  var mainColor=d.model_adds_value?'#22c55e':'#f59e0b';
  var h='';
  // SECȚIUNEA PRINCIPALĂ
  h+='<div style="text-align:center;padding:8px 0 4px">';
  h+='<div style="font-size:42px;font-weight:800;line-height:1;color:'+(main==null?'#888':mainColor)+'">'+pct+'</div>';
  h+='<div style="font-size:11px;color:var(--mu);margin-top:5px">pe predicțiile cu confidence ≥70 · '+(d.main_total||0)+' meciuri · '+d.period+' zile</div>';
  if(main!=null && base!=null){
    var diff=Math.round((main-base)*10)/10;
    if(d.model_adds_value){
      h+='<div style="font-size:10px;color:var(--mu2,#888);margin-top:3px">Rata de bază fotbal: '+base+'% · Modelul adaugă: +'+diff+'pp</div>';
    }else{
      h+='<div style="font-size:10px;color:#f59e0b;margin-top:3px">Rata de bază fotbal: '+base+'% · Modelul nu depășește rata de bază</div>';
    }
  }
  h+='</div>';
  // SELECTOR PERIOADĂ
  h+='<div style="display:flex;gap:6px;margin:10px 0 14px">';
  [30,60,90].forEach(function(p){
    var act=_maState.days===p;
    h+='<button onclick="maSetPeriod('+p+')" style="flex:1;padding:7px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;border:1px solid '+(act?'#22c55e':'rgba(255,255,255,.12)')+';background:'+(act?'rgba(34,197,94,.15)':'transparent')+';color:'+(act?'#22c55e':'var(--mu)')+'">'+p+' zile</button>';
  });
  h+='</div>';
  // SECȚIUNEA DETALII PE NIVELE (Over 1.5)
  h+='<div style="font-size:11px;font-weight:700;color:var(--mu);margin-bottom:6px">Over 1.5 pe nivel confidence</div>';
  var rows=[
    ['Confidence ≥80', bc.high],
    ['Confidence 70-79', bc.mid],
    ['Confidence 60-69', bc.low],
  ];
  rows.forEach(function(r){
    var b=r[1]||{};var wr=b.over15_accuracy;
    var pctTxt=wr==null?'—':wr+'%';var w=wr==null?0:wr;
    h+='<div style="margin-bottom:10px">';
    h+='<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px"><span style="font-weight:600">'+r[0]+'</span><span style="font-weight:700;color:'+maColor(wr)+'">'+pctTxt+' <span style="color:var(--mu);font-weight:400">('+(b.total||0)+' meciuri)</span></span></div>';
    h+='<div style="height:8px;border-radius:6px;background:rgba(255,255,255,.08);overflow:hidden"><div class="ma-fill" data-w="'+w+'" style="height:100%;width:0;background:'+maColor(wr)+';transition:width .6s ease"></div></div>';
    h+='</div>';
  });
  // LINIA DE BENCHMARK — toate meciurile
  var baseTxt=base==null?'—':base+'%';var bw=base==null?0:base;
  h+='<div style="margin-bottom:14px;border-top:1px solid rgba(255,255,255,.08);padding-top:10px">';
  h+='<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px"><span style="font-weight:600;color:var(--mu)">Toate meciurile (benchmark)</span><span style="font-weight:700;color:'+maColor(base)+'">'+baseTxt+' <span style="color:var(--mu);font-weight:400">('+(d.total_resolved||0)+' meciuri)</span></span></div>';
  h+='<div style="height:8px;border-radius:6px;background:rgba(255,255,255,.08);overflow:hidden"><div class="ma-fill" data-w="'+bw+'" style="height:100%;width:0;background:'+maColor(base)+';transition:width .6s ease"></div></div>';
  h+='</div>';
  // SECȚIUNEA GG
  h+='<div style="font-size:11px;font-weight:700;color:var(--mu);margin-bottom:6px">GG (ambele marchează)</div>';
  var ggMain=d.gg_main, ggBase=d.gg_base_rate;
  h+='<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px"><span style="font-weight:600">GG Confidence ≥70</span><span style="font-weight:700;color:'+maColor(ggMain)+'">'+(ggMain==null?'—':ggMain+'%')+' <span style="color:var(--mu);font-weight:400">('+(d.main_total||0)+' meciuri)</span></span></div>';
  h+='<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:10px"><span style="font-weight:600;color:var(--mu)">GG toate</span><span style="font-weight:700;color:'+maColor(ggBase)+'">'+(ggBase==null?'—':ggBase+'%')+'</span></div>';
  // NOTĂ DE BAS
  h+='<div style="font-size:9px;color:var(--mu2,#888);margin-top:8px;line-height:1.4">Sursă: predictions · 1 înregistrare per meci · exclude pending.<br>Acuratețe = meciuri corecte / (corecte + greșite).</div>';
  return h;
}

// ── CLOCK ────────────────────────────────────────────────────
function tickClock(){
  var d=new Date();
  document.getElementById('clock').textContent=
    d.toTimeString().slice(0,8);
}
setInterval(tickClock,1000);tickClock();

// ── NAVIGARE STACK (back întoarce la pagina anterioară, nu la meniu) ──
var _navStack=[];
function navPush(pageId,restoreFn){
  _navStack.push({pageId:pageId,restoreFn:restoreFn});
}
function navBack(){
  if(_navStack.length===0)return;
  var prev=_navStack.pop();
  if(prev&&typeof prev.restoreFn==='function')prev.restoreFn();
}

// ── TABS ─────────────────────────────────────────────────────
function setTab(t){
  _navStack.length=0;   // schimbare tab principal → reset stack navigare
  ['live','pre','poly','fav','gen','sim'].forEach(function(x){
    document.getElementById('tab-'+x).classList.toggle('active',x===t);
    var nb=document.getElementById('nav-'+x);
    if(nb)nb.classList.toggle('active',x===t);
  });
  var pg=document.getElementById('page');
  if(t==='fav'){
    renderFavs();
  }
  if(t==='poly' && typeof renderPoly==='function')renderPoly();
  if(typeof gnTab==='function')gnTab(t);                 // Generează (public/js/genereaza.js)
  if(t==='sim' && typeof psInit==='function')psInit();   // Simulator (public/js/simulator.js)
  if (t === 'pre' && _pmMatches.length === 0) {
    // Bug fix: dacă userul a navigat pe altă zi în date picker (PM_DATE !== today),
    // NU forța loadPM() — ar suprascrie view-ul istoric/viitor cu meciurile de azi.
    var _todayLocal = (typeof pmTodayStr === 'function') ? pmTodayStr() : null;
    var _onOtherDay = (typeof PM_DATE === 'string') && PM_DATE && _todayLocal && PM_DATE !== _todayLocal;
    if (!_onOtherDay) loadPM();
  }
}

// ── POISSON / NGP ─────────────────────────────────────────────
function poissonCDF(lambda,k){
  if(lambda<=0)return k===0?1:0;
  var p=Math.exp(-lambda);var cum=p;
  for(var i=1;i<=k;i++){p=p*lambda/i;cum+=p;}
  return cum;
}
function mkt(need,lr){
  if(need<=0)return 100;
  var pF=poissonCDF(lr,need-1);
  return Math.round(Math.max(5,Math.min(98,(1-pF)*100)));
}
function getStat(st,idx,type){
  var t=st&&st[idx]&&st[idx].statistics;
  if(!Array.isArray(t))return 0;
  var e=t.find(function(s){return s.type===type;});
  var v=e&&e.value;
  if(v===null||v===undefined||v==='N/A'||v==='')return 0;
  return parseFloat(v)||0;
}
function calcScore(m){
  var st=m.statistics||[];
  var mn=m.fixture&&m.fixture.status?m.fixture.status.elapsed||0:0;
  var hg=m.goals?m.goals.home||0:0;
  var ag=m.goals?m.goals.away||0:0;
  var hxg=getStat(st,0,'expected_goals');
  var axg=getStat(st,1,'expected_goals');
  var hSOT=getStat(st,0,'Shots on Goal');
  var aSOT=getStat(st,1,'Shots on Goal');
  var hSh=getStat(st,0,'Shots off Goal')+hSOT;
  var aSh=getStat(st,1,'Shots off Goal')+aSOT;
  var hDA=getStat(st,0,'Dangerous Attacks');
  var aDA=getStat(st,1,'Dangerous Attacks');
  var txg=hxg+axg;
  var remFrac=Math.max(0,Math.min(1,(95-mn)/90));
  // NGP: foloseste valoarea backend (m._ng din WebSocket LIVE_UPDATE/LIVE_DELTA)
  // Fallback 0 daca lipseste (meci nou inainte de primul broadcast scanner).
  var ng=(typeof m._ng==='number')?m._ng:0;
  var totalG=hg+ag;
  var lxg=txg>0?txg*3:0;
  var lb=lxg>0?lxg*.55+(m.enrichData?.lambdaTotal??1.4)*.45:1.6;
  var lr=lb*remFrac;
  return{
    ng:ng,
    mk:{
      over05:mkt(1,lr),
      over15:mkt(Math.max(1,2-totalG),lr),
      over25:mkt(Math.max(1,3-totalG),lr),
      over35:mkt(Math.max(1,4-totalG),lr),
    },
    forte:ng>=70,
    mn:mn,hg:hg,ag:ag,hxg:hxg,axg:axg,
    tSh:hSh+aSh,tSOT:hSOT+aSOT,
    hDA:hDA,aDA:aDA
  };
}

function filterScore(el,score){
  ST.score=score;
  document.querySelectorAll('#score-chips .score-chip').forEach(function(c){c.classList.remove('active');});
  el.classList.add('active');
  renderMatches();
}


// MIRROR al CALIBRATION din api/utils/generator-calibration.js — keep in sync.
var G2_CALIBRATION={
  gg:[[0,50,0],[50,60,67],[60,70,99],[70,101,100]],
  'goals_total_0.5':[[0,50,25],[50,60,39],[60,70,58],[70,80,60],[80,101,100]],
  'goals_total_1.5':[[0,30,0],[30,40,28],[40,50,43],[50,60,43],[60,70,68],[70,101,100]],
  'goals_total_2.5':[[0,40,0],[40,50,7],[50,60,62],[60,70,98],[70,101,100]],
  'goals_home_0.5':[[0,30,0],[30,40,20],[40,50,12],[50,60,34],[60,70,29],[70,80,83],[80,90,93],[90,101,99]],
  'goals_home_1.5':[[0,20,0],[20,30,10],[30,40,15],[40,50,22],[50,60,66],[60,70,76],[70,80,85],[80,101,97]],
  'goals_away_0.5':[[0,30,0],[30,40,12],[40,50,27],[50,60,26],[60,70,38],[70,80,77],[80,90,87],[90,101,95]],
  'goals_away_1.5':[[0,20,0],[20,30,4],[30,40,13],[40,50,24],[50,60,45],[60,70,66],[70,80,89],[80,101,100]],
};
// Stocheaza ultima Brier per modul (din /api/calibration). Afisat opt in UI.
var CALIBRATION_META={};
// Auto-update G2_CALIBRATION din DB (recalibrate-tables cron).
var PREDICTIONS_COUNT=0;
(function loadDynamicCalibration(){
  try{
    fetch('/api/calibration').then(function(r){return r.json();}).then(function(d){
      if(!d||!d.ok)return;
      // Stocheaza numarul real de predictii rezolvate
      if(d.predictions_count)PREDICTIONS_COUNT=d.predictions_count;
      // Pre-meci calibration
      if(d.modules){
        Object.keys(d.modules).forEach(function(moduleKey){
          var mod=d.modules[moduleKey];
          if(!mod||!Array.isArray(mod.buckets)||!mod.buckets.length)return;
          G2_CALIBRATION[moduleKey]=mod.buckets.map(function(b){return [b.min,b.max,b.pct];});
          CALIBRATION_META[moduleKey]={n:mod.n,brier:mod.brier,updated:mod.updated};
        });
      }
      console.log('[calibration] modules:'+Object.keys(d.modules||{}).length+' predictions:'+PREDICTIONS_COUNT);
    }).catch(function(){});
  }catch(e){}
})();

// ── NGP CALIBRATION (rest of match) ──────────────────────────
// Extras din backtest 26297 predictii (24.05.2026, V0_current formula).
// Bias original era +30pp subestimare la valori <50%. Acum mapat la rate real masurat.
// NU se aplica pentru sortare in lista (raw NGP pastreaza rank ordering) — DOAR display.
var NGP_CAL_REST=[
  [0,10,38],   // 397 samples, real 38.3%
  [10,20,45],  // 1955 samples, real 45.1%
  [20,30,70],  // 3435 samples, real 70.0%  (jump major)
  [30,40,71],  // 6274 samples, real 70.8%
  [40,50,80],  // 3654 samples, real 80.5%
  [50,60,82],  // 3407 samples, real 82.5%
  [60,70,81],  // 1802 samples, real 81.1%
  [70,80,80],  // 1249 samples, real 80.2% ✓ calibrat
  [80,90,83],  // 957 samples, real 83.4%  ✓
  [90,101,81], // 3167 samples, real 80.8% (usor dip)
];
function calibrateNgpRest(raw){
  if(typeof raw!=='number'||isNaN(raw))return 0;
  var r=Math.max(0,Math.min(100,raw));
  for(var i=0;i<NGP_CAL_REST.length;i++){
    if(r>=NGP_CAL_REST[i][0]&&r<NGP_CAL_REST[i][1])return NGP_CAL_REST[i][2];
  }
  return r;
}
// Detect league_group din media reală de goluri/meci (zero hardcodat per ligă).
// Coincide cu thresholds din api/cron/recalibrate-tables.js (single source of truth).
function g2LeagueGroup(m){
  if(!m||!m.league)return null;
  var ag=Number(m.league.avg_goals);
  if(!isFinite(ag)||ag<=0)return null;
  if(ag<2.3)return 'low';
  if(ag<3.0)return 'mid';
  return 'high';
}
function g2Calibrate(cat,sub,thr,raw,m){
  if(typeof raw!=='number'||isNaN(raw))return 0;
  var key;
  if(cat==='home'||cat==='away'||cat==='gg')key=cat;
  else if(cat==='goals')key='goals_'+(sub||'total')+'_'+(thr||0.5);
  else if((cat==='corners'||cat==='cards')&&m){
    // Calibrare Poisson teoretica bazata pe media de liga (heuristica)
    // Mai robusta decat un sample mic backtest (38 meciuri).
    return g2PoissonCalib(cat, sub, thr, m);
  }
  else return raw;
  // Sprint 4B: încearcă tabela per-profil (low/mid/high), apoi fallback la global.
  var grp=g2LeagueGroup(m);
  var tbl=(grp&&G2_CALIBRATION[key+'_'+grp])||G2_CALIBRATION[key];
  if(!tbl)return raw;
  for(var i=0;i<tbl.length;i++){
    if(raw>=tbl[i][0]&&raw<tbl[i][1])return tbl[i][2];
  }
  return raw;
}
// Probabilitate Poisson teoretica pentru corners/cards (pre-meci)
// folosita ca substitut pentru calibrare bucket (sample 46 prea mic).
function g2PoissonCalib(cat, sub, thr, m){
  var lgAvg=cat==='corners'?((m.league&&m.league.avg_corners)||9):((m.league&&m.league.avg_yellow)||3.5);
  var lambda;
  if(sub==='home'||sub==='away')lambda=lgAvg/2;  // 50% split per echipa
  else lambda=lgAvg;  // total
  // P(X >= thr+1) where X ~ Poisson(lambda)
  function pPois(k,lam){
    if(lam<=0)return k===0?1:0;
    var lp=-lam+k*Math.log(lam);
    for(var i=1;i<=k;i++)lp-=Math.log(i);
    return Math.exp(lp);
  }
  var needed=Math.ceil((thr||0.5)+0.5);
  var p=0;
  for(var i=0;i<needed;i++)p+=pPois(i,lambda);
  return Math.round(100*(1-p));
}
function g2CalibrationTested(cat){
  // home/away/gg/goals — backtest 1000 meciuri (calibrat empiric)
  // corners/cards — calibrat heuristic Poisson (nu backtest, dar matematic solid)
  return cat==='home'||cat==='away'||cat==='gg'||cat==='goals';
}
function g2CalibrationHeuristic(cat){
  return cat==='corners'||cat==='cards';
}

// ── EV CALCULATOR HELPERS ────────────────────────────────────────
// Mapeaza NGP afisat -> probabilitate reala (din backtest 531 meciuri, 24.05.2026)
// Calibrare NGP rest-of-match — foloseste NGP_CAL_REST din backtest (26297 predictii).
// Replaceaza buckets-urile coarse anterioare cu mapping fin per 10% range.
function calibratedAnytimeProb(displayedNgp){
  // Note: calibrateNgpRest e definit mai jos (la nivel global), dar functioneaza
  // din cauza hoisting JS pentru var declarations.
  return calibrateNgpRest(displayedNgp) / 100;
}
function calibrated15minProb(displayedNg15){
  if(displayedNg15 >= 35) return 0.40;  // peak observat in backtest
  if(displayedNg15 >= 25) return 0.35;
  if(displayedNg15 >= 15) return 0.32;
  return 0.28;  // baseline
}
function evRecalc(inputId, realProb, displayId){
  var el = document.getElementById(inputId);
  var disp = document.getElementById(displayId);
  if(!el || !disp) return;
  // Accept atat ',' cat si '.' ca separator zecimal (RO vs EN locale)
  var raw = (el.value || '').toString().replace(',', '.');
  var cota = parseFloat(raw);
  if(!cota || cota < 1.01){
    disp.innerHTML = '&mdash;';
    disp.style.color = 'var(--mu)';
    return;
  }
  // Persist in localStorage
  try { localStorage.setItem(inputId, cota.toString()); } catch(e){}
  var ev = realProb * cota - 1;
  var evPct = Math.round(ev * 100);
  var sign = ev >= 0 ? '+' : '';
  var color, icon, label;
  if(ev >= 0.08){ color='#22c55e'; icon='✅'; label='profitabil'; }
  else if(ev >= 0){ color='#f59e0b'; icon='⚠️'; label='marginal'; }
  else { color='#ef4444'; icon='❌'; label='NU paria'; }
  disp.innerHTML = '<span style="color:'+color+'">EV: '+sign+evPct+'% '+icon+' '+label+'</span>';
}

// ── MECIURI ASEMĂNĂTOARE (istoric live, doar afișare) ──────────────────────────
// /api/calibration → live['0-0'] = { n:[89], over05:[89], over15:[89], …, gg:[89] } (index 0 = minutul 1).
// Calculat săptămânal pe server: api/cron/calibrate-live.js. Zero atingere scoring/NGP/ponturi.
var _calibCache = null;            // obiectul d.live din /api/calibration
var _calibCacheTime = 0;
var _calibFetching = false;
var _CALIB_TTL = 10 * 60 * 1000;   // 10 min

function calibLiveFresh(){ return _calibCache && (Date.now() - _calibCacheTime < _CALIB_TTL); }
function loadCalibLive(cb){
  if(calibLiveFresh()){ if(cb)cb(_calibCache); return; }
  if(_calibFetching) return;       // un singur fetch în zbor
  _calibFetching = true;
  fetch('/api/calibration').then(function(r){return r.json();}).then(function(d){
    _calibCache = (d && d.live) ? d.live : {};
    _calibCacheTime = Date.now();
    _calibFetching = false;
    if(cb)cb(_calibCache);
  }).catch(function(){ _calibFetching = false; });
}
// → {min, n, over05|over15|…, gg} pentru minutul și scorul de acum, sau null dacă nu avem destule meciuri
function liveHistoryAt(live, sh, elapsed, hg, ag){
  if(['1H','HT','2H','LIVE','INT'].indexOf(sh)<0) return null;      // prelungirile nu au istoric
  var m = Number(elapsed) || 0;
  if(sh==='1H' && m>=45) m = 44;                                    // „45” din istoric = pauza, cu tot cu minutele adăugate
  if(sh==='HT') m = 45;
  var o = live && live[hg+'-'+ag], i = m - 1;
  if(!o || i<0 || i>=o.n.length) return null;                       // la 90+ nu știm cât s-a jucat din prelungiri
  var r = {min:m, n:o.n[i]}, any = false;
  Object.keys(o).forEach(function(k){ if(k!=='n' && o[k][i]!=null){ r[k] = o[k][i]; any = true; } });
  return any ? r : null;
}

// „Meciuri asemănătoare”, potrivite pe λ v2 al meciului (cerut de Vlad, 26.12.2026). Baza rămâne procentul din istoric:
// îl trecem în goluri așteptate (Poisson), le înmulțim cu (λ meci / λ mediu)^putere și ne întoarcem la procent.
// Măsurat pe 2.035 de meciuri din decembrie (scripts/measure-similar-lambda.mjs, doar citește): eroarea
// Brier scade cu 0,003 (marja 95% nu atinge zero), la fel și pe a doua jumătate, pe care reperul nu o văzuse.
var LAM_REF=[1.53,1.27];                                             // λ v2 mediu, gazde și oaspeți, în acea perioadă
function _poisTail(mu,k){var t=Math.exp(-mu),s=t;for(var i=1;i<k;i++){t*=mu/i;s+=t;}return 1-s;}
function lamScale(pct,k,f){                                          // pct = șansa a cel puțin k goluri · f = factorul meciului
  var p=Math.min(0.995,Math.max(0.005,pct/100)),lo=1e-6,hi=15;
  for(var i=0;i<50;i++){var m=(lo+hi)/2;if(_poisTail(m,k)<p)lo=m;else hi=m;}
  return _poisTail((lo+hi)/2*f,k)*100;
}
// Cartonașul roșu intră DOAR la „Au marcat ambele”, când o singură echipă n-a marcat: factorul ei din redK. Măsurat 26.12.2026
// pe 3.479 de meciuri cu roșu (scripts/measure-red-cards.mjs): echipa în 10 fără gol, real 24,9%, fără roșu 36,3%, cu roșu 27,1% (cu factorii de atunci, 0,7 / 1,2).
// La „încă un gol / două / trei” ieșea mai rău, iar la 0-0 la fel, de aceea acolo rămâne istoricul.
function liveHistoryLam(r,hg,ag,v,reds){                             // fără λ v2 și fără roșu → procentele din istoric, neschimbate
  var ok=v&&v[0]>0&&v[1]>0,red=reds&&(reds[0]||reds[1])&&r&&r.gg!=null&&(hg>0)!==(ag>0);
  if(!r||(!ok&&!red))return r;
  var o=ok?{lam:v[0]+v[1]}:{},l=ok?v:LAM_REF,f=(l[0]+l[1])/(LAM_REF[0]+LAM_REF[1]);
  var kr=!red?1:!hg?redK(reds[0],reds[1]):redK(reds[1],reds[0]);
  if(red)o.reds=reds;
  Object.keys(r).forEach(function(k){
    if(k==='gg')o.gg=lamScale(r.gg,1,Math.pow(!hg&&!ag?f:!hg?l[0]/LAM_REF[0]:l[1]/LAM_REF[1],0.5)*kr);
    else if(k.indexOf('over')===0)o[k]=lamScale(r[k],Number(k[4])-hg-ag+1,Math.pow(f,0.75));
    else o[k]=r[k];
  });
  return o;
}

// „Încă un gol”, „În 15 min” și „Cine mai marchează”, din aceeași formulă, deci se potrivesc mereu între ele:
//   λ v2 × partea din goluri care se dă de obicei după minutul acesta (live.toate.rest, din istoric) × cartonașe roșii.
// Măsurat 25.12.2026 pe meciurile din decembrie: mai bun decât vechiul NGP în 7 din 8 situații (scor × fază), egal în a opta.
// Pe echipe (2.294 meciuri): mai bun la toate minutele; cu factorul pentru roșu, echipa rămasă în 10 iese 22% (real 19%), nu 29%.
// → {all, h, a} în 0–1, rest = partea rămasă, reds = [gazde, oaspeți]; null fără λ v2, fără istoric, la 90+ sau în prelungiri.
// NGP-ul de pe server (_ng) rămâne neschimbat: alerte, scoring, sortare.
function liveReds(events, hid, aid){
  var n=[0,0];
  (events||[]).forEach(function(e){if(e.type==='Card'&&/red|second yellow/i.test(e.detail||'')&&e.team){if(e.team.id===hid)n[0]++;else if(e.team.id===aid)n[1]++;}});
  return n;
}
// Cât înmulțește golurile unei echipe un cartonaș roșu: al ei (own) sau al adversarului (opp). Învățat 26.12.2026 pe 12.377 de
// meciuri cu roșu și verificat pe alte 3.479, mai noi (scripts/measure-red-factor.mjs). Înainte: 0,7 / 1,2 și 0,45 / 1,4.
// Pe meciurile cu λ v2: adversarul mai marchează, real 52,5%, cu factorii vechi 44,1%, cu aceștia 48,3%.
function redK(own,opp){return (own>1?.33:own?.6:1)*(opp>1?1.53:opp?1.38:1);}
function liveGoalP(fid, sh, elapsed, reds){
  var v=typeof _lamBase==='function'?_lamBase(fid):null, t=_calibCache&&_calibCache.toate, m=Number(elapsed)||0;
  if(!v||!t||!t.rest||!isFinite(v[0])||!isFinite(v[1])||['1H','HT','2H','LIVE','INT'].indexOf(sh)<0)return null;
  if(sh==='1H'&&m>=45)m=44;
  if(sh==='HT')m=45;
  var r=m<1?100:t.rest[m-1];
  if(r==null)return null;
  r/=100;reds=reds||[0,0];
  var k=redK,p=function(l){return 1-Math.exp(-l*r);};
  var lh=v[0]*k(reds[0],reds[1]),la=v[1]*k(reds[1],reds[0]);
  // Următoarele 15 minute: doar golurile care se dau de obicei în ele. După 75 intră treptat și prelungirile
  // (golurile din „90” și 90+), complet de la minutul 81, când 15 minute acoperă tot ce a mai rămas.
  var end=t.rest[88]/100,w=m<=74?r-t.rest[m+14]/100:r-end*(1-Math.min(1,(m-75)/6));
  return {all:p(lh+la),h:p(lh),a:p(la),rest:r,reds:reds,n15:1-Math.exp(-(lh+la)*w)};
}
// Procentele „Încă un gol” și „În 15 min” de afișat: formula nouă; cifrele de la scanner doar dacă meciul nu are λ v2
function _liveGoalPct(m, events, key, old){
  var f=m.fixture||{},st=f.status||{},t=m.teams||{},g=liveGoalP(f.id,st.short,st.elapsed,liveReds(events||m.events,t.home&&t.home.id,t.away&&t.away.id));
  if(g)return Math.round(g[key]*100);
  if(typeof _lamBase==='function'&&_lamBase(f.id)&&_calibCache&&_calibCache.toate)return null;   // la 90+ și în prelungiri: „—”
  return (st.elapsed||0)>=10&&typeof m[old]==='number'&&m[old]?Math.round(m[old]):null;
}
function liveGoalPct(m, events){return _liveGoalPct(m,events,'all','_ng');}
function liveGoal15Pct(m, events){return _liveGoalPct(m,events,'n15','_ng15');}
setTimeout(function(){loadCalibLive(function(){if(typeof renderMatches==='function'&&ST.ms.length)renderMatches();});},800);

// ── WIN RATE ──────────────────────────────────────────────────
function loadWR(){try{var s=localStorage.getItem(WR_KEY);return s?JSON.parse(s):{predictions:[]};}catch(e){return{predictions:[]};}}
function saveWR(d){try{localStorage.setItem(WR_KEY,JSON.stringify(d));}catch(e){}}
function resetWR(){try{localStorage.removeItem(WR_KEY);}catch(e){}renderWR({predictions:[]});}
function wrShowInfo(){
  alert('Ce înseamnă acest contor\n\n'+
        'Numără câte alerte NGP > 70% au fost urmate de un gol oricând până la finalul meciului.\n\n'+
        'W (Win): a venit gol\n'+
        'L (Loss): meci terminat fără gol după alertă\n'+
        'P (Pending): meci încă în desfășurare\n\n'+
        '⚠ Atenție:\n'+
        '• NU e calculator de profit — nu ține cont de cote\n'+
        '• NU înseamnă că, dacă ai pariat, ai câștigat — depinde de cotă vs probabilitate reală\n'+
        '• "Goal anywhere" e prea permisiv — un gol în min 89 contează WIN chiar dacă ai pariat la min 30\n\n'+
        'Pentru pariere reală, calculează EV = (NGP/100) × cota − 1. EV > 0 = pariu profitabil pe termen lung.');
}

function trackWR(){
  var data=loadWR();var now=new Date().toISOString();
  var liveMap={};
  ST.ms.forEach(function(m){
    var k=(m.teams&&m.teams.home&&m.teams.home.name||'')+'|'+(m.teams&&m.teams.away&&m.teams.away.name||'');
    liveMap[k]=m;
  });
  ST.ms.forEach(function(m){
    var s=m._s||{};
    if((s.ng||0)<CFG.MC)return;
    var k=(m.teams&&m.teams.home&&m.teams.home.name||'')+'|'+(m.teams&&m.teams.away&&m.teams.away.name||'');
    var hg=m.goals?m.goals.home||0:0;var ag=m.goals?m.goals.away||0:0;
    var score=hg+'-'+ag;
    if(!data.predictions.some(function(p){return p.matchId===k&&p.outcome==='PENDING';})){
      data.predictions.push({id:k+'_'+Date.now(),matchId:k,scoreAtAlert:score,outcome:'PENDING',alertTime:now});
    }
  });
  data.predictions.forEach(function(p){
    if(p.outcome!=='PENDING')return;
    var live=liveMap[p.matchId];
    if(live){
      var hg=live.goals?live.goals.home||0:0;var ag=live.goals?live.goals.away||0:0;
      if((hg+'-'+ag)!==p.scoreAtAlert){p.outcome='WIN';p.resolvedAt=now;}
    } else {
      p.outcome='LOSS';p.resolvedAt=now;
    }
  });
  if(data.predictions.length>200)data.predictions=data.predictions.slice(-200);
  saveWR(data);renderWR(data);
}
function renderWR(data){
  // Banner-ul afiseaza acum date din DB via loadLearningLeagues().
  // Functia veche (localStorage) este disabled pentru a evita conflict.
  // Tracking-ul intern localStorage continua dar nu mai pictureaza banner-ul.
}
async function fetchSupabaseWinRate(){
  // Disabled — banner-ul foloseste acum loadLearningLeagues() (data din DB cu sample mare).
  return;
}
// Polling-ul vechi e dezactivat; loadLearningLeagues() ruleaza la 5min.


// ── MATCH TIME BADGE ──────────────────────────────────────────
function matchTimeBadge(sh,elapsed,extra){
  elapsed=elapsed||0;
  // Bug fix: prelungiri din API-Football vin în status.extra (separat de elapsed).
  // Fallback istoric: elapsed > 45/90 (când API întoarce direct elapsed inflated).
  extra=(typeof extra==='number'&&extra>0)?extra:0;
  if(sh==='1H'){
    if(extra>0)         return{dot:true,c:'#f97316',t:"R1 · "+elapsed+"+"+extra+"'"};
    if(elapsed<=45)     return{dot:true,c:'#22c55e',t:"R1 · "+elapsed+"'"};
    return{dot:true,c:'#f97316',t:"R1 · 45+"+(elapsed-45)+"'"};
  }
  if(sh==='HT')return{dot:false,c:'#eab308',t:'PAUZĂ · HT'};
  if(sh==='2H'){
    if(extra>0)         return{dot:true,c:'#f97316',t:"R2 · "+elapsed+"+"+extra+"'"};
    if(elapsed<=90)     return{dot:true,c:'#3b82f6',t:"R2 · "+elapsed+"'"};
    return{dot:true,c:'#f97316',t:"R2 · 90+"+(elapsed-90)+"'"};
  }
  if(sh==='ET'){
    var et=extra>0?elapsed+"+"+extra:elapsed;
    return{dot:true,c:'#ef4444',t:"EXTRA · "+et+"'"};
  }
  if(sh==='P')return{dot:true,c:'#a855f7',t:'PENALTYURI'};
  if(sh==='FT'||sh==='AET'||sh==='PEN')return{dot:false,c:'#6b7280',t:'FINAL'};
  if(elapsed>0){
    var generic=extra>0?elapsed+"+"+extra+"'":elapsed+"'";
    return{dot:true,c:'var(--ac)',t:generic};
  }
  return{dot:false,c:'var(--mu)',t:sh||'—'};
}

// Helper: format minut + extra ("45+2'" sau "45'"). Folosit pentru evenimente.
function fmtMinute(elapsed,extra){
  if(!elapsed&&elapsed!==0)return '';
  if(typeof extra==='number'&&extra>0)return elapsed+"+"+extra+"'";
  return elapsed+"'";
}


// ── OVERSCROLL BLOCAT (anti pull-to-refresh nativ) ────────────
document.body.style.overscrollBehavior='none';
document.documentElement.style.overscrollBehavior='none';

// ── PULL-TO-REFRESH cu indicator (trage în jos la top → refresh) ──
// La topul containerului activ (pagina SAU cartonașul/modalul deschis), tragerea
// în jos arată un spinner (ca în app native); la eliberare peste prag → refresh.
// Funcționează și în cartonașe (md/tp/wc) — refresh datele modalului respectiv.
var _ptr={startY:0,pulling:false,lastDy:0,threshold:70,refresh:null};

// Modale secundare unde NU vrem pull-refresh (rămân blocate).
function _ptrBlockedOverlay(){
  var ma=document.getElementById('ma-overlay');
  if(ma&&ma.style.display&&ma.style.display!=='none')return true;
  var wcm=document.getElementById('wc-match-modal');
  if(wcm&&wcm.classList.contains('open'))return true;
  return false;
}
// Contextul activ: scroller-ul + funcția de refresh.
// Cartonaș meci (md) / pagină echipă (tp) / hub WC (wc) → refresh datele lor;
// altfel → pagina principală (tab-ul curent).
function _ptrContext(){
  var md=document.getElementById('md-overlay');
  if(md&&md.classList.contains('open'))
    return {el:document.getElementById('md-body'), refresh:function(){ if(typeof mdPullRefresh==='function')mdPullRefresh(); }};
  var dp=document.getElementById('dp-overlay');
  if(dp&&dp.classList.contains('open')&&window.txm)
    return {el:document.getElementById('dp-page-body'), refresh:function(){ txm.refresh(); }};
  var hs=document.getElementById('hs-overlay');
  if(hs&&hs.classList.contains('open')&&window.hsRefresh)
    return {el:document.getElementById('hs-body'), refresh:hsRefresh};
  var tp=document.getElementById('tp-overlay');
  if(tp&&tp.classList.contains('open'))
    return {el:document.getElementById('tp-body'), refresh:function(){ if(typeof tpFetch==='function')tpFetch(); }};
  var wc=document.getElementById('wc-overlay');
  if(wc&&wc.classList.contains('open'))
    return {el:document.getElementById('wc-body'), refresh:function(){ if(typeof wcFetch==='function')wcFetch(); }};
  return {el:document.getElementById('page'), refresh:refreshCurrentPage};
}
function _ptrActiveTab(){
  var tabs=['live','pre','poly','fav','gen','sim'];
  for(var i=0;i<tabs.length;i++){
    var nb=document.getElementById('nav-'+tabs[i]);
    if(nb&&nb.classList.contains('active'))return tabs[i];
  }
  return null;
}
function refreshCurrentPage(){
  var t=_ptrActiveTab();
  // Tras în jos = refresh cerut de utilizator → ligile deschise se strâng (ca în Aloha-Bot)
  if((t==='live'||t==='poly')&&typeof loadLive==='function'){
    leagueCollapseAll('live_collapse_');
    if(ST&&ST.ms&&ST.ms.length)renderMatches();
    loadLive();
  }
  else if(t==='pre'&&typeof pmReload==='function')pmReload();
  else if(t==='fav'&&typeof favRefresh==='function')favRefresh();
  else if(t==='gen'&&typeof gnRefresh==='function')gnRefresh();
  else if(t==='sim'){ if(typeof simCollapse==='function')simCollapse(); /* calcul local — nu reîncarcă pagina */ }
  else window.location.reload();
}
function showPullSpinner(dy){
  var el=document.getElementById('pull-refresh');if(!el)return;
  var p=Math.min(dy/_ptr.threshold,1);                 // 0..1
  el.style.opacity=p;
  el.style.transform='translateX(-50%) translateY('+Math.min(dy*0.45,46)+'px) scale('+(0.4+0.6*p)+')';
}
function hidePullSpinner(){
  var el=document.getElementById('pull-refresh');if(!el)return;
  el.style.opacity='0';
  el.style.transform='translateX(-50%) translateY(0) scale(0.4)';
}
function triggerPullRefresh(){
  var el=document.getElementById('pull-refresh');
  if(el){ el.style.opacity='1'; el.style.transform='translateX(-50%) translateY(46px) scale(1)'; }
  if(typeof _ptr.refresh==='function')_ptr.refresh(); else refreshCurrentPage();
  setTimeout(hidePullSpinner,800);
}

document.addEventListener('touchstart',function(e){
  if(_ptrBlockedOverlay()){_ptr.pulling=false;return;}
  var ctx=_ptrContext();
  if(ctx.el && ctx.el.scrollTop<=0){
    _ptr.startY=e.touches[0].clientY;_ptr.pulling=true;_ptr.lastDy=0;_ptr.refresh=ctx.refresh;
  }
},{passive:true});

document.addEventListener('touchmove',function(e){
  if(!_ptr.pulling)return;
  if(_ptrBlockedOverlay()){_ptr.pulling=false;hidePullSpinner();return;}
  var dy=e.touches[0].clientY-_ptr.startY;
  _ptr.lastDy=dy;
  if(dy>0){ showPullSpinner(dy); }
  else { _ptr.lastDy=0; hidePullSpinner(); }
},{passive:true});

document.addEventListener('touchend',function(){
  if(!_ptr.pulling)return;
  _ptr.pulling=false;
  var dy=_ptr.lastDy;_ptr.lastDy=0;
  // la topul paginii + tras în jos cel puțin pragul → refresh cu spinner
  if(dy>=_ptr.threshold){ triggerPullRefresh(); }
  else { hidePullSpinner(); }
},{passive:true});

setInterval(function(){var ov=document.getElementById("dp-overlay");if(ov&&ov.classList.contains("open"))dpRenderPage();},60000);

setInterval(function(){document.querySelectorAll(".dp-cd").forEach(function(e){var d=+e.getAttribute("data-ko")-Date.now();if(d<=0){e.textContent="LIVE";e.style.color="#ef4444";}else{e.textContent=_dpCd(d);e.style.color=d<1800000?"#ef4444":"#3b82f6";}});},1000);

// ── λ minim, ales în Ponturi (transmit.js): pragul pentru „λ bun” pe toate ecranele. Ținut minte pe telefon, ca să fie corect din prima clipă. ──
var _lamMin=0;
function lamMin(){if(!_lamMin){try{_lamMin=parseFloat(localStorage.getItem('aloha_lam_min'))||0;}catch(e){}if(!(_lamMin>=2&&_lamMin<=5))_lamMin=2.9;}return _lamMin;}
function lamTxt(v){v=v==null?lamMin():Number(v);return (Math.abs(v*10-Math.round(v*10))>1e-6?v.toFixed(2):v.toFixed(1)).replace('.',',');}
function setLamMin(v){
  if(!(v>0)||v===lamMin())return;
  _lamMin=v;try{localStorage.setItem('aloha_lam_min',v);}catch(e){}
  window.dispatchEvent(new Event('lam-min'));
}
