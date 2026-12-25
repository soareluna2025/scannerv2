// AlohaScan — app-ui.js
// Extras din index.html (Sprint 3 Pas 2, 28.05.2026)
// WebSocket/Connect, render LIVE cards, PRE-MECI, MATCH DETAIL modal
// Depinde de: app-state.js

// ── WEBSOCKET / CONNECT ───────────────────────────────────────
var _autoIt=null;
var _ws=null;
var _wsReconnectTimer=null;
var _wsHeartbeat=null;
var _wsReconnectDelay=1000;
var _wsMaxDelay=30000;
var _wsLastMsg=0;             // FIX 1: timestamp ultim mesaj WS — gate polling redundant

var _staleMark=false;         // true când ultimul răspuns /api/football a fost eroare → ecranul poate fi vechi
var _wsWatchdog=null;
// Listă goală tranzitorie (API/scanner întoarce 0 meciuri o clipă) NU golește ecranul;
// se acceptă doar dacă rămâne goală >90s consecutiv.
var _emptySince=0;
function _ignoreEmpty(n){
  if(n>0){_emptySince=0;return false;}
  if(!ST.ms.length)return false;
  if(!_emptySince)_emptySince=Date.now();
  return Date.now()-_emptySince<90000;
}
function updateWSState(state){
  var dot=document.getElementById('ws-dot');
  var lbl=document.getElementById('ws-label');
  var ind=document.getElementById('ws-indicator');
  if(!dot)return;
  ind.style.display='flex';
  dot.className='ws-dot '+state;
  lbl.textContent=_staleMark?'VECHI':state==='connected'?'RT':state==='connecting'?'...':'OFF';
}

// ── REZILIENȚĂ LIVE: serverul trimite TICK la 10s; tăcere >35s = conexiune moartă ──
var _WS_DEAD_MS=35000;
function _wsForceReconnect(){
  var old=_ws;_ws=null;
  if(old){old.onopen=old.onmessage=old.onclose=old.onerror=null;try{old.close();}catch(_){}}
  if(_wsHeartbeat){clearInterval(_wsHeartbeat);_wsHeartbeat=null;}
  if(_wsReconnectTimer){clearTimeout(_wsReconnectTimer);_wsReconnectTimer=null;}
  _wsReconnectDelay=1000;
  connectWS();
}
function _wsResume(){
  mdPoll();                                                // ecranul meciului, dacă e deschis
  if(!ST.connected||document.hidden)return;
  loadLive();                                              // stare completă imediat (nu așteaptă WS)
  var dead=!_ws||_ws.readyState>1||(Date.now()-_wsLastMsg>_WS_DEAD_MS);
  if(dead){_wsForceReconnect();return;}
  try{_ws.send(JSON.stringify({type:'SYNC'}));}catch(_){_wsForceReconnect();}   // cere starea completă
}
document.addEventListener('visibilitychange',function(){if(!document.hidden)_wsResume();});
window.addEventListener('pageshow',function(){_wsResume();});
window.addEventListener('online',function(){_wsResume();});
window.addEventListener('focus',function(){_wsResume();});

function connectWS(){
  if(_ws&&(_ws.readyState===0||_ws.readyState===1))return;
  updateWSState('connecting');
  var proto=location.protocol==='https:'?'wss':'ws';
  var ws=_ws=new WebSocket(proto+'://'+location.host);
  _wsLastMsg=Date.now();       // fereastra de grație pt noua conexiune (primește LIVE_UPDATE complet la open)
  _ws.onopen=function(){
    _wsReconnectDelay=1000;
    if(_wsReconnectTimer){clearTimeout(_wsReconnectTimer);_wsReconnectTimer=null;}
    updateWSState('connected');
    if(_wsHeartbeat)clearInterval(_wsHeartbeat);
    _wsHeartbeat=setInterval(function(){
      if(_ws&&_ws.readyState===WebSocket.OPEN)_ws.send(JSON.stringify({type:'PING'}));
    },25000);
  };
  _ws.onmessage=function(ev){
    _wsLastMsg=Date.now();
    try{
      var msg=JSON.parse(ev.data);
      if(msg.type==='LIVE_UPDATE'&&msg.payload&&Array.isArray(msg.payload.matches)){
        if(_ignoreEmpty(msg.payload.matches.length))return;
        var _ed={};var _ngPrev={};var _ng15Prev={};ST.ms.forEach(function(m){
          var fid=m.fixture&&m.fixture.id;
          if(m.enrichData)_ed[fid]=m.enrichData;
          if(typeof m._ng==='number')_ngPrev[fid]=m._ng;
          if(typeof m._ng15==='number')_ng15Prev[fid]=m._ng15;
        });
        ST.ms=msg.payload.matches.map(function(m){
          var fid=m.fixture&&m.fixture.id;
          if(m._ng===undefined && _ngPrev[fid]!==undefined) m._ng=_ngPrev[fid];
          if(m._ng15===undefined && _ng15Prev[fid]!==undefined) m._ng15=_ng15Prev[fid];
          m._s=calcScore(m);
          var e=_ed[fid];if(e)m.enrichData=e;
          return m;
        });
        renderMatches();updateStats();trackWR();genUpdateBadge();
        mdSyncLive();
      } else if(msg.type==='LIVE_DELTA'&&msg.payload&&Array.isArray(msg.payload.changed)){
        var _ed={};var _ngPrev={};var _ng15Prev={};ST.ms.forEach(function(m){
          var fid=m.fixture&&m.fixture.id;
          if(m.enrichData)_ed[fid]=m.enrichData;
          if(typeof m._ng==='number')_ngPrev[fid]=m._ng;
          if(typeof m._ng15==='number')_ng15Prev[fid]=m._ng15;
        });
        msg.payload.changed.forEach(function(m){
          var fid=m.fixture&&m.fixture.id;
          if(m._ng===undefined && _ngPrev[fid]!==undefined) m._ng=_ngPrev[fid];
          if(m._ng15===undefined && _ng15Prev[fid]!==undefined) m._ng15=_ng15Prev[fid];
          m._s=calcScore(m);
          var ed=_ed[fid];if(ed)m.enrichData=ed;
          var idx=ST.ms.findIndex(function(x){return x.fixture&&x.fixture.id===fid;});
          if(idx>=0)ST.ms[idx]=m; else ST.ms.push(m);
        });
        // [P02] REMOVAL: scoate instant din lista LIVE meciurile terminate/ieșite.
        if(Array.isArray(msg.payload.removed)&&msg.payload.removed.length){
          var _rem={};msg.payload.removed.forEach(function(r){var rid=(r&&r.id!=null)?r.id:r;_rem[rid]=1;});
          var _after=ST.ms.filter(function(x){return !(x.fixture&&_rem[x.fixture.id]);});
          // Gardă: o „removal" care ar goli TOATĂ lista (≥3 meciuri) e suspectă → așteptăm LIVE_UPDATE-ul complet (≤30s)
          if(!(_after.length===0&&ST.ms.length>=3))ST.ms=_after;
        }
        renderMatches();updateStats();
        mdSyncLive();
        if(msg.payload.ts)document.getElementById('s-upd').textContent=new Date(msg.payload.ts).toTimeString().slice(0,5);
      }
    }catch(_){}
  };
  _ws.onclose=function(){
    if(_ws!==ws)return;        // socket vechi (înlocuit de _wsForceReconnect) — nu atinge conexiunea nouă
    _ws=null;
    if(_wsHeartbeat){clearInterval(_wsHeartbeat);_wsHeartbeat=null;}
    if(ST.connected&&!_wsReconnectTimer){
      updateWSState('connecting');
      _wsReconnectTimer=setTimeout(function(){_wsReconnectTimer=null;connectWS();},_wsReconnectDelay);
      _wsReconnectDelay=Math.min(_wsReconnectDelay*2,_wsMaxDelay);
    }
  };
  _ws.onerror=function(){try{ws.close();}catch(_){}};
}

function toggleConn(){
  if(ST.connected){disconnect();return;}
  connect();
}
function connect(){
  var btn=document.getElementById('btn-conn');
  btn.textContent='Conectare...';btn.disabled=true;
  loadLive(function(ok){
    btn.disabled=false;
    if(ok){
      ST.connected=true;
      sessionStorage.setItem('wasConnected','1');
      document.getElementById('connect-area').style.display='none';
      document.getElementById('live-body').style.display='block';
      document.getElementById('live-badge').style.display='flex';
      document.getElementById('stats-bar').style.display='flex';
      document.getElementById('wr-bar').style.display='flex';
      fetchSupabaseWinRate();
      connectWS();
      if(_wsWatchdog)clearInterval(_wsWatchdog);
      _wsWatchdog=setInterval(function(){
        if(!ST.connected||document.hidden)return;
        if(!_ws||_ws.readyState>1||(Date.now()-_wsLastMsg>_WS_DEAD_MS))_wsForceReconnect();
      },5000);
      // FIX 1: polling REST redundant când WS conectat și activ recent.
      // Skip fetch /api/football dacă WS a primit un mesaj în ultimele 60s.
      _autoIt=setInterval(function(){
        var wsActive=_ws&&_ws.readyState===1&&(Date.now()-_wsLastMsg<60000);
        if(!wsActive)loadLive();
      },CFG.RI);
    } else {
      btn.textContent='CONECTARE';
    }
  });
}
function disconnect(){
  ST.connected=false;
  if(_ws){_ws.close();_ws=null;}
  if(_wsReconnectTimer){clearTimeout(_wsReconnectTimer);_wsReconnectTimer=null;}
  if(_wsHeartbeat){clearInterval(_wsHeartbeat);_wsHeartbeat=null;}
  _wsReconnectDelay=1000;
  clearInterval(_autoIt);
  if(_wsWatchdog){clearInterval(_wsWatchdog);_wsWatchdog=null;}
  sessionStorage.removeItem('wasConnected');
  document.getElementById('connect-area').style.display='';
  document.getElementById('btn-conn').textContent='CONECTARE';
  document.getElementById('btn-conn').classList.remove('connected');
  document.getElementById('live-body').style.display='none';
  document.getElementById('live-badge').style.display='none';
  document.getElementById('ws-indicator').style.display='none';
  document.getElementById('stats-bar').style.display='none';
  document.getElementById('wr-bar').style.display='none';
}

async function loadLive(cb){
  try{
    var r=await fetch('/api/football');
    if(!r.ok)throw new Error('HTTP '+r.status);
    var d=await r.json();
    if(d&&d._debug&&d._debug.error){         // API-Football a dat eroare → NU înlocui/golește ecranul, marchează „VECHI"
      _staleMark=true;updateWSState(_ws&&_ws.readyState===1?'connected':'connecting');
      if(cb)cb(ST.ms.length>0);
      return;
    }
    if(_staleMark){_staleMark=false;updateWSState(_ws&&_ws.readyState===1?'connected':'connecting');}
    var raw=Array.isArray(d.response)?d.response:(Array.isArray(d)?d:[]);
    var _ed={};ST.ms.forEach(function(m){if(m.enrichData)_ed[m.fixture&&m.fixture.id]=m.enrichData;});
    if(_ignoreEmpty(raw.length)){if(cb)cb(true);return;}
    ST.ms=raw.map(function(m){m._s=calcScore(m);var e=_ed[m.fixture&&m.fixture.id];if(e)m.enrichData=e;return m;});
    renderMatches();
    updateStats();
    trackWR();
    genUpdateBadge();
    mdSyncLive();
    if(cb)cb(true);
  }catch(e){
    console.error('loadLive',e);
    if(cb)cb(false);
  }
}

// ── STATS UPDATE ──────────────────────────────────────────────
function updateStats(){
  var rec=ST.ms.filter(function(m){return m._s&&m._s.ng>=CFG.MC;}).length;
  rec=Math.min(rec,CFG.MD);
  var topNg=ST.ms.reduce(function(mx,m){return Math.max(mx,(m._s&&m._s.ng)||0);},0);
  var now=new Date();
  document.getElementById('s-live').textContent=ST.ms.length;
  document.getElementById('s-rec').textContent=rec+'/'+CFG.MD;
  document.getElementById('s-ngp').textContent=topNg+'%';
  document.getElementById('s-upd').textContent=now.toTimeString().slice(0,5);
}

// ── RENDER MATCHES ────────────────────────────────────────────
function ngpColor(p){return p>=80?'#00d4a8':p>=60?'#ffd166':'#ff6b6b';}



// Wilson score interval — lower bound (proporție 0..1). Penalizează n mic:
// la 3/3 (100% brut) LB≈0.44, la 70/100 LB≈0.60. Folosit pt decizia badge-ului ⚡
// ca să nu arate „forte" ligi cu eșantion neconcludent. Strat pur de prezentare.
function wilsonLower(wins,n,z){
  z=z||1.96; n=+n||0; if(n<=0)return 0;
  var p=(+wins||0)/n, z2=z*z;
  var denom=1+z2/n;
  var centre=p+z2/(2*n);
  var margin=z*Math.sqrt((p*(1-p)+z2/(4*n))/n);
  var lb=(centre-margin)/denom;
  return lb<0?0:lb>1?1:lb;
}

function buildCardHtml(m,lgName){
  var s=m._s||{};var mk=s.mk||{};
  var hg=s.hg||0;var ag=s.ag||0;var mn=s.mn||0;var ng=s.ng||0;
  var hWin=hg>ag;var aWin=ag>hg;var c=ngpColor(ng);
  var flag=m.league&&m.league.flag?'<img src="'+m.league.flag+'" style="width:12px;height:9px;object-fit:cover;border-radius:2px;margin-right:4px;">':'';
  var fid2=m.fixture&&m.fixture.id||0;
  var hid2=m.teams&&m.teams.home&&m.teams.home.id||0;
  var aid2=m.teams&&m.teams.away&&m.teams.away.id||0;
  var lgId2=m.league&&m.league.id||0;
  var goodLg=GOOD_LEAGUES[lgId2];  // proven win rate >=75% pe Over 1.5
  var badLg=goodLg?null:BAD_LEAGUES[lgId2];  // win rate <=50%, evita
  var lgBadge='';
  // Badge ⚡ DOAR când Wilson lower-bound (95%) ≥ 70% — filtrează n mic fals-încrezător.
  var _glLB=goodLg?wilsonLower(Math.round(goodLg.wr*goodLg.n/100),goodLg.n):0;
  if(goodLg&&_glLB>=0.70)lgBadge='<span class="good-lg-badge" title="Liga cu '+goodLg.wr+'% win rate pe Over 1.5 (n='+goodLg.n+', Wilson LB: '+Math.round(_glLB*100)+'%)">⚡'+goodLg.wr+'%</span>';
  else if(badLg)lgBadge='<span class="bad-lg-badge" title="Liga slaba: doar '+badLg.wr+'% win rate pe Over 1.5 (n='+badLg.n+'). Evita.">⚠'+badLg.wr+'%</span>';
  var hRed=(m.events||[]).some(function(ev){return ev.type==='Card'&&(ev.detail==='Red Card'||ev.detail==='Second Yellow Card')&&ev.team&&ev.team.id===(m.teams&&m.teams.home&&m.teams.home.id);});
  var aRed=(m.events||[]).some(function(ev){return ev.type==='Card'&&(ev.detail==='Red Card'||ev.detail==='Second Yellow Card')&&ev.team&&ev.team.id===(m.teams&&m.teams.away&&m.teams.away.id);});
  var _sh=m.fixture&&m.fixture.status&&m.fixture.status.short||'';
  var _ex=m.fixture&&m.fixture.status&&m.fixture.status.extra;
  var _b=matchTimeBadge(_sh,mn,_ex);
  var o='';
  o+='<div class="card lc'+(goodLg?' card-good-lg':badLg?' card-bad-lg':'')+'" onclick="mdOpen('+fid2+','+hid2+','+aid2+',this)" style="cursor:pointer">';
  var _pmH=_pmInline(fid2,hg+ag);
  o+='<div class="card-league lc-head">';
  o+='<div class="league-name"><button class="star-btn'+(isFav(fid2)?' active':'')+'" onclick="event.stopPropagation();toggleFav('+fid2+',this)">'+(isFav(fid2)?'⭐':'☆')+'</button>'+flag+(lgName||'')+lgBadge+'</div>';
  var _r00=(typeof risk00Badge==='function')?risk00Badge(lgId2):'';
  o+='<div class="lc-right"><div class="card-minute">'+'<div class="lc-status">'+(_b.dot?'<span class="lc-live">LIVE</span><div class="min-dot" style="background:'+_b.c+'"></div>':'')+'<div class="min-val" style="color:'+_b.c+'">'+_b.t+'</div></div></div>'+_r00+'</div>';
  o+='</div>';
  o+='<div class="card-teams lc-teams">';
  var _hN=htmlEsc((m.teams&&m.teams.home&&m.teams.home.name)||'—'),_aN=htmlEsc((m.teams&&m.teams.away&&m.teams.away.name)||'—');
  o+='<div class="lc-row">'
    +'<div class="lc-team lc-h">'+tLogo(m.teams&&m.teams.home,30)+'<span class="lc-name">'+_hN+'</span>'+(hRed?'<span class="lc-red">🟥</span>':'')+'</div>'
    +'<div class="lc-score">'+mrScore(hg,ag)+'</div>'
    +'<div class="lc-team lc-a">'+(aRed?'<span class="lc-red">🟥</span>':'')+'<span class="lc-name">'+_aN+'</span>'+tLogo(m.teams&&m.teams.away,30)+'</div>'
    +'</div>';
  o+='<div class="lc-lam-row" data-lam="'+fid2+'">'+_preLamInner(fid2)+'</div>';   // λ pre-meci: gazda | total | oaspete (gol = ascuns)
  o+='</div>';
  o+='<div class="card-footer lc-foot">';
  var _ngOk0=(typeof s.ng==='number')&&mn>=10;
  o+='<div class="lc-ng'+(_ngOk0?'':' na')+'"><div class="ngp-row"><div class="ngp-label">Next Goal</div>';
  if(s.forte)o+='<div class="badge-forte">⚡ FORTE</div>';
  // [P21] „—" DOAR când lipsesc datele (ng absent) sau în primele 10 min (scanner
  // încă nesigur). Un NGP numeric real (inclusiv valori mici) se afișează ca atare,
  // nu mai e mascat de condiția ng===0.
  var _ngHas=(typeof s.ng==='number');
  var _ngShow=(!_ngHas||mn<10)?'—':(ng+'%');
  var _ngW=(!_ngHas||mn<10)?0:ng;
  o+='<div class="ngp-pct" style="color:'+c+'">'+_ngShow+'</div></div>';
  o+='<div class="ngp-bar"><div class="ngp-fill" style="width:'+_ngW+'%;background:'+c+'"></div></div>';
  o+='</div>';
  var tg=hg+ag;var _cc=(m.league&&m.league.country||'').substring(0,3).toUpperCase();
  var ed=m.enrichData||null;
  // [P24] O SINGURĂ sursă pentru Over: valoarea din enrich când există; recalculul frontend
  // (mk) rămâne DOAR ca fallback când enrich lipsește. [P06] pctTxt → niciodată undefined%/NaN%.
  var _mov=function(ev,fb){ return pctTxt((ed&&ed[ev]!=null)?ed[ev]:fb); };
  // O SINGURĂ piață: următoarea linie după scor (0-0→Over 0.5, 1-0→Over 1.5, 7-5→Over 12.5).
  // Sursele rămân cele de până acum: enrich (1.5/2.5) cu fallback mk; de la 4 goluri în sus,
  // „încă un gol" = mk.over05 (aceeași formulă mkt(1,lr), need=1).
  var _nxLine=(tg+0.5).toFixed(1);
  var _nxVal=(tg===0)?pctTxt(mk.over05):(tg===1)?_mov('over15Prob',mk.over15):(tg===2)?_mov('over25Prob',mk.over25):(tg===3)?pctTxt(mk.over35):pctTxt(mk.over05);
  o+='<div class="markets lc-mk">';
  o+='<div class="mkt">Over '+_nxLine+' <span>'+_nxVal+'</span></div>';
  o+=_pmH;   // Polymarket (preț Over 0.5 peste insignă; „—" dacă s-a marcat deja gol) între piață și țară
  if(_cc)o+='<div class="mkt" style="color:var(--mu)">('+_cc+')</div>';
  o+='</div>';
  if(ed){
    o+='<div class="lc-enr">';
    var ec=function(v){return v==null?'#888':v>=70?'#22c55e':v>=50?'#f59e0b':'#ef4444';};
    var _x=p1x2(ed);if(_x)o+='<div class="enrich-row hda-row"><span class="hda-h" style="color:'+ec(_x.h)+'">H:'+pctTxt(_x.h)+'</span><span class="hda-d" style="color:'+ec(_x.d)+'">D:'+pctTxt(_x.d)+'</span><span class="hda-a" style="color:'+ec(_x.a)+'">A:'+pctTxt(_x.a)+'</span></div>';
    o+='<div class="enrich-row">';
    // [P24] O1.5 nu se mai dublează aici — apare o singură dată în „markets" (din enrich).
    if(ed.ggProb!=null)o+='<span class="enr" style="color:'+ec(ed.ggProb)+'">GG '+pctTxt(ed.ggProb)+'</span>';
    o+=_lamV2Span(fid2,'color:var(--mu2)','λ ','','enr');   // λ v2 total (exclusiv v2; gol dacă lipsește)
    // Badge LOW/MED/HIGH derivat din confidenceScore (pragurile noi 70/55)
    if(ed.confidenceScore!=null){
      var _cs=ed.confidenceScore;
      var _cb=_cs>=70?'HIGH':_cs>=55?'MED':'LOW';
      o+='<span class="badge-conf '+_cb+'">'+_cb+'</span>';
    }
    o+='</div>';
    o+='<div class="enrich-row">';
    if(ed.homeScoreRate!=null)o+='<span class="enr" style="color:'+ec(ed.homeScoreRate)+'">Gazde '+ed.homeScoreRate+'%</span>';
    if(ed.awayScoreRate!=null)o+='<span class="enr" style="color:'+ec(ed.awayScoreRate)+'">Oaspeti '+ed.awayScoreRate+'%</span>';
    o+='</div>';
    o+='</div>';
  }
  o+='</div></div>';
  return o;
}

// ── GRUPARE PE COMPETIȚII (LIVE + PRE-MECI) ───────────────────────────────
// Grupează meciuri după league_id+name+country, sortat alfabetic country→leagueName.
// `confOf(m)` = funcție care întoarce confidence-ul meciului (sursă diferită LIVE/PM).
function groupMatchesByLeague(matches, confOf){
  var groups={};
  matches.forEach(function(m){
    var lg=m.league||{};
    var lid=lg.id||0;
    var country=(lg.country||'').trim()||'OTHER';
    var key=lid+'|'+country;
    if(!groups[key]){
      groups[key]={
        country:country, leagueName:lg.name||'—', leagueId:lid,
        leagueLogo:lg.logo||(lid?('https://media.api-sports.io/football/leagues/'+lid+'.png'):''),
        matches:[], hasTopPick:false, maxConfidence:0,
      };
    }
    var g=groups[key];
    g.matches.push(m);
    var c=(typeof confOf==='function')?(confOf(m)||0):0;
    if(c>g.maxConfidence)g.maxConfidence=c;
    if(m._topPick||c>=75)g.hasTopPick=true;
  });
  return Object.keys(groups).map(function(k){return groups[k];}).sort(function(a,b){
    // 'OTHER' mereu ultimul
    var ao=a.country==='OTHER',bo=b.country==='OTHER';
    if(ao&&!bo)return 1; if(bo&&!ao)return -1;
    if(a.country!==b.country)return a.country.localeCompare(b.country);
    return a.leagueName.localeCompare(b.leagueName);
  });
}

// Construiește headerul unei competiții. storageKey = 'live_collapse_' | 'pm_collapse_'.
function buildLeagueHeader(group, storageKey){
  var collapsed = localStorage.getItem(storageKey+group.leagueId)!=='0'; // default colasat
  var flag=(typeof countryToFlag==='function'?countryToFlag(group.country):'')||'🏳️';
  var ind = group.hasTopPick ? '<span class="league-group-indicator">🟢</span>'
          : group.maxConfidence>=60 ? '<span class="league-group-indicator">🟡</span>' : '';
  var country=(group.country==='OTHER'?'OTHER':group.country).toUpperCase();
  var h='<div class="league-group-header'+(collapsed?'':' expanded')+'" data-lid="'+group.leagueId+'" '+
    'onclick="toggleLeagueGroup(this,\''+storageKey+'\','+group.leagueId+')">';
  h+='<span class="league-group-flag">'+flag+'</span>';
  h+='<span class="league-group-country">'+htmlEsc(country)+'</span>';
  h+='<span class="league-group-name">'+htmlEsc(group.leagueName)+'</span>';
  h+=ind;
  h+='<span class="league-group-count">'+group.matches.length+(group.matches.length===1?' meci':' meciuri')+'</span>';
  h+='<span class="league-group-chevron">▼</span>';
  h+='</div>';
  return { html:h, collapsed:collapsed };
}

// Rândul de ligă din PRE-MECI (25.12.2026): nume; țară + ora primului meci care urmează; etichete; număr meciuri.
// Albastru = meciuri pe Polymarket; „TOP n" = meciuri TOP PICK; fără TOP PICK, „75%+"/„60%+" = cea mai mare încredere din ligă.
// Clasele/atributele comune rămân (toggleLeagueGroup funcționează la fel). LIVE folosește în continuare buildLeagueHeader.
var PM_ICON='<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="M4 5l16-2v8L4 13zM4 13l16-2v8L4 21z"/></svg>';
function buildPmLeagueRow(group){
  var collapsed=localStorage.getItem('pm_collapse_'+group.leagueId)!=='0';
  var ms=group.matches,now=Date.now();
  var top=ms.filter(function(m){return m._topPick;}).length;
  var pm=ms.filter(function(m){return m.polymarket_slug;}).length;
  var next=ms.filter(function(m){return new Date(m.fixture.date).getTime()>now;})[0]||ms[0];
  var d=new Date(next.fixture.date),t=isNaN(d.getTime())?'':d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  var flag=(typeof countryToFlag==='function'?countryToFlag(group.country,22):'')||'🏳️';
  var c=group.maxConfidence;
  var tag=top?'<span class="lgr-p top">TOP '+top+'</span>':c>=75?'<span class="lgr-p top">75%+</span>':c>=60?'<span class="lgr-p mid">60%+</span>':'';
  var h='<div class="league-group-header lgr'+(collapsed?'':' expanded')+'" data-lid="'+group.leagueId+'" onclick="toggleLeagueGroup(this,\'pm_collapse_\','+group.leagueId+')">'
    +'<span class="league-group-flag">'+flag+'</span>'
    +'<span class="lgr-n"><b>'+htmlEsc(group.leagueName)+'</b><small>'+htmlEsc(group.country==='OTHER'?'Altele':group.country.replace(/-/g,' '))+(t?' · <i>'+t+'</i>':'')+'</small></span>'
    +(pm?'<span class="lgr-p pm" aria-label="'+pm+' pe Polymarket">'+PM_ICON+pm+'</span>':'')+tag
    +'<span class="lgr-c" aria-label="'+ms.length+(ms.length===1?' meci':' meciuri')+'">'+ms.length+'</span>'
    +'<svg class="league-group-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></div>';
  return {html:h,collapsed:collapsed};
}

