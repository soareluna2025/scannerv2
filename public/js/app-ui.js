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
    var hdr=buildLeagueHeader(g, 'live_collapse_');
    html+=hdr.html;
    // Cardurile sunt MEREU construite; collapse = CSS display:none (toggle fără re-render).
    html+='<div class="league-group-body'+(hdr.collapsed?' collapsed':'')+'">';
    g.matches.forEach(function(m){ html+=buildCardHtml(m, m.league&&m.league.name||''); });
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
  var html='<div class="pm-summary"><span class="pm-summary-t">'+ms.length+' meciuri live cu Polymarket</span></div>';
  ms.forEach(function(m){html+=buildCardHtml(m,(m.league&&m.league.name)||'');});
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
  _scoringExpanded=null;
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
    var stat=function(l,v){var n=v==null?null:Math.round(v);
      return '<div><small>'+l+'</small><b style="color:'+ec(v)+'">'+(n==null?'—':n+'%')+'</b><i><em style="width:'+Math.min(n||0,100)+'%;background:'+ec(v)+'"></em></i></div>';};
    var pmB=m.polymarket_slug?'<a href="'+pmUrl(m.polymarket_slug)+'" target="_blank" rel="noopener" onclick="event.stopPropagation();return pmOpen(event,this)" class="pk-pm"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"><path d="M4 5l16-2v8L4 13zM4 13l16-2v8L4 21z"/></svg>Polymarket<svg width="10" height="10" viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#22c55e"/><path d="M6.5 12.5l3.5 3.5 7.5-8" fill="none" stroke="#fff" stroke-width="3"/></svg></a>':'';
    var o='<div class="pm-card pk pmk" onclick="mdOpen('+fid+','+hid+','+aid+',this)" style="cursor:pointer">';
    o+='<div class="pk-top"><span class="pmk-t">'+kickoff+'</span>'
      +(played?'<span class="pmk-st">'+matchStatusLabel(m)+'</span>':(sh!=='NS'&&sh!=='TBD'?'<span class="pmk-st">'+htmlEsc(sh)+'</span>':''))
      +(isTop?'<span class="badge-top">TOP PICK</span>':'')+_r00
      +'<button class="star-btn'+(isFav(fid)?' active':'')+'" onclick="event.stopPropagation();toggleFavPM('+fid+',this)">'+(isFav(fid)?'⭐':'☆')+'</button></div>';
    o+='<div class="pk-mid"><div class="pk-teams">'+team(m.teams&&m.teams.home,hn)+team(m.teams&&m.teams.away,an)+'</div>';
    if(enr){
      var cs=enr.confidenceScore;
      o+='<div class="pk-pr pmk-pr"><small>ÎNCREDERE</small><b style="color:'+(cs==null?'var(--mu2)':cs>=70?'#22c55e':cs>=55?'#f59e0b':'#ef4444')+'">'+(cs==null?'—':cs+'%')+'</b><small>'+_lamV2Span(fid,'','λ ','λ —')+'</small></div></div>';
      o+='<div class="pmk-st4">'+stat('Over 1.5',enr.over15Prob)+stat('GG',enr.ggProb)+stat('Gazde',enr.homeScoreRate)+stat('Oaspeți',enr.awayScoreRate)+'</div>';
      var x=p1x2(enr),hasStr=enr.teamStrengthHome!=null||enr.teamStrengthAway!=null;
      if(pmB||x||hasStr){
        o+='<div class="pmk-bot">'+pmB
          +(x?'<span class="pmk-x"><span>1 <b>'+x.h+'%</b></span><span>X <b>'+x.d+'%</b></span><span>2 <b>'+x.a+'%</b></span></span>':'')
          +(hasStr?'<span>Putere <b>'+(enr.teamStrengthHome!=null?enr.teamStrengthHome:'?')+'\u2009–\u2009'+(enr.teamStrengthAway!=null?enr.teamStrengthAway:'?')+'</b></span>':'')+'</div>';
      }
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
  _scoringExpanded=null; // modal nou → explicație colapsată
  var ov=document.getElementById('md-overlay');
  ov.classList.add('open');
  document.getElementById('md-body').innerHTML='<div class="spinner"><div class="spin"></div></div>';
  document.getElementById('md-title').textContent='Detalii meci';
  document.querySelectorAll('.md-tab').forEach(function(t,i){t.classList.toggle('active',i===0);});
  mdFetch(false);
}
function mdClose(){
  document.getElementById('md-overlay').classList.remove('open');
  document.getElementById('md-overlay').style.zIndex=''; // resetat după deschiderea din Ponturi/bandă (dpMatch)
  if(_mdRefreshTimer){clearInterval(_mdRefreshTimer);_mdRefreshTimer=null;}
  _mlxEnteredFor=null;   // închiderea modalului → la redeschidere animația ML se rejoacă
  _scoringExpanded=null; // reset stare explicație la închidere
  // Golește cache-ul de cote CALIBRARE pt acest meci (userul a închis cartonașul).
  if(typeof _mevCache!=='undefined'&&_md&&_md.fixtureId!=null)delete _mevCache[String(_md.fixtureId)];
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
      document.getElementById('md-title').textContent=hn+' vs '+an;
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
    if(isLive&&!silent&&!_mdRefreshTimer){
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
    if(!isLive&&_mdRefreshTimer){
      clearInterval(_mdRefreshTimer);_mdRefreshTimer=null;
    }
  }catch(e){
    if(!silent){
      document.getElementById('md-body').innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+e.message+'</div></div>';
    }
  }
}

function mdTab(idx){
  _md.tabIdx=idx;
  // Părăsirea tabului ML resetează flag-ul de intrare → la revenire animația se rejoacă.
  if(idx!==6) _mlxEnteredFor=null;
  document.querySelectorAll('.md-tab').forEach(function(t,i){t.classList.toggle('active',i===idx);});
  mdRender();
}

var _standingsCache={};
var _venueWeatherCache={};

// Stats helpers — bară comparativă home vs away (FlashScore-like)
// home/away pot fi number sau null. Procentuale (possession, pass %) sunt
// deja 0-100. Restul sunt count-uri brute (lățimea barei se normalizează
// față de suma celor 2).
function mdStatBar(label, hVal, aVal, fmt){
  var hRaw = (typeof hVal === 'number' && !isNaN(hVal)) ? hVal : null;
  var aRaw = (typeof aVal === 'number' && !isNaN(aVal)) ? aVal : null;
  if (hRaw === null && aRaw === null) return '';     // ascunde rând complet gol
  var h = hRaw !== null ? hRaw : 0;
  var a = aRaw !== null ? aRaw : 0;
  var total = h + a;
  var hPct = total > 0 ? Math.round(h / total * 100) : 50;
  var aPct = 100 - hPct;
  // Verde = avantaj, roșu = dezavantaj. Egalitate sau ambele 0 → gri.
  var hColor = (h > a) ? '#22c55e' : (h < a ? '#ef4444' : '#64748b');
  var aColor = (a > h) ? '#22c55e' : (a < h ? '#ef4444' : '#64748b');
  var hFmt = hRaw === null ? '—' : (fmt ? fmt(hRaw) : hRaw);
  var aFmt = aRaw === null ? '—' : (fmt ? fmt(aRaw) : aRaw);
  return '<div class="stat-row">'
       +   '<div class="stat-val home" style="color:'+hColor+'">'+hFmt+'</div>'
       +   '<div class="stat-label">'+htmlEsc(label)+'</div>'
       +   '<div class="stat-val away" style="color:'+aColor+'">'+aFmt+'</div>'
       + '</div>'
       + '<div class="stat-bar">'
       +   '<div class="stat-bar-h" style="width:'+hPct+'%;background:'+hColor+'"></div>'
       +   '<div class="stat-bar-a" style="width:'+aPct+'%;background:'+aColor+'"></div>'
       + '</div>';
}