// Rândul de ligă din LIVE (25.12.2026): același stil ca în Pre-meci; dedesubt țara și câte meciuri sunt încă 0–0.
function buildLiveLeagueRow(group){
  var collapsed=localStorage.getItem('live_collapse_'+group.leagueId)!=='0',ms=group.matches,lk=window._pmLinks||{};
  var pm=ms.filter(function(m){return m.fixture&&lk[m.fixture.id];}).length;
  var z=ms.filter(function(m){var g=m.goals||{};return !(g.home||0)&&!(g.away||0);}).length;
  var flag=(typeof countryToFlag==='function'?countryToFlag(group.country,22):'')||'🏳️';
  var h='<div class="league-group-header lgr'+(collapsed?'':' expanded')+'" data-lid="'+group.leagueId+'" onclick="toggleLeagueGroup(this,\'live_collapse_\','+group.leagueId+')">'
    +'<span class="league-group-flag">'+flag+'</span>'
    +'<span class="lgr-n"><b>'+htmlEsc(group.leagueName)+'</b><small>'+htmlEsc(group.country==='OTHER'?'Altele':group.country.replace(/-/g,' '))+(z?' · <i>'+z+(z===1?' meci':' meciuri')+' la 0–0</i>':'')+'</small></span>'
    +(pm?'<span class="lgr-p pm" aria-label="'+pm+' pe Polymarket">'+PM_ICON+pm+'</span>':'')
    +'<span class="lgr-c" aria-label="'+ms.length+(ms.length===1?' meci':' meciuri')+'">'+ms.length+'</span>'
    +'<svg class="league-group-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></div>';
  return {html:h,collapsed:collapsed};
}
function liveCard(m){
  var f=m.fixture.id,on=isFav(f);
  return lvCardHtml(m,'<button type="button" class="star-btn'+(on?' active':'')+'" aria-label="Preferate" onclick="event.stopPropagation();toggleFav('+f+',this)">'+(on?'⭐':'☆')+'</button>');
}

// Toggle expand/collapse + persistă în localStorage ('0'=expanded, altfel colasat).
function toggleLeagueGroup(headerEl, storageKey, leagueId){
  var body=headerEl.nextElementSibling;
  var willExpand=headerEl.classList.contains('expanded')?false:true;
  headerEl.classList.toggle('expanded', willExpand);
  if(body&&body.classList.contains('league-group-body')){
    body.classList.toggle('collapsed', !willExpand);
  }
  localStorage.setItem(storageKey+leagueId, willExpand?'0':'1');
  if(willExpand&&storageKey==='pm_collapse_'&&_pmFutDay())pmFutLeague(leagueId);
}

// Eticheta de status pt rândul simplu de meci în grup (FT scor / NS oră / live scor+minut).
// Întoarce HTML string. Folosit în buildPmCard (PRE-MECI) — cardurile mari (buildCardHtml)
// au deja propria afișare, NEATINSE.
function matchStatusLabel(m){
  var sh=m.fixture&&m.fixture.status&&m.fixture.status.short||'NS';
  var hg=m.goals?(m.goals.home==null?null:m.goals.home):null;
  var ag=m.goals?(m.goals.away==null?null:m.goals.away):null;
  var FT=['FT','AET','PEN'], LIVE=['1H','2H','HT','ET','BT','P'];
  if(FT.indexOf(sh)>=0 && hg!=null && ag!=null){
    var hc=hg>ag?'#22c55e':hg<ag?'#ef4444':'var(--tx)';
    var ac=ag>hg?'#22c55e':ag<hg?'#ef4444':'var(--tx)';
    return '<span style="font-weight:700"><span style="color:'+hc+'">'+hg+'</span> - <span style="color:'+ac+'">'+ag+'</span></span> · FT';
  }
  if(LIVE.indexOf(sh)>=0){
    var mn=m.fixture&&m.fixture.status?m.fixture.status.elapsed||0:0;
    var sc=(hg!=null&&ag!=null)?(hg+' - '+ag):'0 - 0';
    var lbl=(sh==='HT')?"HT":(mn+"'");
    return '<span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:#ef4444;margin-right:5px;animation:livePulse 1s infinite;vertical-align:middle"></span>'+
      '<span style="font-weight:700;color:#ef4444">'+sc+'</span> · '+lbl;
  }
  // NS / TBD / altele → oră (cum era)
  var t=m.fixture&&m.fixture.date?new Date(m.fixture.date).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'—';
  return '🕐 '+t+(sh==='NS'?' · NS':'');
}

function renderMatches(){
  if(typeof wcRenderFeatured==='function')wcRenderFeatured();  // card featured WC sus pe LIVE
  if(typeof renderPoly==='function')renderPoly();               // tab PolyMarket (aceleași cartonașe, doar cu etichetă)
  var _tf=document.getElementById('tab-fav');
  if(_tf&&_tf.classList.contains('active')&&typeof renderFavs==='function')renderFavs();   // Preferate: scor/minut live la zi
  var ms=ST.ms.filter(function(m){
    if(ST.score!=='all'){
      var hg=m.goals?m.goals.home||0:0;
      var ag=m.goals?m.goals.away||0:0;
      var key=hg+'-'+ag;if(key!==ST.score)return false;
    }
    return true;
  });
  // build score chips
  var counts={};
  ST.ms.forEach(function(m){
    var k=(m.goals?m.goals.home||0:0)+'-'+(m.goals?m.goals.away||0:0);
    counts[k]=(counts[k]||0)+1;
  });
  var sc=document.getElementById('score-chips');
  var allActive=ST.score==='all';
  var html='<div class="score-chip'+(allActive?' active':'')+'" onclick="filterScore(this,\'all\')">Toate ('+ST.ms.length+')</div>';
  Object.keys(counts).sort().forEach(function(k){
    var active=ST.score===k;
    html+='<div class="score-chip'+(active?' active':'')+'" onclick="filterScore(this,\''+k+'\')">'+k+' ('+counts[k]+')</div>';
  });
  sc.innerHTML=html;

  var list=document.getElementById('match-list');

  if(!ms.length){
    // Lista goală e REALĂ (erorile API sunt filtrate în loadLive) → curăță cardurile vechi.
    list.innerHTML='<div class="empty"><div class="empty-icon">⚽</div><div class="empty-t">Niciun meci</div><div class="empty-s">Nu există meciuri pentru filtrele selectate</div></div>';
    return;
  }

  // GRUPARE PE COMPETIȚII — colasate by default, expandabile (stare în localStorage).
  // Confidence live din cache-ul de enrich (_genLiveEnrich), pt indicatorul de grup.
  var confLive=function(m){
    var fid=m.fixture&&m.fixture.id;
    var e=(typeof _genLiveEnrich!=='undefined'&&_genLiveEnrich&&_genLiveEnrich[fid])
        ||(typeof _pmEnrich!=='undefined'&&_pmEnrich&&_pmEnrich[fid]);
    return e?e.confidenceScore:0;
  };
  var groups=groupMatchesByLeague(ms, confLive);
  var html='';
  groups.forEach(function(g){
    // sortare meciuri în grup: cel mai recent început sus
    g.matches.sort(function(a,b){return new Date(b.fixture?.date||0)-new Date(a.fixture?.date||0);});
    var hdr=buildLiveLeagueRow(g);
    html+=hdr.html;
    // Cardurile sunt MEREU construite; collapse = CSS display:none (toggle fără re-render).
    html+='<div class="league-group-body'+(hdr.collapsed?' collapsed':'')+'">';
    g.matches.forEach(function(m){ html+=liveCard(m); });
    html+='</div>';
  });

  var sy=document.getElementById('page').scrollTop;
  list.innerHTML=html;
  document.getElementById('page').scrollTop=sy;
}


// ── TAB POLYMARKET ────────────────────────────────────────────
// Aceleași cartonașe ca în LIVE (buildCardHtml), DOAR meciurile cu eticheta Polymarket
// (fixture_id prezent în window._pmLinks, harta din /api/polymarket-links — aceeași sursă ca insigna din LIVE).
function renderPoly(){
  var tab=document.getElementById('tab-poly');
  var list=document.getElementById('poly-list');
  if(!tab||!list||!tab.classList.contains('active'))return;   // randăm doar cât tab-ul e vizibil
  if(!ST.connected){
    list.innerHTML='<div class="empty"><div class="empty-icon">🎯</div><div class="empty-t">PolyMarket</div><div class="empty-s">Conectează-te la LIVE ca să vezi meciurile cu etichetă Polymarket</div>'
      +'<button class="btn-connect" style="margin-top:14px" onclick="connect()">CONECTARE</button></div>';
    return;
  }
  var links=window._pmLinks||{};
  var ms=ST.ms.filter(function(m){var f=m.fixture&&m.fixture.id;return f&&links[f];});
  if(!ms.length){
    list.innerHTML='<div class="empty"><div class="empty-icon">🎯</div><div class="empty-t">Niciun meci</div><div class="empty-s">Acum nu există meciuri live cu etichetă Polymarket</div></div>';
    return;
  }
  ms.sort(function(a,b){return new Date((b.fixture&&b.fixture.date)||0)-new Date((a.fixture&&a.fixture.date)||0);});   // ca în LIVE: cel mai recent început sus
  var html='<div class="lv-h"><b>'+ms.length+(ms.length===1?' meci live':' meciuri live')+'</b><small>pe Polymarket</small></div>';
  ms.forEach(function(m){html+=liveCard(m);});
  var pg=document.getElementById('page');var sy=pg?pg.scrollTop:0;
  list.innerHTML=html;
  if(pg)pg.scrollTop=sy;
}

// ── PRE-MECI ──────────────────────────────────────────────────
var PM_SENT=new Set();var PM_LOADED=false;
var _pmMatches=[];
var _pmFutLoad=false;
var _pmFut=[];   // meciurile zilei VIITOARE alese în calendar; _pmMatches rămâne mereu „azi" (îl folosesc și Generator, Favorite)
function _pmFutDay(){return typeof PM_DATE==='string'&&!!PM_DATE&&PM_DATE>pmTodayStr();}
function _pmList(){return _pmFutDay()?_pmFut:_pmMatches;}
var _pmEnrich={};
// [M1] timestamp ultimul fetch /api/enrich per fixture — la refresh live silent
// NU re-fetch dacă <60s (enrich are oricum cache server-side de 60s live).
var _enrichFetchTs={};

function enrichUrl(hid,aid,m){
  var u='/api/enrich?h='+hid+'&a='+aid;
  if(m&&m.fixture&&m.fixture.id){
    u+='&fid='+m.fixture.id;
    u+='&hn='+encodeURIComponent((m.teams&&m.teams.home&&m.teams.home.name)||'');
    u+='&an='+encodeURIComponent((m.teams&&m.teams.away&&m.teams.away.name)||'');
    u+='&lg='+encodeURIComponent((m.league&&m.league.name)||'');
    u+='&lgid='+((m.league&&m.league.id)||0);
    u+='&dt='+encodeURIComponent((m.fixture&&m.fixture.date)||'');
    // Pass live stats so enrich can calculate dynamic lambda
    var sh=m.fixture&&m.fixture.status&&m.fixture.status.short||'NS';
    var live=['1H','2H','HT','ET','BT','P','LIVE','INT'].indexOf(sh)>=0;
    if(live){
      u+='&elapsed='+(m.fixture.status.elapsed||0);
      u+='&hg='+(m.goals&&m.goals.home!=null?m.goals.home:0);
      u+='&ag='+(m.goals&&m.goals.away!=null?m.goals.away:0);
      var hSt=(m.statistics&&m.statistics[0]&&m.statistics[0].statistics)||[];
      var aSt=(m.statistics&&m.statistics[1]&&m.statistics[1].statistics)||[];
      var soth=hSt.find(function(s){return s.type==='Shots on Goal';});
      var sota=aSt.find(function(s){return s.type==='Shots on Goal';});
      u+='&soth='+(soth&&soth.value!=null?soth.value:0);
      u+='&sota='+(sota&&sota.value!=null?sota.value:0);
      var hDA=hSt.find(function(s){return s.type==='Dangerous Attacks';});
      var aDA=aSt.find(function(s){return s.type==='Dangerous Attacks';});
      u+='&da='+((hDA&&hDA.value!=null?parseFloat(hDA.value):0)+(aDA&&aDA.value!=null?parseFloat(aDA.value):0));
      var hYC=hSt.find(function(s){return s.type==='Yellow Cards';});
      var aYC=aSt.find(function(s){return s.type==='Yellow Cards';});
      u+='&yc='+((hYC&&hYC.value!=null?parseFloat(hYC.value):0)+(aYC&&aYC.value!=null?parseFloat(aYC.value):0));
    }
    // Guard typeof string: referee poate veni ca non-string/format neașteptat →
    // .split() ar arunca; encodeURIComponent pe valoare ciudată putea declanșa
    // "The string did not match the expected pattern" în WebKit.
    if(m.fixture.referee&&m.fixture.referee!=='null'){
      var _ref=String(m.fixture.referee).split(',')[0].trim();
      if(_ref)u+='&ref='+encodeURIComponent(_ref);
    }
  }
  return u;
}

// Rândul de sus din Pre-meci: numărul de meciuri (stânga) și butonul Reîncarcă (după prima încărcare rămâne doar săgeata).
// pmN = câte meciuri sunt pe Polymarket; lipsă/0 → butonul de filtru e ascuns (altă zi, încărcare, niciun meci).
var _pmOnly=false;   // filtrul „Doar Polymarket" (doar în sesiunea curentă; nu schimbă datele)
function _pmCount(h,pmN){
  _pmZeroBtn(0);
  var e=document.getElementById('pm-count');if(e)e.innerHTML=h||'';
  var b=document.getElementById('btn-pmonly');if(!b)return;
  b.style.display=pmN?'':'none';b.classList.toggle('on',_pmOnly);b.setAttribute('aria-pressed',_pmOnly);
  b.querySelector('span').textContent=pmN||'';
}
function pmOnlyToggle(){_pmOnly=!_pmOnly;renderPM();}
// Refresh cerut de utilizator (butonul Reîncarcă sau tras în jos) → toate ligile se strâng, ca în Aloha-Bot.
// Reîmprospătările automate NU trec pe aici, deci ce ai deschis rămâne deschis.
function leagueCollapseAll(prefix,ids){
  try{
    var ks=(ids||[]).map(function(i){return prefix+i;});
    for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf(prefix)===0)ks.push(k);}
    ks.forEach(function(k){localStorage.setItem(k,'1');});
  }catch(e){}
}
// Ecranul meciului: tras în jos → se strâng meciurile H2H, explicația de formă și grupele din tabul ML (toate tab-urile), apoi se reîncarcă.
function mdPullRefresh(){
  mdxReset();
  try{
    var del=[];
    for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&k.indexOf('h2h_')===0)del.push(k);}
    del.forEach(function(k){localStorage.removeItem(k);});
  }catch(e){}
  leagueCollapseAll('mlx_grp_',[]);
  try{
    var ph=['match','r1','r2','ad','dec'];document.querySelectorAll('#md-body details[data-ph]').forEach(function(d){ph.push(d.getAttribute('data-ph'));});
    ph.forEach(function(x){localStorage.setItem('mlx_grp_'+x,'0');});
  }catch(e){}
  mdRender();
  mdFetch(true);
}
function pmCollapseAll(){
  var other=typeof PM_DATE==='string'&&PM_DATE&&PM_DATE!==pmTodayStr();
  leagueCollapseAll('pm_collapse_',other&&_pmHistData&&_pmHistData.groups?_pmHistData.groups.map(function(g){return g.league_id;}):[]);
  leagueCollapseAll('pmd_collapse_',[]);
  _pmTopClose();
  var pg=document.getElementById('page');if(pg)pg.scrollTop=0;
}
function _pmTopClose(){
  var pn=document.getElementById('top-opps-panel'),l=document.querySelector('#btn-topopps span');
  if(pn&&pn.style.display!=='none'){pn.style.display='none';if(l)l.textContent='Top oportunități';}
}
// Pe altă zi decât azi se reîncarcă ziua aleasă (loadPM afișează doar azi).
function pmReload(){
  pmCollapseAll();
  if(typeof PM_DATE==='string'&&PM_DATE&&PM_DATE!==pmTodayStr())return pmLoadDate(PM_DATE,true);
  return loadPM();
}
function _pmBtn(b,busy){b.disabled=busy;b.classList.add('ic');b.classList.toggle('busy',busy);b.setAttribute('aria-label',busy?'Se încarcă':'Reîncarcă');}
async function loadPM(){
  var btn=document.getElementById('btn-pm');
  _pmBtn(btn,true);_pmCount('se încarcă…');
  var body=document.getElementById('pm-body');
  body.innerHTML='<div class="spinner"><div class="spin"></div></div>';
  _pmMatches=[];_pmEnrich={};pmDoneToday();
  try{
    var r=await fetch('/api/today');
    var d=await r.json();
    console.log('[loadPM] raw response:', d);
    // Accept both d.response (array) and d directly
    var raw=Array.isArray(d.response)?d.response:Array.isArray(d)?d:[];
    console.log('[loadPM] matches found:', raw.length);
    if(!raw.length&&PM_DATE&&PM_DATE!==pmTodayStr()){_pmBtn(btn,false);return;}   // între timp s-a ales altă zi
    if(!raw.length){
      body.innerHTML='<div class="empty"><div class="empty-icon">📅</div><div class="empty-t">Niciun meci</div><div class="empty-s">API a returnat 0 meciuri'+(d.error?' — '+d.error:'')+'</div></div>';
      _pmBtn(btn,false);return;
    }
    _pmMatches=raw.sort(function(a,b){return new Date(a.fixture.date)-new Date(b.fixture.date);});
    renderPM();
    _pmBtn(btn,false);
    // Lazy enrich: batches of 5, max 100 matches.
    // PERFORMANCE: renderPM() rebuilds DOM pentru ~120 cards — costisitor.
    // Apelat dupa fiecare batch (20 ori) blocheaza UI cand se acumuleaza date.
    // Fix: throttle prin requestAnimationFrame + skip render daca alta cerere e pending.
    var toEnrich=_pmMatches.filter(function(m){
      return m.teams&&m.teams.home&&m.teams.home.id&&m.teams.away&&m.teams.away.id;
    }).slice(0,100);
    var pendingRender=false;
    var lastRenderTs=Date.now();
    function scheduleRender(force){
      var now=Date.now();
      // Daca rendered acum <1500ms si nu e force, skip
      if(!force && now-lastRenderTs<1500){return;}
      if(pendingRender)return;
      pendingRender=true;
      requestAnimationFrame(function(){
        pendingRender=false;
        lastRenderTs=Date.now();
        renderPM();
        if(typeof genUpdateBadge==='function')genUpdateBadge();
      });
    }
    for(var i=0;i<toEnrich.length;i+=5){
      var batch=toEnrich.slice(i,i+5);
      await Promise.all(batch.map(async function(m){
        try{
          var er=await fetch(enrichUrl(m.teams.home.id,m.teams.away.id,m));
          var ed=await er.json();
          if(!ed.error)_pmEnrich[m.fixture.id]=ed;
        }catch(e){}
      }));
      scheduleRender(false);
      // Yield la event loop dupa fiecare batch (permite UI sa raspunda)
      await new Promise(function(r){setTimeout(r,0);});
    }
    // Final render garantat (force) dupa ce toate batch-urile s-au terminat
    scheduleRender(true);
  }catch(e){
    console.error('[loadPM] error:', e);
    if(PM_DATE&&PM_DATE!==pmTodayStr())return;
    body.innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+e.message+'</div></div>';
    _pmBtn(btn,false);
  }
}

// Top Oportunitati — ranking calibrat al meciurilor pre-meci pe baza:
// - over15Prob (din _pmEnrich) trecut prin G2_CALIBRATION
// - bonus pentru ligi GOOD_LEAGUES, penalty pentru BAD_LEAGUES
// - filtru EV (probabilitate calibrata >= 70%)
// - cota minima afisata per pariu
async function loadTopOpps(){
  var btn=document.getElementById('btn-topopps');
  var lbl=btn.querySelector('span')||btn;
  var panel=document.getElementById('top-opps-panel');
  if(panel.style.display!=='none'){panel.style.display='none';lbl.textContent='Top oportunități';return;}
  var _list=_pmList(),_day=PM_DATE;   // ziua aleasă în calendar (azi sau viitoare)
  var _done=function(){return _list.filter(function(m){return m.fixture&&_pmEnrich[m.fixture.id];}).length;};
  lbl.textContent='Se încarcă…';btn.disabled=true;
  panel.style.display='block';
  panel.innerHTML='<div class="spinner"><div class="spin"></div></div>';

  try{
    // Asigura ca avem meciuri si enrich incarcat (fara await pe loadPM care e long-running)
    if(!_list.length){
      panel.innerHTML='<div style="padding:14px;text-align:center;color:var(--mu);font-size:12px">📥 Apas&#259; mai &icirc;nt&#226;i „&Icirc;ncarc&#259; Pre-meci" sus pentru a popula datele, apoi reia.</div>';
      lbl.textContent='Top oportunități';btn.disabled=false;return;
    }
    // Asteapta ca enrich-ul sa acumuleze cel putin 10 meciuri analizate (max 6s)
    var t0=Date.now();
    while(_done()<Math.min(10,_list.length) && Date.now()-t0<6000){
      panel.innerHTML='<div style="padding:14px;text-align:center;color:var(--mu);font-size:12px">⏳ Analizez meciuri... '+_done()+' din '+_list.length+' procesate</div>';
      await new Promise(function(r){setTimeout(r,800);});
    }
    if(_day!==PM_DATE){btn.disabled=false;return;}   // între timp s-a ales altă zi (panoul e deja închis)

    // Helper Poisson pentru corners/cards (lambda = liga avg, fallback default)
    function pPoisAtLeast(needed, lambda){
      if(lambda<=0)return needed===0?100:0;
      function p(k){var lp=-lambda+k*Math.log(lambda);for(var i=1;i<=k;i++)lp-=Math.log(i);return Math.exp(lp);}
      var sumBelow=0;for(var i=0;i<needed;i++)sumBelow+=p(i);
      return Math.round(100*Math.max(0,Math.min(1,1-sumBelow)));
    }
    // Threshold dinamic: pentru o lambda data, gaseste cel mai mare X.5 care
    // are inca P(>= X+1) >= minProb. Returneaza {thr, prob}.
    function bestThreshold(lambda, thresholds, minProb){
      var best=null;
      for(var i=thresholds.length-1;i>=0;i--){
        var t=thresholds[i];
        var p=pPoisAtLeast(t+1, lambda);
        if(p>=minProb){best={thr:t+0.5,prob:p};break;}
      }
      return best;
    }

    // Construiesc TOATE (meci, piata) candidatii pentru toate piețele.
    // Categorii grupate la output pentru variete in bilet:
    //   1. Over 1.5 total
    //   2. Over 2.5 total
    //   3. GG (ambele marcheaza)
    //   4. Gazde marcheaza
    //   5. Oaspeti marcheaza
    //   6. Total Cornere
    //   7. Total Cartonase
    var groups={
      'over15': {label:'Over 1.5 goluri',  icon:'⚽', picks:[], minProb:70},
      'over25': {label:'Over 2.5 goluri',  icon:'⚽', picks:[], minProb:55},
      'gg':     {label:'GG (ambele marc.)',icon:'🤝', picks:[], minProb:55},
      'home':   {label:'Gazde marcheaza',   icon:'🏠', picks:[], minProb:70},
      'away':   {label:'Oaspeti marcheaza', icon:'✈️', picks:[], minProb:70},
      'corn':   {label:'Cornere total',     icon:'⛳', picks:[], minProb:70},
      'cards':  {label:'Cartonase total',   icon:'🟨', picks:[], minProb:70},
    };
    _list.forEach(function(m){
      var fid=m.fixture&&m.fixture.id;
      if(!fid)return;
      var enr=_pmEnrich[fid];
      if(!enr)return;
      var lgId=m.league&&m.league.id;
      var lgBonus=GOOD_LEAGUES[lgId]?5:(BAD_LEAGUES[lgId]?-15:0);
      function addPick(groupKey, label, raw, cal){
        if(typeof cal!=='number'||isNaN(cal))return;
        var final=cal+lgBonus;
        var minProb=groups[groupKey]&&groups[groupKey].minProb||70;
        if(cal<minProb)return;
        groups[groupKey].picks.push({
          fid:fid, m:m, label:label, raw:raw, cal:cal, finalScore:final,
          minCota:cal>0?(100/cal).toFixed(2):'—',
          kickoff:m.fixture&&m.fixture.date,
          lgGood:GOOD_LEAGUES[lgId], lgBad:BAD_LEAGUES[lgId],
        });
      }
      // Sprint 4B: pasăm `m` pentru detectarea league_group (low/mid/high).
      // Calibrarea folosește tabela per-profil dacă există, altfel global.
      // 1. Over 1.5
      if(typeof enr.over15Prob==='number'){
        var cal=g2Calibrate('goals','total',1.5,Math.round(enr.over15Prob),m);
        addPick('over15','Over 1.5 total',enr.over15Prob,cal);
      }
      // 2. Over 2.5
      if(typeof enr.over25Prob==='number'){
        var cal25=g2Calibrate('goals','total',2.5,Math.round(enr.over25Prob),m);
        addPick('over25','Over 2.5 total',enr.over25Prob,cal25);
      }
      // 3. GG
      if(typeof enr.ggProb==='number'){
        var cal2=g2Calibrate('gg','total',0,Math.round(enr.ggProb),m);
        addPick('gg','GG ambele marcheaza',enr.ggProb,cal2);
      }
      // 4. Gazde marcheaza (homeScoreRate)
      if(typeof enr.homeScoreRate==='number'){
        var cal3=g2Calibrate('home','total',0,Math.round(enr.homeScoreRate),m);
        addPick('home','Gazde marcheaza',enr.homeScoreRate,cal3);
      }
      // 5. Oaspeti marcheaza
      if(typeof enr.awayScoreRate==='number'){
        var cal4=g2Calibrate('away','total',0,Math.round(enr.awayScoreRate),m);
        addPick('away','Oaspeti marcheaza',enr.awayScoreRate,cal4);
      }
      // [P23] Cornere/Cartonașe — DOAR când liga are statistici reale (avg_corners /
      // avg_yellow_cards din DB). Fără fallback hardcodat (9.5 / 4) care intra
      // nebacktestat în biletul calibrat și umfla artificial. lambdaTot scalează intensitatea.
      var lambdaTot=enr.lambdaTotal||2.5;
      var lgCornBase=enr.leagueStats?.avg_corners;
      if(typeof lgCornBase==='number'){
        var lambdaCorn=lgCornBase*Math.max(0.7,Math.min(1.4,lambdaTot/2.5));  // scaling factor
        var bestCorn=bestThreshold(lambdaCorn,[4,5,6,7,8,9,10,11,12,13],70);
        if(bestCorn)addPick('corn','Cornere Over '+bestCorn.thr,bestCorn.prob,bestCorn.prob);
      }
      var lgCardsBase=enr.leagueStats?.avg_yellow_cards;
      if(typeof lgCardsBase==='number'){
        var lambdaCards=lgCardsBase*Math.max(0.7,Math.min(1.4,lambdaTot/2.5));
        var bestCards=bestThreshold(lambdaCards,[1,2,3,4,5,6],70);
        if(bestCards)addPick('cards','Cartonase Over '+bestCards.thr,bestCards.prob,bestCards.prob);
      }
    });

    // Sort fiecare grup DESC dupa finalScore, ia top 3
    Object.keys(groups).forEach(function(k){
      groups[k].picks.sort(function(a,b){return b.finalScore-a.finalScore;});
      groups[k].picks=groups[k].picks.slice(0,3);
    });

    var totalPicks=0;
    Object.keys(groups).forEach(function(k){totalPicks+=groups[k].picks.length;});
    if(!totalPicks){
      panel.innerHTML='<div class="empty" style="padding:12px"><div class="empty-icon">📊</div><div class="empty-t">Nicio oportunitate &gt; 70%</div><div class="empty-s">Niciun meci nu indeplineste pragul calibrat. Apasa „Incarca Pre-meci" pentru a actualiza datele.</div></div>';
      lbl.textContent='Top oportunități';btn.disabled=false;return;
    }

    var html='<div style="padding:4px 0 8px">';
    html+='<div style="font-weight:700;font-size:13px;color:#22c55e;margin-bottom:4px">📊 Bilet Calibrat — top 3 per categorie</div>';
    html+='<div style="font-size:10px;color:var(--mu);margin-bottom:12px;line-height:1.4">Prag: 70% Over1.5/Gazde/Oaspe&#539;i/Cornere/Cartona&#537;e &middot; 55% Over2.5/GG (piete inerent mai joase). Bonus +5pp ligi WR&gt;75%, penalty -15pp ligi WR&lt;50%. Click pe pick = detalii meci.</div>';

    function renderPick(o,i){
      var clr=o.cal>=85?'#22c55e':o.cal>=75?'#10b981':'#f59e0b';
      var kick=o.kickoff?new Date(o.kickoff).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'}):'';
      var lgBadge='';
      if(o.lgGood)lgBadge=' <span style="background:rgba(34,197,94,.15);color:#22c55e;font-size:8px;font-weight:800;padding:1px 4px;border-radius:5px">⚡'+o.lgGood.wr+'%</span>';
      else if(o.lgBad)lgBadge=' <span style="background:rgba(239,68,68,.12);color:#ef4444;font-size:8px;font-weight:800;padding:1px 4px;border-radius:5px">⚠'+o.lgBad.wr+'%</span>';
      var hid=o.m.teams&&o.m.teams.home&&o.m.teams.home.id||0;
      var aid=o.m.teams&&o.m.teams.away&&o.m.teams.away.id||0;
      var fav=isFav(o.fid);
      var labelEsc=o.label.replace(/'/g,"\\'");
      var r='<div style="background:#1e2530;border-radius:8px;padding:9px 11px;margin-bottom:6px;border-left:2px solid '+clr+';cursor:pointer" onclick="mdOpen('+o.fid+','+hid+','+aid+',this)">';
      r+='<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:3px">';
      r+='<div style="font-size:9px;font-weight:800;color:'+clr+';letter-spacing:.4px">'
        +'<button class="star-btn'+(fav?' active':'')+'" style="margin-right:6px" onclick="event.stopPropagation();toggleFavPMWithPick('+o.fid+',this,\''+labelEsc+'\','+o.minCota+','+o.cal+')">'+(fav?'⭐':'☆')+'</button>'
        +'#'+(i+1)+' &middot; '+kick+'</div>';
      r+='<div style="font-size:10px;color:var(--mu);max-width:160px;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+htmlEsc(o.m.league&&o.m.league.name||'')+lgBadge+'</div></div>';
      r+='<div style="font-size:12px;font-weight:700;color:#fff;margin-bottom:3px">'+htmlEsc(o.m.teams&&o.m.teams.home&&o.m.teams.home.name||'')+' vs '+htmlEsc(o.m.teams&&o.m.teams.away&&o.m.teams.away.name||'')+'</div>';
      r+='<div style="font-size:11px;color:var(--ac);font-weight:600;margin-bottom:4px">'+htmlEsc(o.label)+'</div>';
      r+='<div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">';
      r+='<b style="font-size:15px;color:'+clr+'">'+o.cal+'%</b>';
      r+='<span style="font-size:10px;color:var(--mu)">cot&#259; min &ge; <b style="color:#fff">'+o.minCota+'</b></span>';
      r+='</div></div>';
      return r;
    }

    Object.keys(groups).forEach(function(k){
      var g=groups[k];
      if(!g.picks.length)return;
      html+='<div style="margin:10px 0 6px">';
      html+='<div style="display:flex;align-items:center;gap:6px;font-size:11px;font-weight:800;color:var(--ac);text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">'+g.icon+' '+g.label+'</div>';
      g.picks.forEach(function(o,i){html+=renderPick(o,i);});
      html+='</div>';
    });
    html+='</div>';
    panel.innerHTML=html;
    lbl.textContent='✕ Închide';btn.disabled=false;
  }catch(e){
    panel.innerHTML='<div class="empty" style="padding:12px"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+e.message+'</div></div>';
    lbl.textContent='Top oportunități';btn.disabled=false;
  }
}

function htmlEsc(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
async function analyzeMatch(fid,hid,aid){
  var btn=document.getElementById('abtn-'+fid);
  if(btn){btn.textContent='⏳';btn.disabled=true;}
  try{
    var pm=_pmList().find(function(x){return x.fixture&&x.fixture.id===fid;});
    var r=await fetch(enrichUrl(hid,aid,pm||null)+(_pmFutDay()?'&view=1':''));
    var ed=await r.json();
    if(!ed.error){_pmEnrich[fid]=ed;renderPM();}
    else{if(btn){btn.textContent='ANALIZEAZA';btn.disabled=false;}}
  }catch(e){if(btn){btn.textContent='ANALIZEAZA';btn.disabled=false;}}
}
function renderPM(){
  // Azi și zilele viitoare au aceeași listă; pe o zi TRECUTĂ nu suprascriem rezultatele
  // (analyzeMatch, setInterval, callbacks externe etc).
  var _todayLocal=(typeof pmTodayStr==='function')?pmTodayStr():null;
  if((typeof PM_DATE==='string')&&PM_DATE&&_todayLocal&&PM_DATE<_todayLocal) return;
  if(_pmFutDay()&&_pmFutLoad) return;   // ziua viitoare încă se încarcă (rămâne rotița)
  var body=document.getElementById('pm-body');
  // Filtru zi LOCALĂ: afișează DOAR meciurile din ziua selectată (PM_DATE), nu
  // toată fereastra de ~30h întoarsă de /api/today (azi + parte din mâine).
  // Ziua meciului = data LOCALĂ a fixture.date (nu UTC) → 01:30 noaptea cade corect.
  var _selDay=(typeof PM_DATE==='string'&&PM_DATE)?PM_DATE:_todayLocal;
  var _localDay=function(dl){var dd=new Date(dl);if(isNaN(dd.getTime()))return '';
    return dd.getFullYear()+'-'+String(dd.getMonth()+1).padStart(2,'0')+'-'+String(dd.getDate()).padStart(2,'0');};
  var _pmDay=_selDay
    ? _pmList().filter(function(m){return m.fixture&&m.fixture.date&&_localDay(m.fixture.date)===_selDay;})
    : _pmMatches.slice();
  var total=_pmDay.length;
  if(!total){_pmCount('');body.innerHTML='<div class="empty"><div class="empty-icon">📅</div><div class="empty-t">Niciun meci</div></div>';return;}
  var ec=function(v){return v==null?'#888':v>=70?'#22c55e':v>=50?'#f59e0b':'#ef4444';};
  // Calculate TOP PICK threshold (top 25% by over15Prob) — doar din lista curentă, ca zilele deschise în calendar să nu mute pragul de azi
  var _enrL=_pmList().map(function(m){return _pmEnrich[m.fixture&&m.fixture.id];}).filter(Boolean);
  var probs=_enrL.map(function(e){return e.over15Prob||0;}).sort(function(a,b){return b-a;});
  var topThresh=probs.length?probs[Math.floor(probs.length*0.25)]||0:999;
  // Sort chronologically by kickoff; TOP PICK badge still shown based on over15Prob threshold
  var sorted=_pmDay.slice().sort(function(a,b){
    return new Date(a.fixture.date)-new Date(b.fixture.date);
  });
  var analyzedCount=_pmDay.filter(function(m){return _pmEnrich[m.fixture.id];}).length;
var pmN=_pmDay.filter(function(m){return m.polymarket_slug;}).length;
  if(!pmN)_pmOnly=false;
  if(_pmOnly)sorted=sorted.filter(function(m){return m.polymarket_slug;});
  _pmCount('<b>'+sorted.length+(sorted.length===1?' meci':' meciuri')+'</b><span>'+(_pmOnly?'pe Polymarket':analyzedCount<total?analyzedCount+' analizate':'toate analizate')+'</span>',pmN);
  var html='';
  // Builder per-meci (markup pm-card existent, neschimbat) — întoarce HTML string.
  function buildPmCard(m){
    var fid=m.fixture&&m.fixture.id;
    var hid=m.teams&&m.teams.home&&m.teams.home.id;
    var aid=m.teams&&m.teams.away&&m.teams.away.id;
    var hn=m.teams&&m.teams.home&&m.teams.home.name||'—';
    var an=m.teams&&m.teams.away&&m.teams.away.name||'—';
    var kickoff=m.fixture&&m.fixture.date?new Date(m.fixture.date).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'—';
    var enr=_pmEnrich[fid];
    var isTop=enr&&probs.length&&(enr.over15Prob||0)>=topThresh&&topThresh<999;
    var _r00=(typeof risk00Badge==='function')?risk00Badge(m.league&&m.league.id):'';   // eticheta risc 0–0: pe analizate stă în rândul de jos (STR … țară), altfel în header
    // Cartonaș aerisit, ca în Ponturi (25.12.2026, public/css/ponturi.css): sus ora + etichete + steluță;
    // mijloc echipe | încredere + λ; apoi Over 1.5 / GG / Gazde / Oaspeți; jos Polymarket | 1 X 2 | putere (STR).
    // Scoase doar dublurile: liga și țara (sunt în titlul grupului), ora a doua oară, MED/HIGH/LOW (= încrederea).
    var sh=m.fixture&&m.fixture.status&&m.fixture.status.short||'NS';
    var played=['FT','AET','PEN','1H','2H','HT','ET','BT','P','LIVE'].indexOf(sh)>=0;
    var team=function(t,n){return '<div class="pk-team"><span class="pk-ico">'+tLogo(t,26)+'</span><span>'+htmlEsc(n)+'</span></div>';};
    var pmB=m.polymarket_slug?'<a href="'+pmUrl(m.polymarket_slug)+'" target="_blank" rel="noopener" onclick="event.stopPropagation();return pmOpen(event,this)" class="pk-pm"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"><path d="M4 5l16-2v8L4 13zM4 13l16-2v8L4 21z"/></svg>Polymarket<svg width="10" height="10" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#22c55e"/><path d="M6.5 12.5l3.5 3.5 7.5-8" fill="none" stroke="#fff" stroke-width="3"/></svg></a>':'';
    var o='<div class="pm-card pk pmk" onclick="mdOpen('+fid+','+hid+','+aid+',this)" style="cursor:pointer">';
    o+='<div class="pk-top"><span class="pmk-t">'+kickoff+'</span>'
      +(played?'<span class="pmk-st">'+matchStatusLabel(m)+'</span>':(sh!=='NS'&&sh!=='TBD'?'<span class="pmk-st">'+htmlEsc(sh)+'</span>':''))
      +(isTop?'<span class="badge-top">TOP PICK</span>':'')+_r00
      +'<button class="star-btn'+(isFav(fid)?' active':'')+'" onclick="event.stopPropagation();toggleFavPM('+fid+',this)">'+(isFav(fid)?'⭐':'☆')+'</button></div>';
    o+='<div class="pk-mid"><div class="pk-teams">'+team(m.teams&&m.teams.home,hn)+team(m.teams&&m.teams.away,an)+'</div>';
    if(enr){
      var cs=enr.confidenceScore;
      o+='<div class="pk-pr pmk-pr"><small>ÎNCREDERE</small><b style="color:'+(cs==null?'var(--mu2)':cs>=70?'#22c55e':cs>=55?'#f59e0b':'#ef4444')+'">'+(cs==null?'—':cs+'%')+'</b><small>'+_lamV2Span(fid,'','λ ','λ —')+'</small>'+_lam05Span(fid)+'</div></div>';
      o+='<div class="pmk-st4" data-st4="'+fid+'">'+_st4Html(fid)+'</div>';
      var hasStr=enr.teamStrengthHome!=null||enr.teamStrengthAway!=null;
      o+='<div class="pmk-bot">'+pmB
        +'<span class="pmk-x" data-x12="'+fid+'">'+_x12Html(fid)+'</span>'
        +(hasStr?'<span>Putere <b>'+(enr.teamStrengthHome!=null?enr.teamStrengthHome:'?')+'\u2009–\u2009'+(enr.teamStrengthAway!=null?enr.teamStrengthAway:'?')+'</b></span>':'')+'</div>';
    }else{
      o+=(hid&&aid?'<button class="pmk-an" id="abtn-'+fid+'" onclick="event.stopPropagation();analyzeMatch('+fid+','+hid+','+aid+')">ANALIZEAZA</button>':'<span class="pmk-st">Neanalizat</span>')+'</div>';
      if(pmB)o+='<div class="pmk-bot">'+pmB+'</div>';
    }
    o+='</div>';
    return o;
  }
  // GRUPARE PE COMPETIȚII (PRE-MECI) — colasate by default, expandabile.
  var confPm=function(m){var e=_pmEnrich[m.fixture&&m.fixture.id];return e?e.confidenceScore:0;};
  // marcăm _topPick pe meciuri pt indicatorul de grup (nu modifică datele server)
  sorted.forEach(function(m){var e=_pmEnrich[m.fixture&&m.fixture.id];m._topPick=!!(e&&probs.length&&(e.over15Prob||0)>=topThresh&&topThresh<999);});
  var groups=groupMatchesByLeague(sorted, confPm);
  groups.forEach(function(g){
    // în grup: cronologic după kickoff
    g.matches.sort(function(a,b){return new Date(a.fixture.date)-new Date(b.fixture.date);});
    var hdr=buildPmLeagueRow(g);
    html+=hdr.html;
    html+='<div class="league-group-body'+(hdr.collapsed?' collapsed':'')+'">';
    g.matches.forEach(function(m){ html+=buildPmCard(m); });
    html+='</div>';
  });
  var sy=body.scrollTop;
  body.innerHTML=html;
  body.scrollTop=sy;
}


// ── CALENDAR + ISTORIC MECIURI (FlashScore-like) ──────────────
// Date picker (3 zile înapoi / azi / 7 înainte). Azi + viitor = aceeași listă (renderPM); trecut = rezultate (pmRenderPast).
// Datele celorlalte zile: /api/matches-history. AZI rămâne marcat (clasa .azi) și lipit de margine când e în afara ecranului.
var PM_DATE = null;            // YYYY-MM-DD curent selectat
var _pmHistData = null;
var _PM_DAYS_RO = ['DU','LU','MA','MI','JO','VI','SÂ'];

function pmTodayStr(){
  var t = new Date();
  var y = t.getFullYear();
  var m = String(t.getMonth() + 1).padStart(2,'0');
  var d = String(t.getDate()).padStart(2,'0');
  return y + '-' + m + '-' + d;
}

function pmDateAdd(base, off){
  var t = new Date(base + 'T00:00:00');
  t.setDate(t.getDate() + off);
  var y = t.getFullYear();
  var m = String(t.getMonth() + 1).padStart(2,'0');
  var d = String(t.getDate()).padStart(2,'0');
  return y + '-' + m + '-' + d;
}

function pmBuildDateBar(){
  var bar = document.getElementById('pm-datebar');
  if (!bar) return;
  var todayStr = pmTodayStr();
  if (!PM_DATE) PM_DATE = todayStr;
  var html = '';
  for (var off = -3; off <= 7; off++) {   // 3 zile in urma + azi + 7 zile inainte
    var dStr = pmDateAdd(todayStr, off);
    var d = new Date(dStr + 'T00:00:00');
    var active = dStr === PM_DATE;
    var dayLbl, numLbl;
    if (off === 0) { dayLbl = 'AZI'; numLbl = String(d.getDate()).padStart(2,'0'); }
    else            { dayLbl = _PM_DAYS_RO[d.getDay()]; numLbl = String(d.getDate()).padStart(2,'0'); }
    html += '<button class="pm-datebtn' + (active ? ' active' : '') + (off === 0 ? ' azi' : '') + '" '
         +  'onclick="pmLoadDate(\'' + dStr + '\')">'
         +  '<span class="pm-datebtn-day">' + dayLbl + '</span>'
         +  '<span class="pm-datebtn-num">' + numLbl + '</span>'
         +  '</button>';
  }
  bar.innerHTML = html;
  try { var _a = bar.querySelector('.pm-datebtn.active'); if (_a && _a.scrollIntoView) _a.scrollIntoView({inline:'center', block:'nearest'}); } catch(e) {}
}

var _pmSeq = 0;   // crește la fiecare zi aleasă → răspunsurile și analizele unei zile părăsite se opresc
async function pmLoadDate(dateStr, force){
  if (dateStr !== PM_DATE) _pmTopClose();
  PM_DATE = dateStr;
  var seq = ++_pmSeq, today = pmTodayStr();
  pmBuildDateBar();
  _pmCount(''); _pmZero = false;
  document.getElementById('btn-topopps').style.display = dateStr < today ? 'none' : '';
  document.getElementById('pm-done').innerHTML = '';
  if (dateStr === today) {
    if (!_pmMatches.length) return loadPM();
    renderPM(); pmDoneToday();
    return;
  }
  var body = document.getElementById('pm-body'), btn = document.getElementById('btn-pm');
  body.innerHTML = '<div class="spinner"><div class="spin"></div></div>';
  _pmFut = []; _pmFutLoad = true;
  _pmBtn(btn, true);
  try {
    var d = await pmFetchDay(dateStr);
    if (seq !== _pmSeq) return;
    _pmBtn(btn, false);
    _pmHistData = d; _pmFutLoad = false;
    if (dateStr < today) { pmRenderPast(); return; }
    _pmFut = pmDayToMatches(d);
    if (force) _pmFut.forEach(function(m){ delete _pmEnrich[m.fixture.id]; });
    renderPM();
    // Analiza: întâi meciurile de pe Polymarket, apoi cronologic, cel mult 100; restul la deschiderea ligii (pmFutLeague).
    await pmEnrichFut(_pmFut.slice().sort(function(a,b){ return (b.polymarket_slug?1:0)-(a.polymarket_slug?1:0) || new Date(a.fixture.date)-new Date(b.fixture.date); }).slice(0,100), seq);
  } catch (e) {
    if (seq !== _pmSeq) return;
    _pmBtn(btn, false);
    body.innerHTML = '<div class="empty"><div class="empty-t">Nu s-au putut încărca meciurile</div><div class="empty-s">Trage în jos pentru a reîncerca</div></div>';
  }
}
async function pmFetchDay(dateStr){
  var tz = '';
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch(e) {}
  var r = await fetch('/api/matches-history?date=' + encodeURIComponent(dateStr) + (tz ? '&tz=' + encodeURIComponent(tz) : ''));
  var d = await r.json();
  if (!d.ok) throw new Error(d.error || 'unknown');
  return d;
}
// Răspunsul /api/matches-history → forma din /api/today, ca zilele viitoare să folosească exact lista și cartonașele de azi.
function pmDayToMatches(d){
  var out = [];
  (d.groups || []).forEach(function(g){
    g.matches.forEach(function(m){
      out.push({
        fixture:{ id:m.fixture_id, date:m.match_date, status:{ short:m.status_short || 'NS' } },
        league:{ id:g.league_id, name:g.league_name, country:g.country },
        teams:{ home:{ id:m.home_team_id, name:m.home_team, logo:m.home_logo }, away:{ id:m.away_team_id, name:m.away_team, logo:m.away_logo } },
        goals:{ home:null, away:null },
        polymarket_slug:m.polymarket_slug || undefined
      });
    });
  });
  return out.sort(function(a,b){ return new Date(a.fixture.date)-new Date(b.fixture.date); });
}
// Analiză doar pentru afișare (view=1 → serverul nu salvează nimic), câte 5 odată.
var _pmBusy = {};
async function pmEnrichFut(list, seq){
  list = list.filter(function(m){ return m.teams.home.id && m.teams.away.id; });
  var last = 0;
  for (var i = 0; i < list.length; i += 5) {
    if (seq !== _pmSeq) return;
    var got = false;
    await Promise.all(list.slice(i, i+5).map(async function(m){
      var id = m.fixture.id;
      if (_pmEnrich[id] || _pmBusy[id]) return;
      _pmBusy[id] = 1;
      try {
        var ed = await (await fetch(enrichUrl(m.teams.home.id, m.teams.away.id, m) + '&view=1')).json();
        if (!ed.error) { _pmEnrich[id] = ed; got = true; }
      } catch(e) {}
      delete _pmBusy[id];
    }));
    if (seq === _pmSeq && got && Date.now() - last > 1500) { last = Date.now(); renderPM(); }
  }
  if (seq === _pmSeq) renderPM();
}
function pmFutLeague(leagueId){
  var ms = _pmFut.filter(function(m){ return m.league.id === leagueId && !_pmEnrich[m.fixture.id]; });
  if (ms.length) pmEnrichFut(ms, _pmSeq);
}

// ── ZILE TRECUTE: rezumatul zilei + rezultate pe ligi (25.12.2026) ──
// Sub scor: ce a zis aplicația înainte de meci (λ v2, Over 1.5, GG); ✓ = s-a întâmplat, ✗ = nu.
var _pmZero = false;   // filtrul „doar 0–0"
function _pmZeroBtn(n){
  var b = document.getElementById('btn-pmzero'); if (!b) return;
  b.style.display = n ? '' : 'none';
  b.textContent = '0–0 · ' + n;
  b.classList.toggle('on', _pmZero); b.setAttribute('aria-pressed', _pmZero);
  b.setAttribute('aria-label', 'Doar meciurile terminate 0–0: ' + n);
}
function pmZeroToggle(){ _pmZero = !_pmZero; pmRenderPast(); }
var _pmGoals = function(m){ return m.home_goals + m.away_goals; };
var _pmFinal = function(m){ return ['FT','AET','PEN'].indexOf(m.status_short) >= 0 && m.home_goals != null && m.away_goals != null; };
function pmPastRow(m){
  var h = m.home_goals, a = m.away_goals, t = new Date(m.match_date), p = m.pred || {};
  var team = function(id, n, logo, g, w){
    return '<div class="pmr-t' + (w ? ' w' : '') + '"><span class="pk-ico">' + tLogo({id:id, name:n, logo:logo}, 24) + '</span><span class="pmr-n">' + htmlEsc(n || '?') + '</span><b>' + g + '</b></div>';
  };
  var chip = function(n, v, ok){ return '<span class="' + (ok ? 'y' : 'n') + '">' + n + (v == null ? '' : ' ' + Math.round(v) + '%') + ' ' + (ok ? '✓' : '✗') + '</span>'; };
  var ids = m.fixture_id && m.home_team_id && m.away_team_id;
  return '<div class="pmr' + (h + a ? '' : ' z') + '"' + (ids ? ' onclick="mdOpen(' + m.fixture_id + ',' + m.home_team_id + ',' + m.away_team_id + ',this)"' : '') + '>'
    + team(m.home_team_id, m.home_team, m.home_logo, h, h > a) + team(m.away_team_id, m.away_team, m.away_logo, a, a > h)
    + '<div class="pmr-c"><i>' + t.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) + (m.status_short !== 'FT' ? ' · ' + m.status_short : '') + '</i>'
    + (m.lam ? '<u>λ ' + m.lam.toFixed(2) + '</u>' : '') + chip('Over 1.5', p.o15, h + a > 1) + chip('GG', p.gg, h > 0 && a > 0) + '</div></div>';
}
function pmPastGroups(groups, key, open){
  return groups.map(function(g){
    var ms = g.matches.slice().sort(function(a,b){ return new Date(a.match_date)-new Date(b.match_date); });
    var z = ms.filter(function(m){ return !_pmGoals(m); }).length;
    var col = !open && localStorage.getItem(key + g.league_id) !== '0';
    return '<div class="league-group-header lgr' + (col ? '' : ' expanded') + '" data-lid="' + g.league_id + '" onclick="toggleLeagueGroup(this,\'' + key + '\',' + g.league_id + ')">'
      + '<span class="league-group-flag">' + (countryToFlag(g.country, 22) || '🏳️') + '</span>'
      + '<span class="lgr-n"><b>' + htmlEsc(g.league_name || '—') + '</b><small>' + htmlEsc((g.country || 'Altele').replace(/-/g,' ')) + '</small></span>'
      + (z ? '<span class="lgr-p zz">0–0 · ' + z + '</span>' : '')
      + '<span class="lgr-c" aria-label="' + ms.length + (ms.length === 1 ? ' meci' : ' meciuri') + '">' + ms.length + '</span>'
      + '<svg class="league-group-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></div>'
      + '<div class="league-group-body' + (col ? ' collapsed' : '') + '"><div class="pmr-g">' + ms.map(pmPastRow).join('') + '</div></div>';
  }).join('');
}
function _pmPastOnly(d, f){
  return (d.groups || []).map(function(g){
    return {country:g.country, league_id:g.league_id, league_name:g.league_name, matches:g.matches.filter(function(m){ return _pmFinal(m) && (!f || f(m)); })};
  }).filter(function(g){ return g.matches.length; });
}
function pmRenderPast(){
  var body = document.getElementById('pm-body'), d = _pmHistData;
  if (!d || !(PM_DATE < pmTodayStr())) return;
  var groups = _pmPastOnly(d), all = [];
  groups.forEach(function(g){ all = all.concat(g.matches); });
  var n = all.length;
  if (!n) {
    _pmCount('');
    body.innerHTML = '<div class="empty"><div class="empty-icon">📅</div><div class="empty-t">Niciun meci</div><div class="empty-s">În ziua asta nu sunt rezultate în ligile urmărite</div></div>';
    return;
  }
  var cnt = function(l, f){ return l.filter(f).length; };
  var z = cnt(all, function(m){ return !_pmGoals(m); });
  if (!z) _pmZero = false;
  _pmCount('<b>' + (_pmZero ? z : n) + ((_pmZero ? z : n) === 1 ? ' meci' : ' meciuri') + '</b><span>' + (_pmZero ? 'terminate 0–0' : 'rezultate finale') + '</span>');
  _pmZeroBtn(z);
  var hi = all.filter(function(m){ return m.lam >= 2.9; });
  var tile = function(l, k, t){ return '<div><small>' + l + '</small><b>' + Math.round(100*k/t) + '%</b><em>' + k + ' din ' + t + '</em></div>'; };
  body.innerHTML = '<div class="pmr-s"><div class="t"><small>λ de la 2.9</small><b>' + (hi.length ? (cnt(hi, _pmGoals) + '/' + hi.length) : '–') + '</b><em>' + (hi.length ? 'cu gol' : 'niciun meci') + '</em></div>'
    + tile('Over 0.5', n - z, n) + tile('Over 1.5', cnt(all, function(m){ return _pmGoals(m) > 1; }), n)
    + tile('GG', cnt(all, function(m){ return m.home_goals > 0 && m.away_goals > 0; }), n) + '</div>'
    + pmPastGroups(_pmZero ? _pmPastOnly(d, function(m){ return !_pmGoals(m); }) : groups, 'pm_collapse_', _pmZero);
}
// Sub lista de azi: meciurile deja terminate azi (lista de sus are doar ce urmează).
async function pmDoneToday(){
  var box = document.getElementById('pm-done'), day = pmTodayStr();
  if (!box) return;
  try {
    var d = await pmFetchDay(day);
    if (PM_DATE && PM_DATE !== day) return;
    var g = _pmPastOnly(d), n = g.reduce(function(s,x){ return s + x.matches.length; }, 0);
    box.innerHTML = n ? '<div class="pmr-h"><b>Terminate azi</b><span>' + n + (n === 1 ? ' meci' : ' meciuri') + '</span></div>' + pmPastGroups(g, 'pmd_collapse_') : '';
  } catch(e) { /* lista de azi rămâne; secțiunea lipsește */ }
}

// Maparea numelui de țară (din DB) la emoji-drapel.
// Acoperă întregul whitelist + variante de scriere ('Czech-Republic' vs
// 'Czech Republic'). Țări non-ISO (England/Scotland/Wales) au flag-uri
// tag-sequence speciale. Internaționale → emoji generic 🌍/🌎/🌏.
var PM_FLAG_MAP = {
  'England':'🏴󠁧󠁢󠁥󠁮󠁧󠁿','Scotland':'🏴󠁧󠁢󠁳󠁣󠁴󠁿','Wales':'🏴󠁧󠁢󠁷󠁬󠁳󠁿',
  'World':'🌍','Europe':'🇪🇺','South-America':'🌎','South America':'🌎',
  'North-America':'🌎','North America':'🌎','Africa':'🌍','Asia':'🌏',
  // ISO 3166-1 alpha-2 codes (convertite la flag emoji prin offset 0x1F1E6)
  'Argentina':'AR','Australia':'AU','Austria':'AT','Bahrain':'BH','Belarus':'BY',
  'Belgium':'BE','Bolivia':'BO','Brazil':'BR','Bulgaria':'BG','Cambodia':'KH',
  'Canada':'CA','Chile':'CL','China':'CN','Colombia':'CO',
  'Costa-Rica':'CR','Costa Rica':'CR','Croatia':'HR',
  'Czech-Republic':'CZ','Czech Republic':'CZ','Czechia':'CZ',
  'Denmark':'DK','Ecuador':'EC','Egypt':'EG',
  'El-Salvador':'SV','El Salvador':'SV','Estonia':'EE','Ethiopia':'ET',
  'Finland':'FI','France':'FR','Germany':'DE','Ghana':'GH','Greece':'GR',
  'Guatemala':'GT','Honduras':'HN','Hong-Kong':'HK','Hong Kong':'HK',
  'Hungary':'HU','Iceland':'IS','India':'IN','Indonesia':'ID','Iran':'IR',
  'Iraq':'IQ','Ireland':'IE','Israel':'IL','Italy':'IT',
  'Ivory-Coast':'CI','Ivory Coast':'CI','Côte d\'Ivoire':'CI',
  'Jamaica':'JM','Japan':'JP','Jordan':'JO','Kazakhstan':'KZ','Kenya':'KE',
  'Korea-Republic':'KR','Korea Republic':'KR',
  'Kuwait':'KW','Latvia':'LV','Lithuania':'LT','Luxembourg':'LU',
  'Malaysia':'MY','Malta':'MT','Mexico':'MX','Moldova':'MD','Morocco':'MA',
  'Netherlands':'NL','New-Zealand':'NZ','New Zealand':'NZ','Nicaragua':'NI',
  'Nigeria':'NG','Norway':'NO','Oman':'OM','Panama':'PA','Paraguay':'PY',
  'Peru':'PE','Philippines':'PH','Poland':'PL','Portugal':'PT','Qatar':'QA',
  'Romania':'RO','Russia':'RU','Saudi-Arabia':'SA','Saudi Arabia':'SA',
  'Serbia':'RS','Singapore':'SG','Slovakia':'SK','Slovenia':'SI',
  'South-Africa':'ZA','South Africa':'ZA','South-Korea':'KR','South Korea':'KR',
  'Spain':'ES','Sweden':'SE','Switzerland':'CH','Thailand':'TH',
  'Tunisia':'TN','Turkey':'TR','Türkiye':'TR','UAE':'AE',
  'United-Arab-Emirates':'AE','United Arab Emirates':'AE',
  'Ukraine':'UA','United-States':'US','USA':'US','United States':'US',
  'Uruguay':'UY','Uzbekistan':'UZ','Venezuela':'VE',
  'Vietnam':'VN','Viet Nam':'VN',
  // Completare acoperire 96 țări DB (lipsă anterior)
  'Algeria':'DZ','Andorra':'AD','Armenia':'AM','Azerbaijan':'AZ','Benin':'BJ',
  'Cyprus':'CY','Guadeloupe':'GP',
  'CONCACAF':'🌎','Concacaf':'🌎',
};

// Cache pt lookup case-insensitive (cheile mapei lowercased o singură dată).
var _PM_FLAG_LC = null;
// Sub-naționale UK — api-sports servește drapele SVG dedicate (gb-eng/gb-sct/gb-wls).
var PM_FLAG_ISO_SPECIAL = { 'england':'gb-eng', 'scotland':'gb-sct', 'wales':'gb-wls' };

// Emoji-ul „vechi" al unei valori din PM_FLAG_MAP — folosit DOAR ca fallback
// (dacă SVG-ul cade / continente fără ISO). Aceeași logică ca înainte.
function _countryFlagEmoji(v){
  if (!v) return '🏳️';
  if (!/^[A-Za-z]{2}$/.test(v)) return v;               // deja emoji (continent / UK tag-seq)
  var A = 0x1F1E6;
  var c0 = v.toUpperCase().charCodeAt(0) - 65;
  var c1 = v.toUpperCase().charCodeAt(1) - 65;
  if (c0 < 0 || c0 > 25 || c1 < 0 || c1 > 25) return '🏳️';
  return String.fromCodePoint(A + c0) + String.fromCodePoint(A + c1);
}

// FIX DESKTOP (bug vechi, structural): drapelele de țară erau EMOJI (regional
// indicators). Emoji-urile de drapel se randează pe iOS/macOS/Android, dar NU pe
// Windows/Linux (fără font de flag-emoji) → drapelele dispăreau pe laptop, deși
// pe mobil (Apple) arătau perfect. Acum întoarcem un <img> SVG de la api-sports
// (ACELAȘI host + pattern ca wcFlag, deja folosit pt Cupa Mondială), cu fallback
// la emoji prin onerror. Randare identică pe TOATE platformele. Continentele /
// necunoscutele (fără cod ISO) rămân emoji (rare).
function countryToFlag(country, sz){
  if (!country) return '';
  sz = sz || 18;
  var lc = String(country).toLowerCase();
  // valoarea din mapă (exact, apoi case-insensitive)
  var v = PM_FLAG_MAP[country];
  if (!v){
    if (!_PM_FLAG_LC){
      _PM_FLAG_LC = {};
      for (var k in PM_FLAG_MAP) _PM_FLAG_LC[k.toLowerCase()] = PM_FLAG_MAP[k];
    }
    v = _PM_FLAG_LC[lc];
  }
  // slug api-sports: special UK → gb-xxx; altfel cod ISO2 (2 litere) → lowercase.
  var slug = PM_FLAG_ISO_SPECIAL[lc] || null;
  if (!slug && v && /^[A-Za-z]{2}$/.test(v)) slug = v.toLowerCase();
  var emoji = _countryFlagEmoji(v);
  // avem slug → drapel SVG real (fallback emoji pe onerror).
  if (slug){
    var url = 'https://media.api-sports.io/flags/' + slug + '.svg';
    var h = Math.round(sz * 0.72);
    var emojiSpan = '<span style="vertical-align:middle">' + emoji + '</span>';
    return '<img src="' + url + '" width="' + sz + '" height="' + h + '" ' +
      'style="border-radius:2px;object-fit:cover;vertical-align:middle;flex-shrink:0" ' +
      'onerror="this.outerHTML=decodeURIComponent(\'' + encodeURIComponent(emojiSpan) + '\')">';
  }
  // continent / necunoscut → emoji (rar; 🏳️ pentru necunoscut, ca înainte).
  return emoji;
}

// Auto-init date bar la load (idempotent — apare gol până când user-ul îl populează)
if (typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', pmBuildDateBar);
  } else {
    setTimeout(pmBuildDateBar, 0);
  }
}