function mdRenderStatistici(d){
  var body = document.getElementById('md-body');
  var ms = d && d.matchStats;
  var H  = ms && ms.home;
  var A  = ms && ms.away;
  if (!H && !A) {
    body.innerHTML = '<div class="empty"><div class="empty-icon">📊</div>'
      + '<div class="empty-t">Statistici indisponibile</div>'
      + '<div class="empty-s">Datele match_stats nu au fost încă colectate pentru acest meci</div></div>';
    return;
  }
  var n = function(o, k){ var v = o ? o[k] : null; return v == null ? null : Number(v); };
  var f1 = function(v){ return Number(v).toFixed(2); };
  var pct = function(v){ return Number(v) + '%'; };

  var hName = H && H.team_name ? H.team_name : (d.fixture && d.fixture.teams && d.fixture.teams.home && d.fixture.teams.home.name) || 'Gazde';
  var aName = A && A.team_name ? A.team_name : (d.fixture && d.fixture.teams && d.fixture.teams.away && d.fixture.teams.away.name) || 'Oaspeți';

  var out = '';
  out += '<div class="stat-header">'
       +   '<div class="stat-team home">'+htmlEsc(hName)+'</div>'
       +   '<div class="stat-vs">vs</div>'
       +   '<div class="stat-team away">'+htmlEsc(aName)+'</div>'
       + '</div>';

  // ── ATAC ──
  out += '<div class="stat-section"><div class="stat-section-title">⚽ ATAC</div>';
  out += mdStatBar('xG (expected goals)', n(H,'expected_goals'), n(A,'expected_goals'), f1);
  out += mdStatBar('Șuturi totale',       n(H,'shots_total'),    n(A,'shots_total'));
  out += mdStatBar('Șuturi pe poartă',    n(H,'shots_on_goal'),  n(A,'shots_on_goal'));
  out += mdStatBar('Șuturi interior',     n(H,'shots_insidebox'),n(A,'shots_insidebox'));
  out += mdStatBar('Șuturi exterior',     n(H,'shots_outsidebox'),n(A,'shots_outsidebox'));
  out += mdStatBar('Șuturi blocate',      n(H,'blocked_shots'),  n(A,'blocked_shots'));
  out += mdStatBar('Cornere',             n(H,'corner_kicks'),   n(A,'corner_kicks'));
  out += mdStatBar('Ofsaiduri',           n(H,'offsides'),       n(A,'offsides'));
  out += '</div>';

  // ── POSESIE & PASE ──
  out += '<div class="stat-section"><div class="stat-section-title">🎯 POSESIE & PASE</div>';
  out += mdStatBar('Posesie',             n(H,'ball_possession'), n(A,'ball_possession'), pct);
  out += mdStatBar('Total pase',          n(H,'total_passes'),    n(A,'total_passes'));
  out += mdStatBar('Pase precise',        n(H,'passes_accurate'), n(A,'passes_accurate'));
  out += mdStatBar('Acuratețe pase',      n(H,'pass_percentage'), n(A,'pass_percentage'), pct);
  out += '</div>';

  // ── APĂRARE ──
  out += '<div class="stat-section"><div class="stat-section-title">🛡️ APĂRARE</div>';
  out += mdStatBar('Faulturi',            n(H,'fouls'),           n(A,'fouls'));
  out += mdStatBar('Cartonașe galbene',   n(H,'yellow_cards'),    n(A,'yellow_cards'));
  out += mdStatBar('Cartonașe roșii',     n(H,'red_cards'),       n(A,'red_cards'));
  out += '</div>';

  // ── PORTARI ──
  out += '<div class="stat-section"><div class="stat-section-title">🧤 PORTARI</div>';
  out += mdStatBar('Intervenții',         n(H,'goalkeeper_saves'),n(A,'goalkeeper_saves'));
  out += '</div>';

  body.innerHTML = out;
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
  var GROUP_T={ match:'🏟 MECI ÎNTREG', r1:'⏱ REPRIZA 1', r2:'⏱ REPRIZA 2' };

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
  var semClr=function(p){ return p==null?'#6b7a99':p>=70?'#00e5b8':p>=50?'#ffcc44':'#ff7777'; };
  function triCells(cls){
    var mi=-1,mv=-1; cls.forEach(function(c,i){ if(c[1]!=null&&c[1]>mv){mv=c[1];mi=i;} });
    return '<div style="display:grid;grid-template-columns:repeat('+cls.length+',1fr);gap:6px">'+cls.map(function(c,i){
      var v=c[1],lead=(i===mi&&v!=null),col=lead?'#00e5b8':(v==null?'#6b7a99':'#cdd8e6');
      return '<div class="mc"'+(lead?' style="border:1px solid #00e5b855"':'')+'><div class="mc-name">'+htmlEsc(c[0])+'</div>'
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
      +'<div class="nm"><b>'+htmlEsc(it.label)+'</b><small style="color:#00e5b8">★ '+htmlEsc(motivOf(it))+'</small>'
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
  var CHIPS=[['all','Toate'],['goals','⚽ Goluri'],['cards','🟨 Cartonașe'],['corners','⛳ Cornere'],['result','🏆 Rezultat']];

  var out='';
  out+='<style>'
    +'.mc{background:#0f1620;border:1px solid var(--bor);border-radius:8px;padding:7px;text-align:center}'
    +'.mc-name{font-size:10px;color:#6b7a99;text-transform:uppercase;letter-spacing:.3px;margin-bottom:3px}'
    +'.mc-prob{font-size:16px;font-weight:800}'
    +'.ml-sub{font-size:11px;color:#8b9bb4;font-weight:700}'
    +'.mlx-sticky{position:sticky;top:0;z-index:20;background:rgba(8,13,24,.98);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border-bottom:1px solid var(--bor);margin:-4px -2px 10px;padding:6px 2px 6px}'
    +'.mlx-head{display:flex;align-items:center;gap:10px;background:rgba(8,13,24,.6);border:1px solid var(--bor);border-radius:12px;padding:9px 12px}'
    +'.mlx-head .sc{font-size:20px;font-weight:900;color:var(--tx)}'
    +'.mlx-dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#ff7777;animation:livePulse 1s infinite;margin-right:6px}'
    +'.mlx-chips{display:flex;gap:6px;overflow-x:auto;padding:8px 0 6px;scrollbar-width:none}'
    +'.mlx-chips::-webkit-scrollbar{display:none}'
    +'.mlx-chip{flex:none;cursor:pointer;font-size:11px;font-weight:700;color:#8b9bb4;background:rgba(255,255,255,.04);border:1px solid var(--bor);border-radius:999px;padding:5px 11px;white-space:nowrap}'
    +'.mlx-chip.on{color:#00e5b8;border-color:#00e5b855;background:rgba(0,229,184,.08)}'
    +'.mlx-zone{font-size:17px;font-weight:800;color:#d2dbff;letter-spacing:.6px;margin:24px 0 10px;display:flex;align-items:center;gap:9px;border-left:3px solid #00e5b8;padding-left:11px;line-height:1.2}'
    +'.mlx-zone .gn,.mlx-grpd .gn{font-size:12px;font-weight:700;color:#8b9bb4;background:rgba(255,255,255,.06);border-radius:10px;padding:2px 9px}'
    +'.mlx-grpd{margin:24px 0 0}'
    +'.mlx-grpd>summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:9px;font-size:17px;font-weight:800;color:#b6c1d4;text-transform:uppercase;letter-spacing:.6px;margin:0 0 10px;border-left:3px solid #5a6a80;padding-left:11px;line-height:1.2}'
    +'.mlx-grpd>summary::-webkit-details-marker{display:none}'
    +'.mlx-grpd>summary .arw{margin-left:auto;transition:transform .2s;color:#8b9bb4;font-size:13px}'
    +'.mlx-grpd[open]>summary .arw{transform:rotate(180deg)}'
    +'.mlx-row{display:flex;align-items:center;gap:10px;padding:5px 9px;border:1px solid var(--bor);border-radius:9px;background:rgba(255,255,255,.02);margin-bottom:4px}'
    +'.mlx-row .nm{flex:1;min-width:0}'
    +'.mlx-row .nm b{font-size:12px;font-weight:700;color:var(--tx);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    +'.mlx-row .nm small{font-size:10px;color:var(--mu);display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
    +'.mlx-row .pct{font-size:17px;font-weight:800;min-width:48px;text-align:right}'
    +'.mlx-bar{height:3px;border-radius:2px;background:rgba(255,255,255,.06);margin-top:4px;overflow:hidden}'
    +'.mlx-bar i{display:block;height:100%;border-radius:2px;width:0;transition:width .6s ease-out}'
    +'.mlx-multi{margin-bottom:6px}'
    +'details.mlx-acc{margin-top:24px;border:1px solid var(--bor);border-radius:10px;overflow:hidden}'
    +'details.mlx-acc>summary{cursor:pointer;padding:11px 12px 11px 11px;font-size:17px;font-weight:800;color:#b6c1d4;letter-spacing:.6px;list-style:none;background:rgba(255,255,255,.02);border-left:3px solid #5a6a80;display:flex;align-items:center;gap:9px}'
    +'details.mlx-acc>summary::-webkit-details-marker{display:none}'
    +'details.mlx-acc>div{padding:6px 8px}'
    +'.mlx-set{display:flex;align-items:center;gap:10px;padding:6px 6px;border-top:1px solid var(--bor);font-size:11px;color:#6b7a99}'
    +'.mlx-set .sg{min-width:86px;font-weight:800;color:#8b9bb4}'
    +'@keyframes mlxIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}'
    +'.mlx-anim{animation:mlxIn .32s ease-out both}'
    +'@keyframes mlxFlashUp{0%{color:#00e5b8;text-shadow:0 0 8px rgba(0,229,184,.7)}100%{text-shadow:none}}'
    +'@keyframes mlxFlashDn{0%{color:#ff7777;text-shadow:0 0 8px rgba(255,119,119,.7)}100%{text-shadow:none}}'
    +'.mlx-flash-up{animation:mlxFlashUp .85s ease-out}'
    +'.mlx-flash-dn{animation:mlxFlashDn .85s ease-out}'
    +'@keyframes mlxPulse{0%{transform:scale(1)}50%{transform:scale(1.07)}100%{transform:scale(1)}}'
    +'.mlx-pulse{display:inline-block;animation:mlxPulse .9s ease-out;color:#00e5b8 !important}'
    +'@media (prefers-reduced-motion: reduce){.mlx-anim{animation:none}.mlx-bar i{transition:none}.mlx-flash-up,.mlx-flash-dn,.mlx-pulse{animation:none}}'
    +'</style>';

  // 1. STICKY: scor + chips de familie
  out+='<div class="mlx-sticky">';
  out+='<div class="mlx-head">'+liveDot
    +'<span style="flex:1;font-size:12px;font-weight:700;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+htmlEsc(hn)+' — '+htmlEsc(an)+'</span>'
    +'<span class="sc">'+hg+'-'+ag+'</span>'
    +'<span style="font-size:11px;font-weight:700;color:'+minClr+'">'+minTxt+'</span></div>';
  out+='<div class="mlx-chips">'+CHIPS.map(function(c){
    return '<div class="mlx-chip'+(c[0]===chipFam?' on':'')+'" data-fam="'+c[0]+'" onclick="mlxSetChip(\''+c[0]+'\')">'+c[1]+'</div>';
  }).join('')+'</div>';
  out+='</div>';

  var aidx=1;
  // 2. ⭐ OPORTUNITĂȚI (prima secțiune)
  if(opps.length){
    out+='<div class="mlx-zone'+(_first?' mlx-anim':'')+'" data-hideempty="opp">⭐ OPORTUNITĂȚI <span class="gn" data-count-of="opp">'+opps.length+'</span></div>';
    opps.forEach(function(it){ out+=rowOpp(it, Math.min(aidx*30,400)); aidx++; });
  }

  // 3. GRUPELE pe faze (colapsabile, memorate în localStorage; ordine internă fixă)
  order.forEach(function(ph){
    var arr=byPhase[ph]; if(!arr||!arr.length) return;
    out+='<details class="mlx-grpd" data-ph="'+ph+'" data-hideempty="'+ph+'"'+(gopen(ph)?' open':'')
      +' ontoggle="try{localStorage.setItem(\'mlx_grp_\'+this.dataset.ph,this.open?\'1\':\'0\')}catch(e){}">';
    out+='<summary>'+GROUP_T[ph]+'<span class="gn" data-count-of="'+ph+'">'+arr.length+'</span><span class="arw">▾</span></summary><div>';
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
      +'<summary>🔒 APROAPE DECISE <span class="gn" data-count-of="ad">'+nearDec.length+'</span></summary><div>';
    nearDec.forEach(function(it){ out+=rowBar(it,0,'ad','ad|'); });
    out+='</div></details>';
  }

  // 5. ✓ DECONTATE (acordeon existent)
  if(settled.length){
    out+='<details class="mlx-acc" data-ph="dec"'+(gopenC('dec')?' open':'')
      +' ontoggle="try{localStorage.setItem(\'mlx_grp_\'+this.dataset.ph,this.open?\'1\':\'0\')}catch(e){}">'
      +'<summary data-n="'+settled.length+'">✓ DECONTATE ('+settled.length+')</summary><div>';
    settled.forEach(function(it){ out+=rowSettled(it); });
    out+='</div></details>';
  }

  // 6. Footer model
  out+='<div style="font-size:10px;color:var(--mu);margin-top:14px;line-height:1.5">'
    +'🤖 Model: <b>HistGradientBoosting</b> · '+items.length+' piețe · calibrat zilnic'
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
    var r=calcScoringProbabilityLive(d,side);
    if(r) return r;
  }
  return calcScoringProbability(d,side); // fallback NS / date insuficiente
}
var _msOrdinal=['','1ul','2lea','3lea','4lea','5lea','6lea','7lea','8lea'];
function _msOrd(n){return _msOrdinal[n]||(n+'lea');}
function buildScoringExplain(name,res){
  var R=function(v){return Math.round(v);};
  // Forma LIVE (calcScoringProbabilityLive) — explicație din factorii dinamici.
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
    return 'Sistemul estimează că <b>'+htmlEsc(name)+'</b> mai marchează (al '+_msOrd(res.nextGoalNum)+' gol): '+seg.join(', ')+' → '+res.prob+'%.';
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
// Stare persistentă a explicației „Probabilitate marcare" — supraviețuiește
// auto-refresh-ului live (modalul se re-renderează la 2-3s). null|'home'|'away'.
var _scoringExpanded=null;
function applyScoringExpanded(){
  var els=document.querySelectorAll('.ms-exp');
  for(var i=0;i<els.length;i++){
    var s=els[i].getAttribute('data-side');
    els[i].style.display=(_scoringExpanded===s)?'block':'none';
  }
}
function mdToggleScoreExp(side){
  _scoringExpanded=(_scoringExpanded===side)?null:side;
  applyScoringExpanded();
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

function mdRenderSumar(d){
  var fix=d.fixture;
  var enrichBase=d.enrich||{};
  var cached=(_pmEnrich&&_pmEnrich[_md&&_md.fixtureId])||(_genLiveEnrich&&_genLiveEnrich[_md&&_md.fixtureId])||{};
  var en=Object.assign({},enrichBase,cached);
  var stats=(fix&&fix.statistics)||[];
  var hg=fix&&fix.goals?fix.goals.home??0:0;
  var ag=fix&&fix.goals?fix.goals.away??0:0;
  var mn=fix&&fix.fixture&&fix.fixture.status?fix.fixture.status.elapsed||0:0;
  var sh=fix&&fix.fixture&&fix.fixture.status?fix.fixture.status.short||'NS':'NS';
  var hn=fix&&fix.teams&&fix.teams.home?fix.teams.home.name:'?';
  var an=fix&&fix.teams&&fix.teams.away?fix.teams.away.name:'?';
  var isLive=(['1H','2H','HT','ET','BT','P','LIVE','INT']).indexOf(sh)>=0;
  var ec=function(v){return v==null?'#888':v>=70?'#22c55e':v>=50?'#f59e0b':'#ef4444';};
  var fk=String((fix&&fix.fixture&&fix.fixture.id)||0);

  var out='';
  // Confidence circle (from pre-match enrich cache)
  if(en.confidenceScore!=null){
    var cs=en.confidenceScore;
    var ccls=cs>=70?'high':cs>=55?'mid':'low';
    var confColor=cs>=70?'#22c55e':cs>=55?'#f59e0b':'#ef4444';
    var _poOrig=(en.breakdown&&en.breakdown.poisson!=null?en.breakdown.poisson:null);
    var _powVal=(en.breakdown&&en.breakdown.putereEchipe!=null)?0.20:0.25;
    out+='<div class="conf-circle-wrap" id="mdccw_'+fk+'" data-cs="'+cs+'" data-po="'+(_poOrig!=null?_poOrig:'')+'" data-pow="'+_powVal+'">';
    out+='<div class="conf-circle '+ccls+'" id="mdcc_'+fk+'">'+cs+'%</div>';
    if(en.breakdown){
      var bd=en.breakdown;
      var bItems=[['Poisson',bd.poisson],['Formă',bd.forma],['H2H',bd.h2h],['Live',bd.live],['Consistență',bd.consistenta],['Putere Echipe',bd.putereEchipe]];
      out+='<div class="conf-breakdown">';
      bItems.forEach(function(b){
        if(b[1]==null){
          // UPGRADE 2/3: mesaj explicit pentru H2H / Live când lipsesc (NU mai dispar din UI)
          var missingMsg=null;
          if(b[0]==='H2H')  missingMsg='Date insuficiente';
          else if(b[0]==='Live') missingMsg='Doar meciuri active';
          if(missingMsg){
            out+='<div class="conf-bd-row"><div class="conf-bd-lbl">'+b[0]+'</div>'+
              '<div class="conf-bd-bar"></div>'+
              '<div class="conf-bd-val" style="color:var(--mu);font-size:9px;min-width:auto">'+missingMsg+'</div></div>';
          }
          return;
        }
        var bc=b[1]>=80?'#22c55e':b[1]>=60?'#f59e0b':'#ef4444';
        var isPo=b[0]==='Poisson';
        out+='<div class="conf-bd-row"><div class="conf-bd-lbl">'+b[0]+'</div>'+
          '<div class="conf-bd-bar"><div class="conf-bd-fill"'+(isPo?' id="mdbd_'+fk+'_po"':'')+' style="width:'+b[1]+'%;background:'+bc+'"></div></div>'+
          '<div class="conf-bd-val"'+(isPo?' id="mdbdv_'+fk+'_po"':'')+'>'+b[1]+'%</div></div>';
      });
      out+='</div>';
    }
    // FACTORI INFLUENȚĂ — explică DE CE confidence-ul e ce e
    // (date deja calculate de enrich.js, doar neafișate anterior)
    (function(){
      var badges=[];
      var pHA=function(s){
        if(!s||typeof s!=='string')return null;
        var mm=s.match(/H:([0-9.]+)\|A:([0-9.]+)/);
        return mm?{h:parseFloat(mm[1]),a:parseFloat(mm[2])}:null;
      };
      var fmtD=function(f){var d=Math.round((f-1)*100);return (d>=0?'+':'')+d+'%';};
      var addBadge=function(icon,label,value,color){
        badges.push(
          '<span style="display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border-radius:8px;font-size:11px;font-weight:600;background:'+color+'22;border:1px solid '+color+'55;color:'+color+'">'+
          icon+' <b>'+label+'</b>'+(value?' <span style="opacity:.85;font-weight:500">'+value+'</span>':'')+'</span>'
        );
      };
      // 1. Top Scorer factor (boost/reducere lambda din atacanți de top)
      var ts=pHA(en._topScorerFactor);
      if(ts){
        var hasUp=ts.h>1.02||ts.a>1.02;
        var hasDn=ts.h<0.98||ts.a<0.98;
        var clr=hasUp&&!hasDn?'#22c55e':(!hasUp&&hasDn)?'#ef4444':'#f59e0b';
        addBadge('⚽','Top Scorer','H'+fmtD(ts.h)+' A'+fmtD(ts.a),clr);
      }
      // 2. Injury impact (reducere lambda din accidentați)
      var il=pHA(en._injuryLambda);
      if(il&&(il.h<0.99||il.a<0.99)){
        addBadge('🤕','Accidentați','H'+fmtD(il.h)+' A'+fmtD(il.a),'#ef4444');
      }
      // 3. Meteo / stadion impact (altitudine, gazon artificial agregate)
      if(en._venueMeteoImpact){
        var meteoLabel=String(en._venueMeteoImpact)
          .replace(/altitude_extreme/g,'altitudine extremă')
          .replace(/altitude_high/g,'altitudine mare')
          .replace(/altitude_mid/g,'altitudine medie')
          .replace(/artificial_turf/g,'gazon artificial');
        addBadge('🌧️','Stadion',meteoLabel,'#f59e0b');
      }
      // 4. Surface artificial (dacă nu deja inclus în meteo)
      var meteoStr=String(en._venueMeteoImpact||'');
      if(en._venueSurface==='artificial'&&meteoStr.indexOf('artificial')<0){
        addBadge('🏟️','Gazon artificial','','#3b82f6');
      }
      // 5. Altitudine ridicată
      var altM=Number(en._venueAltitude);
      if(isFinite(altM)&&altM>1500&&meteoStr.indexOf('altitude')<0){
        addBadge('⛰️','Altitudine',altM+'m','#f59e0b');
      }
      // 6. Coach impact (factori istorici antrenor)
      if(en._coachImpact){
        addBadge('👔','Coach impact','activ','#3b82f6');
      }
      // 7. Absențe stelare (din breakdown.injuries.note)
      if(en.breakdown&&en.breakdown.injuries&&en.breakdown.injuries.note){
        addBadge('⚠️','Absențe',en.breakdown.injuries.note,'#ef4444');
      }
      // 8. Lot incomplet (squad penalty)
      if(en.breakdown&&en.breakdown.squads&&en.breakdown.squads.penalty<0){
        var sq=en.breakdown.squads;
        addBadge('⚠️','Lot incomplet','H:'+sq.home+' A:'+sq.away+' ('+sq.penalty+'pp)','#ef4444');
      }
      if(badges.length){
        out+='<div class="md-section">';
        out+='<div class="md-section-title">Factori Influență</div>';
        out+='<div style="display:flex;flex-wrap:wrap;gap:6px;padding:6px 0">';
        out+=badges.join('');
        out+='</div></div>';
      }
    })();
    // Player Intelligence section
    if(en.teamStrengthHome!=null||en.teamStrengthAway!=null){
      var sh2=en.teamStrengthHome&&en.teamStrengthHome>0?en.teamStrengthHome:null;
      var sa2=en.teamStrengthAway&&en.teamStrengthAway>0?en.teamStrengthAway:null;
      out+='<div class="pi-section">';
      out+='<div class="pi-title">⚡ Player Intelligence</div>';
      if(!sh2&&!sa2){
        out+='<div class="pi-na">Date indisponibile — statistici jucători lipsesc pentru ambele echipe</div>';
      } else {
        out+='<div class="pi-teams">';
        // UPGRADE 4: badge "(date limitate)" când strength < 40 (date player_stats insuficiente)
        var _limWarn=' <span style="color:var(--mu);font-size:10px;font-weight:500">(date limitate)</span>';
        if(sh2){
          var _shWarn=sh2<40?_limWarn:'';
          out+='<div class="pi-team"><div class="pi-team-name">'+hn+'</div><div class="pi-str-val">'+sh2+_shWarn+'</div><div class="pi-str-bar"><div class="pi-str-fill" style="width:'+sh2+'%"></div></div></div>';
        } else {
          out+='<div class="pi-team"><div class="pi-team-name">'+hn+'</div><div class="pi-str-val pi-str-na">—</div><div class="pi-str-bar"></div></div>';
        }
        if(sa2){
          var _saWarn=sa2<40?_limWarn:'';
          out+='<div class="pi-team"><div class="pi-team-name">'+an+'</div><div class="pi-str-val">'+sa2+_saWarn+'</div><div class="pi-str-bar"><div class="pi-str-fill" style="width:'+sa2+'%"></div></div></div>';
        } else {
          out+='<div class="pi-team"><div class="pi-team-name">'+an+'</div><div class="pi-str-val pi-str-na">—</div><div class="pi-str-bar"></div></div>';
        }
        out+='</div>';
      }
      out+='</div>';
    }
    out+='</div>';
  }

  // ── Indicator ELO ajustat (discret, sub Confidence Score) ──
  if(en.eloAdjusted){
    out+='<div style="text-align:center;margin:-2px 0 8px"><span style="display:inline-block;font-size:10px;font-weight:700;color:#a5b4fc;background:rgba(99,102,241,.12);border:1px solid rgba(99,102,241,.3);border-radius:8px;padding:3px 9px">⚡ ELO ajustat</span></div>';
  }

  // ── PIAȚĂ (cote 1X2 pre-meci, DOAR afișare din market_odds; fără calcul) ──
  if(d.market_odds){
    var mo=d.market_odds;
    var fmtO=function(v){return (v==null)?'—':Number(v).toFixed(2);};
    var bkLbl=mo.bookmaker?(' ('+htmlEsc(mo.bookmaker)+')'):'';
    var cell=function(lbl,val){
      return '<div style="flex:1;text-align:center;background:var(--sur2);border-radius:8px;padding:8px">'+
        '<div style="font-size:10px;color:var(--mu);text-transform:uppercase;letter-spacing:.4px">'+lbl+'</div>'+
        '<div style="font-size:16px;font-weight:800;color:var(--tx);margin-top:2px">'+fmtO(val)+'</div></div>';
    };
    out+='<div class="md-section">';
    out+='<div class="md-section-title">Piață'+bkLbl+'</div>';
    out+='<div style="display:flex;gap:8px;padding:6px 0">';
    out+=cell('Gazde',mo.home)+cell('Egal',mo.draw)+cell('Oaspeți',mo.away);
    out+='</div></div>';
  }

  // ── PROBABILITATE MARCARE (sub Player Intelligence) ──────────────────────
  (function(){
    var rH=calcScoringProb(d,'home');
    var rA=calcScoringProb(d,'away');
    if(rH||rA){
      var scol=function(p){return p==null?'#888':p>=60?'#22c55e':p>=40?'#f59e0b':'#ef4444';};
      var card=function(team,name,res,sideKey){
        var p=res?res.prob:null;
        var pv=p==null?'—':p+'%';
        var expId='msx_'+fk+'_'+sideKey;
        var expHtml=res?buildScoringExplain(name,res):'Date insuficiente pentru estimare.';
        // Sub-etichetă live: "Gol N+1" pe baza scorului curent al ECHIPEI
        // (goluri marcate până acum + 1). Pre-meci/non-live: "Marchează în meci".
        var subLbl=(res&&res.live)?('Gol '+((sideKey==='home'?hg:ag)+1)):'Marchează în meci';
        // Starea expandată e citită din _scoringExpanded → persistă peste auto-refresh.
        var disp=(_scoringExpanded===sideKey)?'block':'none';
        var _tid=(team&&team.id)?team.id:0;
        var _lg=(fix&&fix.league&&fix.league.id)?fix.league.id:0;
        return '<div onclick="mdToggleScoreExp(\''+sideKey+'\')" style="flex:1;min-width:0;cursor:pointer;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.10);border-radius:12px;padding:12px;text-align:center">'+
          '<div style="display:flex;justify-content:center;margin-bottom:6px" onclick="event.stopPropagation();tpOpen('+_tid+','+_lg+')">'+tLogo(team,40)+'</div>'+
          '<div style="font-size:13px;font-weight:600;margin-bottom:4px;cursor:pointer" onclick="event.stopPropagation();tpOpen('+_tid+','+_lg+')">'+htmlEsc(name)+'</div>'+
          '<div style="font-size:30px;font-weight:800;line-height:1;color:'+scol(p)+'">'+pv+'</div>'+
          '<div style="font-size:10px;color:var(--mu);margin-top:3px">'+subLbl+'</div>'+
          '<div style="font-size:10px;color:var(--mu);margin-top:6px">👆 tap pentru explicație</div>'+
          '<div class="ms-exp" data-side="'+sideKey+'" id="'+expId+'" style="display:'+disp+';font-size:11px;line-height:1.5;color:var(--mu2,#aaa);margin-top:8px;text-align:left;border-top:1px solid rgba(255,255,255,.10);padding-top:8px">'+expHtml+'</div>'+
        '</div>';
      };
      out+='<div class="md-section"><div class="md-section-title">Probabilitate marcare</div>';
      out+='<div style="display:flex;gap:10px;align-items:flex-start">';
      out+=card(fix&&fix.teams&&fix.teams.home,hn,rH,'home');
      out+=card(fix&&fix.teams&&fix.teams.away,an,rA,'away');
      out+='</div></div>';
    }
  })();

  var _lgId=(fix&&fix.league&&fix.league.id)?fix.league.id:0;
  var _hId=(fix&&fix.teams&&fix.teams.home&&fix.teams.home.id)?fix.teams.home.id:(_md.homeId||0);
  var _aId=(fix&&fix.teams&&fix.teams.away&&fix.teams.away.id)?fix.teams.away.id:(_md.awayId||0);
  out+='<div class="md-score-block">';
  out+='<div class="md-teams-row">';
  out+='<div class="md-team-name" style="cursor:pointer" onclick="tpOpen('+_hId+','+_lgId+')">'+tLogo(fix&&fix.teams&&fix.teams.home,48)+'<span>'+hn+'</span></div>';
  out+='<div class="md-score">'+hg+' - '+ag+'</div>';
  out+='<div class="md-team-name" style="cursor:pointer" onclick="tpOpen('+_aId+','+_lgId+')">'+tLogo(fix&&fix.teams&&fix.teams.away,48)+'<span>'+an+'</span></div>';
  out+='</div></div>';
  if(isLive){
    var _mdEx=fix&&fix.fixture&&fix.fixture.status?fix.fixture.status.extra:0;
    var _mb=matchTimeBadge(sh,mn,_mdEx);
    out+='<div class="md-minute"><div class="md-min-badge" style="color:'+_mb.c+';border-color:'+_mb.c+'40;background:'+_mb.c+'18">'
      +(_mb.dot?'<div class="min-dot" style="background:'+_mb.c+'"></div>':'')
      +_mb.t+'</div></div>';
  }

  // Events (goals/cards) summary
  var evts=d.events||[];
  var goalEvts=evts.filter(function(e){return e.type==='Goal';});
  var cardEvts=evts.filter(function(e){return e.type==='Card';});
  var subEvts=evts.filter(function(e){return e.type==='subst';});
  if(evts.length){
    // Timeline 2 coloane (FlashScore-like): home stânga, away dreapta.
    // Sortat cronologic (elapsed ASC, apoi extra ASC pentru prelungiri).
    var _tlHid = (fix && fix.teams && fix.teams.home && fix.teams.home.id);
    var sortedEvts = evts.slice().sort(function(a,b){
      var ea=(a.time&&a.time.elapsed)||0;
      var eb=(b.time&&b.time.elapsed)||0;
      if(ea!==eb) return ea-eb;
      var xa=(a.time&&a.time.extra)||0;
      var xb=(b.time&&b.time.extra)||0;
      return xa-xb;
    });
    out+='<div class="md-section"><div class="md-section-title">Timeline evenimente</div>';
    out+='<div class="md-timeline">';
    sortedEvts.forEach(function(ev){
      var teamId=ev.team&&ev.team.id;
      var isHome=teamId===_tlHid;
      var elapsed=(ev.time&&ev.time.elapsed!=null)?ev.time.elapsed:'?';
      var extra  =(ev.time&&ev.time.extra)?'+'+ev.time.extra:'';
      var minStr =elapsed+extra+"'";
      var t =(ev.type||'').toLowerCase();
      var de=(ev.detail||'').toLowerCase();
      var icon,body='';
      if(t==='goal'){
        icon=(de==='own goal')?'⚽🔴':(de.indexOf('penalty')>=0?'⚽⚪':'⚽');
        body='<span class="md-tl-player">'+htmlEsc(ev.player&&ev.player.name||'?')+'</span>';
        if(ev.assist&&ev.assist.name)
          body+=' <span class="md-tl-assist">('+htmlEsc(ev.assist.name)+')</span>';
      } else if(t==='card'){
        icon=(de==='red card')?'🟥':(de==='yellow+red card'?'🟥':'🟨');
        body='<span class="md-tl-player">'+htmlEsc(ev.player&&ev.player.name||'?')+'</span>';
      } else if(t==='subst'||t==='substitution'){
        icon='🔄';
        var pIn =ev.player&&ev.player.name||'?';
        var pOut=ev.assist&&ev.assist.name||'';
        body='<span class="md-tl-in">'+htmlEsc(pIn)+'</span>';
        if(pOut) body+=' <span class="md-tl-out">↓ '+htmlEsc(pOut)+'</span>';
      } else if(t==='var'){
        icon='📺';
        body=htmlEsc(ev.detail||'VAR');
      } else {
        icon='•';
        body=htmlEsc(ev.detail||ev.type||'');
      }
      out+='<div class="md-tl-row '+(isHome?'home':'away')+'">';
      if(isHome){
        out+='<div class="md-tl-cell home">'
           +   '<span class="md-tl-body">'+body+'</span>'
           +   '<span class="md-tl-icon">'+icon+'</span>'
           +   '<span class="md-tl-min">'+minStr+'</span>'
           +'</div>'
           +'<div class="md-tl-line"></div>'
           +'<div class="md-tl-cell away"></div>';
      } else {
        out+='<div class="md-tl-cell home"></div>'
           +'<div class="md-tl-line"></div>'
           +'<div class="md-tl-cell away">'
           +   '<span class="md-tl-min">'+minStr+'</span>'
           +   '<span class="md-tl-icon">'+icon+'</span>'
           +   '<span class="md-tl-body">'+body+'</span>'
           +'</div>';
      }
      out+='</div>';
    });
    out+='</div></div>';
  }

  // Match statistics bars
  function getSt(idx,type){
    var t=stats&&stats[idx]&&stats[idx].statistics;
    if(!Array.isArray(t))return null;
    var e=t.find(function(s){return s.type===type;});
    var v=e&&e.value;
    if(v===null||v===undefined||v==='N/A'||v==='')return null;
    return v;
  }
  function statRow(label,hv,av){
    if(hv===null&&av===null)return '';
    var hNum=parseFloat(hv)||0;var aNum=parseFloat(av)||0;
    var tot=hNum+aNum;
    var hPct=tot>0?Math.round(hNum/tot*100):50;
    var aPct=100-hPct;
    return '<div class="md-stat-row">'+
      '<div class="md-stat-val">'+hv+'</div>'+
      '<div class="md-stat-bar-wrap">'+
        '<div class="md-stat-bar"><div class="md-stat-bar-fill" style="width:'+hPct+'%;float:right"></div></div>'+
        '<div class="md-stat-label">'+label+'</div>'+
        '<div class="md-stat-bar"><div class="md-stat-bar-fill away" style="width:'+aPct+'%"></div></div>'+
      '</div>'+
      '<div class="md-stat-val">'+av+'</div></div>';
  }
  var statsHTML='';
  var statDefs=[
    ['Ball Possession','Posesie'],['Shots on Goal','Suturi pe poartă'],
    ['Shots off Goal','Suturi pe lângă'],['Total Shots','Total suturi'],
    ['Dangerous Attacks','Atacuri periculoase'],
    ['Corner Kicks','Cornere'],['Fouls','Fault-uri'],['Yellow Cards','Galbene'],
    ['expected_goals','xG']
  ];
  statDefs.forEach(function(sd){
    statsHTML+=statRow(sd[1],getSt(0,sd[0]),getSt(1,sd[0]));
  });
  // Estimated xG when real xG not available
  var realXgH=getSt(0,'expected_goals'),realXgA=getSt(1,'expected_goals');
  if((!realXgH&&!realXgA)){
    var estH=(parseFloat(getSt(0,'Shots on Goal'))||0)*0.35;
    var estA=(parseFloat(getSt(1,'Shots on Goal'))||0)*0.35;
    if(estH||estA){
      statsHTML+='<div style="font-size:11px;color:var(--mu);padding:3px 0">xG estimat: ~'+(estH+estA).toFixed(2)+' ('+estH.toFixed(2)+' — '+estA.toFixed(2)+')</div>';
    }
  }
  if(statsHTML){
    out+='<div class="md-section"><div class="md-section-title">Statistici meci</div>'+statsHTML+'</div>';
  }
  // NGP for live matches — DUAL: gol anytime in meci + gol in urmatoarele 15 min
  if(isLive){
    // Caut _ng + _ng15 pentru acest fixture in ST.ms (calibrat + smoothed de scanner)
    var _fidM=fix&&fix.fixture&&fix.fixture.id;
    var _stMatch=_fidM&&ST.ms.find(function(x){return x.fixture&&x.fixture.id===_fidM;});
    if(_stMatch){
      if(typeof _stMatch._ng==='number')fix._ng=_stMatch._ng;
      if(typeof _stMatch._ng15==='number')fix._ng15=_stMatch._ng15;
    }
    var ngpData=calcScore(fix);
    var ng15=(typeof fix._ng15==='number')?fix._ng15:null;
    var ngRaw=ngpData.ng;
    // [P25] _ng vine deja calibrat+smoothed de scanner (EXACT sursa badge-ului din lista LIVE).
    // NU îl recalibrăm a doua oară cu calibrateNgpRest → modalul afișează ACELAȘI NGP ca badge-ul.
    // calibrateNgpRest rămâne DOAR fallback când nu există _ng de la scanner (ex. static/pre-meci).
    var ngCal=(typeof fix._ng==='number')?Math.round(fix._ng):calibrateNgpRest(ngRaw);
    var ngpClr=ngCal>=80?'#00d4a8':ngCal>=60?'#ffd166':'#ff6b6b';
    var ng15Clr=ng15===null?'#888':ng15>=40?'#00d4a8':ng15>=25?'#ffd166':'#ff6b6b';
    // NGP nesigur în primele 10 min (scanner forțează 0) → „—" în loc de „0%"
    var _ngEarly=(mn<10||ngCal===0);
    var minCotaNgp=ngCal>0?(100/ngCal).toFixed(2):'—';
    out+='<div class="md-section"><div class="md-section-title">Probabilitate Gol</div>';
    // Two columns: anytime in match vs next 15 min
    out+='<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">';
    // Column 1: anytime in match — CALIBRAT din backtest 26297 predictii
    out+='<div style="padding:12px;background:rgba(0,212,168,.06);border-radius:8px;text-align:center">';
    out+='<div style="font-size:9px;color:var(--mu);text-transform:uppercase;letter-spacing:.4px;margin-bottom:4px">Gol oric&acirc;nd &icirc;n meci</div>';
    out+='<div id="mdngp_'+fk+'" data-orig="'+(_ngEarly?'':ngCal)+'" style="font-size:24px;font-weight:800;color:'+(_ngEarly?'#888':ngpClr)+'">'+(_ngEarly?'—':ngCal+'%')+'</div>';
    out+='<div style="font-size:9px;color:var(--mu);margin-top:3px">'+(_ngEarly?'se calculează (min &lt;10)':'calibrat &middot; cot&#259; min '+minCotaNgp)+'</div>';
    if(!_ngEarly&&ngCal!==ngRaw)out+='<div style="font-size:9px;color:var(--mu);margin-top:2px;opacity:.7">raw: '+ngRaw+'%</div>';
    if(!_ngEarly&&ngpData.forte)out+='<div class="badge-forte" style="margin-top:6px;display:inline-block">⚡ FORTE</div>';
    out+='</div>';
    // Column 2: next 15 min — necalibrat (backtest arata discrimination slaba)
    out+='<div style="padding:12px;background:rgba(245,158,11,.06);border-radius:8px;text-align:center">';
    out+='<div style="font-size:9px;color:var(--mu);text-transform:uppercase;letter-spacing:.4px;margin-bottom:4px">Gol &icirc;n urm. 15 min</div>';
    out+='<div id="mdng15_'+fk+'" data-orig="'+(ng15===null?'':ng15)+'" style="font-size:24px;font-weight:800;color:'+ng15Clr+'">'+(ng15===null?'—':ng15+'%')+'</div>';
    out+='<div style="font-size:9px;color:var(--mu);margin-top:3px">brut · zgomot &gt;30%</div>';
    out+='</div>';
    out+='</div>';  // end grid
    // Disclaimer cu insight backtest
    out+='<div style="font-size:10px;color:var(--mu);margin-top:8px;line-height:1.4">';
    out+='ℹ️ <b>St&acirc;nga</b> calibrat din 26000+ predic&#539;ii reale (Brier 0.28 &rarr; 0.18). ';
    out+='Folose&#537;te pentru pariuri pe tot meciul (Over 0.5/1.5). ';
    out+='<b>Dreapta</b> necalibrat — backtest arat&#259; c&#259; sub 30% e zgomot.';
    out+='</div>';
    out+='</div>';

    // ── 📊 PATTERN LIVE — Over 1.5 ajustat cu calibrarea live (DOAR afișare) ──
    if(typeof SHOW_LIVE_PATTERN!=='undefined' && SHOW_LIVE_PATTERN && en.over15Prob!=null){
      var _patFx={
        elapsed:mn, homeGoals:hg, awayGoals:ag,
        lambdaHome:en.lambdaHome, lambdaAway:en.lambdaAway,
        leagueAvgGoals:(en.leagueStats&&en.leagueStats.avg_goals_per_match)||null,
        poissonOver15:en.over15Prob,
        poissonOver25:en.over25Prob,
        poissonOver35:(en.over35Prob!=null?en.over35Prob:en.over25Prob),
        poissonOver45:(en.over45Prob!=null?en.over45Prob:(en.over35Prob!=null?en.over35Prob:en.over25Prob)),
      };
      if(typeof calibLiveFresh==='function' && calibLiveFresh()){
        var _pat=calcPatternAdjusted(_patFx,_calibCache);
        if(_pat){
          var _pclr=_pat.final>=70?'#22c55e':_pat.final>=50?'#f59e0b':'#ef4444';
          var _mLbl=_pat.market==='over15'?'Over 1.5':_pat.market==='over25'?'Over 2.5':_pat.market==='over35'?'Over 3.5':'Over 4.5';
          out+='<div class="md-section"><div class="md-section-title">📊 Pattern Live</div>';
          out+='<div style="background:rgba(99,102,241,.06);border-radius:8px;padding:12px">';
          out+='<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">';
          out+='<span style="font-size:12px;color:var(--mu)">'+_mLbl+' ajustat</span>';
          out+='<span style="font-size:22px;font-weight:800;color:'+_pclr+'">'+_pat.final+'%</span></div>';
          out+='<div style="font-size:10px;color:var(--mu);line-height:1.6">';
          out+='Poisson: <b style="color:var(--tx)">'+_pat.poisson+'%</b> · Pattern real: <b style="color:var(--tx)">'+_pat.patternPct+'%</b> (N='+_pat.patternN+')<br>';
          out+='w_pattern: <b style="color:var(--tx)">'+_pat.wPattern+'%</b> · w_poisson: <b style="color:var(--tx)">'+_pat.wPoisson+'%</b>';
          out+='</div></div></div>';
        }
      } else if(typeof loadCalibLive==='function'){
        // Date necache-uite → randează re-randarea după fetch (10min cache).
        loadCalibLive(function(){ if(_md.tabIdx===0 && String(_md.fixtureId)===fk) mdRender(); });
      }
    }

  }

  // Poisson probs — date PRE-MECI, periculoase la pariere live cand meciul a evoluat
  // Acest bloc e INDEPENDENT de confidenceScore: λ + probabilități se afișează chiar
  // dacă enrich-ul de încredere lipsește (ex. meci NS din zile viitoare). Când
  // confidenceScore lipsește dar λ există → marcăm „date parțiale" (cercul % rămâne
  // ascuns, fiind gated separat pe confidenceScore mai sus).
  _mdV2Load(fk);
  var pp=_mdV2Stats(en,fk);
  if(pp.over15Prob!=null){
    var _lambdaStale=Number(pp.lambdaTotal||0)<0.5;
    var _partialData=(pp.confidenceScore==null);
    // Live + meciul a progresat = Poisson pre-meci nu mai e relevant
    var _liveProgressed = isLive && (mn > 15 || (hg + ag) > 0);
    out+='<div class="md-section"><div class="md-section-title">Predicții Poisson <span style="font-size:10px;color:var(--mu);font-weight:400">(pre-meci · '+(pp._v2?'λ v2':'formula veche')+')</span>'
      +(_partialData?' <span style="font-size:10px;color:#fbbf24;font-weight:400">· date parțiale</span>':'')
      +'</div>';
    if(_lambdaStale){
      out+='<div style="padding:12px;background:rgba(245,158,11,0.1);border-left:3px solid #f59e0b;border-radius:6px;font-size:12px;color:#fbbf24;">';
      out+='⚠ Predicțiile Poisson nu sunt fiabile pentru acest meci (λ='+Number(pp.lambdaTotal||0).toFixed(2)+' indică date pre-meci incomplete sau corupte). Folosește NGP de mai sus pentru deciziile live.';
      out+='</div>';
    } else if(_liveProgressed){
      out+='<div style="padding:12px;background:rgba(239,68,68,0.08);border-left:3px solid #ef4444;border-radius:6px;font-size:12px;color:#fca5a5;">';
      out+='⛔ <b>NU folosi pentru pariere live.</b> Aceste predicții sunt calculate <b>înainte de începutul meciului</b> (estimare 90 min total). Meciul a evoluat — scor '+hg+'-'+ag+' la min '+mn+'. Folosește <b>NGP de mai sus</b> care reflectă starea actuală.';
      out+='</div>';
      out+='<details style="margin-top:8px"><summary style="cursor:pointer;font-size:11px;color:var(--mu);padding:4px 0">Vezi totuși predicțiile pre-meci →</summary>';
      out+='<div class="md-prob-row" style="margin-top:8px;opacity:0.6">';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(pp.over15Prob)+'">'+pctTxt(pp.over15Prob)+'</div><div class="md-prob-lbl">Over 1.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(pp.over25Prob)+'">'+pctTxt(pp.over25Prob)+'</div><div class="md-prob-lbl">Over 2.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(pp.ggProb)+'">'+pctTxt(pp.ggProb)+'</div><div class="md-prob-lbl">GG</div></div>';
      out+='</div>';
      out+='<div class="md-prob-row" style="opacity:0.6">';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(pp.homeScoreRate)+'">'+(pp.homeScoreRate!=null?pp.homeScoreRate+'%':'—')+'</div><div class="md-prob-lbl">Gazde marcheaza</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:var(--mu2)">'+Number(pp.lambdaTotal||0).toFixed(2)+'</div><div class="md-prob-lbl">λ Total</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(pp.awayScoreRate)+'">'+(pp.awayScoreRate!=null?pp.awayScoreRate+'%':'—')+'</div><div class="md-prob-lbl">Oaspeti marcheaza</div></div>';
      out+='</div></details>';
    } else {
      out+='<div class="md-prob-row">';
      out+='<div class="md-prob"><div class="md-prob-val" id="mdpv_'+fk+'_o15" style="color:'+ec(pp.over15Prob)+'">'+pctTxt(pp.over15Prob)+'</div><div class="md-prob-lbl">Over 1.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" id="mdpv_'+fk+'_o25" style="color:'+ec(pp.over25Prob)+'">'+pctTxt(pp.over25Prob)+'</div><div class="md-prob-lbl">Over 2.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" id="mdpv_'+fk+'_gg" style="color:'+ec(pp.ggProb)+'">'+pctTxt(pp.ggProb)+'</div><div class="md-prob-lbl">GG</div></div>';
      out+='</div>';
      out+='<div class="md-prob-row">';
      out+='<div class="md-prob"><div class="md-prob-val" id="mdpv_'+fk+'_hsc" style="color:'+ec(pp.homeScoreRate)+'">'+(pp.homeScoreRate!=null?pp.homeScoreRate+'%':'—')+'</div><div class="md-prob-lbl">Gazde marcheaza</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" id="mdpv_'+fk+'_lt" style="color:var(--mu2)">'+Number(pp.lambdaTotal||0).toFixed(2)+'</div><div class="md-prob-lbl">λ Total</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" id="mdpv_'+fk+'_asc" style="color:'+ec(pp.awayScoreRate)+'">'+(pp.awayScoreRate!=null?pp.awayScoreRate+'%':'—')+'</div><div class="md-prob-lbl">Oaspeti marcheaza</div></div>';
      out+='</div>';
      // FIX 2 — λ split per echipă (date deja calculate, neexpuse anterior)
      if(pp.lambdaHome!=null||pp.lambdaAway!=null){
        out+='<div class="md-prob-row">';
        out+='<div class="md-prob"><div class="md-prob-val" style="color:var(--mu2)">'+Number(pp.lambdaHome||0).toFixed(2)+'</div><div class="md-prob-lbl">λ Gazde</div></div>';
        out+='<div class="md-prob"><div class="md-prob-val" style="color:var(--mu2)">'+Number(pp.lambdaAway||0).toFixed(2)+'</div><div class="md-prob-lbl">λ Oaspeți</div></div>';
        out+='</div>';
      }
      // FIX 3 — 1X2 medalions + Double Chance (dc1x, dcx2 deja calculate)
      var _x3=p1x2(pp);
      if(_x3){
        out+='<div class="md-prob-row">';
        out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(_x3.h)+'">'+pctTxt(_x3.h)+'</div><div class="md-prob-lbl">1 (Gazde)</div></div>';
        out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(_x3.d)+'">'+pctTxt(_x3.d)+'</div><div class="md-prob-lbl">X (Egal)</div></div>';
        out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(_x3.a)+'">'+pctTxt(_x3.a)+'</div><div class="md-prob-lbl">2 (Oaspeți)</div></div>';
        out+='</div>';
      }
      var _d1=_x3?_x3.h+_x3.d:_d1,_d2=_x3?_x3.d+_x3.a:_d2;   // 1X și X2 din aceleași 1/X/2 afișate
      if(_d1!=null||_d2!=null){
        out+='<div class="md-prob-row">';
        out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(_d1)+'">'+Math.round(_d1||0)+'%</div><div class="md-prob-lbl">1X</div></div>';
        out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(_d2)+'">'+Math.round(_d2||0)+'%</div><div class="md-prob-lbl">X2</div></div>';
        out+='</div>';
      }
      // Badge LOW/MED/HIGH derivat din confidenceScore (pragurile noi 70/55)
      if(pp.confidenceScore!=null){
        var _csMd=pp.confidenceScore;
        var _cbMd=_csMd>=70?'HIGH':_csMd>=55?'MED':'LOW';
        out+='<div style="text-align:center;margin-top:6px"><span class="badge-conf '+_cbMd+'">Incredere: '+_cbMd+'</span></div>';
      }
    }
    out+='</div>';
  }

  // FIX 4 — PIEȚE SPECIALE (cărți / cornere, deja calculate de enrich)
  (function(){
    var hasCards=(pp.cardsOver35!=null&&pp.cardsOver35>0)||(pp.cardsOver45!=null&&pp.cardsOver45>0);
    var hasCorn =(pp.cornersOver85!=null&&pp.cornersOver85>0)||(pp.cornersOver95!=null&&pp.cornersOver95>0);
    if(!hasCards&&!hasCorn)return;
    out+='<div class="md-section"><div class="md-section-title">Piețe Speciale</div>';
    if(hasCards){
      // BUG FIX: poissonProbOver returnează deja 0-100 (vezi calc-utils.js).
      // Înmulțirea cu 100 producea valori 7500% etc. Folosim direct valoarea.
      var c35=Math.round(+pp.cardsOver35||0);
      var c45=Math.round(+pp.cardsOver45||0);
      out+='<div class="md-prob-row">';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(c35)+'">'+c35+'%</div><div class="md-prob-lbl">🟨 Cărți Over 3.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(c45)+'">'+c45+'%</div><div class="md-prob-lbl">🟨 Cărți Over 4.5</div></div>';
      out+='</div>';
    }
    if(hasCorn){
      var k85=Math.round(+pp.cornersOver85||0);
      var k95=Math.round(+pp.cornersOver95||0);
      out+='<div class="md-prob-row">';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(k85)+'">'+k85+'%</div><div class="md-prob-lbl">📐 Cornere Over 8.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(k95)+'">'+k95+'%</div><div class="md-prob-lbl">📐 Cornere Over 9.5</div></div>';
      out+='</div>';
    }
    out+='</div>';
  })();

  // ── CALIBRARE CU COTE REALE ───────────────────────────────────────
  if(pp.homeWin!=null||pp.over15Prob!=null){
    var _lH=+(pp.lambdaHome)||1.3, _lA=+(pp.lambdaAway)||1.1;
    out+='<div class="md-section">';
    out+='<div class="md-section-title">🔄 Calibrare cu cote reale</div>';
    out+='<div style="font-size:10px;color:var(--mu);margin-bottom:14px">Introdu cotele 1/X/2 de la bookmaker. Sistemul recalculează λ și actualizează <b>toate piețele</b>.</div>';
    out+='<div style="display:flex;gap:10px;margin-bottom:14px">';
    out+='<div style="flex:1"><div style="font-size:10px;font-weight:600;color:var(--mu);margin-bottom:5px;text-align:center">1 GAZDE</div>';
    out+='<input type="text" inputmode="decimal" id="mev_c1_'+fk+'" value="" placeholder="1.80" oninput="mevCalibrate(\''+fk+'\')" style="width:100%;background:rgba(255,255,255,.07);border:2px solid rgba(255,255,255,.15);color:var(--tx);padding:10px 6px;border-radius:8px;font-size:18px;font-weight:800;text-align:center;outline:none;box-sizing:border-box"></div>';
    out+='<div style="flex:1"><div style="font-size:10px;font-weight:600;color:var(--mu);margin-bottom:5px;text-align:center">X EGAL</div>';
    out+='<input type="text" inputmode="decimal" id="mev_cx_'+fk+'" value="" placeholder="3.40" oninput="mevCalibrate(\''+fk+'\')" style="width:100%;background:rgba(255,255,255,.07);border:2px solid rgba(255,255,255,.15);color:var(--tx);padding:10px 6px;border-radius:8px;font-size:18px;font-weight:800;text-align:center;outline:none;box-sizing:border-box"></div>';
    out+='<div style="flex:1"><div style="font-size:10px;font-weight:600;color:var(--mu);margin-bottom:5px;text-align:center">2 OASPEȚI</div>';
    out+='<input type="text" inputmode="decimal" id="mev_c2_'+fk+'" value="" placeholder="4.50" oninput="mevCalibrate(\''+fk+'\')" style="width:100%;background:rgba(255,255,255,.07);border:2px solid rgba(255,255,255,.15);color:var(--tx);padding:10px 6px;border-radius:8px;font-size:18px;font-weight:800;text-align:center;outline:none;box-sizing:border-box"></div>';
    out+='</div>';
    out+='<div id="mev_res_'+fk+'"'
      +' data-lh="'+_lH+'" data-la="'+_lA+'"'
      +' data-hw="'+(pp.homeWin||'')+'" data-dr="'+(pp.draw||'')+'" data-aw="'+(pp.awayWin||'')+'"'
      +' data-o15="'+(pp.over15Prob!=null?Math.round(pp.over15Prob):'')+'"'
      +' data-o25="'+(pp.over25Prob!=null?Math.round(pp.over25Prob):'')+'"'
      +' data-gg="'+(pp.ggProb!=null?Math.round(pp.ggProb):'')+'"'
      +' data-hsc="'+(pp.homeScoreRate||'')+'" data-asc="'+(pp.awayScoreRate||'')+'"'
      +' data-lt="'+Number(pp.lambdaTotal||0).toFixed(2)+'"'
      +' data-cs="'+(pp.confidenceScore!=null?pp.confidenceScore:'')+'"'
      +' data-po="'+(_poOrig!=null?_poOrig:'')+'"'
      +' data-pow="'+_powVal+'">'
      +'<div style="color:var(--mu);font-size:11px;padding:6px 0">Introdu cotele pentru 1, X și 2 →</div></div>';
    out+='</div>';
  }

  // League Profile
  if(en.leagueStats){
    var ls=en.leagueStats;
    var ltMap={open:{icon:'🟢',label:'Deschisă'},closed:{icon:'🔴',label:'Închisă'},aggressive:{icon:'🟡',label:'Agresivă'},balanced:{icon:'⚪',label:'Echilibrată'}};
    var lt=ltMap[ls.league_type]||ltMap.balanced;
    out+='<div class="md-section"><div class="md-section-title">Profil Ligă</div>';
    out+='<div class="league-profile">';
    out+='<div class="lp-row"><span class="lp-label">Tip ligă</span><span class="lp-val">'+lt.icon+' '+lt.label+'</span></div>';
    out+='<div class="lp-row"><span class="lp-label">Medie goluri</span><span class="lp-val">'+(ls.avg_goals_per_match!=null?parseFloat(ls.avg_goals_per_match).toFixed(2):'—')+' / meci</span></div>';
    out+='<div class="lp-row"><span class="lp-label">Over 1.5 / Over 2.5</span><span class="lp-val">'+(ls.pct_over_15!=null?Math.round(ls.pct_over_15):'—')+'% / '+(ls.pct_over_25!=null?Math.round(ls.pct_over_25):'—')+'%</span></div>';
    out+='<div class="lp-row"><span class="lp-label">GG</span><span class="lp-val">'+(ls.pct_gg!=null?Math.round(ls.pct_gg):'—')+'%</span></div>';
    out+='</div></div>';
  }

  // ── PROFIL ARBITRU (Task 3) ───────────────────────────────
  (function(){
    var refName=fix&&fix.fixture&&fix.fixture.referee?fix.fixture.referee:null;
    var rs=en.refereeStats||null;
    var hasStats=rs&&Number(rs.total_matches)>=5;
    var rsStyleMap={
      strict:{icon:'🔴',label:'Strict'},lenient:{icon:'🟢',label:'Permisiv'},
      open:{icon:'⚽',label:'Ofensiv'},closed:{icon:'🛡️',label:'Defensiv'},
      neutral:{icon:'⚪',label:'Neutru'},high_scorer:{icon:'⚽',label:'Ofensiv'},
      low_scorer:{icon:'🛡️',label:'Defensiv'}
    };
    out+='<div class="md-section"><div class="md-section-title">Profil Arbitru</div>';
    out+='<div class="league-profile">';
    if(refName){
      out+='<div class="lp-row"><span class="lp-label">Nume</span><span class="lp-val" style="font-size:11px">'+htmlEsc(refName)+'</span></div>';
    } else {
      out+='<div class="lp-row"><span class="lp-label">Arbitru</span><span class="lp-val" style="color:var(--mu)">Necunoscut</span></div>';
    }
    if(hasStats){
      var rst=rsStyleMap[rs.referee_style]||rsStyleMap.neutral;
      out+='<div class="lp-row"><span class="lp-label">Stil</span><span class="lp-val">'+rst.icon+' '+rst.label+'</span></div>';
      out+='<div class="lp-row"><span class="lp-label">🟡 Galbene</span><span class="lp-val">'+parseFloat(rs.avg_yellow_cards||0).toFixed(1)+' / meci</span></div>';
      out+='<div class="lp-row"><span class="lp-label">🔴 Roșii</span><span class="lp-val">'+parseFloat(rs.avg_red_cards||0).toFixed(1)+' / meci</span></div>';
      out+='<div class="lp-row"><span class="lp-label">⚽ Goluri</span><span class="lp-val">'+parseFloat(rs.avg_goals||0).toFixed(1)+' / meci</span></div>';
      if(rs.avg_corners!=null)out+='<div class="lp-row"><span class="lp-label">📐 Cornere</span><span class="lp-val">'+parseFloat(rs.avg_corners).toFixed(1)+' / meci</span></div>';
      if(rs.avg_penalties!=null)out+='<div class="lp-row"><span class="lp-label">🎯 Penalty</span><span class="lp-val">'+parseFloat(rs.avg_penalties).toFixed(1)+' / meci</span></div>';
      // Pattern text
      var pattern=[];
      var avgY=parseFloat(rs.avg_yellow_cards||0);
      var avgG=parseFloat(rs.avg_goals||0);
      var pctGG=parseFloat(rs.pct_gg||0);
      if(avgY>4.5)pattern.push('Arbitru sever — intervine frecvent, echipele agresive sunt dezavantajate');
      else if(avgY<2.5)pattern.push('Arbitru permisiv — lasă jocul să curgă, meciurile tind spre mai multe goluri');
      if(avgG>2.8)pattern.push('Favorabil meciurilor cu goluri — Over 2.5 are istoric bun cu acest arbitru');
      if(pctGG>55)pattern.push('Ambele echipe marchează frecvent în meciurile conduse de acest arbitru');
      if(pattern.length){
        out+='<div style="margin-top:6px;padding:8px;background:rgba(99,102,241,.1);border-radius:8px;font-size:11px;color:var(--mu2);line-height:1.5">';
        pattern.forEach(function(p){out+='<div>💡 '+htmlEsc(p)+'</div>';});
        out+='</div>';
      }
    } else {
      out+='<div class="lp-row"><span class="lp-label">Statistici</span><span class="lp-val" style="color:var(--mu)">Date indisponibile</span></div>';
    }
    out+='</div></div>';
  })();

  // ── STADION & METEO placeholder (Tasks 4 + 5) ────────────────
  (function(){
    var fid=_md.fixtureId;
    var cached=_venueWeatherCache[fid];
    var venueId=fix&&fix.fixture&&fix.fixture.venue&&fix.fixture.venue.id?fix.fixture.venue.id:0;
    var venueName=fix&&fix.fixture&&fix.fixture.venue&&fix.fixture.venue.name?fix.fixture.venue.name:null;
    var venueCity=fix&&fix.fixture&&fix.fixture.venue&&fix.fixture.venue.city?fix.fixture.venue.city:null;
    var matchDt=fix&&fix.fixture&&fix.fixture.date?fix.fixture.date:null;
    out+='<div id="md-venue-sec-'+fid+'"></div>';
    if(cached){
      out=out.replace('<div id="md-venue-sec-'+fid+'"></div>', mdBuildVenueWeatherHTML(cached, venueName, venueCity));
    } else if(venueId&&matchDt){
      // Fire async fetch
      setTimeout(function(){
        fetch('/api/venue-weather?venue_id='+venueId+'&dt='+encodeURIComponent(matchDt))
          .then(function(r){return r.json();})
          .then(function(d){
            if(_md.fixtureId!==fid)return;
            _venueWeatherCache[fid]=d;
            var el=document.getElementById('md-venue-sec-'+fid);
            if(el)el.outerHTML=mdBuildVenueWeatherHTML(d, venueName, venueCity);
          }).catch(function(){});
      },0);
    }
  })();

  // H2H
  if(en.h2hForm&&en.h2hForm.length){
    out+='<div class="md-section"><div class="md-section-title">H2H Direct (ultimele 5)</div>';
    en.h2hForm.forEach(function(h,i){ out+=buildH2HMatchDetail(h,i); });
    out+='</div>';
  }

  document.getElementById('md-body').innerHTML=out;

  // Restaurează cotele din "CALIBRARE CU COTE REALE" după re-randarea live
  // (WebSocket ~2s rescrie tot HTML-ul). Valorile sunt păstrate în _mevCache.
  (function(){
    if(typeof _mevCache==='undefined')return;
    var cc=_mevCache[fk];
    if(!cc)return;
    var e1=document.getElementById('mev_c1_'+fk);
    var ex=document.getElementById('mev_cx_'+fk);
    var e2=document.getElementById('mev_c2_'+fk);
    if(e1&&cc.c1!=null)e1.value=cc.c1;
    if(ex&&cc.cx!=null)ex.value=cc.cx;
    if(e2&&cc.c2!=null)e2.value=cc.c2;
    // Dacă toate cotele sunt complete → recalculează rezultatele automat.
    if(e1&&ex&&e2&&cc.c1&&cc.cx&&cc.c2&&typeof mevCalibrate==='function'){ mevCalibrate(fk); }
  })();
}

function mdRenderFormatii(d){
  var lineups=d.lineups||[];
  if(!lineups.length){
    var st=_md&&_md.data&&_md.data.fixture&&_md.data.fixture.fixture&&_md.data.fixture.fixture.status&&_md.data.fixture.fixture.status.short||'';
    var msg='';
    if(st==='NS'||st==='TBD'||st==='PST'||st==='CANC'||st==='ABD'){
      msg='<div class="empty-s">Formațiile vor fi disponibile cu ~1h înainte de startul meciului</div>';
    } else if(st==='FT'||st==='AET'||st==='PEN'||st==='AWD'||st==='WO'){
      msg='<div class="empty-s">Formațiile nu au fost transmise de API pentru acest meci</div>';
    } else if(st==='1H'||st==='2H'||st==='HT'||st==='ET'||st==='BT'||st==='P'){
      msg='<div class="empty-s">Formațiile nu sunt disponibile pentru această ligă sau competiție</div>';
    } else {
      msg='<div class="empty-s">Formațiile nu sunt disponibile pentru această ligă sau meciul nu a început</div>';
    }
    // Fallback ANTRENORI din prematch_data (PAS 3) — afișăm cel puțin antrenorii
    // când lineup-urile încă nu sunt anunțate.
    var co=d.coaches||{};
    var hn=_md&&_md.data&&_md.data.fixture&&_md.data.fixture.teams&&_md.data.fixture.teams.home&&_md.data.fixture.teams.home.name||'Gazde';
    var an=_md&&_md.data&&_md.data.fixture&&_md.data.fixture.teams&&_md.data.fixture.teams.away&&_md.data.fixture.teams.away.name||'Oaspeți';
    var coachHtml='';
    if((co.home&&co.home.name)||(co.away&&co.away.name)){
      coachHtml='<div class="md-section"><div class="md-section-title">Antrenori</div>';
      coachHtml+='<div class="lp-row"><span class="lp-label">'+htmlEsc(hn)+'</span><span class="lp-val">'+(co.home&&co.home.name?'👔 '+htmlEsc(co.home.name):'—')+'</span></div>';
      coachHtml+='<div class="lp-row"><span class="lp-label">'+htmlEsc(an)+'</span><span class="lp-val">'+(co.away&&co.away.name?'👔 '+htmlEsc(co.away.name):'—')+'</span></div>';
      coachHtml+='</div>';
    }
    document.getElementById('md-body').innerHTML=coachHtml+'<div class="empty"><div class="empty-icon">📋</div><div class="empty-t">Formații indisponibile</div>'+msg+'</div>';
    return;
  }
  var out='';
  lineups.forEach(function(team){
    var tn=team.team&&team.team.name||'?';
    var fm=team.formation||'?';
    out+='<div class="md-section">';
    out+='<div class="md-section-title">'+tn+'</div>';
    out+='<div class="md-formation-label">'+fm+'</div>';
    var starters=team.startXI||[];
    starters.forEach(function(p){
      var pl=p.player||{};
      out+=mdPlayerRow(pl,d.players);
    });
    var subs=team.substitutes||[];
    if(subs.length){
      out+='<div class="md-sub-divider">REZERVE</div>';
      subs.forEach(function(p){
        var pl=p.player||{};
        out+=mdPlayerRow(pl,d.players);
      });
    }
    out+='</div>';
  });
  document.getElementById('md-body').innerHTML=out;
}

function mdPlayerRow(pl,allPlayers){
  var name=pl.name||'?';
  var num=pl.number||'';
  var matched=allPlayers&&allPlayers.find(function(p){return p.id===pl.id;});
  var rating=matched&&matched.rating;
  var rClass=rating?rating>=7.5?'high':rating>=6.5?'mid':'low':'';
  var rText=rating?Number(rating).toFixed(1):'';
  return '<div class="md-player-row">'+
    '<div class="md-player-num">'+num+'</div>'+
    '<div class="md-player-name">'+name+'</div>'+
    (rText?'<div class="md-player-rating '+rClass+'">'+rText+'</div>':'')+
    '</div>';
}

function mdRenderJucatori(d){
  var players=d.players||[];
  if(!players.length){
    var st=_md&&_md.data&&_md.data.fixture&&_md.data.fixture.fixture&&_md.data.fixture.fixture.status&&_md.data.fixture.fixture.status.short||'';
    var msg='';
    if(st==='NS'||st==='TBD'||st==='PST'||st==='CANC'||st==='ABD'){
      msg='<div class="empty-s">Statisticile jucătorilor vor fi disponibile după startul meciului</div>';
    } else if(st==='FT'||st==='AET'||st==='PEN'||st==='AWD'||st==='WO'){
      msg='<div class="empty-s">Statisticile nu au fost transmise de API pentru acest meci finalizat</div>';
    } else {
      msg='<div class="empty-s">Statistici jucători indisponibile pentru această ligă</div>';
    }
    document.getElementById('md-body').innerHTML='<div class="empty"><div class="empty-icon">👤</div><div class="empty-t">Statistici indisponibile</div>'+msg+'</div>';
    return;
  }
  var out='<div class="md-section"><div class="md-section-title">Top jucători după rating</div>';
  players.slice(0,20).forEach(function(p){
    if(!p.rating&&!p.goals&&!p.assists)return;
    var rClass=p.rating?p.rating>=7.5?'high':p.rating>=6.5?'mid':'low':'';
    out+='<div class="md-player-card">';
    out+='<div class="md-pc-top">';
    out+='<div><div class="md-pc-name">'+p.name+'</div><div class="md-pc-team">'+p.teamName+' · '+p.position+'</div></div>';
    if(p.rating)out+='<div class="md-player-rating '+rClass+'">'+Number(p.rating).toFixed(1)+'</div>';
    out+='</div>';
    out+='<div class="md-pc-stats">';
    if(p.goals)out+='<span class="md-pc-stat">Goluri <span>'+p.goals+'</span></span>';
    if(p.assists)out+='<span class="md-pc-stat">Assist <span>'+p.assists+'</span></span>';
    if(p.passAcc)out+='<span class="md-pc-stat">Pase% <span>'+p.passAcc+'</span></span>';
    if(p.dribbles)out+='<span class="md-pc-stat">Drib <span>'+p.dribbles+'</span></span>';
    var shTxt=(p.shots_total==null)?'-':(p.shots_total+'/'+(p.shots_on_target==null?0:p.shots_on_target));
    out+='<span class="md-pc-stat">Șut/SOT <span>'+shTxt+'</span></span>';
    if(p.yellowCards)out+='<span class="md-pc-stat">🟨 <span>'+p.yellowCards+'</span></span>';
    if(p.redCards)out+='<span class="md-pc-stat">🟥 <span>'+p.redCards+'</span></span>';
    out+='<span class="md-pc-stat">Min <span>'+p.minutes+'</span></span>';
    out+='</div></div>';
  });
  out+='</div>';
  document.getElementById('md-body').innerHTML=out;
}

// Toggle expand/collapse pe un meci H2H (header + body) din modal. Persistă starea.
function toggleH2H(id){
  var body=document.getElementById(id);
  if(!body)return;
  var collapsed=body.classList.toggle('collapsed');
  // headerul e fratele anterior al body-ului
  var header=body.previousElementSibling;
  if(header&&header.classList.contains('h2h-match-header'))header.classList.toggle('expanded',!collapsed);
  // persistă: deschis → '1', închis → șterge. `id` e deja cheia ('h2h_'+fixtureId).
  try{ if(collapsed) localStorage.removeItem(id); else localStorage.setItem(id,'1'); }catch(e){}
}

// Randează un meci H2H complet (scor+HT, evenimente goluri/cartonașe, statistici bară).
// Defensiv: dacă lipsesc events/stats (date bogate), cade pe rândul simplu (scor+data).
// `idx` = index în listă (fallback pt id unic dacă fixture_id lipsește).
function buildH2HMatchDetail(h, idx){
  // Normalizare: acceptă atât forma bogată (home_team/score/events/stats) cât și cea
  // simplă (homeTeam/homeGoals). Backwards-compat cu mapările existente.
  var hName=(h.home_team&&h.home_team.name)||h.homeTeam||h.home||'?';
  var aName=(h.away_team&&h.away_team.name)||h.awayTeam||h.away||'?';
  var hId=(h.home_team&&h.home_team.id)||h.home_team_id;
  var hg=(h.score&&h.score.home!=null)?h.score.home:(h.homeGoals!=null?h.homeGoals:h.home_goals);
  var ag=(h.score&&h.score.away!=null)?h.score.away:(h.awayGoals!=null?h.awayGoals:h.away_goals);
  var ht=h.score_ht||((h.home_goals_ht!=null||h.away_goals_ht!=null)?{home:h.home_goals_ht,away:h.away_goals_ht}:null);
  var dt=h.date||h.match_date;
  var dtTxt=dt?new Date(dt).toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit',year:'numeric'}):'';
  var events=Array.isArray(h.events)?h.events:[];
  var stats=Array.isArray(h.stats)?h.stats:[];

  var hc=(hg!=null&&ag!=null)?(hg>ag?'#22c55e':hg<ag?'#ef4444':'var(--tx)'):'var(--tx)';
  var ac=(hg!=null&&ag!=null)?(ag>hg?'#22c55e':ag<hg?'#ef4444':'var(--tx)'):'var(--tx)';
  var scoreTxt=(hg!=null&&ag!=null)?(hg+' - '+ag):'—';

  var subTxt=dtTxt+(ht&&(ht.home!=null||ht.away!=null)?(' · HT: '+(ht.home!=null?ht.home:'-')+'-'+(ht.away!=null?ht.away:'-')):'');
  var hasBody=(events.length>0 || stats.length>=2);
  var domId='h2h_'+((h.fixture_id!=null?h.fixture_id:('i'+(idx!=null?idx:0))));
  // Stare persistată: deschis dacă localStorage[domId]==='1'.
  var isOpen=false; try{ isOpen=hasBody && localStorage.getItem(domId)==='1'; }catch(e){}

  var o='<div class="h2h-match-detail">';
  // HEADER (mereu vizibil) — clickabil DOAR dacă există body de expandat.
  o+='<div class="h2h-match-header'+(hasBody?'':' static')+(isOpen?' expanded':'')+'"'+(hasBody?(' onclick="toggleH2H(\''+domId+'\')"'):'')+'>';
  o+='<div style="flex:1;min-width:0">';
  o+=mrRow({name:htmlEsc(hName)},{name:htmlEsc(aName)},mrScore(hg,ag));
  o+='<div class="h2h-sub">'+subTxt+'</div>';
  o+='</div>';
  if(hasBody)o+='<span class="h2h-chevron">▼</span>';
  o+='</div>';

  // FALLBACK: fără events și fără stats → doar header (scor + data).
  if(!hasBody){ o+='</div>'; return o; }

  // BODY — colasat by default; deschis dacă starea persistată e '1'.
  o+='<div id="'+domId+'" class="h2h-match-body'+(isOpen?'':' collapsed')+'">';

  // EVENIMENTE
  if(events.length){
    var ev=events.slice().sort(function(a,b){return (a.elapsed||0)-(b.elapsed||0);});
    o+='<div class="h2h-events">';
    ev.forEach(function(e){
      var isHome=(hId!=null && Number(e.team_id)===Number(hId));
      var icon='';
      if(e.type==='Goal')icon='⚽';
      else if(e.type==='Card')icon=(e.detail&&e.detail.indexOf('Red')>=0)?'🟥':'🟨';
      else return;
      var assist=(e.type==='Goal'&&e.assist)?'<span class="h2h-assist">(assist: '+htmlEsc(e.assist)+')</span>':'';
      o+='<div class="'+(isHome?'h2h-event-home':'h2h-event-away')+'">'+
         icon+' '+(e.elapsed!=null?e.elapsed+"'":'')+' '+htmlEsc(e.player||'?')+assist+'</div>';
    });
    o+='</div>';
  }

  // STATISTICI — bare comparative home vs away
  if(stats.length>=2){
    // identifică echipa gazdă/oaspete în array (după team_id), fallback la ordine
    var sh=stats.find(function(s){return hId!=null&&Number(s.team_id)===Number(hId);})||stats[0];
    var sa=stats.find(function(s){return s!==sh;})||stats[1];
    var num=function(v){return (v==null||v==='')?null:Number(v);};
    var bar=function(label,vh,va,fmt){
      if(vh==null&&va==null)return '';
      var h0=vh||0,a0=va||0,tot=h0+a0,hp=tot>0?Math.round(h0/tot*100):50,ap=100-hp;
      var hf=vh==null?'—':(fmt?fmt(vh):vh), af=va==null?'—':(fmt?fmt(va):va);
      return '<div class="h2h-stat-row">'+
        '<span class="h2h-stat-v">'+hf+'</span>'+
        '<div class="h2h-stat-bars"><div class="h2h-bar-h" style="width:'+hp+'%"></div><div class="h2h-bar-a" style="width:'+ap+'%"></div></div>'+
        '<span class="h2h-stat-v" style="text-align:right">'+af+'</span>'+
        '<span class="h2h-stat-l">'+label+'</span></div>';
    };
    var pct=function(v){return Number(v)+'%';};
    var f1=function(v){return Number(v).toFixed(2);};
    var rows='';
    rows+=bar('Posesie', num(sh.ball_possession), num(sa.ball_possession), pct);
    rows+=bar('Șuturi pe poartă', num(sh.shots_on_goal), num(sa.shots_on_goal));
    rows+=bar('Șuturi total', num(sh.shots_total), num(sa.shots_total));
    rows+=bar('Cornere', num(sh.corner_kicks), num(sa.corner_kicks));
    var xgh=num(sh.expected_goals),xga=num(sa.expected_goals);
    if((xgh&&xgh>0)||(xga&&xga>0))rows+=bar('xG', xgh, xga, f1);
    rows+=bar('Pase precise', num(sh.passes_accurate), num(sa.passes_accurate));
    if(rows)o+='<div class="h2h-stats">'+rows+'</div>';
  }

  o+='</div>';   // închide .h2h-match-body
  o+='</div>';   // închide .h2h-match-detail
  return o;
}

function mdRenderForma(d){
  var en=d.enrich||{};
  var fix=d.fixture;
  var hn=fix&&fix.teams&&fix.teams.home?fix.teams.home.name:'Gazde';
  var an=fix&&fix.teams&&fix.teams.away?fix.teams.away.name:'Oaspeti';
  var out='';

  function formSection(title,form){
    if(!form||!form.length)return '<div class="md-section"><div class="md-section-title">'+title+'</div><div style="color:var(--mu);font-size:12px">Fără date</div></div>';
    var s='<div class="md-section"><div class="md-section-title">'+title+'</div>';
    form.forEach(function(f){
      s+='<div class="md-form-row">';
      s+='<div class="md-form-badge '+(f.result||'D')+'">'+(f.result||'D')+'</div>';
      s+='<div class="md-form-score">'+(f.score||'')+'</div>';
      s+='<div class="md-form-opp">vs '+(f.opponent||'?')+'</div>';
      s+='<div class="md-form-date">'+(f.date||'')+'</div>';
      s+='</div>';
    });
    s+='</div>';
    return s;
  }

  out+=formSection('Forma '+hn+' (ultimele 5 acasă)',en.homeForm);
  out+=formSection('Forma '+an+' (ultimele 5 deplasare)',en.awayForm);

  if(en.h2hForm&&en.h2hForm.length){
    out+='<div class="md-section"><div class="md-section-title">H2H Direct (ultimele 5)</div>';
    en.h2hForm.forEach(function(h,i){ out+=buildH2HMatchDetail(h,i); });
    out+='</div>';
  }

  if(en.h2hOver15!=null){
    // Bug fix: când h2hSample === 0 (sau null), procentele NU sunt H2H reale —
    // în api/enrich.js, h2hOver15/h2hGG cad pe `?? matrix.X` (Poisson model)
    // când nu există h2h în DB. Afișarea acelor procente ca „H2H" e falsă.
    var nH2H=(typeof en.h2hSample==='number')?en.h2hSample:0;
    out+='<div class="md-section"><div class="md-section-title">Statistici H2H</div>';
    out+='<div class="md-prob-row">';
    var ec=function(v){return v==null?'#888':v>=70?'#22c55e':v>=50?'#f59e0b':'#ef4444';};
    if(nH2H>0){
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(en.h2hOver15)+'">'+en.h2hOver15+'%</div><div class="md-prob-lbl">H2H Over 1.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:'+ec(en.h2hGG)+'">'+en.h2hGG+'%</div><div class="md-prob-lbl">H2H GG</div></div>';
    }else{
      out+='<div class="md-prob"><div class="md-prob-val" style="color:var(--mu2);font-size:11px">Date insuficiente</div><div class="md-prob-lbl">H2H Over 1.5</div></div>';
      out+='<div class="md-prob"><div class="md-prob-val" style="color:var(--mu2);font-size:11px">Date insuficiente</div><div class="md-prob-lbl">H2H GG</div></div>';
    }
    out+='<div class="md-prob"><div class="md-prob-val" style="color:var(--mu2)">'+nH2H+'</div><div class="md-prob-lbl">Meciuri H2H</div></div>';
    out+='</div></div>';
  }

  document.getElementById('md-body').innerHTML=out;
}

// ── STADION + METEO HTML builder ──────────────────────────────
function mdBuildVenueWeatherHTML(data, fallbackName, fallbackCity) {
  var v=data&&data.venue;
  var w=data&&data.weather;
  var out='';

  // STADION
  out+='<div class="md-section"><div class="md-section-title">Stadion & Locație</div>';
  out+='<div class="league-profile">';
  var name=v?v.name:fallbackName;
  var city=v?v.city:fallbackCity;
  if(name)out+='<div class="lp-row"><span class="lp-label">🏟️ Stadion</span><span class="lp-val" style="font-size:11px">'+htmlEsc(name)+'</span></div>';
  if(city){
    var loc=htmlEsc(city)+(v&&v.country?', '+htmlEsc(v.country):'');
    out+='<div class="lp-row"><span class="lp-label">🌍 Oraș</span><span class="lp-val">'+loc+'</span></div>';
  }
  if(v&&v.capacity&&Number(v.capacity)>0)out+='<div class="lp-row"><span class="lp-label">👥 Capacitate</span><span class="lp-val">'+Number(v.capacity).toLocaleString()+' locuri</span></div>';
  if(v&&v.surface){
    var surfLabel=v.surface==='artificial'?'Teren artificial ⚡':v.surface==='grass'?'Gazon natural 🌿':htmlEsc(v.surface);
    out+='<div class="lp-row"><span class="lp-label">🌱 Suprafață</span><span class="lp-val">'+surfLabel+'</span></div>';
  }
  if(!v&&!name&&!city)out+='<div class="lp-row"><span style="color:var(--mu);font-size:11px">Date stadion indisponibile</span></div>';
  out+='</div></div>';

  // METEO
  out+='<div class="md-section"><div class="md-section-title">Meteo la Ora Meciului</div>';
  if(w){
    out+='<div class="league-profile">';
    out+='<div class="lp-row"><span class="lp-label">'+w.icon+' Condiții</span><span class="lp-val">'+htmlEsc(w.description)+'</span></div>';
    if(w.temperature!=null)out+='<div class="lp-row"><span class="lp-label">🌡️ Temperatură</span><span class="lp-val">'+w.temperature+'°C</span></div>';
    out+='<div class="lp-row"><span class="lp-label">💨 Vânt</span><span class="lp-val">'+w.wind+' km/h</span></div>';
    out+='<div class="lp-row"><span class="lp-label">💧 Precipitații</span><span class="lp-val">'+w.precipitation+' mm</span></div>';
    out+='</div>';
    if(w.influence&&w.influence.length){
      out+='<div style="margin-top:6px;padding:8px;background:rgba(99,102,241,.1);border-radius:8px;font-size:11px;color:var(--mu2);line-height:1.6">';
      w.influence.forEach(function(n){out+='<div>'+htmlEsc(n)+'</div>';});
      out+='</div>';
    }
  } else if(v&&v.latitude&&Number(v.latitude)){
    out+='<div style="color:var(--mu);font-size:11px;padding:4px 0">⏳ Se încarcă prognoza...</div>';
  } else {
    out+='<div style="color:var(--mu);font-size:11px;padding:4px 0">Meteo indisponibil — coordonate stadion lipsă</div>';
  }
  out+='</div>';
  return out;
}

// ── CLASAMENT tab renderer ─────────────────────────────────────
async function mdRenderClasament(d) {
  var body=document.getElementById('md-body');
  var fid=_md.fixtureId;
  var fix=d.fixture;
  var lid=fix&&fix.league&&fix.league.id?fix.league.id:0;
  var hid=fix&&fix.teams&&fix.teams.home&&fix.teams.home.id?fix.teams.home.id:_md.homeId;
  var aid=fix&&fix.teams&&fix.teams.away&&fix.teams.away.id?fix.teams.away.id:_md.awayId;
  // BUG #14 FIX: înainte de iulie = sezonul trecut; din iulie încolo = sezonul curent
  var _seasonNow=new Date();
  var _seasonFallback=_seasonNow.getMonth()<6?_seasonNow.getFullYear()-1:_seasonNow.getFullYear();
  var season=fix&&fix.league&&fix.league.season?fix.league.season:_seasonFallback;

  if(!lid){
    body.innerHTML='<div class="empty"><div class="empty-icon">📊</div><div class="empty-t">Indisponibil</div><div class="empty-s">Liga nu a putut fi identificată</div></div>';
    return;
  }

  // Use cache or fetch
  var cacheKey=lid+'_'+season;
  if(!_standingsCache[cacheKey]){
    body.innerHTML='<div class="spinner"><div class="spin"></div></div>';
    try{
      var r=await fetch('/api/standings-data?league='+lid+'&season='+season+'&hid='+hid+'&aid='+aid);
      var data2=await r.json();
      if(data2.error)throw new Error(data2.error);
      _standingsCache[cacheKey]=data2;
    }catch(e){
      body.innerHTML='<div class="empty"><div class="empty-icon">⚠️</div><div class="empty-t">Eroare</div><div class="empty-s">'+e.message+'</div></div>';
      return;
    }
    // Check still on clasament tab and same fixture
    if(_md.tabIdx!==4||_md.fixtureId!==fid)return;
  }

  var sd=_standingsCache[cacheKey];
  var rows=sd.standings||[];
  if(!rows.length){
    body.innerHTML='<div class="empty"><div class="empty-icon">📊</div><div class="empty-t">Date indisponibile</div><div class="empty-s">Clasamentul nu este disponibil în baza de date și nu s-a putut prelua din API</div></div>';
    return;
  }

  var homeId2=Number(hid),awayId2=Number(aid);
  var homePoints=sd.homePoints,awayPoints=sd.awayPoints;
  var isGroup=sd.source==='group';
  var homeName=(fix&&fix.teams&&fix.teams.home&&fix.teams.home.name)||'Gazde';
  var awayName=(fix&&fix.teams&&fix.teams.away&&fix.teams.away.name)||'Oaspeți';

  var out='<div style="padding:0 0 8px"><div style="font-size:11px;color:var(--mu);margin-bottom:8px">'+
    (fix&&fix.league?fix.league.name:'')+'<span style="float:right">Sezon '+season+'</span></div>';
  if(isGroup&&sd.groupName){
    out+='<div style="font-size:13px;font-weight:800;color:var(--gold,#f5c542);margin-bottom:8px">'+htmlEsc(sd.groupName)+'</div>';
  }
  out+='<div style="overflow-x:auto"><table class="standings-tbl">';
  out+='<thead><tr><th>#</th><th class="tn">Echipă</th><th>J</th><th>V</th><th>E</th><th>Î</th><th>GF</th><th>GA</th><th>GD</th><th style="color:var(--ac)">Pct</th></tr></thead>';
  out+='<tbody>';
  rows.forEach(function(row){
    var tid=Number(row.team_id);
    var isHome=tid===homeId2,isAway=tid===awayId2;
    var rowCls='';
    if(isHome||isAway){
      // BUG #15 FIX: guard explicit înainte de logica de comparare puncte
      if(homePoints==null||awayPoints==null){
        rowCls=isHome?'srow-home':'srow-away';
      } else if(homePoints===awayPoints){
        rowCls='srow-even';
      } else if(isHome&&homePoints>awayPoints){
        rowCls='srow-home';
      } else if(isAway&&awayPoints>homePoints){
        rowCls='srow-home';
      } else {
        rowCls='srow-away';
      }
    }
    // Mod grupă: evidențiere pe culori fixe (verde=gazdă, portocaliu=oaspete),
    // fără logica de comparare puncte specifică clasamentului general.
    var rowStyle='';
    if(isGroup){
      rowCls='';
      if(isHome)rowStyle='background:rgba(0,214,125,0.15)';
      else if(isAway)rowStyle='background:rgba(255,165,0,0.15)';
    }
    var logoHtml=row.team_logo?'<img src="'+row.team_logo+'" width="16" height="16" style="vertical-align:middle;margin-right:4px;border-radius:2px" onerror="this.style.display=\'none\'">':'';
    var bold=isHome||isAway?'font-weight:800;':'';
    out+='<tr class="'+rowCls+'"'+(rowStyle?' style="'+rowStyle+'"':'')+'>';
    out+='<td style="color:var(--mu)">'+row.rank+'</td>';
    out+='<td class="tn" style="'+bold+'">'+logoHtml+htmlEsc(row.team_name||'')+'</td>';
    out+='<td>'+row.played+'</td><td>'+row.win+'</td><td>'+row.draw+'</td><td>'+row.lose+'</td>';
    out+='<td>'+row.goals_for+'</td><td>'+row.goals_against+'</td>';
    out+='<td style="color:'+(Number(row.goals_diff)>=0?'#22c55e':'#ef4444')+'">'+
      (Number(row.goals_diff)>0?'+':'')+row.goals_diff+'</td>';
    out+='<td style="font-weight:800;color:var(--ac)">'+row.points+'</td>';
    out+='</tr>';
  });
  out+='</tbody></table></div>';
  // Legend
  out+='<div style="display:flex;gap:12px;font-size:10px;color:var(--mu);margin-top:8px;flex-wrap:wrap">';
  if(isGroup){
    out+='<span>🟢 '+htmlEsc(homeName)+'</span>';
    out+='<span>🟡 '+htmlEsc(awayName)+'</span>';
  }else{
    out+='<span><span style="display:inline-block;width:10px;height:10px;background:rgba(34,197,94,.3);border-radius:2px;margin-right:4px"></span>Echipă în avantaj</span>';
    out+='<span><span style="display:inline-block;width:10px;height:10px;background:rgba(239,68,68,.2);border-radius:2px;margin-right:4px"></span>Echipă în dezavantaj</span>';
    out+='<span><span style="display:inline-block;width:10px;height:10px;background:rgba(245,158,11,.15);border-radius:2px;margin-right:4px"></span>Egal</span>';
  }
  out+='</div>';
  out+='</div>';
  body.innerHTML=out;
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
  var loc=m.rank?('Locul '+m.rank):'';
  var sub=(m.leagueName||'')+(m.season?(' · '+m.season):'')+(loc?(' · '+loc):'');
  var logo=m.logo?'<img src="'+m.logo+'" width="40" height="40" style="border-radius:6px;object-fit:contain;vertical-align:middle;margin-right:10px" onerror="this.style.display=\'none\'">':'';
  return '<div class="md-section"><div style="display:flex;align-items:center">'+logo+
    '<div><div style="font-size:16px;font-weight:800">'+htmlEsc(m.teamName||'Echipă')+'</div>'+
    '<div style="font-size:11px;color:var(--mu);margin-top:2px">'+htmlEsc(sub)+'</div></div></div></div>';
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
  out+='<div class="md-section"><div class="md-section-title">Ultimele '+form.length+' meciuri ('+w+'V '+dr+'E '+l+'I)</div>';
  form.forEach(function(f){
    var dt=f.date?new Date(f.date).toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit'}):'';
    out+='<div class="md-form-row">';
    out+='<div class="md-form-badge '+f.result+'">'+f.result+'</div>';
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
  out+='<div style="overflow-x:auto"><table class="standings-tbl">';
  out+='<thead><tr><th>#</th><th class="tn">Echipă</th><th>J</th><th>V</th><th>E</th><th>Î</th><th>GF</th><th>GA</th><th>GD</th><th style="color:var(--ac)">Pct</th></tr></thead><tbody>';
  rows.forEach(function(row){
    var isMe=Number(row.team_id)===myId;
    var logoHtml=row.team_logo?'<img src="'+row.team_logo+'" width="16" height="16" style="vertical-align:middle;margin-right:4px;border-radius:2px" onerror="this.style.display=\'none\'">':'';
    out+='<tr class="'+(isMe?'srow-home':'')+'">';
    out+='<td style="color:var(--mu)">'+row.rank+'</td>';
    out+='<td class="tn" style="'+(isMe?'font-weight:800;':'')+'">'+logoHtml+htmlEsc(row.team_name||'')+'</td>';
    out+='<td>'+row.played+'</td><td>'+row.win+'</td><td>'+row.draw+'</td><td>'+row.lose+'</td>';
    out+='<td>'+row.goals_for+'</td><td>'+row.goals_against+'</td>';
    out+='<td style="color:'+(Number(row.goals_diff)>=0?'#22c55e':'#ef4444')+'">'+(Number(row.goals_diff)>0?'+':'')+row.goals_diff+'</td>';
    out+='<td style="font-weight:800;color:var(--ac)">'+row.points+'</td>';
    out+='</tr>';
  });
  out+='</tbody></table></div>';
  out+='<div style="display:flex;gap:12px;font-size:10px;color:var(--mu);margin-top:8px"><span><span style="display:inline-block;width:10px;height:10px;background:rgba(34,197,94,.3);border-radius:2px;margin-right:4px"></span>Echipa curentă</span></div>';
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
  out+='<div class="md-section"><div class="md-section-title">Statistici (toate meciurile finalizate)</div>';
  out+='<div class="league-profile">';
  function rowKV(label,val){return '<div class="lp-row"><span class="lp-label">'+label+'</span><span class="lp-val">'+val+'</span></div>';}
  out+=rowKV('🎮 Meciuri jucate',s.played);
  out+=rowKV('⚽ Goluri marcate',s.gf+(s.gfPerGame!=null?' ('+s.gfPerGame+'/meci)':''));
  out+=rowKV('🥅 Goluri primite',s.ga+(s.gaPerGame!=null?' ('+s.gaPerGame+'/meci)':''));
  out+=rowKV('🛡️ Clean sheets',s.cleanSheets);
  out+=rowKV('🚫 Meciuri fără gol marcat',s.failedToScore);
  out+='</div></div>';
  if(s.teamStrength!=null){
    var col=s.teamStrength>=70?'#22c55e':s.teamStrength>=50?'#f59e0b':'#ef4444';
    out+='<div class="md-section"><div class="md-section-title">Putere Echipă</div>';
    out+='<div class="pi-team"><div class="pi-team-name">'+htmlEsc((d.meta&&d.meta.teamName)||'Echipă')+'</div>';
    out+='<div class="pi-str-val" style="color:'+col+'">'+s.teamStrength+'</div>';
    out+='<div class="pi-str-bar"><div class="pi-str-fill" style="width:'+s.teamStrength+'%"></div></div></div>';
    out+='<div style="font-size:10px;color:var(--mu);margin-top:6px">Calculată din rating/goluri/pase/șuturi jucători (sursa score7, citită).</div>';
    out+='</div>';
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
function _lamV2Paint(){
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
  }).catch(function(){});
}
setInterval(_preLamTick,3000);
setTimeout(_preLamTick,2000);