// ── MATCH DETAIL ──────────────────────────────────────────────
var _md={data:null,tabIdx:0,fixtureId:0,homeId:0,awayId:0};
var _mdRefreshTimer=null;

function mdOpen(fid,hid,aid,srcEl){
  if(!fid||!hid||!aid)return;
  // stop click from bubbling into any inner button (e.g. analyze)
  if(window.event&&window.event.target&&window.event.target.tagName==='BUTTON'&&window.event.target!==srcEl)return;
  if(_mdRefreshTimer){clearInterval(_mdRefreshTimer);_mdRefreshTimer=null;}
  _md.fixtureId=fid;_md.homeId=hid;_md.awayId=aid;_md.tabIdx=0;_md.data=null;
  mdxReset(); // modal nou → toate secțiunile strânse
  var ov=document.getElementById('md-overlay');
  ov.classList.add('open');
  document.getElementById('md-body').innerHTML='<div class="spinner"><div class="spin"></div></div>';
  document.getElementById('md-title').textContent='Detalii meci';document.getElementById('md-sub').textContent='';
  document.querySelectorAll('.md-tab').forEach(function(t,i){t.classList.toggle('active',i===0);});
  mdFetch(false);
}
function mdClose(){
  document.getElementById('md-overlay').classList.remove('open');
  document.getElementById('md-overlay').style.zIndex=''; // resetat după deschiderea din Ponturi/bandă (dpMatch)
  if(_mdRefreshTimer){clearInterval(_mdRefreshTimer);_mdRefreshTimer=null;}
  _mlxEnteredFor=null;   // închiderea modalului → la redeschidere animația ML se rejoacă
}

// Swipe-to-close eliminat (cauza închideri accidentale) — închidere DOAR cu ← .


async function mdFetch(silent){
  try{
    var fid=_md.fixtureId;
    var url='/api/match?id='+fid+'&h='+_md.homeId+'&a='+_md.awayId;
    var r=await fetch(url);
    var d=await r.json();
    if(d.error)throw new Error(d.error);
    if(_md.fixtureId!==fid)return;
    // La refresh silent, dacă API returnează fixture null (rate limit), păstrăm ultimul fixture valid
    if(silent&&!d.fixture&&_md.data&&_md.data.fixture){d.fixture=_md.data.fixture;}
    _md.data=d;
    var fix=d.fixture;
    if(fix){
      var hn=fix.teams&&fix.teams.home&&fix.teams.home.name||'?';
      var an=fix.teams&&fix.teams.away&&fix.teams.away.name||'?';
      document.getElementById('md-title').textContent=hn+' – '+an;
      var _lg=fix.league||{};
      document.getElementById('md-sub').textContent=[_lg.name,_lg.country].filter(Boolean).join(' · ');
    }
    var sh=fix&&fix.fixture&&fix.fixture.status?fix.fixture.status.short||'NS':'NS';
    var isLive=(['1H','2H','HT','ET','BT','P','LIVE','INT']).indexOf(sh)>=0;
    var liveInd=document.getElementById('md-live-ind');
    if(liveInd)liveInd.style.display=isLive?'inline-block':'none';
    mdRender();
    // On first load skip if cached; on silent refresh re-fetch DOAR dacă >60s
    // de la ultimul enrich (M1) — evită recalcul/redere inutilă la fiecare 10s.
    var hasCached=(!silent)&&((_pmEnrich&&_pmEnrich[fid]&&_pmEnrich[fid].confidenceScore!=null)||
                  (_genLiveEnrich&&_genLiveEnrich[fid]&&_genLiveEnrich[fid].confidenceScore!=null));
    var _recentEnrich=silent&&_enrichFetchTs[fid]&&(Date.now()-_enrichFetchTs[fid]<60000);
    if(!hasCached&&!_recentEnrich&&_md.homeId&&_md.awayId){
      _enrichFetchTs[fid]=Date.now();
      fetch(enrichUrl(_md.homeId,_md.awayId,fix||null)).then(function(er){return er.json();}).then(function(ed){
        if(!ed.error&&_md.fixtureId===fid){
          _genLiveEnrich[fid]=ed;
          mdRender();
        }
      }).catch(function(){});
    }
    // Start auto-refresh for live matches (10s interval)
    // + meci care stă să înceapă (sau începe cu întârziere): altfel ecranul deschis înainte de start rămânea la NS
    var _ko=fix&&fix.fixture?Date.parse(fix.fixture.date)-Date.now():NaN,_soon=sh==='NS'&&_ko<10*60e3&&_ko>-3*3600e3;
    if((isLive||_soon)&&!_mdRefreshTimer){
      _mdRefreshTimer=setInterval(function(){
        var ovEl=document.getElementById('md-overlay');
        if(!ovEl||!ovEl.classList.contains('open')){
          clearInterval(_mdRefreshTimer);_mdRefreshTimer=null;return;
        }
        // SKIP refresh daca user-ul scrie intr-un input din modal
        // (altfel pierde focus si cursor la fiecare 10s)
        var act=document.activeElement;
        if(act&&act.tagName==='INPUT'&&ovEl.contains(act))return;
        mdFetch(true);
      },10000);
    }
    if(!isLive&&!_soon&&_mdRefreshTimer){
      clearInterval(_mdRefreshTimer);_mdRefreshTimer=null;
    }
  }catch(e){
    if(!silent){
      document.getElementById('md-body').innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+e.message+'</div></div>';
    }
  }
}

// ── Ecranul meciului la zi cu lista Live: starea, minutul și scorul vin din aceleași date (WebSocket, la ~2 s).
// La gol, pauză, repriză nouă sau final se cer imediat și evenimentele + statisticile.
var _mdPollTs=0,_mdWasLive=0;
function _mdOpenNow(){var o=document.getElementById('md-overlay');return !!(o&&o.classList.contains('open')&&_md.fixtureId);}
function mdPoll(){
  if(document.hidden||!_mdOpenNow()||!_md.data||Date.now()-_mdPollTs<3000)return;
  _mdPollTs=Date.now();mdFetch(true);
}
function mdSyncLive(){
  if(!_mdOpenNow()||!_md.data||!_md.data.fixture||!_md.data.fixture.fixture)return;
  var fid=_md.fixtureId,m=ST.ms.find(function(x){return x.fixture&&String(x.fixture.id)===String(fid);});
  if(!m){if(String(_mdWasLive)===String(fid)){_mdWasLive=0;mdPoll();}return;}   // a ieșit din lista live (final) → starea finală
  _mdWasLive=fid;
  var f=_md.data.fixture,st=m.fixture.status||{},o=f.fixture.status||{},g=m.goals||{},og=f.goals||{};
  var big=st.short!==o.short||(g.home||0)!==(og.home||0)||(g.away||0)!==(og.away||0);
  if(!big&&st.elapsed===o.elapsed&&(st.extra||0)===(o.extra||0))return;
  f.fixture.status=st;f.goals=m.goals||f.goals;f.score=m.score||f.score;
  var act=document.activeElement;
  if(!(act&&act.tagName==='INPUT'&&document.getElementById('md-overlay').contains(act)))mdRender();
  if(big)mdPoll();
}

function mdTab(idx){
  _md.tabIdx=idx;
  // Părăsirea tabului ML resetează flag-ul de intrare → la revenire animația se rejoacă.
  if(idx!==6) _mlxEnteredFor=null;
  document.querySelectorAll('#md-overlay .md-tab').forEach(function(t,i){t.classList.toggle('active',i===idx);});
  mdxTabView('md-overlay');
  mdRender();
}

function mdRender(){
  if(!_md.data){return;}
  var d=_md.data;
  // Guard global: o eroare de parsing într-un singur tab (ex. dată/regex pe format
  // neașteptat) NU mai blochează tot modalul + loghează stack-ul real pentru debug.
  // Tab ML (🤖) — apare DOAR dacă există predicții ML în cache (en.mlAvailable).
  try{
    var _mlBtn=document.getElementById('md-tab-ml');
    if(_mlBtn){
      var _mlOk=(typeof USE_ML_TAB==='undefined'||USE_ML_TAB) && _mdHasML(d);
      _mlBtn.style.display=_mlOk?'':'none';
      if(!_mlOk && _md.tabIdx===6){ _md.tabIdx=0; document.querySelectorAll('.md-tab').forEach(function(t,i){t.classList.toggle('active',i===0);}); }
    }
  }catch(_){}
  try{
    if(_md.tabIdx===0)mdRenderSumar(d);
    else if(_md.tabIdx===1)mdRenderFormatii(d);
    else if(_md.tabIdx===2)mdRenderJucatori(d);
    else if(_md.tabIdx===3)mdRenderForma(d);
    else if(_md.tabIdx===4)mdRenderClasament(d);
    else if(_md.tabIdx===5)mdRenderStatistici(d);
    else if(_md.tabIdx===6)mdRenderML(d);
  }catch(e){
    console.error('[mdRender] tab '+_md.tabIdx+' error:',e&&e.stack?e.stack:e);
    var body=document.getElementById('md-body');
    if(body)body.innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare la afișare</div><div class="empty-s">'+htmlEsc(e&&e.message||String(e))+'</div></div>';
  }
}

// ── TAB ML (🤖) — afișare predicții ML din /api/enrich (payload.mlPredictions) ──
// AFIȘARE SUPLIMENTARĂ: nu atinge scoring. Tab-ul apare doar dacă există date ML.
var USE_ML_TAB = true;
function _mdEnMerged(d){
  var fid=_md&&_md.fixtureId;
  var base=(d&&d.enrich)||{};
  var cached=(_pmEnrich&&_pmEnrich[fid])||(_genLiveEnrich&&_genLiveEnrich[fid])||{};
  return Object.assign({},base,cached);
}
function _mdHasML(d){
  try{
    // Preferă ML live din /api/match (d.mlPredictions); altfel cache-ul pre-meci.
    var ml=(d&&d.mlPredictions)||_mdEnMerged(d).mlPredictions;
    return !!(ml && ml.markets && Object.keys(ml.markets).length);
  }catch(_){ return false; }
}
// Context live din d.fixture (frontend îl are; ml-predict rulează server-side).
function _mdLiveCtx(d){
  var fx=(d&&d.fixture)||{};
  var st=(fx.fixture&&fx.fixture.status)||{};
  var lc={
    elapsed: st.elapsed||0,
    status: st.short||'NS',
    homeGoals: (fx.goals&&fx.goals.home!=null)?fx.goals.home:0,
    awayGoals: (fx.goals&&fx.goals.away!=null)?fx.goals.away:0,
    homeHT: (fx.score&&fx.score.halftime&&fx.score.halftime.home!=null)?fx.score.halftime.home:null,
    awayHT: (fx.score&&fx.score.halftime&&fx.score.halftime.away!=null)?fx.score.halftime.away:null,
  };
  lc.isLive=(['1H','2H','ET'].indexOf(lc.status)>=0);
  lc.isHT=(lc.status==='HT');
  lc.r1Done=(lc.status==='2H'||lc.status==='HT'||lc.status==='ET');
  lc.minutesRemaining=Math.max(0,90-lc.elapsed);
  return lc;
}
var _mlxPrev={};   // istoric procente per fixture pt count-up + flash live (verde/roșu)
var _mlxEnteredFor=null;   // fixture_id pt care animația de INTRARE s-a jucat deja (o singură dată)
// ── TUNING TAB ML (configurabil) ─────────────────────────────────────────────
var OPP_MIN=55, OPP_MAX=85;   // ⭐ Oportunități: probabilitate în ZONA DE ÎNCREDERE [OPP_MIN,OPP_MAX]
var OPP_MAX_N=6;              // max piețe afișate în secțiunea Oportunități
var AD_LOW=10, AD_HIGH=92;    // 🔒 Aproape decise: p<AD_LOW sau p>AD_HIGH → secțiune separată
// Filtru chips (familie de piață) — fără re-render (păstrează animațiile). Recalcul count-uri
// + ascunde grupele rămase goale sub filtru. Stare în localStorage (mlx_chip).
function mlxApplyFilter(root, fam){
  if(!root) return; fam=fam||'all';
  root.querySelectorAll('.mlx-chip').forEach(function(c){ c.classList.toggle('on', c.getAttribute('data-fam')===fam); });
  root.querySelectorAll('[data-fam]:not(.mlx-chip)').forEach(function(el){
    el.style.display=(fam==='all'||el.getAttribute('data-fam')===fam)?'':'none';
  });
  ['opp','match','r1','r2','ad'].forEach(function(key){
    var rows=root.querySelectorAll('[data-grp="'+key+'"]'), n=0;
    rows.forEach(function(r){ if(r.style.display!=='none') n++; });
    root.querySelectorAll('[data-count-of="'+key+'"]').forEach(function(b){ b.textContent=n; });
    root.querySelectorAll('[data-hideempty="'+key+'"]').forEach(function(box){ box.style.display=n?'':'none'; });
  });
}
function mlxSetChip(fam){
  try{ localStorage.setItem('mlx_chip', fam); }catch(_){}
  mlxApplyFilter(document.getElementById('md-body'), fam);
}
function _mlxCountUp(el,from,to,ms){
  var t0=null;
  function step(ts){ if(t0==null)t0=ts; var k=Math.min(1,(ts-t0)/ms); el.textContent=Math.round(from+(to-from)*k)+'%'; if(k<1)requestAnimationFrame(step); }
  requestAnimationFrame(step);
}
// Animații post-render. firstOpen=true (prima deschidere a tabului pt acel meci):
// count-up de la 0 + barele 0→țintă. firstOpen=false (re-render WS/refresh): NIMIC nu se
// reia de la 0 — barele alunecă de la valoarea curentă la cea nouă, cifrele primesc DOAR
// flash verde/roșu la schimbare. prefers-reduced-motion → totul instant.
function _mlxInit(root,fid,firstOpen){
  if(!root) return;
  var reduce=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var bars=root.querySelectorAll('.mlx-bar i[data-w]');
  var fill=function(){ for(var i=0;i<bars.length;i++){ bars[i].style.width=bars[i].getAttribute('data-w')+'%'; } };
  if(reduce) fill(); else requestAnimationFrame(fill);
  var store=_mlxPrev[fid]||(_mlxPrev[fid]={});
  var pcts=root.querySelectorAll('.pct[data-v]');
  for(var j=0;j<pcts.length;j++){ (function(el){
    var raw=el.getAttribute('data-v'); if(raw==='') return; var tv=Number(raw);
    var key=el.getAttribute('data-k'), prev=store[key];
    if(reduce||!firstOpen){ el.textContent=tv+'%'; } else { _mlxCountUp(el,0,tv,500); }
    if(!reduce && prev!=null && prev!==tv){ var cls=tv>prev?'mlx-flash-up':'mlx-flash-dn'; el.classList.add(cls); setTimeout(function(){ el.classList.remove('mlx-flash-up','mlx-flash-dn'); },850); }
    store[key]=tv;
  })(pcts[j]); }
  var sumEl=root.querySelector('.mlx-acc>summary');
  if(sumEl){ var n=Number(sumEl.getAttribute('data-n')||0), pn=store.__set||0;
    if(!reduce && pn && n>pn){ sumEl.classList.add('mlx-pulse'); setTimeout(function(){ sumEl.classList.remove('mlx-pulse'); },900); }
    store.__set=n;
  }
  // Aplică filtrul de chips salvat (ascunde piețele din afara familiei alese) după render.
  try{ var _f='all'; try{ _f=localStorage.getItem('mlx_chip')||'all'; }catch(_){}
    mlxApplyFilter(root,_f); }catch(_){}
}
function mdRenderML(d){
  var body=document.getElementById('md-body');
  var en=_mdEnMerged(d);
  var ml=(d&&d.mlPredictions)||en.mlPredictions;
  if(!ml||!ml.markets){ body.innerHTML='<div class="empty"><div class="empty-icon">🤖</div><div class="empty-t">ML indisponibil</div><div class="empty-s">Modelul nu e încă antrenat pentru acest meci</div></div>'; return; }

  var lc=_mdLiveCtx(d);
  var Mk=ml.markets;
  var mlLive=(d&&d.mlLive)||en.mlLive||null;
  var mlLiveAvail=!!((d&&d.mlLiveAvailable)||en.mlLiveAvailable);
  var elapsedNum=lc.elapsed||0;
  var _preLive=!!(mlLiveAvail&&mlLive&&elapsedNum>0);   // garda Ziua 3: model live doar după kickoff

  var hn=(d.fixture&&d.fixture.teams&&d.fixture.teams.home&&d.fixture.teams.home.name)||'Gazde';
  var an=(d.fixture&&d.fixture.teams&&d.fixture.teams.away&&d.fixture.teams.away.name)||'Oaspeți';

  // ── STAREA CURENTĂ a meciului (singura sursă pentru decontare) ──
  var hg=lc.homeGoals||0, ag=lc.awayGoals||0, tg=hg+ag;
  var ft=(['FT','AET','PEN'].indexOf(lc.status)>=0);
  var htKnown=(lc.homeHT!=null&&lc.awayHT!=null);
  var hh=htKnown?(lc.homeHT||0):0, ah=htKnown?(lc.awayHT||0):0;
  var r1Done=lc.r1Done;
  var hr2=Math.max(0,hg-hh), ar2=Math.max(0,ag-ah), gr2=hr2+ar2;
  var st={status:lc.status,elapsed:elapsedNum,isLive:lc.isLive,isHT:lc.isHT,ft:ft,
          hg:hg,ag:ag,tg:tg,htKnown:htKnown,hh:hh,ah:ah,r1Done:r1Done,
          r1tg:(hh+ah),hr2:hr2,ar2:ar2,gr2:gr2};

  // Animație de INTRARE o singură dată per meci+deschidere tab. Re-render-urile WS/refresh
  // (același fixture, încă pe tab) NU reiau fade-ul → fără flash negru. _store0 = procentele
  // de la render-ul anterior (pt ca barele să pornească de la valoarea curentă, nu de la 0).
  var _fid=(_md&&_md.fixtureId)||0;
  var _first=(_mlxEnteredFor!==_fid);
  var _store0=_mlxPrev[_fid]||{};

  // ── accesori probabilitate (NESCHIMBATE din modele — strat de prezentare) ──
  var pc=function(v){ v=Number(v); return Number.isFinite(v)?Math.round(v):null; };
  var sp=function(k){ return (Mk[k]&&typeof Mk[k].prob==='number')?pc(Mk[k].prob):null; };
  var lp=function(k){ return (mlLive&&typeof mlLive[k]==='number')?pc(mlLive[k]):null; };
  var lp3=function(k){ return (mlLive&&mlLive[k]&&typeof mlLive[k]==='object')?mlLive[k]:null; };
  var dc=function(a,b){ return (a!=null&&b!=null)?Math.min(100,a+b):null; };
  // ── Live Bayes-Poisson pe minutele rămase (MECI ÎNTREG) pt piețele de goluri.
  //    g2LiveAdjust (app-live.js) întoarce 0-100 întreg sau null (când NU e live:
  //    status_short ∉ {1H,HT,2H,ET}) → fallback. Adaptor din contextul live + en;
  //    forma lipsă → media ligii (fallback intern g2). Strat de PREZENTARE — nu
  //    atinge modelele/scoringul. elapsedNum (sus) == lc.elapsed.
  var _lmAdj={ status_short:lc.status, minute:elapsedNum,
               home_goals:hg, away_goals:ag,
               league:{ avg_goals:(en.leagueStats&&en.leagueStats.avg_goals_per_match)||null },
               form:null };
  // gp: sp()-only (over05 total + team home/away) — live g2, altfel valoarea statică.
  var gp=function(sub,thr,fbKey){
    if(typeof g2LiveAdjust==='function'){
      var v=g2LiveAdjust(_lmAdj,'goals',sub,thr);
      if(v!=null) return v;            // deja 0-100 întreg, EXACT ca sp()
    }
    return sp(fbKey);
  };
  // gpML: ladder „total" 1.5-4.5 — live g2 (monoton cu over05), altfel păstrează
  //       comportamentul curent (_preLive?lp(modelLive):sp(static)).
  var gpML=function(sub,thr,liveKey,fbKey){
    if(typeof g2LiveAdjust==='function'){
      var v=g2LiveAdjust(_lmAdj,'goals',sub,thr);
      if(v!=null) return v;
    }
    return _preLive?lp(liveKey):sp(fbKey);
  };
  // FIX 1 — normalizare multiclass la suma 100% (largest-remainder), aplicată ÎNAINTE
  // de afișare ȘI înainte de derivarea șansei duble. Doar când toate clasele există.
  function norm3(a){
    var v=a.map(function(x){ var n=Number(x); return Number.isFinite(n)?n:null; });
    if(v.indexOf(null)>=0) return v.map(function(x){ return x==null?null:Math.round(x); });
    var s=v[0]+v[1]+v[2];
    if(s<=0) return [0,0,0];
    var sc=v.map(function(x){ return x/s*100; });
    var r=sc.map(function(x){ return Math.floor(x); });
    var rem=100-(r[0]+r[1]+r[2]);
    var idx=[0,1,2].sort(function(i,j){ return (sc[j]-r[j])-(sc[i]-r[i]); });
    for(var i=0;i<rem;i++){ r[idx[i%3]]++; }
    return r;
  }

  // ════════════════════════════════════════════════════════════════════════
  //  MOTOR DE DECONTARE UNIC — decide(market, stareCurentă)  [NEATINS]
  //   → { status:'in_joc'|'decontat', rezultat:'DA'|'NU'|'imposibil', context }
  // ════════════════════════════════════════════════════════════════════════
  function tallyCount(tally, s){
    switch(tally){
      case 'total':   return s.tg;
      case 'home':    return s.hg;
      case 'away':    return s.ag;
      case 'r1total': return s.r1Done?s.r1tg:s.tg;
      case 'r1home':  return s.r1Done?s.hh:s.hg;
      case 'r1away':  return s.r1Done?s.ah:s.ag;
      case 'r2total': return s.htKnown?s.gr2:null;
      case 'r2home':  return s.htKnown?s.hr2:null;
      case 'r2away':  return s.htKnown?s.ar2:null;
      default: return null;
    }
  }
  function phaseEnded(scope, s){
    if(scope==='r1') return s.r1Done;
    if(scope==='r2') return s.ft && s.htKnown;
    return s.ft;
  }
  function scoreCtx(scope, s){
    if(scope==='r1') return 'HT '+s.hh+'-'+s.ah;
    if(scope==='r2') return 'R2 '+s.hr2+'-'+s.ar2;
    return s.hg+'-'+s.ag;
  }
  function decide(it, s){
    var k=it.kind;
    if(k==='over'||k==='team'){
      var c=tallyCount(it.tally,s);
      if(c==null) return {status:'in_joc',rezultat:null,context:''};
      var ended=phaseEnded(it.scope,s);
      if(c>=it.need) return {status:'decontat',rezultat:'DA',context:c+' marcate'};
      if(ended)      return {status:'decontat',rezultat:'NU',context:c+' marcate · final'};
      return {status:'in_joc',rezultat:null,context:'are '+c+' · mai trebuie '+(it.need-c)};
    }
    if(k==='btts'){
      var hsc=tallyCount(it.tally+'home', s), asc=tallyCount(it.tally+'away', s);
      if(hsc==null||asc==null) return {status:'in_joc',rezultat:null,context:''};
      var ended=phaseEnded(it.scope,s);
      if(hsc>0&&asc>0) return {status:'decontat',rezultat:'DA',context:'ambele au marcat'};
      if(ended)        return {status:'decontat',rezultat:'NU',context:scoreCtx(it.scope,s)};
      return {status:'in_joc',rezultat:null,context:hsc>0?'gazdele au marcat':(asc>0?'oaspeții au marcat':'niciuna încă')};
    }
    if(k==='bttsno'){
      var src=decide(it.src,s);
      if(src.status==='decontat'){
        if(src.rezultat==='DA') return {status:'decontat',rezultat:'imposibil',context:'ambele au marcat'};
        return {status:'decontat',rezultat:'DA',context:src.context};
      }
      return {status:'in_joc',rezultat:null,context:src.context};
    }
    if(k==='result'){
      if(phaseEnded(it.scope,s)){
        var hgs=it.scope==='r1'?s.hh:s.hg, ags=it.scope==='r1'?s.ah:s.ag;
        var w=hgs>ags?it.labels[0]:(hgs===ags?it.labels[1]:it.labels[2]);
        return {status:'decontat',rezultat:w,context:scoreCtx(it.scope,s)};
      }
      return {status:'in_joc',rezultat:null,context:''};
    }
    if(k==='dc'){
      if(phaseEnded(it.scope,s)){
        var hg2=it.scope==='r1'?s.hh:s.hg, ag2=it.scope==='r1'?s.ah:s.ag;
        var oc=hg2>ag2?'1':(hg2===ag2?'X':'2');
        var win=it.covers.indexOf(oc)>=0;
        return {status:'decontat',rezultat:win?'DA':'imposibil',context:scoreCtx(it.scope,s)};
      }
      return {status:'in_joc',rezultat:null,context:'derivată din 1X2'};
    }
    if(k==='next') return {status:'in_joc',rezultat:null,context:'live'};
    if(k==='plain'){
      if(it.p===100) return {status:'decontat',rezultat:'DA',context:'prag atins'};
      return {status:'in_joc',rezultat:null,context:''};
    }
    return {status:'in_joc',rezultat:null,context:''};
  }

  // ════════ COLECTAREA PIEȚELOR (sursă live când există, altfel static) ════════
  var items=[];
  function add(it){ if(it){ items.push(it); } }
  function over(label,group,scope,tally,need,p){ return {kind:'over',label:label,group:group,scope:scope,tally:tally,need:need,p:pc(p)}; }
  function team(label,group,scope,tally,need,p){ var o=over(label,group,scope,tally,need,p); o.kind='team'; return o; }
  function btts(label,group,scope,tally,p){ return {kind:'btts',label:label,group:group,scope:scope,tally:tally,p:pc(p)}; }
  function plain(label,group,p){ return {kind:'plain',label:label,group:group,p:pc(p)}; }
  function result(label,group,scope,labels,classes){ return {kind:'result',label:label,group:group,scope:scope,labels:labels,classes:classes}; }
  function nextg(label,group,classes){ return {kind:'next',label:label,group:group,classes:classes}; }

  // 1X2 — sursă unică, NORMALIZAT la 100% înainte de afișare ȘI de derivarea șansei duble
  var rfLive=_preLive?lp3('result_final'):null;
  var _r=norm3([ rfLive?rfLive['1']:sp('home_win'), rfLive?rfLive['X']:sp('draw'), rfLive?rfLive['2']:sp('away_win') ]);
  var p1=_r[0], px=_r[1], p2=_r[2];

  // ── MECI (total) ──
  add(over('Peste 0.5 goluri','Total meci','match','total',1, gp('total',0.5,'over05_total')));
  add(over('Peste 1.5 goluri','Total meci','match','total',2, gpML('total',1.5,'goals_total_over15','over15_total')));
  add(over('Peste 2.5 goluri','Total meci','match','total',3, gpML('total',2.5,'goals_total_over25','over25_total')));
  add(over('Peste 3.5 goluri','Total meci','match','total',4, gpML('total',3.5,'goals_total_over35','over35_total')));
  add(over('Peste 4.5 goluri','Total meci','match','total',5, gpML('total',4.5,'goals_total_over45','over45_total')));
  add(team('Peste 0.5 — '+hn,'Goluri '+hn,'match','home',1, gp('home',0.5,'over05_home')));
  add(team('Peste 1.5 — '+hn,'Goluri '+hn,'match','home',2, gp('home',1.5,'over15_home')));
  add(team('Peste 2.5 — '+hn,'Goluri '+hn,'match','home',3, gp('home',2.5,'over25_home')));
  add(team('Peste 0.5 — '+an,'Goluri '+an,'match','away',1, gp('away',0.5,'over05_away')));
  add(team('Peste 1.5 — '+an,'Goluri '+an,'match','away',2, gp('away',1.5,'over15_away')));
  add(team('Peste 2.5 — '+an,'Goluri '+an,'match','away',3, gp('away',2.5,'over25_away')));
  // FIX consistență BTTS (DOAR meci întreg, strat de PREZENTARE): când o echipă a marcat
  // deja, BTTS-DA ≡ team-total „Peste 0.5" al echipei care N-A marcat (score-aware via gp/g2,
  // EXACT aceleași gp() ca rândurile team-total 1602/1605). NU atinge modele/scoring.
  var _bttsBase=_preLive?lp('btts_final'):sp('btts_total');
  var th=gp('home',0.5,'over05_home'), ta=gp('away',0.5,'over05_away');
  var bttsDA;
  if(hg>0&&ag>0)         bttsDA=100;          // ambele au marcat deja
  else if(ag>0&&hg===0)  bttsDA=th;           // gazda trebuie să marcheze ≥1
  else if(hg>0&&ag===0)  bttsDA=ta;           // oaspeții trebuie să marcheze ≥1
  else                   bttsDA=_bttsBase;    // 0-0: nereductibil → valoarea existentă
  if(bttsDA==null)       bttsDA=_bttsBase;    // gardă null → fallback existent
  var bttsM=btts('Ambele marchează (DA)','BTTS','match','', bttsDA);
  add(bttsM);
  add({kind:'bttsno',label:'Ambele marchează (NU)',group:'BTTS',src:bttsM,p:(bttsM.p!=null?100-bttsM.p:null)});
  add(result('Rezultat final','Rezultat','match',['1 '+hn,'X Egal','2 '+an],
       [['1 '+hn,p1],['X Egal',px],['2 '+an,p2]]));
  add({kind:'dc',label:'Șansă dublă 1X',group:'Rezultat',scope:'match',covers:['1','X'],p:dc(p1,px)});
  add({kind:'dc',label:'Șansă dublă X2',group:'Rezultat',scope:'match',covers:['X','2'],p:dc(px,p2)});
  add({kind:'dc',label:'Șansă dublă 12',group:'Rezultat',scope:'match',covers:['1','2'],p:dc(p1,p2)});
  add(plain('Cartonașe peste 3.5','Cartonașe total',sp('cards_over35')));
  add(plain('Cartonașe peste 4.5','Cartonașe total',sp('cards_over45')));
  add(plain('Cartonașe peste 5.5','Cartonașe total',sp('cards_over55')));
  add(plain('Cartonașe '+hn+' peste 1.5','Cartonașe '+hn,sp('cards_home_over15')));
  add(plain('Cartonașe '+hn+' peste 2.5','Cartonașe '+hn,sp('cards_home_over25')));
  add(plain('Cartonașe '+an+' peste 1.5','Cartonașe '+an,sp('cards_away_over15')));
  add(plain('Cartonașe '+an+' peste 2.5','Cartonașe '+an,sp('cards_away_over25')));
  add(plain('Cornere peste 8.5','Cornere total',sp('corners_over85')));
  add(plain('Cornere peste 9.5','Cornere total',sp('corners_over95')));
  add(plain('Cornere peste 10.5','Cornere total',sp('corners_over105')));
  add(plain('Cornere '+hn+' peste 4.5','Cornere '+hn,sp('corners_home_over45')));
  add(plain('Cornere '+hn+' peste 5.5','Cornere '+hn,sp('corners_home_over55')));
  add(plain('Cornere '+an+' peste 4.5','Cornere '+an,sp('corners_away_over45')));
  add(plain('Cornere '+an+' peste 5.5','Cornere '+an,sp('corners_away_over55')));

  // ── REPRIZA 1 ──
  var r1Live=!!(_preLive && elapsedNum<=45 && lp3('result_r1'));
  add(over('R1 peste 0.5','Repriza 1','r1','r1total',1, r1Live?lp('goals_r1_over05'):sp('ht_over05')));
  add(over('R1 peste 1.5','Repriza 1','r1','r1total',2, r1Live?lp('goals_r1_over15'):sp('ht_over15')));
  add(over('R1 peste 2.5','Repriza 1','r1','r1total',3, r1Live?lp('goals_r1_over25'):sp('ht_over25')));
  add(team('R1 '+hn+' peste 0.5','Repriza 1 · '+hn,'r1','r1home',1, r1Live?lp('home_goals_r1_over05'):sp('ht_home')));
  add(team('R1 '+hn+' peste 1.5','Repriza 1 · '+hn,'r1','r1home',2, r1Live?lp('home_goals_r1_over15'):sp('ht_home_over15')));
  add(team('R1 '+an+' peste 0.5','Repriza 1 · '+an,'r1','r1away',1, r1Live?lp('away_goals_r1_over05'):sp('ht_away')));
  add(team('R1 '+an+' peste 1.5','Repriza 1 · '+an,'r1','r1away',2, r1Live?lp('away_goals_r1_over15'):sp('ht_away_over15')));
  add(btts('Ambele marchează R1','Repriza 1','r1','r1', r1Live?lp('btts_r1'):sp('ht_btts')));
  var rr1=r1Live?lp3('result_r1'):null;
  if(rr1||r1Done){
    var r1c=rr1?norm3([rr1['1'],rr1['X'],rr1['2']]):[null,null,null];
    add(result('Rezultat R1','Repriza 1','r1',['1 '+hn,'X Egal','2 '+an],
       [['1 '+hn,r1c[0]],['X Egal',r1c[1]],['2 '+an,r1c[2]]]));
  }
  if(r1Live){
    add(plain('Cartonașe R1 peste 1.5','Cartonașe R1',lp('cards_r1_over15')));
    add(plain('Cartonașe R1 peste 2.5','Cartonașe R1',lp('cards_r1_over25')));
    var ng1=lp3('next_goal_r1');
    if(ng1){ var n1=norm3([ng1.home,ng1.none,ng1.away]); add(nextg('Următorul gol R1','Repriza 1',[['⚽ '+hn,n1[0]],['Niciun gol',n1[1]],['⚽ '+an,n1[2]]])); }
  }

  // ── REPRIZA 2 (mereu colectată: pre-kickoff toate 3 grupele apar 1-2-3) ──
  var r2Live=!!(_preLive && elapsedNum>45 && lp3('result_final'));
  add(over('R2 peste 0.5','Repriza 2','r2','r2total',1, r2Live?lp('goals_r2_over05'):sp('r2_over05')));
  add(over('R2 peste 1.5','Repriza 2','r2','r2total',2, r2Live?lp('goals_r2_over15'):sp('r2_over15')));
  if(!r2Live) add(over('R2 peste 2.5','Repriza 2','r2','r2total',3, sp('r2_over25')));
  add(team('R2 '+hn+' peste 0.5','Repriza 2 · '+hn,'r2','r2home',1, r2Live?lp('home_goals_r2_over05'):sp('r2_home')));
  add(team('R2 '+hn+' peste 1.5','Repriza 2 · '+hn,'r2','r2home',2, r2Live?lp('home_goals_r2_over15'):sp('r2_home_over15')));
  add(team('R2 '+an+' peste 0.5','Repriza 2 · '+an,'r2','r2away',1, r2Live?lp('away_goals_r2_over05'):sp('r2_away')));
  add(team('R2 '+an+' peste 1.5','Repriza 2 · '+an,'r2','r2away',2, r2Live?lp('away_goals_r2_over15'):sp('r2_away_over15')));
  add(btts('Ambele marchează R2','Repriza 2','r2','r2', r2Live?lp('btts_final'):sp('r2_btts')));
  var rp2raw=[sp('r2_home_win'),sp('r2_draw'),sp('r2_away_win')], rp2n=norm3(rp2raw);
  if(rp2raw[0]!=null||rp2raw[1]!=null||rp2raw[2]!=null||r1Done)
    add(result('Rezultat R2','Repriza 2','r2',['1 '+hn,'X Egal','2 '+an],[['1 '+hn,rp2n[0]],['X Egal',rp2n[1]],['2 '+an,rp2n[2]]]));
  if(r2Live){
    var ng2=lp3('next_goal_r2');
    if(ng2){ var n2=norm3([ng2.home,ng2.none,ng2.away]); add(nextg('Următorul gol','Repriza 2',[['⚽ '+hn,n2[0]],['Niciun gol',n2[1]],['⚽ '+an,n2[2]]])); }
  }

  // ════════ DECONTARE + FAZĂ + PRIORITATE ════════
  function phaseOf(it){ return it.scope==='r1'?'r1':(it.scope==='r2'?'r2':'match'); }
  // Ordine FIXĂ de prioritate în grupă: GOLURI (total cresc → echipă → BTTS → 1X2 →
  // șansă dublă) → CARTONAȘE (total → echipă) → CORNERE (total → echipă).
  function prioOf(it){
    var lab=it.label||'', grp=it.group||'';
    if(it.kind==='over')   return 100+(it.need||0);
    if(it.kind==='team')   return 120+((it.tally&&it.tally.indexOf('away')>=0)?10:0)+(it.need||0);
    if(it.kind==='btts')   return 150;
    if(it.kind==='bttsno') return 151;
    if(it.kind==='result') return 160;
    if(it.kind==='next')   return 165;
    if(it.kind==='dc')     return 170+(/12/.test(lab)?2:(/X2/.test(lab)?1:0));
    if(it.kind==='plain'){
      var isCard=/Cartona/i.test(grp)||/Cartona/i.test(lab);
      var thr=parseInt((lab.match(/(\d+)\.5/)||[])[1]||0,10);
      var off=/total/i.test(grp)?0:(grp.indexOf(an)>=0?40:20);
      return (isCard?300:400)+off+thr;
    }
    return 250;
  }
  function conv(it){
    if(it.kind==='result'||it.kind==='next'){
      var cls=it.classes; if(!cls) return -1;
      var mx=-1; cls.forEach(function(c){ if(c[1]!=null&&c[1]>mx)mx=c[1]; });
      return mx<0?-1:(mx-100/cls.length);
    }
    return it.p!=null?Math.abs(it.p-50):-1;
  }
  items.forEach(function(it){ it.dec=decide(it,st); it.c=conv(it); it.phase=phaseOf(it); it.prio=prioOf(it); });
  var multiKind=function(it){ return it.kind==='result'||it.kind==='next'; };
  var singleProb=function(it){ return !multiKind(it) && it.p!=null; };
  function famOf(it){
    if(it.kind==='result'||it.kind==='dc'||it.kind==='next') return 'result';
    if(it.kind==='plain'){ var g=(it.group||'')+(it.label||''); if(/Cartona/i.test(g)) return 'cards'; if(/Cornere/i.test(g)) return 'corners'; }
    return 'goals';
  }
  items.forEach(function(it){ it.fam=famOf(it); });

  var inplay=items.filter(function(it){
    if(it.dec.status!=='in_joc') return false;
    if(multiKind(it)) return true;
    return it.p!=null;
  });
  var settled=items.filter(function(it){ return it.dec.status==='decontat'; });

  // 🔒 APROAPE DECISE: single-prob în joc cu p<AD_LOW sau p>AD_HIGH → secțiune separată
  // (dispar din grupe ȘI din Oportunități). La update WS, dacă ies din prag → revin în grupă.
  var nearDec=inplay.filter(function(it){ return singleProb(it) && (it.p<AD_LOW||it.p>AD_HIGH); });
  var nearSet={}; nearDec.forEach(function(it){ nearSet[it.phase+'|'+it.label]=1; });
  nearDec.sort(function(a,b){ return b.p-a.p; });
  var grpItems=inplay.filter(function(it){ return !nearSet[it.phase+'|'+it.label]; });

  // Grupare pe faze (din grpItems); ordine internă FIXĂ (prio).
  var byPhase={match:[],r1:[],r2:[]};
  grpItems.forEach(function(it){ (byPhase[it.phase]||byPhase.match).push(it); });
  Object.keys(byPhase).forEach(function(ph){ byPhase[ph].sort(function(a,b){ return a.prio-b.prio; }); });
  var order;
  if(lc.status==='1H') order=['r1','match','r2'];
  else if(lc.status==='2H'||lc.status==='HT'||lc.status==='ET') order=['r2','match','r1'];
  else order=['match','r1','r2'];
  var GROUP_T={ match:'Meci întreg', r1:'Repriza 1', r2:'Repriza 2' };

  // ⭐ OPORTUNITĂȚI: single-prob, p∈[OPP_MIN,OPP_MAX], relevanță de fază, top OPP_MAX_N.
  var phaseElig=function(it){
    if(lc.status==='2H'||lc.status==='HT'||lc.status==='ET') return it.phase!=='r1';   // R1 e decontată de decide()
    return true;   // R1 sau pre-meci: meci întreg + R1 + R2
  };
  var opps=grpItems.filter(function(it){ return singleProb(it) && it.p>=OPP_MIN && it.p<=OPP_MAX && phaseElig(it); })
                   .sort(function(a,b){ return b.p-a.p; }).slice(0, OPP_MAX_N);
  function motivOf(it){
    if(it.phase==='r2' && lc.status==='1H') return 'R2 abia urmează';
    var ctx=it.dec.context||'', m=ctx.match(/mai trebuie \d+/);
    if(m && lc.isLive){
      var rem=(it.phase==='r1')?Math.max(0,45-elapsedNum):Math.max(0,90-elapsedNum);
      return '~'+rem+' min rămase · '+m[0];
    }
    return 'zonă de încredere';
  }

  // ════════ RANDARE (compact · glassmorphism existent · tokens) ════════
  var semClr=function(p){ return mdxCol(p); };
  function triCells(cls){
    var mi=-1,mv=-1; cls.forEach(function(c,i){ if(c[1]!=null&&c[1]>mv){mv=c[1];mi=i;} });
    return '<div style="display:grid;grid-template-columns:repeat('+cls.length+',1fr);gap:6px">'+cls.map(function(c,i){
      var v=c[1],lead=(i===mi&&v!=null),col=lead?'#2ee6c0':(v==null?'#6b7a99':'#cdd8e6');
      return '<div class="mc"'+(lead?' style="border-color:rgba(0,212,168,.55)"':'')+'><div class="mc-name">'+htmlEsc(c[0])+'</div>'
        +'<div class="mc-prob" style="color:'+col+';font-weight:'+(lead?900:700)+'">'+(v!=null?v+'%':'—')+'</div></div>';
    }).join('')+'</div>';
  }
  // Rând COMPACT: [nume+context | procent] + bară 3px jos. grp=secțiune (match/r1/r2/ad/opp);
  // kp=prefix cheie (chei distincte pt count-up/flash când aceeași piață apare în 2 secțiuni).
  function rowBar(it,delay,grp,kp){
    var p=it.p, col=semClr(p), rawkey=(kp||'')+it.phase+'|'+it.label, prev=_store0[rawkey];
    var binit=_first?0:((prev!=null)?prev:(p!=null?p:0));
    var ptxt=(p==null)?'—':(_first?'0%':(p+'%'));
    var rcls=_first?'mlx-row mlx-anim':'mlx-row', rsty=_first?(' style="animation-delay:'+delay+'ms"'):'';
    var ctx=it.dec.context?(' · '+htmlEsc(it.dec.context)):'';
    return '<div class="'+rcls+'" data-fam="'+it.fam+'" data-grp="'+(grp||'')+'"'+rsty+'>'
      +'<div class="nm"><b>'+htmlEsc(it.label)+'</b><small>'+htmlEsc(it.group)+ctx+'</small>'
      +'<div class="mlx-bar"><i data-w="'+(p!=null?p:0)+'" style="width:'+binit+'%;background:'+col+'"></i></div></div>'
      +'<div class="pct" data-k="'+htmlEsc(rawkey)+'" data-v="'+(p!=null?p:'')+'" style="color:'+col+'">'+ptxt+'</div></div>';
  }
  // Rând OPORTUNITATE: motiv verde scurt în loc de subtext.
  function rowOpp(it,delay){
    var p=it.p, col=semClr(p), rawkey='opp|'+it.phase+'|'+it.label, prev=_store0[rawkey];
    var binit=_first?0:((prev!=null)?prev:(p!=null?p:0));
    var ptxt=(p==null)?'—':(_first?'0%':(p+'%'));
    var rcls=_first?'mlx-row mlx-anim':'mlx-row', rsty=_first?(' style="animation-delay:'+delay+'ms"'):'';
    return '<div class="'+rcls+'" data-fam="'+it.fam+'" data-grp="opp"'+rsty+'>'
      +'<div class="nm"><b>'+htmlEsc(it.label)+'</b><small style="color:var(--pk)">'+htmlEsc(motivOf(it))+'</small>'
      +'<div class="mlx-bar"><i data-w="'+(p!=null?p:0)+'" style="width:'+binit+'%;background:'+col+'"></i></div></div>'
      +'<div class="pct" data-k="'+htmlEsc(rawkey)+'" data-v="'+(p!=null?p:'')+'" style="color:'+col+'">'+ptxt+'</div></div>';
  }
  function rowMulti(it,delay,grp){
    var cls=(_first?'mlx-anim ':'')+'mlx-multi', sty=_first?('animation-delay:'+delay+'ms'):'';
    return '<div class="'+cls+'" data-fam="'+it.fam+'" data-grp="'+(grp||'')+'"'+(sty?(' style="'+sty+'"'):'')+'>'
      +'<div class="ml-sub" style="margin:6px 0 4px">'+htmlEsc(it.label)+'</div>'+triCells(it.classes)+'</div>';
  }
  function rowSettled(it){
    var r=it.dec.rezultat||'—', g=r==='DA'?'✓':(r==='NU'?'✗':'⊘');
    return '<div class="mlx-set"><span class="sg">'+g+' '+htmlEsc(String(r).toUpperCase())+'</span>'
      +'<span style="flex:1">'+htmlEsc(it.label)+'</span>'
      +'<span style="color:#5a6a80">'+htmlEsc(it.dec.context||'')+'</span></div>';
  }

  // Header status (scor + minut)
  var minTxt, minClr;
  if(lc.isHT){ minTxt='Pauză · HT '+(htKnown?hh+'-'+ah:'?'); minClr='#ffcc44'; }
  else if(lc.status==='2H'||lc.status==='ET'){ minTxt='min '+elapsedNum+' · R2'; minClr='#ff7777'; }
  else if(lc.status==='1H'){ minTxt='min '+elapsedNum+' · R1'; minClr='#ff7777'; }
  else if(ft){ minTxt='Final'; minClr='var(--mu)'; }
  else { minTxt='Pre-meci'; minClr='var(--mu)'; }
  var liveDot=lc.isLive?'<span class="mlx-dot"></span>':'';
  var trainedK=ml.trainedOn?('~'+Math.round(ml.trainedOn/1000)+'k meciuri'):null;
  var chipFam='all'; try{ chipFam=localStorage.getItem('mlx_chip')||'all'; }catch(_){}
  var gopen=function(ph){ try{ return localStorage.getItem('mlx_grp_'+ph)!=='0'; }catch(_){ return true; } };
  var gopenC=function(ph){ try{ return localStorage.getItem('mlx_grp_'+ph)==='1'; }catch(_){ return false; } };   // default ÎNCHIS (ad/dec)
  var CHIPS=[['all','Toate'],['goals','Goluri'],['cards','Cartonașe'],['corners','Cornere'],['result','Rezultat']];

  var out='';

  // 1. STICKY: scor + chips de familie
  out+='<div class="mlx-sticky">';
  if(lc.isLive||lc.isHT||ft) out+='<div class="mlx-head"><span class="sc">'+hg+' – '+ag+'</span>'+liveDot
    +'<span style="font-size:13px;font-weight:700;color:'+minClr+'">'+minTxt+'</span></div>';
  out+='<div class="mlx-chips">'+CHIPS.map(function(c){
    return '<div class="mlx-chip'+(c[0]===chipFam?' on':'')+'" data-fam="'+c[0]+'" onclick="mlxSetChip(\''+c[0]+'\')">'+c[1]+'</div>';
  }).join('')+'</div>';
  out+='</div>';

  var aidx=1;
  // 2. ⭐ OPORTUNITĂȚI (prima secțiune)
  if(opps.length){
    out+='<div class="mlx-zone'+(_first?' mlx-anim':'')+'" data-hideempty="opp">Oportunități <span class="gn" data-count-of="opp">'+opps.length+'</span></div>';
    opps.forEach(function(it){ out+=rowOpp(it, Math.min(aidx*30,400)); aidx++; });
  }

  // 3. GRUPELE pe faze (colapsabile, memorate în localStorage; ordine internă fixă)
  order.forEach(function(ph){
    var arr=byPhase[ph]; if(!arr||!arr.length) return;
    out+='<details class="mlx-grpd" data-ph="'+ph+'" data-hideempty="'+ph+'"'+(gopen(ph)?' open':'')
      +' ontoggle="try{localStorage.setItem(\'mlx_grp_\'+this.dataset.ph,this.open?\'1\':\'0\')}catch(e){}">';
    out+='<summary>'+GROUP_T[ph]+'<span class="gn" data-count-of="'+ph+'">'+arr.length+'</span><span class="arw">'+MDX_CH+'</span></summary><div>';
    arr.forEach(function(it){
      var delay=Math.min(aidx*30,400); aidx++;
      out+= multiKind(it)?rowMulti(it,delay,ph):rowBar(it,delay,ph,'');
    });
    out+='</div></details>';
  });
  if(!grpItems.length && !opps.length){
    out+='<div style="font-size:11px;color:var(--mu);padding:8px 2px">Toate piețele relevante sunt decontate.</div>';
  }

  // 4. 🔒 APROAPE DECISE (implicit strânsă)
  if(nearDec.length){
    out+='<details class="mlx-acc" data-ph="ad" data-hideempty="ad"'+(gopenC('ad')?' open':'')
      +' ontoggle="try{localStorage.setItem(\'mlx_grp_\'+this.dataset.ph,this.open?\'1\':\'0\')}catch(e){}">'
      +'<summary>Aproape decise <span class="gn" data-count-of="ad">'+nearDec.length+'</span></summary><div>';
    nearDec.forEach(function(it){ out+=rowBar(it,0,'ad','ad|'); });
    out+='</div></details>';
  }

  // 5. ✓ DECONTATE (acordeon existent)
  if(settled.length){
    out+='<details class="mlx-acc" data-ph="dec"'+(gopenC('dec')?' open':'')
      +' ontoggle="try{localStorage.setItem(\'mlx_grp_\'+this.dataset.ph,this.open?\'1\':\'0\')}catch(e){}">'
      +'<summary data-n="'+settled.length+'">Decontate <span class="gn">'+settled.length+'</span></summary><div>';
    settled.forEach(function(it){ out+=rowSettled(it); });
    out+='</div></details>';
  }

  // 6. Footer model
  out+='<div style="font-size:10px;color:var(--mu);margin-top:14px;line-height:1.5">'
    +'Model: <b>HistGradientBoosting</b> · '+items.length+' piețe · calibrat zilnic'
    +(trainedK?(' · antrenat pe '+trainedK):'')+'</div>';

  body.innerHTML=out;
  try{ _mlxInit(body, _fid, _first); }catch(_){}
  _mlxEnteredFor=_fid;   // intrarea s-a jucat (sau a fost un re-render) → marchează meciul
}

// ── PROBABILITATE MARCARE — secțiune NOUĂ, complet independentă ──────────────
// NU citește și NU modifică calcConfidenceLive / calcConfidencePreMatch / NGP /
// score2/3/6/7. Combină DOAR câmpuri deja prezente în obiectul `d` (enrich +
// cache pre-meci + live_stats din fixture.statistics). Greutăți redistribuite
// proporțional când un factor lipsește.
function _msEnrich(d){
  var enrichBase=d.enrich||{};
  var fid=_md&&_md.fixtureId;
  var cached=(_pmEnrich&&_pmEnrich[fid])||(_genLiveEnrich&&_genLiveEnrich[fid])||{};
  return Object.assign({},enrichBase,cached);
}
function _msParseHA(s){
  if(!s||typeof s!=='string')return null;
  var mm=s.match(/H:([0-9.]+)\|A:([0-9.]+)/);
  return mm?{h:parseFloat(mm[1]),a:parseFloat(mm[2])}:null;
}
function calcScoringProbability(d,side){
  var clamp=function(v,lo,hi){return Math.max(lo,Math.min(hi,v));};
  var en=_msEnrich(d);
  var fix=d.fixture||{};
  var sh=(fix.fixture&&fix.fixture.status&&fix.fixture.status.short)||'NS';
  var isLive=(['1H','2H','HT','ET','BT','P','LIVE','INT']).indexOf(sh)>=0;
  var stats=(fix&&fix.statistics)||[];
  var idx=side==='home'?0:1;
  var getSt=function(type){
    var t=stats[idx]&&stats[idx].statistics;
    if(!Array.isArray(t))return null;
    var e=t.find(function(s){return s.type===type;});
    var v=e&&e.value;
    if(v==null||v==='N/A'||v==='')return null;
    var n=parseFloat(v);return isFinite(n)?n:null;
  };
  var _v2=_lamBase((fix.fixture&&fix.fixture.id)||(_md&&_md.fixtureId));
  if(!isLive&&_v2&&isFinite(_v2[idx])){
    var _s=clamp((1-Math.exp(-_v2[idx]))*100,0,100);
    return {prob:Math.round(_s),factors:[{k:'poisson',w:1,s:_s,lam:_v2[idx]}],isLive:false};
  }
  var factors=[];
  // 1. Formă ofensivă (25%) — % meciuri în care a marcat (fallback medie goluri)
  var rate=side==='home'?en.homeScoreRate:en.awayScoreRate;
  var avg =side==='home'?en.homeAvgScored:en.awayAvgScored;
  if(rate!=null&&isFinite(rate)){
    factors.push({k:'form',w:0.25,s:clamp(rate,0,100),rate:rate,avg:avg});
  } else if(avg!=null&&isFinite(avg)){
    factors.push({k:'form',w:0.25,s:clamp((1-Math.exp(-avg))*100,0,100),rate:null,avg:avg});
  }
  // 2. H2H goluri marcate istoric (20%) — doar dacă H2H real (sample>0)
  if(en.h2hSample>0&&en.h2hGG!=null&&isFinite(en.h2hGG)){
    factors.push({k:'h2h',w:0.20,s:clamp(en.h2hGG,0,100),gg:en.h2hGG,n:en.h2hSample});
  }
  // 3. Poisson λ (25%) — P(marchează≥1) = 1 - e^(-λ)
  var lam=side==='home'?en.lambdaHome:en.lambdaAway;
  if(lam!=null&&isFinite(lam)){
    factors.push({k:'poisson',w:0.25,s:clamp((1-Math.exp(-lam))*100,0,100),lam:lam});
  }
  // 4. Live stats (20%) — DOAR meci LIVE: șuturi pe poartă + atacuri periculoase
  if(isLive){
    var sot=getSt('Shots on Goal');
    var da =getSt('Dangerous Attacks');
    if(sot!=null||da!=null){
      var liveS=Math.min(100,(sot||0)*15+(da||0)*0.4);
      factors.push({k:'live',w:0.20,s:liveS,sot:sot,da:da,mn:en.liveElapsed||(fix.fixture&&fix.fixture.status&&fix.fixture.status.elapsed)||null});
    }
  }
  // 5. Player Intelligence (10%) — penalizare/bonus din factorul atacant de top
  var tsf=_msParseHA(en._topScorerFactor);
  if(tsf){
    var m=side==='home'?tsf.h:tsf.a;
    if(m!=null&&isFinite(m)) factors.push({k:'pi',w:0.10,s:clamp(50+(m-1)*300,0,100),m:m});
  }
  if(!factors.length) return null;
  var wsum=factors.reduce(function(a,f){return a+f.w;},0);
  var p=factors.reduce(function(a,f){return a+f.s*(f.w/wsum);},0);
  return {prob:Math.round(clamp(p,0,100)),factors:factors,isLive:isLive};
}

// Numără cartonașele roșii per echipă din evenimente (Red Card + Second Yellow).
// d.events e singura sursă (calcFeatures/live_stats NU stochează roșii).
function _msRedCards(d,teamId){
  var evs=(d&&d.events)||[];var n=0;
  for(var i=0;i<evs.length;i++){
    var ev=evs[i];
    if(ev.type==='Card' && (ev.detail==='Red Card'||ev.detail==='Second Yellow Card')
       && ev.team && ev.team.id===teamId) n++;
  }
  return n;
}

// PROBABILITATE MARCARE LIVE — „cât de probabil MAI marchează echipa?".
// Poisson dinamic: P(≥1 gol în timpul rămas) = 1 - e^(-λ_ajustat).
// λ_ajustat = λ_baza × timp_rămas × game_state × roșii × formă.
// Memoryless Poisson ⇒ P(următorul gol) e independent de câte a marcat deja;
// „al X-lea gol" = (golurile proprii curente + 1).
function calcScoringProbabilityLive(d,side){
  var clamp=function(v,lo,hi){return Math.max(lo,Math.min(hi,v));};
  var en=_msEnrich(d);
  var fix=d.fixture||{};
  var st=fix.fixture&&fix.fixture.status||{};
  var elapsed=Number(st.elapsed)||0;
  var extra=Number(st.extra)||0;
  var hg=fix.goals?(fix.goals.home==null?0:fix.goals.home):0;
  var ag=fix.goals?(fix.goals.away==null?0:fix.goals.away):0;
  var lamBase=side==='home'?en.lambdaHome:en.lambdaAway;
  if(lamBase==null||!isFinite(lamBase)) return null;
  lamBase=Number(lamBase);

  // 2. Timp rămas (fracție din 90). Include prelungirile dacă elapsed le-a depășit.
  var totalMin=90+(extra>0?extra:0);
  var minutesLeft=Math.max(1,totalMin-elapsed);
  var timeFrac=clamp(minutesLeft/90,0.02,1);

  // Scor din perspectiva echipei
  var myGoals=side==='home'?hg:ag;
  var oppGoals=side==='home'?ag:hg;
  var lead=myGoals-oppGoals;

  // 3. Game state
  var gs;
  if(lead>=2) gs=0.75; else if(lead===1) gs=0.90; else if(lead===0) gs=1.00;
  else if(lead===-1) gs=1.15; else gs=1.25;

  // 4. Cartonașe roșii (din evenimente)
  var myId=side==='home'?(fix.teams&&fix.teams.home&&fix.teams.home.id):(fix.teams&&fix.teams.away&&fix.teams.away.id);
  var oppId=side==='home'?(fix.teams&&fix.teams.away&&fix.teams.away.id):(fix.teams&&fix.teams.home&&fix.teams.home.id);
  var myRed=_msRedCards(d,myId);
  var oppRed=_msRedCards(d,oppId);
  var redOwn=myRed>=2?0.45:myRed===1?0.70:1.0;
  var redOpp=oppRed>=2?1.40:oppRed===1?1.20:1.0;

  // 6. Formă ofensivă: scoreRate ±10% în jurul mediei (50%)
  var rate=side==='home'?en.homeScoreRate:en.awayScoreRate;
  var formF=1.0;
  if(rate!=null&&isFinite(rate)) formF=clamp(1+(Number(rate)-50)/500,0.90,1.10);

  var lamAdj=lamBase*timeFrac*gs*redOwn*redOpp*formF;
  var prob=Math.round(clamp((1-Math.exp(-lamAdj))*100,0,100));

  // Live intensity (informativ + boost ușor): SOT/DA din statistici
  var stats=(fix&&fix.statistics)||[];var idx=side==='home'?0:1;
  var getSt=function(type){
    var t=stats[idx]&&stats[idx].statistics;if(!Array.isArray(t))return null;
    var e=t.find(function(s){return s.type===type;});var v=e&&e.value;
    if(v==null||v==='N/A'||v==='')return null;var n=parseFloat(v);return isFinite(n)?n:null;
  };
  var sot=getSt('Shots on Goal');

  return {
    prob:prob, live:true, nextGoalNum:myGoals+1,
    lamBase:lamBase, lamAdj:lamAdj, minutesLeft:minutesLeft, lead:lead,
    gs:gs, redOwn:redOwn, redOpp:redOpp, myRed:myRed, oppRed:oppRed,
    formF:formF, sot:sot, elapsed:elapsed,
  };
}

// Dispatcher: live → logică dinamică nouă; NS/altele → calcScoringProbability vechi.
function calcScoringProb(d,side){
  var fix=d&&d.fixture||{};
  var sh=(fix.fixture&&fix.fixture.status&&fix.fixture.status.short)||'NS';
  var isLive=(['1H','2H','HT','ET','BT','P','LIVE','INT']).indexOf(sh)>=0;
  if(isLive){
    var st=fix.fixture.status,id=fix.fixture.id||_md.fixtureId,tm=fix.teams||{},hm=side==='home',g=liveGoalP(id,sh,st.elapsed,liveReds(d.events,tm.home&&tm.home.id,tm.away&&tm.away.id));
    if(g)return {prob:Math.round((hm?g.h:g.a)*100),live:true,v2:true,lam:_lamBase(id)[hm?0:1],rest:g.rest,own:g.reds[hm?0:1],opp:g.reds[hm?1:0]};
    if(_lamBase(id)&&_calibCache&&_calibCache.toate)return null;   // la 90+ și în prelungiri nu știm cât a mai rămas
    var r=calcScoringProbabilityLive(d,side);                     // meci fără λ v2
    if(r) return r;
  }
  return calcScoringProbability(d,side); // fallback NS / date insuficiente
}
function buildScoringExplain(name,res){
  var R=function(v){return Math.round(v);};
  // Forma LIVE (calcScoringProbabilityLive) — explicație din factorii dinamici.
  if(res.v2)return 'Înainte de meci, <b>'+htmlEsc(name)+'</b> avea λ v2 '+Number(res.lam).toFixed(2)+' (goluri așteptate). Din goluri, de obicei '+R(res.rest*100)+'% se dau după minutul acesta'+(res.own?', dar are cartonaș roșu (șansă mai mică)':'')+(res.opp?', iar adversarul are cartonaș roșu (șansă mai mare)':'')+' → '+res.prob+'%.';
  if(res.live){
    var seg=[];
    seg.push('λ='+Number(res.lamBase).toFixed(2));
    seg.push(res.minutesLeft+' min rămase');
    if(res.lead>=2) seg.push('conduce +'+res.lead+' (-25%)');
    else if(res.lead===1) seg.push('conduce +1 (-10%)');
    else if(res.lead===0) seg.push('egalitate');
    else if(res.lead===-1) seg.push('pierde -1 (+15%)');
    else seg.push('pierde '+res.lead+' (+25%)');
    if(res.myRed>0) seg.push(res.myRed+' roșu propriu ('+(res.redOwn<0.5?'-55%':'-30%')+')');
    if(res.oppRed>0) seg.push(res.oppRed+' roșu advers ('+(res.redOpp>1.3?'+40%':'+20%')+')');
    if(res.sot!=null) seg.push(res.sot+' șuturi pe poartă');
    return 'Sistemul estimează că <b>'+htmlEsc(name)+'</b> mai marchează ('+(res.nextGoalNum===1?'primul':'al '+res.nextGoalNum+'-lea')+' gol): '+seg.join(', ')+' → '+res.prob+'%.';
  }
  var parts=[];
  res.factors.forEach(function(f){
    if(f.k==='form'){
      parts.push(f.rate!=null?('formă ofensivă: marchează în '+R(f.rate)+'% din meciurile recente')
                             :('medie '+Number(f.avg).toFixed(2)+' goluri marcate/meci'));
    } else if(f.k==='h2h'){
      parts.push('H2H: '+R(f.gg)+'% meciuri directe cu goluri marcate (n='+f.n+')');
    } else if(f.k==='poisson'){
      parts.push('model Poisson λ='+Number(f.lam).toFixed(2)+' → '+R(f.s)+'% P(marchează)');
    } else if(f.k==='live'){
      var seg=[];
      if(f.sot!=null) seg.push(f.sot+' șuturi pe poartă');
      if(f.da!=null)  seg.push(f.da+' atacuri periculoase');
      var txt=seg.join(' · ');
      if(f.mn) txt+=' în '+f.mn+' min';
      parts.push('live: '+txt);
    } else if(f.k==='pi'){
      var d=R((f.m-1)*100);
      parts.push(f.m<1?('atacant de top absent/diminuat ('+d+'%)')
                      :('atacant de top prezent (+'+d+'%)'));
    }
  });
  return 'Sistemul estimează că <b>'+htmlEsc(name)+'</b> marchează pe baza: '+parts.join('; ')+'.';
}
// ── ECRANUL MECIULUI PE λ v2 (13.12.2026) — DOAR afisare. Formulele vechi, scorul de incredere si LIVE raman neschimbate.
// Intoarce copia lui en cu λ si probabilitatile recalculate (Poisson simplu) din λ v2; fara v2 -> en neschimbat.
function _mdV2Stats(en,fid){
  var v=_lamBase(fid);
  if(!v||v.length<2||!isFinite(v[0])||!isFinite(v[1]))return en;
  var lh=v[0],la=v[1],dist=function(l){var a=[Math.exp(-l)];for(var k=1;k<=20;k++)a.push(a[k-1]*l/k);return a;};
  var H=dist(lh),A=dist(la),w=0,dr=0,l=0,o15=0,o25=0;
  for(var i=0;i<H.length;i++)for(var j=0;j<A.length;j++){
    var p=H[i]*A[j];
    if(i>j)w+=p;else if(i===j)dr+=p;else l+=p;
    if(i+j>=2)o15+=p;
    if(i+j>=3)o25+=p;
  }
  var t=w+dr+l,pc=function(x){return Math.round(x*100);};
  var hw=pc(w/t),d=pc(dr/t),aw=pc(l/t);
  return Object.assign({},en,{_v2:true,lambdaHome:lh,lambdaAway:la,lambdaTotal:lh+la,
    over15Prob:pc(o15),over25Prob:pc(o25),ggProb:pc((1-H[0])*(1-A[0])),
    homeScoreRate:pc(1-H[0]),awayScoreRate:pc(1-A[0]),
    homeWin:hw,draw:d,awayWin:aw,dc1x:Math.min(100,hw+d),dcx2:Math.min(100,aw+d)});
}
// λ v2 pentru meciul deschis, daca nu e deja in cache; dupa raspuns redeseneaza ecranul.
var _mdV2Asked={};
function _mdV2Load(fid){
  if(!fid||_lamBase(fid)||_mdV2Asked[fid])return;
  _mdV2Asked[fid]=1;
  fetch('/api/pre-lambda?ids='+fid).then(function(r){return r.json();}).then(function(d){
    if(!d||!d.ok||!d.v2||!d.v2[fid]){return;}
    window._preLamV2[fid]=d.v2[fid];
    if(_md.tabIdx===0&&String(_md.fixtureId)===String(fid))mdRender();
  }).catch(function(){delete _mdV2Asked[fid];});
}

// ══════════════════════════════════════════════════════════════════════════
// PAGINA DE ECHIPĂ — refolosită din pagina de meci (tap pe logo/nume echipă).
// Folosește EXCLUSIV clasele CSS existente (md-overlay, md-tabs, md-tab,
// md-section, md-player-card, md-form-row, standings-tbl, srow-home, empty).
// Backend: GET /api/team?id=&league_id=&season= (read-only DB).
// ══════════════════════════════════════════════════════════════════════════
var _tp={data:null,tabIdx:0,teamId:0,leagueId:0};

// Deschide pagina echipei. leagueId opțional (din fixture) → join sezon corect.
function tpOpen(teamId,leagueId){
  if(!teamId)return;
  _tp.teamId=Number(teamId);_tp.leagueId=Number(leagueId)||0;_tp.tabIdx=0;_tp.data=null;
  var ov=document.getElementById('tp-overlay');
  ov.classList.add('open');
  document.getElementById('tp-body').innerHTML='<div class="spinner"><div class="spin"></div></div>';
  document.getElementById('tp-title').textContent='Echipă';
  document.querySelectorAll('#tp-overlay .md-tab').forEach(function(t,i){t.classList.toggle('active',i===0);});
  tpFetch();
}
function tpClose(){
  document.getElementById('tp-overlay').classList.remove('open');
}
function tpTab(idx){
  _tp.tabIdx=idx;
  document.querySelectorAll('#tp-overlay .md-tab').forEach(function(t,i){t.classList.toggle('active',i===idx);});
  mdxTabView('tp-overlay');
  tpRender();
}

// Swipe-to-close eliminat (cauza închideri accidentale) — închidere DOAR cu ← .


async function tpFetch(){
  try{
    var tid=_tp.teamId;
    var url='/api/team?id='+tid+(_tp.leagueId?'&league_id='+_tp.leagueId:'');
    var r=await fetch(url);
    var d=await r.json();
    if(d.error)throw new Error(d.error);
    if(_tp.teamId!==tid)return;
    _tp.data=d;
    var m=d.meta||{};
    document.getElementById('tp-title').textContent=m.teamName||'Echipă';
    tpRender();
  }catch(e){
    document.getElementById('tp-body').innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+htmlEsc(e.message)+'</div></div>';
  }
}

function tpRender(){
  var d=_tp.data;if(!d)return;
  try{
    if(_tp.tabIdx===0)tpRenderJucatori(d);
    else if(_tp.tabIdx===1)tpRenderForma(d);
    else if(_tp.tabIdx===2)tpRenderClasament(d);
    else if(_tp.tabIdx===3)tpRenderStatistici(d);
  }catch(e){
    console.error('[tpRender] tab '+_tp.tabIdx+' error:',e&&e.stack?e.stack:e);
    document.getElementById('tp-body').innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+htmlEsc(e.message)+'</div></div>';
  }
}

// Antet reutilizabil: logo + nume + ligă + loc (clasele md-section existente).
function tpHeaderHtml(m){
  var loc=m.rank?('locul '+m.rank):'';
  var sub=(m.leagueName||'')+(m.season?(' · '+m.season):'')+(loc?(' · '+loc):'');
  return '<div class="mdx-team">'+tLogo({logo:m.logo,name:m.teamName,id:m.teamId},52)+
    '<div><b>'+htmlEsc(m.teamName||'Echipă')+'</b><small>'+htmlEsc(sub)+'</small></div></div>';
}

function tpRenderJucatori(d){
  var body=document.getElementById('tp-body');
  var g=d.players||{G:[],D:[],M:[],F:[]};
  var total=(g.G.length+g.D.length+g.M.length+g.F.length);
  var out=tpHeaderHtml(d.meta||{});
  if(!total){
    out+='<div class="empty"><div class="empty-icon">👤</div><div class="empty-t">Lot indisponibil</div><div class="empty-s">Statisticile jucătorilor nu au fost colectate pentru această echipă</div></div>';
    body.innerHTML=out;return;
  }
  // Etichetă transparentă: dacă lotul afișat e dintr-un sezon diferit de cel curent.
  var meta=d.meta||{};
  var ps=meta.playersSeason, cs=meta.season;
  if(ps!=null && cs!=null && Number(ps)!==Number(cs)){
    out+='<div class="md-section-title" style="color:var(--mu);margin-bottom:8px">Lot · '+ps+' <span style="opacity:.7;text-transform:none;font-weight:600">(sezonul curent '+cs+' nu are încă jucători)</span></div>';
  }
  var groupTitles={G:'Portari',D:'Fundași',M:'Mijlocași',F:'Atacanți'};
  ['G','D','M','F'].forEach(function(key){
    var arr=g[key];if(!arr||!arr.length)return;
    out+='<div class="md-section"><div class="md-section-title">'+groupTitles[key]+'</div>';
    arr.forEach(function(p){
      var rClass=p.rating?p.rating>=7.5?'high':p.rating>=6.5?'mid':'low':'';
      out+='<div class="md-player-card">';
      out+='<div class="md-pc-top">';
      out+='<div><div class="md-pc-name">'+htmlEsc(p.name)+'</div><div class="md-pc-team">'+(p.position?htmlEsc(p.position)+' · ':'')+p.apps+' meciuri</div></div>';
      if(p.rating)out+='<div class="md-player-rating '+rClass+'">'+Number(p.rating).toFixed(1)+'</div>';
      out+='</div>';
      out+='<div class="md-pc-stats">';
      if(p.goals)out+='<span class="md-pc-stat">Goluri <span>'+p.goals+'</span></span>';
      if(p.assists)out+='<span class="md-pc-stat">Assist <span>'+p.assists+'</span></span>';
      if(p.yellows)out+='<span class="md-pc-stat">🟨 <span>'+p.yellows+'</span></span>';
      if(p.reds)out+='<span class="md-pc-stat">🟥 <span>'+p.reds+'</span></span>';
      out+='<span class="md-pc-stat">Min <span>'+p.minutes+'</span></span>';
      out+='</div></div>';
    });
    out+='</div>';
  });
  body.innerHTML=out;
}

function tpRenderForma(d){
  var body=document.getElementById('tp-body');
  var form=d.form||[];
  var out=tpHeaderHtml(d.meta||{});
  if(!form.length){
    out+='<div class="empty"><div class="empty-icon">📋</div><div class="empty-t">Fără formă</div><div class="empty-s">Niciun meci finalizat în istoricul acestei echipe</div></div>';
    body.innerHTML=out;return;
  }
  // Rezumat V-E-I din meciurile afișate (result e W/D/L, ca badge-urile existente)
  var w=0,dr=0,l=0;
  form.forEach(function(f){if(f.result==='W')w++;else if(f.result==='D')dr++;else l++;});
  out+='<div class="md-section"><div class="md-section-title">Ultimele '+form.length+' meciuri <small>'+w+' V · '+dr+' E · '+l+' Î</small></div>';
  form.forEach(function(f){
    var dt=f.date?new Date(f.date).toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit'}):'';
    out+='<div class="md-form-row">';
    out+='<div class="md-form-badge '+f.result+'">'+mdxRes(f.result)+'</div>';
    out+='<div class="md-form-score">'+htmlEsc(f.score)+'</div>';
    out+='<div class="md-form-opp">'+(f.home?'acasă':'deplasare')+' vs '+htmlEsc(f.opponent)+'</div>';
    out+='<div class="md-form-date">'+dt+'</div>';
    out+='</div>';
  });
  out+='</div>';
  body.innerHTML=out;
}

function tpRenderClasament(d){
  var body=document.getElementById('tp-body');
  var rows=d.standings||[];
  var out=tpHeaderHtml(d.meta||{});
  if(!rows.length){
    out+='<div class="empty"><div class="empty-icon">📊</div><div class="empty-t">Clasament indisponibil</div><div class="empty-s">Nu există meciuri finalizate în baza de date pentru această ligă/sezon</div></div>';
    body.innerHTML=out;return;
  }
  var myId=Number(d.meta&&d.meta.teamId);
  out+=mdxTable(rows,[myId]);
  body.innerHTML=out;
}

function tpRenderStatistici(d){
  var body=document.getElementById('tp-body');
  var s=d.stats||{};
  var out=tpHeaderHtml(d.meta||{});
  if(!s.played){
    out+='<div class="empty"><div class="empty-icon">📊</div><div class="empty-t">Statistici indisponibile</div><div class="empty-s">Niciun meci finalizat în istoricul echipei</div></div>';
    body.innerHTML=out;return;
  }
  out+='<div class="md-section"><div class="md-section-title">Statistici<small>toate meciurile terminate</small></div>';
  out+='<div class="league-profile">';
  function rowKV(label,val){return '<div class="lp-row"><span class="lp-label">'+label+'</span><span class="lp-val">'+val+'</span></div>';}
  out+=rowKV('Meciuri jucate',s.played);
  out+=rowKV('Goluri marcate',s.gf+(s.gfPerGame!=null?' ('+s.gfPerGame+'/meci)':''));
  out+=rowKV('Goluri primite',s.ga+(s.gaPerGame!=null?' ('+s.gaPerGame+'/meci)':''));
  out+=rowKV('Meciuri fără gol primit',s.cleanSheets);
  out+=rowKV('Meciuri fără gol marcat',s.failedToScore);
  out+='</div></div>';
  if(s.teamStrength!=null){
    out+=mdxH('Puterea echipei','din rating, goluri, pase și șuturi')+mdxBar('Putere',s.teamStrength,{raw:1});
  }
  body.innerHTML=out;
}

// ══════════════════════════════════════════════════════════════════════════
// CUPA MONDIALĂ 2026 — card featured pe LIVE + hub overlay (accent auriu).
// READ-ONLY: citește /api/worldcup (predicții existente), zero recalcul scoring/NGP.
// ══════════════════════════════════════════════════════════════════════════
// [P22] gol = neconfigurat → butonul de pariere NU se randează (fără link placeholder
// mort). Completează cu URL-ul real de afiliere pentru a-l reactiva.
var SPORTSBET_AFFILIATE_URL = '';
var WC_START = new Date('2026-06-11T00:00:00');
var WC_END   = new Date('2026-07-19T23:59:59');
var _wc={data:null,tabIdx:0,day:null,qual:null};

// Drapel echipă — GARANTAT pentru orice națională.
// Strategie: nume țară → ISO2 (mapă completă). Din ISO2 derivăm:
//   • imaginea reală: media.api-sports.io/flags/{iso2}.svg
//   • emoji (regional indicators) ca fallback la onerror → ZERO drapele goale.
// Dacă numele nu e în mapă, cădem pe logoUrl (crest din teams) apoi pe 🏳️.
var WC_ISO2 = {
  // CONMEBOL
  'argentina':'ar','brazil':'br','uruguay':'uy','colombia':'co','ecuador':'ec',
  'paraguay':'py','peru':'pe','chile':'cl','bolivia':'bo','venezuela':'ve',
  // CONCACAF
  'usa':'us','united states':'us','canada':'ca','mexico':'mx','costa rica':'cr',
  'panama':'pa','jamaica':'jm','honduras':'hn','el salvador':'sv','guatemala':'gt',
  'haiti':'ht','trinidad and tobago':'tt','curacao':'cw','curaçao':'cw',
  // UEFA
  'france':'fr','spain':'es','england':'gb-eng','germany':'de','portugal':'pt',
  'netherlands':'nl','italy':'it','belgium':'be','croatia':'hr','denmark':'dk',
  'switzerland':'ch','poland':'pl','serbia':'rs','wales':'gb-wls','scotland':'gb-sct',
  'austria':'at','ukraine':'ua','sweden':'se','turkey':'tr','türkiye':'tr','turkiye':'tr','norway':'no',
  'czech republic':'cz','czechia':'cz','hungary':'hu','romania':'ro','greece':'gr',
  'slovakia':'sk','slovenia':'si','republic of ireland':'ie','ireland':'ie','albania':'al',
  'bosnia and herzegovina':'ba','bosnia & herzegovina':'ba','bosnia':'ba',
  // CAF
  'morocco':'ma','senegal':'sn','tunisia':'tn','algeria':'dz','egypt':'eg',
  'nigeria':'ng','ghana':'gh','cameroon':'cm','ivory coast':'ci',"cote d'ivoire":'ci',
  'mali':'ml','south africa':'za','cape verde':'cv','dr congo':'cd','burkina faso':'bf',
  // AFC
  'japan':'jp','south korea':'kr','korea republic':'kr','iran':'ir','saudi arabia':'sa',
  'australia':'au','qatar':'qa','iraq':'iq','uae':'ae','united arab emirates':'ae',
  'uzbekistan':'uz','jordan':'jo','china':'cn','china pr':'cn','bahrain':'bh','oman':'om',
  // OFC
  'new zealand':'nz','new caledonia':'nc','fiji':'fj','solomon islands':'sb',
};
function _iso2ToEmoji(iso2){
  if(!iso2)return null;
  // coduri sub-naționale (Anglia/Scoția/Țara Galilor) — emoji dedicat
  if(iso2==='gb-eng')return '🏴󠁧󠁢󠁥󠁮󠁧󠁿';
  if(iso2==='gb-sct')return '🏴󠁧󠁢󠁳󠁣󠁴󠁿';
  if(iso2==='gb-wls')return '🏴󠁧󠁢󠁷󠁬󠁳󠁿';
  if(iso2.length!==2)return null;
  var cc=iso2.toUpperCase();
  return String.fromCodePoint(0x1F1E6+(cc.charCodeAt(0)-65), 0x1F1E6+(cc.charCodeAt(1)-65));
}
function wcCountryIso(name){ return WC_ISO2[String(name||'').trim().toLowerCase()] || null; }

function wcFlag(logoUrl, teamName, sz){
  sz=sz||18;
  var iso=wcCountryIso(teamName);
  var emoji=_iso2ToEmoji(iso);
  var emojiSpan='<span style="vertical-align:middle">'+(emoji||'🏳️')+'</span>';
  // 1) avem ISO2 → drapel SVG real garantat, cu fallback la emoji ISO2 (nu gol)
  if(iso){
    var url='https://media.api-sports.io/flags/'+iso+'.svg';
    return '<img src="'+url+'" width="'+sz+'" height="'+Math.round(sz*0.72)+'" style="border-radius:2px;object-fit:cover;vertical-align:middle;flex-shrink:0" '+
      'onerror="this.outerHTML=decodeURIComponent(\''+encodeURIComponent(emojiSpan)+'\')">';
  }
  // 2) fără ISO2 dar avem crest din teams → folosește-l, fallback emoji/glob
  if(logoUrl){
    return '<img src="'+logoUrl+'" width="'+sz+'" height="'+sz+'" style="border-radius:3px;object-fit:contain;vertical-align:middle;flex-shrink:0" '+
      'onerror="this.outerHTML=decodeURIComponent(\''+encodeURIComponent(emojiSpan)+'\')">';
  }
  // 3) nimic → emoji (sau glob neutru)
  return emojiSpan;
}
function wcFlagEmoji(name){
  var emoji=_iso2ToEmoji(wcCountryIso(name));
  return '<span style="vertical-align:middle">'+(emoji||'🏳️')+'</span>';
}

// Card featured pe feed-ul LIVE — 3 stări după dată. Apelat din renderMatches/loadLive.
function wcRenderFeatured(){
  var el=document.getElementById('wc-featured');
  if(!el)return;
  var now=new Date();
  if(now>WC_END){ el.style.display='none'; el.innerHTML=''; return; }  // după turneu: ascuns
  var pill='';
  if(now<WC_START){
    var days=Math.max(0,Math.ceil((WC_START-now)/86400000));
    pill='<span class="wc-pill gold">⏳ ÎNCEPE ÎN '+days+' ZILE</span>';
  } else {
    // 11 iun–19 iul: pill roșu cu N live (din ST.ms, league id 1)
    var n=0;
    try{ n=(ST.ms||[]).filter(function(m){return m.league&&Number(m.league.id)===1;}).length; }catch(e){}
    pill='<span class="wc-pill livep"><span class="dotpulse"></span>'+n+' LIVE</span>';
  }
  el.style.display='block';
  el.innerHTML='<div class="wc-card" onclick="wcOpen()">'+
    '<div class="wc-card-top">'+
      '<span class="wc-trophy">🏆</span>'+
      '<div style="min-width:0"><div class="wc-card-title">CUPA MONDIALĂ 2026</div>'+
      '<div class="wc-card-sub">SUA · Canada · Mexic · 48 echipe</div></div>'+
      pill+
    '</div></div>';
}

function wcOpen(){
  _wc.tabIdx=0;_wc.data=null;_wc.qual=null;
  var ov=document.getElementById('wc-overlay');ov.classList.add('open');
  document.getElementById('wc-body').innerHTML='<div class="spinner"><div class="spin"></div></div>';
  // Ordinea taburilor (default = GRUPE WC). Definită aici ca să rămână sincronă
  // cu dispatch-ul din wcRender() — index 0..4.
  var tabsEl=document.querySelector('#wc-overlay .md-tabs');
  if(tabsEl){
    tabsEl.innerHTML=
      '<button class="md-tab active" onclick="wcTab(0)">GRUPE WC</button>'+
      '<button class="md-tab" onclick="wcTab(1)">MECIURI</button>'+
      '<button class="md-tab" onclick="wcTab(2)">CALIFICĂRI</button>'+
      '<button class="md-tab" onclick="wcTab(3)">BRACKET</button>'+
      '<button class="md-tab" onclick="wcTab(4)">PONTUL</button>';
  }
  document.querySelectorAll('#wc-overlay .md-tab').forEach(function(t,i){t.classList.toggle('active',i===0);});
  wcFetch();
}
function wcClose(){ document.getElementById('wc-overlay').classList.remove('open'); }
function wcTab(idx){
  _wc.tabIdx=idx;
  document.querySelectorAll('#wc-overlay .md-tab').forEach(function(t,i){t.classList.toggle('active',i===idx);});
  wcRender();
}
// Swipe-to-close eliminat (cauza închideri accidentale) — închidere DOAR cu ← .

async function wcFetch(){
  try{
    var r=await fetch('/api/worldcup');var d=await r.json();
    if(d.error)throw new Error(d.error);
    _wc.data=d;wcRender();
  }catch(e){
    document.getElementById('wc-body').innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+htmlEsc(e.message)+'</div></div>';
  }
}
function wcRender(){
  var d=_wc.data;if(!d)return;
  try{
    if(_wc.tabIdx===0)wcRenderGroups(d);
    else if(_wc.tabIdx===1)wcRenderMatches(d);
    else if(_wc.tabIdx===2)wcRenderQualifiers();
    else if(_wc.tabIdx===3)wcRenderBracket(d);
    else if(_wc.tabIdx===4)wcRenderPont(d);
  }catch(e){
    document.getElementById('wc-body').innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+htmlEsc(e.message)+'</div></div>';
  }
}

function wcRenderPont(d){
  var body=document.getElementById('wc-body');
  var p=d.pont;
  if(!p){ body.innerHTML='<div class="empty"><div class="empty-icon">🎯</div><div class="empty-t">Niciun pont azi</div><div class="empty-s">Nu există predicții WC pentru meciurile de azi</div></div>'; return; }
  var cota=(p.cota!=null)?(' · cotă <b>'+Number(p.cota).toFixed(2)+'</b>'):'';
  var mk=p.market?(p.market+(p.marketProb!=null?(' ('+p.marketProb+'%)'):'')):'—';
  var out='<div class="wc-pont">';
  out+='<div class="wc-pont-match">'+htmlEsc(p.home||'?')+' vs '+htmlEsc(p.away||'?')+'</div>';
  out+='<div class="wc-pont-conf">'+(p.confidence!=null?Math.round(p.confidence)+'%':'—')+'</div>';
  out+='<div class="wc-pont-market">Piață recomandată: <b style="color:var(--gold)">'+htmlEsc(mk)+'</b>'+cota+'</div>';
  if(SPORTSBET_AFFILIATE_URL)out+='<a class="wc-bet-btn" href="'+SPORTSBET_AFFILIATE_URL+'" target="_blank" rel="noopener">PARIAZĂ PE SPORTSBET.IO →</a>';
  out+='</div>';
  body.innerHTML=out;
}

// Navigare pe zi (FlashScore-style) — schimbă ziua și re-randează.
function wcSetDay(day){ _wc.day=day; wcRenderMatches(_wc.data); }

function wcRenderMatches(d){
  var body=document.getElementById('wc-body');
  var ms=d.matches||[];
  var days=d.days||[];
  if(!ms.length){ body.innerHTML='<div class="empty"><div class="empty-icon">⚽</div><div class="empty-t">Program indisponibil</div><div class="empty-s">Programul WC nu e încă în baza de date (se colectează din collect-daily)</div></div>'; return; }
  var ec=function(v){return v==null?'#888':v>=70?'#22c55e':v>=50?'#f59e0b':'#ef4444';};
  // Ziua default: ziua selectată → azi (dacă are meciuri) → prima zi din program.
  var todayStr=new Date().toISOString().slice(0,10);
  if(!_wc.day || days.indexOf(_wc.day)<0){
    _wc.day = (days.indexOf(todayStr)>=0) ? todayStr : days[0];
  }
  // Bara de zile (calendar)
  var out='<div id="wc-datebar" style="display:flex;gap:4px;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;padding:2px 0 10px">';
  days.forEach(function(day){
    var dt=new Date(day+'T00:00:00');
    var lbl=dt.toLocaleDateString('ro-RO',{day:'2-digit',month:'short'});
    var active=(day===_wc.day);
    out+='<div onclick="wcSetDay(\''+day+'\')" style="flex:none;padding:7px 11px;border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;white-space:nowrap;'+
      (active?'background:linear-gradient(135deg,var(--gold),var(--gold2));color:#1a1500':'background:var(--sur2);color:var(--mu2)')+'">'+lbl+'</div>';
  });
  out+='</div>';
  // Meciurile zilei selectate — ACELAȘI stil de card ca tab-ul PRE-MECI (clasele pm-*).
  var dayMs=ms.filter(function(m){return m.day===_wc.day;});
  if(!dayMs.length){
    out+='<div class="md-section"><div class="bf-label" style="color:var(--mu)">Niciun meci în această zi</div></div>';
    body.innerHTML=out;return;
  }
  dayMs.forEach(function(m){
    var fid=m.fixtureId, hid=m.homeId||0, aid=m.awayId||0;
    var hn=m.home||'—', an=m.away||'—';
    // Eticheta competiție = numele grupei (ex "Group A"); crest = steag SVG (wcFlag).
    var grp=m.round||'Cupa Mondială';
    var kickoff=m.matchDate?new Date(m.matchDate).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}):'—';
    var wcDone={FT:1,AET:1,PEN:1}, isDone=!!wcDone[m.status];
    // Centrul rândului de meci, în funcție de stare: FT → scor final + „✓ FINAL"; live → scor
    // + „● LIVE"; NS → ora. Câștigătorul evidențiat verde (mrScore .w). [FT BUG: 1538999]
    var wcCenter = isDone
      ? mrScore(m.homeGoals,m.awayGoals,'✓ FINAL'+(m.status!=='FT'?(' · '+htmlEsc(m.status)):''),'var(--mu)')
      : (m.live
          ? mrScore(m.homeGoals,m.awayGoals,'● LIVE'+(m.ng!=null?(' '+m.ng+'%'):''),'var(--red)')
          : mrTime(kickoff));
    out+='<div class="pm-card" onclick="wcClose();mdOpen('+fid+','+hid+','+aid+',this)" style="cursor:pointer;position:relative">';
    out+='<div class="pm-header">';
    out+='<div class="pm-kickoff">'+htmlEsc(grp)+'</div>';
    out+=mrRow({flag:wcFlag(m.homeLogo,hn,32),name:htmlEsc(hn)},{flag:wcFlag(m.awayLogo,an,32),name:htmlEsc(an)},wcCenter);
    out+='</div>';
    var hasPred=(m.over15!=null)||(m.gg!=null)||(m.confidence!=null);
    if(isDone){
      // Scorul final e deja în rândul de meci (mr-center) → fără corp de predicții.
    }else if(hasPred){
      out+='<div class="pm-body">';
      if(m.over15!=null)out+='<div class="pm-meter-row"><div class="pm-meter-label">Over 1.5</div><div class="pm-meter-bar"><div class="pm-meter-fill" style="width:'+Math.min(m.over15||0,100)+'%;background:'+ec(m.over15)+'"></div></div><div class="pm-meter-pct" style="color:'+ec(m.over15)+'">'+Math.round(m.over15||0)+'%</div></div>';
      if(m.gg!=null)out+='<div class="pm-meter-row"><div class="pm-meter-label">GG</div><div class="pm-meter-bar"><div class="pm-meter-fill" style="width:'+Math.min(m.gg||0,100)+'%;background:'+ec(m.gg)+'"></div></div><div class="pm-meter-pct" style="color:'+ec(m.gg)+'">'+Math.round(m.gg||0)+'%</div></div>';
      if(m.over25!=null){
        out+='<div class="pm-stats"><span class="pm-stat">Over 2.5 <span style="color:'+ec(m.over25)+'">'+Math.round(m.over25)+'%</span></span></div>';
      }
      if(m.confidence!=null){
        var cs=Math.round(m.confidence);
        var confColor=cs>=70?'#22c55e':cs>=55?'#f59e0b':'#ef4444';
        out+='<div class="conf-bar-wrap">'+
          '<div class="conf-bar-bg"><div class="conf-bar-fill" style="width:'+cs+'%;background:'+confColor+'"></div></div>'+
          '<div class="conf-score-row">'+
            '<span class="conf-pct" style="color:'+confColor+'">'+cs+'%</span>'+
            '<span class="conf-label">ÎNCREDERE</span>'+
          '</div></div>';
      }
      out+='</div>';
    }else{
      out+='<div class="pm-body" style="display:flex;align-items:center;justify-content:space-between">';
      out+='<span style="font-size:11px;color:var(--mu)">Predicția apare mai aproape de start</span>';
      out+='</div>';
    }
    out+='</div>';
  });
  body.innerHTML=out;
}

function wcRenderGroups(d){
  var body=document.getElementById('wc-body');
  var allGroups=d.groups||[];
  // Defensiv: acceptă și numele NOI ale API-ului (CM 2026) ca fallback, dacă migrarea/
  // normalizarea din colector n-au rulat încă. "Group Stage - Group X" → "Group X";
  // "Group Stage" exact → "Ranking of third-placed teams".
  var wcNormGroup=function(n){
    n=String(n||'').trim();
    var m=n.match(/^Group Stage\s*[-–—]\s*(Group\s+.+)$/i); if(m) return m[1].trim();
    if(/^Group Stage$/i.test(n)) return 'Ranking of third-placed teams';
    return n;
  };
  allGroups.forEach(function(g){ g._dn=wcNormGroup(g.name); });
  // Separă grupele normale (Group A..L) de clasamentul „Ranking of third-placed teams".
  var isThird=function(n){return /third|ranking/i.test(n||'');};
  var groups=allGroups.filter(function(g){return !isThird(g._dn);});
  var third=allGroups.filter(function(g){return isThird(g._dn);});
  if(!groups.length && !third.length){ body.innerHTML='<div class="empty"><div class="empty-icon">📊</div><div class="empty-t">Grupe indisponibile</div><div class="empty-s">Clasamentul pe grupe nu e încă în baza de date</div></div>'; return; }
  // NU se deduplică după team_id — fiecare rând din grupă se randează ca atare (4/grupă).
  var cell=function(r){
    var logo=wcFlag(r.teamLogo,r.teamName,16)+' ';
    return '<td>'+r.played+'</td><td>'+r.win+'</td><td>'+r.draw+'</td><td>'+r.lose+'</td>'
      +'<td style="color:'+(Number(r.goalsDiff)>=0?'#22c55e':'#ef4444')+'">'+(Number(r.goalsDiff)>0?'+':'')+r.goalsDiff+'</td>'
      +'<td style="font-weight:800;color:var(--ac)">'+r.points+'</td></tr>';
  };
  var thead='<thead><tr><th>#</th><th class="tn">Echipă</th><th>J</th><th>V</th><th>E</th><th>Î</th><th>GD</th><th style="color:var(--ac)">Pct</th></tr></thead><tbody>';
  var out='';
  groups.forEach(function(g){
    out+='<div class="md-section"><div class="md-section-title" style="color:var(--gold)">'+htmlEsc(g._dn||g.name)+'</div>';
    out+='<div style="overflow-x:auto"><table class="standings-tbl">'+thead;
    g.rows.forEach(function(r){
      var qual=(r.rank<=2)?'srow-home':'';
      out+='<tr class="'+qual+'"><td style="color:var(--mu)">'+r.rank+'</td>';
      out+='<td class="tn" style="'+(r.rank<=2?'font-weight:800;':'')+'">'+wcFlag(r.teamLogo,r.teamName,16)+' '+htmlEsc(r.teamName||'')+'</td>';
      out+=cell(r);
    });
    out+='</tbody></table></div>';
    out+='<div style="font-size:10px;color:var(--mu);margin-top:6px"><span style="display:inline-block;width:10px;height:10px;background:rgba(34,197,94,.3);border-radius:2px;margin-right:4px"></span>Primele 2 — calificare</div>';
    out+='</div>';
  });
  // BONUS: tabel separat „LOCURILE 3" — primele 8 (verde) se califică în faza eliminatorie.
  third.forEach(function(g){
    var rows=(g.rows||[]).slice().sort(function(a,b){return (a.rank||99)-(b.rank||99);});
    out+='<div class="md-section"><div class="md-section-title" style="color:var(--gold)">🥉 LOCURILE 3</div>';
    out+='<div style="overflow-x:auto"><table class="standings-tbl">'+thead;
    rows.forEach(function(r,i){
      var passes=(i<8);   // primele 8 locuri 3 se califică
      out+='<tr class="'+(passes?'srow-home':'')+'"><td style="color:'+(passes?'#22c55e':'var(--mu)')+';font-weight:'+(passes?800:400)+'">'+(i+1)+'</td>';
      out+='<td class="tn" style="'+(passes?'font-weight:800;':'')+'">'+wcFlag(r.teamLogo,r.teamName,16)+' '+htmlEsc(r.teamName||'')+'</td>';
      out+=cell(r);
    });
    out+='</tbody></table></div>';
    out+='<div style="font-size:10px;color:var(--mu);margin-top:6px"><span style="display:inline-block;width:10px;height:10px;background:rgba(34,197,94,.3);border-radius:2px;margin-right:4px"></span>Primele 8 — calificare în faza eliminatorie</div>';
    out+='</div>';
  });
  body.innerHTML=out;
}

function wcRenderBracket(d){
  var body=document.getElementById('wc-body');
  var br=d.bracket||[];
  if(!br.length){ body.innerHTML='<div class="empty"><div class="empty-icon">🏆</div><div class="empty-t">Bracket indisponibil</div><div class="empty-s">Fazele eliminatorii nu sunt încă programate (TBD)</div></div>'; return; }
  var out='';
  br.forEach(function(rnd){
    out+='<div class="wc-br-round"><div class="md-section-title" style="color:var(--gold)">'+htmlEsc(rnd.round)+'</div>';
    rnd.matches.forEach(function(m){
      var sc=(m.homeGoals!=null&&m.awayGoals!=null)?(m.homeGoals+'-'+m.awayGoals):'–';
      var hf=m.tbd?'':wcFlag(m.homeLogo,m.home,16);
      var af=m.tbd?'':wcFlag(m.awayLogo,m.away,16);
      out+='<div class="wc-br-row'+(m.tbd?' tbd':'')+'">';
      out+=mrRow({flag:hf,name:htmlEsc(m.home||'TBD')},{flag:af,name:htmlEsc(m.away||'TBD')},'<span class="mr-score" style="font-size:15px">'+sc+'</span>');
      out+='</div>';
    });
    out+='</div>';
  });
  body.innerHTML=out;
}

// ── Tab CALIFICĂRI — date din /api/worldcup-qualifiers (endpoint separat) ──
// Confederații → grupe (expand/collapse) → standings + "Vezi meciuri" cu goluri.
var WC_CONF_META={
  'Europe':{e:'🇪🇺',l:'EUROPA · UEFA'},
  'Africa':{e:'🌍',l:'AFRICA · CAF'},
  'Asia':{e:'🌏',l:'ASIA · AFC'},
  'CONCACAF':{e:'🌎',l:'CONCACAF'},
  'South America':{e:'🌎',l:'AMERICA DE SUD · CONMEBOL'},
  'Oceania':{e:'🌊',l:'OCEANIA · OFC'},
};
async function wcRenderQualifiers(){
  var body=document.getElementById('wc-body');
  if(!_wc.qual){
    body.innerHTML='<div class="spinner"><div class="spin"></div></div>';
    try{
      var r=await fetch('/api/worldcup-qualifiers');var d=await r.json();
      if(d.error||d.ok===false)throw new Error(d.error||'eroare necunoscută');
      _wc.qual=d;
    }catch(e){
      body.innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+htmlEsc(e.message)+'</div></div>';
      return;
    }
  }
  var confs=_wc.qual.confederations||[];
  if(!confs.length){ body.innerHTML='<div class="empty"><div class="empty-icon">🌍</div><div class="empty-t">Calificări indisponibile</div><div class="empty-s">Rulează cron-ul collect-wc-qualifiers pentru a popula datele</div></div>'; return; }
  var out='';
  // Legendă culori
  out+='<div style="font-size:10px;color:var(--mu);margin-bottom:8px;display:flex;gap:14px;flex-wrap:wrap">'+
    '<span><span style="display:inline-block;width:10px;height:10px;background:rgba(34,197,94,.3);border-radius:2px;margin-right:4px"></span>Calificată</span>'+
    '<span><span style="display:inline-block;width:10px;height:10px;background:rgba(245,158,11,.3);border-radius:2px;margin-right:4px"></span>Baraj / Play-off</span></div>';
  confs.forEach(function(c){
    var meta=WC_CONF_META[c.name]||{e:'🏆',l:c.name};
    out+='<div class="md-section">';
    out+='<div class="md-section-title" style="color:var(--gold)">'+meta.e+' '+htmlEsc(meta.l)+'</div>';
    (c.groups||[]).forEach(function(g,gi){
      var gid='wcq_'+c.league_id+'_'+gi;
      out+='<div style="margin-bottom:12px">';
      out+='<div onclick="wcQualToggleGroup(\''+gid+'\')" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;background:var(--sur2);border-radius:8px;padding:8px 12px;font-weight:800;font-size:12px">'+
        '<span>'+htmlEsc(g.name)+'</span><span id="'+gid+'_arw">▼</span></div>';
      out+='<div id="'+gid+'" style="margin-top:6px">';
      // standings
      out+='<div style="overflow-x:auto"><table class="standings-tbl"><thead><tr><th>#</th><th class="tn">Echipă</th><th>J</th><th>V</th><th>E</th><th>Î</th><th>GD</th><th style="color:var(--ac)">Pct</th></tr></thead><tbody>';
      (g.standings||[]).forEach(function(rw){
        var desc=String(rw.description||'').toLowerCase();
        var rowstyle='';
        if(/qualified|world cup/.test(desc))rowstyle='background:rgba(34,197,94,.12)';
        else if(/play-?off/.test(desc))rowstyle='background:rgba(245,158,11,.12)';
        var gd=Number(rw.goals_diff||0);
        out+='<tr style="'+rowstyle+'">';
        out+='<td style="color:var(--mu)">'+rw.rank+'</td>';
        out+='<td class="tn">'+wcFlag(rw.team_logo,rw.team_name,16)+' '+htmlEsc(rw.team_name||'')+'</td>';
        out+='<td>'+(rw.played||0)+'</td><td>'+(rw.win||0)+'</td><td>'+(rw.draw||0)+'</td><td>'+(rw.lose||0)+'</td>';
        out+='<td style="color:'+(gd>=0?'#22c55e':'#ef4444')+'">'+(gd>0?'+':'')+gd+'</td>';
        out+='<td style="font-weight:800;color:var(--ac)">'+(rw.points||0)+'</td></tr>';
      });
      out+='</tbody></table></div>';
      // fixtures (expand/collapse)
      if((g.fixtures||[]).length){
        var mid=gid+'_m';
        out+='<div onclick="wcQualToggleMatches(\''+mid+'\')" style="cursor:pointer;text-align:center;font-size:11px;font-weight:700;color:var(--ac);padding:7px;margin-top:2px">Vezi meciuri <span id="'+mid+'_arw">▼</span></div>';
        out+='<div id="'+mid+'" style="display:none">';
        g.fixtures.forEach(function(m){
          var dt=m.match_date?new Date(m.match_date).toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit',year:'numeric'}):'—';
          var sc=(m.home_goals!=null&&m.away_goals!=null)?(m.home_goals+'-'+m.away_goals):'–';
          out+='<div onclick="wcShowMatchDetail('+m.fixture_id+')" style="cursor:pointer;padding:6px 4px;border-bottom:1px solid var(--bd)">';
          out+='<div style="font-size:10px;color:var(--mu);margin-bottom:3px">'+dt+'</div>';
          out+=mrRow({flag:wcFlag(null,m.home_team_name,14),name:htmlEsc(m.home_team_name||'')},{flag:wcFlag(null,m.away_team_name,14),name:htmlEsc(m.away_team_name||'')},'<span class="mr-score" style="font-size:14px">'+sc+'</span>');
          if((m.events||[]).length){
            var ev=m.events.map(function(e){
              var nm=(e.player_name||'').trim();var sh=nm.split(' ').slice(-1)[0]||nm;
              return '⚽ '+e.elapsed+"' "+htmlEsc(sh);
            }).join(' · ');
            out+='<div style="font-size:10px;color:var(--mu);margin-top:3px;padding-left:62px">'+ev+'</div>';
          }
          out+='</div>';
        });
        out+='</div>';
      }
      out+='</div>';  // gid content
      out+='</div>';  // group wrapper
    });
    out+='</div>';  // md-section
  });
  body.innerHTML=out;
}
function wcQualToggleGroup(id){
  var el=document.getElementById(id);var ar=document.getElementById(id+'_arw');
  if(!el)return;
  var open=el.style.display!=='none';
  el.style.display=open?'none':'';
  if(ar)ar.textContent=open?'▶':'▼';
}
function wcQualToggleMatches(id){
  var el=document.getElementById(id);var ar=document.getElementById(id+'_arw');
  if(!el)return;
  var open=el.style.display!=='none';
  el.style.display=open?'none':'block';
  if(ar)ar.textContent=open?'▼':'▲';
}

// ── Modal detalii meci CALIFICĂRI (scor, HT, evenimente, statistici) ──
function _wcFindQualMatch(fid){
  var confs=(_wc.qual&&_wc.qual.confederations)||[];
  for(var i=0;i<confs.length;i++){
    var gs=confs[i].groups||[];
    for(var j=0;j<gs.length;j++){
      var fx=gs[j].fixtures||[];
      for(var k=0;k<fx.length;k++){ if(fx[k].fixture_id===fid)return fx[k]; }
    }
  }
  return null;
}
function _wcEventIcon(e){
  if(e.type==='Goal')return (e.detail&&/own/i.test(e.detail))?'⚽ (og)':(e.detail&&/penalty/i.test(e.detail))?'⚽ (p)':'⚽';
  if(e.type==='Card')return (e.detail&&/red/i.test(e.detail))?'🟥':'🟨';
  return '•';
}
function _wcStatBar(label,hv,av){
  hv=(hv==null||hv==='')?null:Number(hv);
  av=(av==null||av==='')?null:Number(av);
  if(hv==null&&av==null)return '';
  var hh=hv||0, aa=av||0, tot=hh+aa;
  var hp=tot>0?Math.round(hh/tot*100):50, ap=100-hp;
  var fmt=function(v){return v==null?'-':(Number.isInteger(v)?v:Number(v).toFixed(2));};
  return '<div class="wc-mm-stat-row">'+
    '<span class="wc-mm-stat-v">'+fmt(hv)+'</span>'+
    '<div class="wc-mm-stat-mid"><div class="wc-mm-stat-label">'+htmlEsc(label)+'</div>'+
    '<div class="wc-mm-stat-bars"><div class="wc-mm-bar-h" style="width:'+hp+'%"></div><div class="wc-mm-bar-a" style="width:'+ap+'%"></div></div></div>'+
    '<span class="wc-mm-stat-v">'+fmt(av)+'</span></div>';
}
function wcShowMatchDetail(fid){
  var m=_wcFindQualMatch(fid);
  if(!m)return;
  var hn=m.home_team_name||'?', an=m.away_team_name||'?';
  var hid=m.home_team_id, aid=m.away_team_id;
  var sc=(m.home_goals!=null&&m.away_goals!=null)?(m.home_goals+' - '+m.away_goals):'– –';
  var htP=(m.score_ht&&m.score_ht.home!=null&&m.score_ht.away!=null)?('HT '+m.score_ht.home+'-'+m.score_ht.away):'';
  var dt=m.match_date?new Date(m.match_date).toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit',year:'numeric'}):'';
  var sub=[htP,dt].filter(Boolean).join(' · ');

  var html='<div class="wc-match-modal-content">';
  html+='<button class="wc-match-modal-close" onclick="wcCloseMatchDetail()">←</button>';
  html+='<div class="wc-match-modal-header">';
  html+=mrRow({flag:wcFlag(null,hn,26),name:htmlEsc(hn)},{flag:wcFlag(null,an,26),name:htmlEsc(an)},'<span class="mr-score" style="font-size:22px">'+sc+'</span>');
  html+='</div>';
  if(sub)html+='<div class="wc-mm-sub">'+htmlEsc(sub)+'</div>';

  var events=(m.events||[]).slice().sort(function(a,b){return (a.elapsed||0)-(b.elapsed||0);});
  var stats=m.stats||[];

  if(!events.length && !stats.length){
    html+='<div class="wc-mm-empty">Fără evenimente sau statistici disponibile</div>';
  }else{
    if(events.length){
      html+='<div class="wc-match-events">';
      events.forEach(function(e){
        var isHome=(e.team_id===hid);
        var min=(e.elapsed!=null?e.elapsed+"'":'');
        var assist=(e.type==='Goal'&&e.assist_name)?'<span class="wc-mm-assist">('+htmlEsc(e.assist_name)+')</span>':'';
        var line=_wcEventIcon(e)+' '+min+' '+htmlEsc(e.player_name||'')+assist;
        html+='<div class="wc-mm-event '+(isHome?'home':'away')+'">'+line+'</div>';
      });
      html+='</div>';
    }
    if(stats.length){
      var sh=stats.find(function(s){return s.team_id===hid;})||{};
      var sa=stats.find(function(s){return s.team_id===aid;})||{};
      var bars=_wcStatBar('Posesie',sh.ball_possession,sa.ball_possession)+
        _wcStatBar('Șuturi pe poartă',sh.shots_on_goal,sa.shots_on_goal)+
        _wcStatBar('Șuturi total',sh.shots_total,sa.shots_total)+
        _wcStatBar('Cornere',sh.corner_kicks,sa.corner_kicks)+
        _wcStatBar('xG',sh.expected_goals,sa.expected_goals)+
        _wcStatBar('Cartonașe galbene',sh.yellow_cards,sa.yellow_cards);
      if(bars)html+='<div class="wc-match-stats">'+bars+'</div>';
    }
  }
  html+='</div>';

  var ov=document.getElementById('wc-match-modal');
  if(!ov){
    ov=document.createElement('div');ov.id='wc-match-modal';ov.className='wc-match-modal';
    document.body.appendChild(ov);
    ov.addEventListener('click',function(e){if(e.target===ov)wcCloseMatchDetail();});
  }
  ov.innerHTML=html;
  ov.classList.add('open');
}
function wcCloseMatchDetail(){ var ov=document.getElementById('wc-match-modal'); if(ov)ov.classList.remove('open'); }

// PM-POLY-REFRESH: la 30 min actualizeaza insignele Polymarket pe cartonasele PRE-MECI (usor, fara reload complet)
setInterval(function(){
  try{
    if(document.hidden||typeof _pmMatches==='undefined'||!_pmMatches||!_pmMatches.length)return;
    fetch('/api/today').then(function(r){return r.json();}).then(function(d){
      var raw=Array.isArray(d.response)?d.response:[];
      var mp={};
      raw.forEach(function(m){if(m&&m.polymarket_slug&&m.fixture)mp[m.fixture.id]=m.polymarket_slug;});
      var ch=false;
      _pmMatches.forEach(function(m){var sl=mp[m.fixture&&m.fixture.id];if(sl&&m.polymarket_slug!==sl){m.polymarket_slug=sl;ch=true;}});
      if(ch&&typeof renderPM==='function')renderPM();
    }).catch(function(){});
  }catch(e){}
},30*60*1000);

// PM-OPEN (11.12.2026): eticheta Polymarket se deschide EXTERN, nu in fereastra din interiorul Aloha.
// Pe iPhone cu Aloha de pe ecranul de start (navigator.standalone), iOS deschide orice link extern intr-o foaie
// peste aplicatie; schema x-safari-https:// (iOS 17+) trimite pagina in Safari, ca aplicatie separata.
// Fara fallback: pe iPhone, Aloha nu e ascunsa destul de repede si fallback-ul deschidea pagina si in Aloha (fix 11.12). Android/desktop/Safari: neschimbat.
function pmUrl(slug){return 'https://polymarket.com/event/'+encodeURIComponent(slug);}
function pmOpen(ev,a){
  var ios=false;try{ios=window.navigator.standalone===true;}catch(e){}
  if(!ios||!a||!a.href)return true;
  if(ev)ev.preventDefault();
  try{window.location.href='x-safari-'+a.href;}catch(e){}
  return false;
}
window.pmUrl=pmUrl;window.pmOpen=pmOpen;

// PM-LIVE-BADGE: insigna Polymarket pe cartonasele LIVE (harta fixture_id -> slug din /api/polymarket-links)
window._pmLinks=window._pmLinks||{};
function _pmInline(fid,goals){
  var sl=window._pmLinks&&window._pmLinks[fid];
  if(!sl)return '';
  var _a='<a href="'+pmUrl(sl)+'" target="_blank" rel="noopener" onclick="event.stopPropagation();return pmOpen(event,this)" style="display:inline-flex;align-items:center;gap:4px;margin-right:8px;padding:3px 7px;border-radius:8px;background:#1e40af;text-decoration:none;color:#fff;font-size:10px;font-weight:700;line-height:1"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"><path d="M4 5l16-2v8L4 13zM4 13l16-2v8L4 21z"/></svg>Polymarket<svg width="10" height="10" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#22c55e"/><path d="M6.5 12.5l3.5 3.5 7.5-8" fill="none" stroke="#fff" stroke-width="3"/></svg></a>';
  if(goals===undefined)return _a;   // pre-meci/ponturi: neschimbat
  return '<span style="display:inline-flex;flex-direction:column;align-items:center;gap:3px;margin-right:8px">'+_pmLivePx(fid,goals)+_a.replace('margin-right:8px;','position:relative;top:3px;margin-right:0;')+'</span>';
}
function _pmLoadLinks(){
  try{fetch('/api/polymarket-links').then(function(r){return r.json();}).then(function(d){if(d&&d.links){window._pmLinks=d.links;if(typeof renderPoly==='function')renderPoly();}}).catch(function(){});}catch(e){}
}
_pmLoadLinks();
setInterval(_pmLoadLinks,10*60*1000);

// PM-LIVE-PRICE: pretul Polymarket (best ask, cenți) pe linia CURENTA (goluri+0.5: 0-0 -> Over 0.5, 1-0 -> Over 1.5, ...) pe cartonasele LIVE cu insigna Polymarket.
// "—" doar cand linia nu exista pe Polymarket sau nu are ofertă de vânzare. Harta tine { g, c }: pretul se arata doar daca a fost cerut pentru ACELASI numar de goluri.
window._pmLivePxMap=window._pmLivePxMap||{};
function _pmLiveC(fid,g){
  var e=window._pmLivePxMap[fid];
  return (e&&e.g===g&&e.c!=null)?e.c:null;
}
function _pmLiveTxt(fid,g){
  var c=_pmLiveC(fid,g);
  return c==null?'—':c+'c';
}
function _pmLiveCls(fid,g){
  var c=_pmLiveC(fid,g);
  if(c==null)return 'pm-lpx na';
  // 86-99c = albastru FIX; 78-85c = verde intermitent; 77c sau sub = rosu intermitent (cardurile LIVE/Polymarket; Ponturi are regula proprie _dpPxClass)
  return c>=86?'pm-lpx':(c>=78?'pm-lpx gr':'pm-lpx lo');
}
function _pmLivePx(fid,goals){
  if(goals===undefined)return '';   // doar pe cardurile live (primesc numarul de goluri)
  var g=goals||0;
  return '<span class="'+_pmLiveCls(fid,g)+'" data-lpx="'+fid+'" data-g="'+g+'">'+_pmLiveTxt(fid,g)+'</span>';
}
function _pmLivePaint(){
  var els=document.querySelectorAll('[data-lpx]');
  for(var i=0;i<els.length;i++){
    var g=Number(els[i].getAttribute('data-g'))||0;
    var f=els[i].getAttribute('data-lpx');
    els[i].className=_pmLiveCls(f,g);
    els[i].textContent=_pmLiveTxt(f,g);
  }
}
function _pmLiveTick(){
  if(document.hidden)return;
  var els=document.querySelectorAll('[data-lpx]'),ids=[],seen={};
  for(var i=0;i<els.length;i++){
    var f=els[i].getAttribute('data-lpx');
    if(!seen[f]){seen[f]=1;ids.push(f+':'+(Number(els[i].getAttribute('data-g'))||0));}   // id:goluri -> serverul da pretul liniei goluri+0.5
  }
  if(!ids.length)return;
  fetch('/api/polymarket-prices?ids='+ids.slice(0,40).join(',')).then(function(r){return r.json();}).then(function(d){
    if(!d||!d.ok||!d.prices)return;
    Object.keys(d.prices).forEach(function(k){var p=d.prices[k];window._pmLivePxMap[k]={g:p.g||0,c:p.lc==null?null:p.lc};});
    _pmLivePaint();
  }).catch(function(){});
}
setInterval(_pmLiveTick,5000);
setTimeout(_pmLiveTick,1500);

// PRE-LAMBDA: λ de dinainte de meci pe cartonasele LIVE si Polymarket (gazda | total | oaspete), din /api/pre-lambda (tabela predictions, inghetata la start).
window._preLam=window._preLam||{};
var _preLamTried={};
window._preLamC=window._preLamC||{};   // λ CURAT (calibrat) per fixture, din /api/pre-lambda (lc) — NEFOLOSIT pe cartonase
window._preLamV2=window._preLamV2||{}; // λ v2 (DOAR lambda_v2, fara fallback) per fixture, din /api/pre-lambda (v2)
// Cartonasele afiseaza EXCLUSIV λ v2. Lipsa v2 = nimic afisat (nu cadem pe λ clasic/curat).
function _lamBase(fid){return window._preLamV2&&window._preLamV2[fid];}
function _lamV2Total(fid){var v=_lamBase(fid);return(v&&v.length>1&&isFinite(v[0])&&isFinite(v[1]))?(v[0]+v[1]):null;}
function _lamV2Txt(fid,pre,empty){var t=_lamV2Total(fid);return t!=null?(pre||'')+t.toFixed(2):(empty||'');}
// Span cu λ v2 TOTAL (gazda+oaspete), umplut/actualizat de _lamV2Paint din cache-ul /api/pre-lambda.
function _lamV2Span(fid,style,pre,empty,cls){return '<span'+(cls?' class="'+cls+'"':'')+(style?' style="'+style+'"':'')+' data-lamv2="'+fid+'" data-pre="'+(pre||'')+'" data-empty="'+(empty||'')+'">'+_lamV2Txt(fid,pre,empty)+'</span>';}
// Over 0.5 din λ v2, pe rândul din listă (se vede doar pe ecran lat)
function _lam05Txt(fid){var t=_lamV2Total(fid);return t==null?'—':Math.round((1-Math.exp(-t))*100)+'%';}
function _lam05Span(fid){return '<span class="dk pmk-05"><b data-o05="'+fid+'">'+_lam05Txt(fid)+'</b><small>Over 0.5</small></span>';}
// 1/X/2 pe cartonașul Pre-meci, din λ v2: aceleași cifre ca în ecranul meciului (măsurat 25.12.2026 pe 2.186 meciuri:
// Brier 0,601 față de 0,621 cu formula veche + ELO). Fără λ v2 nu se afișează nimic.
function _x12Html(fid){
  var x=_lamV2Total(fid)==null?null:p1x2(_mdV2Stats({},fid));
  return x?'<span>1 <b>'+x.h+'%</b></span><span>X <b>'+x.d+'%</b></span><span>2 <b>'+x.a+'%</b></span>':'';
}
// Over 1.5, GG, Gazde/Oaspeți marchează, tot din λ v2 (măsurat 25.12.2026 pe 2.291 meciuri, Brier formula veche → λ v2:
// Over 1.5 0,181→0,178, GG 0,254→0,249, Gazde 0,175→0,171, Oaspeți 0,212→0,207). Fără λ v2: „—”.
// TOP PICK, sortarea și Top oportunități folosesc în continuare datele din enrich, neschimbate.
function _st4Html(fid){
  var e=_lamV2Total(fid)==null?{}:_mdV2Stats({},fid),st=function(l,v){
    var c=v==null?'var(--mu2)':v>=70?'#22c55e':v>=50?'#f59e0b':'#ef4444';
    return '<div><small>'+l+'</small><b style="color:'+c+'">'+(v==null?'—':v+'%')+'</b><i><em style="width:'+Math.min(v||0,100)+'%;background:'+c+'"></em></i></div>';};
  return st('Over 1.5',e.over15Prob)+st('GG',e.ggProb)+st('Gazde',e.homeScoreRate)+st('Oaspeți',e.awayScoreRate);
}
function _lamV2Paint(){
  document.querySelectorAll('[data-st4]').forEach(function(e){e.innerHTML=_st4Html(e.getAttribute('data-st4'));});
  document.querySelectorAll('[data-x12]').forEach(function(e){e.innerHTML=_x12Html(e.getAttribute('data-x12'));});
  document.querySelectorAll('[data-o05]').forEach(function(e){e.textContent=_lam05Txt(e.getAttribute('data-o05'));});
  var els=document.querySelectorAll('[data-lamv2]');
  for(var i=0;i<els.length;i++){var e=els[i];e.textContent=_lamV2Txt(e.getAttribute('data-lamv2'),e.getAttribute('data-pre'),e.getAttribute('data-empty'));}
}
function _preLamInner(fid){
  var v=_lamBase(fid);
  if(!v||v.length<2||!isFinite(v[0])||!isFinite(v[1]))return '';
  return '<span class="lc-lam" title="λ v2 gazdă, înainte de meci">λ '+v[0].toFixed(2)+'</span>'
    +'<span class="lc-lam lc-lam-t" title="λ v2 total, înainte de meci">λ '+(v[0]+v[1]).toFixed(2)+'</span>'
    +'<span class="lc-lam" title="λ v2 oaspete, înainte de meci">λ '+v[1].toFixed(2)+'</span>';
}
function _preLamPaint(){
  var els=document.querySelectorAll('[data-lam]');
  for(var i=0;i<els.length;i++)els[i].innerHTML=_preLamInner(els[i].getAttribute('data-lam'));
}
function _preLamTick(){
  if(document.hidden)return;
  var ms=(typeof ST!=='undefined'&&ST&&ST.ms)||[],ids=[],now=Date.now();
  var seen={};
  function _add(f){
    if(!f||seen[f]||window._preLamV2[f])return;   // deja avem λ v2
    seen[f]=1;
    if(_preLamTried[f]&&now-_preLamTried[f]<5*60e3)return;   // fara λ v2: reincercam la 5 min
    _preLamTried[f]=now;ids.push(f);
  }
  for(var i=0;i<ms.length;i++)_add(ms[i]&&ms[i].fixture&&ms[i].fixture.id);
  // + orice cartonas din DOM cu λ v2 (Ponturi, Pre-meci, Favorite, Live, Polymarket)
  var dom=document.querySelectorAll('[data-lam],[data-lamv2]');
  for(var j=0;j<dom.length;j++)_add(dom[j].getAttribute('data-lam')||dom[j].getAttribute('data-lamv2'));
  if(!ids.length)return;
  fetch('/api/pre-lambda?ids='+ids.slice(0,300).join(',')).then(function(r){return r.json();}).then(function(d){
    if(!d||!d.ok)return;
    if(d.lam)Object.keys(d.lam).forEach(function(k){window._preLam[k]=d.lam[k];});
    if(d.lc)Object.keys(d.lc).forEach(function(k){window._preLamC[k]=d.lc[k];});
    if(d.v2)Object.keys(d.v2).forEach(function(k){window._preLamV2[k]=d.v2[k];});
    _preLamPaint();_lamV2Paint();
    if(d.v2&&ST.ms.some(function(m){return m.fixture&&d.v2[m.fixture.id];}))renderMatches();   // „Încă un gol” de pe cartonașele live
  }).catch(function(){});
}
setInterval(_preLamTick,3000);
setTimeout(_preLamTick,2000);
