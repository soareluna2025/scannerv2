// AlohaScan — app-live.js
// Extras din index.html (Sprint 3 Pas 2, 28.05.2026)
// Generator v2 (S1-S6), Favorites, Simulator, Splash, BILETE/ROI, INIT
// Depinde de: app-state.js + app-ui.js

// Generatorul vechi a fost înlocuit de tabul „Generează” (genereaza.js, 25.12.2026). Rămân piesele folosite de alte pagini.
var _genLiveEnrich={};               // enrich pentru meciurile deschise / live, pe fixture_id

// Live-adjusted probability bazat pe Bayes simplu cu Poisson rates.
// Returneaza null daca meciul nu este live, altfel % ajustat la minutul curent.
function g2LiveAdjust(m, cat, sub, thr){
  var liveSet={'1H':1,'HT':1,'2H':1,'ET':1};
  if(!liveSet[m.status_short])return null;
  var elapsed=Math.max(0, Math.min(90, m.minute||0));
  var minLeft=Math.max(1, 90-elapsed);
  var remFrac=minLeft/90;
  var hg=m.home_goals||0, ag=m.away_goals||0;
  // Lambda per side (per 90min) — fallback la liga daca form lipseste
  var lgAvg=(m.league&&m.league.avg_goals)||2.5;
  var lamH=Math.max(0.3, (m.form&&m.form.home_avg_scored)||lgAvg*0.55);
  var lamA=Math.max(0.3, (m.form&&m.form.away_avg_scored)||lgAvg*0.45);
  var remLamH=lamH*remFrac, remLamA=lamA*remFrac;
  function p1OrMore(lam){return 1-Math.exp(-lam);}
  function pPois(k,lam){
    if(lam<=0)return k===0?1:0;
    var lp=-lam+k*Math.log(lam);
    for(var i=1;i<=k;i++)lp-=Math.log(i);
    return Math.exp(lp);
  }
  function pAtLeast(k,lam){
    var p=0;for(var i=0;i<k;i++)p+=pPois(i,lam);
    return Math.max(0,Math.min(1,1-p));
  }
  var prob=null;
  if(cat==='home'){prob=hg>0?1:p1OrMore(remLamH);}
  else if(cat==='away'){prob=ag>0?1:p1OrMore(remLamA);}
  else if(cat==='gg'){
    if(hg>0&&ag>0)prob=1;
    else if(hg>0)prob=p1OrMore(remLamA);
    else if(ag>0)prob=p1OrMore(remLamH);
    else prob=p1OrMore(remLamH)*p1OrMore(remLamA);
  }
  else if(cat==='goals'){
    if(sub==='home'||sub==='away'){
      var tg=sub==='home'?hg:ag;
      var tl=sub==='home'?remLamH:remLamA;
      var nd=Math.ceil((thr||0.5)+0.5-tg);
      prob=nd<=0?1:pAtLeast(nd,tl);
    }else{
      var totG=hg+ag, totLam=remLamH+remLamA;
      var nd2=Math.ceil((thr||0.5)+0.5-totG);
      prob=nd2<=0?1:pAtLeast(nd2,totLam);
    }
  }
  else if(cat==='corners'&&m.live){
    var hcv=(typeof m.live.home_corners==='number')?m.live.home_corners:null;
    var acv=(typeof m.live.away_corners==='number')?m.live.away_corners:null;
    if(hcv===null&&acv===null)return null;  // fara date live → pre-meci pass-through
    var lgCorn=(m.league&&m.league.avg_corners)||9;
    var perSideCorn=lgCorn/2;
    var remCornH=perSideCorn*remFrac, remCornA=perSideCorn*remFrac;
    if(sub==='home'){
      var nd3=Math.ceil((thr||0.5)+0.5-(hcv||0));
      prob=nd3<=0?1:pAtLeast(nd3,remCornH);
    }else if(sub==='away'){
      var nd4=Math.ceil((thr||0.5)+0.5-(acv||0));
      prob=nd4<=0?1:pAtLeast(nd4,remCornA);
    }else{
      var totC=(hcv||0)+(acv||0);
      var nd5=Math.ceil((thr||0.5)+0.5-totC);
      prob=nd5<=0?1:pAtLeast(nd5,remCornH+remCornA);
    }
  }
  else if(cat==='cards'&&m.live){
    var hcdv=(typeof m.live.home_cards==='number')?m.live.home_cards:null;
    var acdv=(typeof m.live.away_cards==='number')?m.live.away_cards:null;
    if(hcdv===null&&acdv===null)return null;
    var lgCards=(m.league&&m.league.avg_yellow)||3.5;
    var perSideCard=lgCards/2;
    var remCardH=perSideCard*remFrac, remCardA=perSideCard*remFrac;
    if(sub==='home'){
      var nd6=Math.ceil((thr||0.5)+0.5-(hcdv||0));
      prob=nd6<=0?1:pAtLeast(nd6,remCardH);
    }else if(sub==='away'){
      var nd7=Math.ceil((thr||0.5)+0.5-(acdv||0));
      prob=nd7<=0?1:pAtLeast(nd7,remCardA);
    }else{
      var totCd=(hcdv||0)+(acdv||0);
      var nd8=Math.ceil((thr||0.5)+0.5-totCd);
      prob=nd8<=0?1:pAtLeast(nd8,remCardH+remCardA);
    }
  }
  else return null;
  return Math.round(100*prob);
}

function genUpdateBadge(){} // stub — badge înlocuit cu design nou


// ── FAVORITES ─────────────────────────────────────────────────
var FAVS_KEY='alohascan_favs';
function loadFavs(){try{var s=localStorage.getItem(FAVS_KEY);return s?JSON.parse(s):{items:[]};}catch(e){return{items:[]};}}
function saveFavs(d){try{localStorage.setItem(FAVS_KEY,JSON.stringify(d));}catch(e){}}
function isFav(fid){
  var d=loadFavs();
  for(var i=0;i<d.items.length;i++){if(d.items[i].fid===fid)return true;}
  return false;
}
function toggleFav(fid,btn){
  var m=ST.ms.find(function(x){return x.fixture&&x.fixture.id===fid;});
  var ed=m&&(m.enrichData||_genLiveEnrich[fid])||null;
  _toggleFavCommon(fid,'live',m,ed,btn);
}
function toggleFavPM(fid,btn){
  var m=_pmList().find(function(x){return x.fixture&&x.fixture.id===fid;});
  var ed=_pmEnrich[fid]||null;
  _toggleFavCommon(fid,'pre',m,ed,btn);
}
function _toggleFavCommon(fid,type,m,ed,btn,pickContext){
  var d=loadFavs();
  var idx=-1;
  for(var i=0;i<d.items.length;i++){if(d.items[i].fid===fid){idx=i;break;}}
  if(idx>=0){
    // Already favorite — daca am pickContext nou, doar updatez context (nu sterg)
    if(pickContext){
      d.items[idx].pickContext=pickContext;
      if(btn){btn.classList.add('active');btn.textContent='⭐';}
    }else{
      // Toggle clasic — sterg
      d.items.splice(idx,1);
      if(btn){btn.classList.remove('active');btn.textContent='☆';}
    }
  }else{
    var entry={fid:fid,type:type,m:m,ed:ed,savedAt:new Date().toISOString()};
    if(pickContext)entry.pickContext=pickContext;
    d.items.push(entry);
    if(btn){btn.classList.add('active');btn.textContent='⭐';}
  }
  saveFavs(d);
  updateFavBadge();
  if(document.getElementById('tab-fav').classList.contains('active'))renderFavs();
}
// Variants pentru a apela cu pick context din Top Oportunitati
function toggleFavPMWithPick(fid,btn,pickMarket,pickMinCota,pickCal){
  var m=_pmList().find(function(x){return x.fixture&&x.fixture.id===fid;});
  var ed=_pmEnrich[fid]||null;
  _toggleFavCommon(fid,'pre',m,ed,btn,{market:pickMarket,minCota:pickMinCota,cal:pickCal});
}
function updateFavBadge(){
  var n=loadFavs().items.length;
  var b=document.getElementById('fav-badge');
  if(b){b.textContent=n>99?'99+':String(n);b.style.display=n>0?'flex':'none';}
}
function removeFav(fid){
  var d=loadFavs();
  d.items=d.items.filter(function(x){return x.fid!==fid;});
  saveFavs(d);
  updateFavBadge();
  renderFavs();
}
function clearAllFavs(){
  if(!confirm('Ștergi toate preferatele?'))return;
  saveFavs({items:[]});
  updateFavBadge();
  renderFavs();
}
function exportFavsList(){
  var d=loadFavs();
  if(!d.items.length){alert('Nu există meciuri salvate în Preferate.');return;}
  var lines=d.items.map(function(item){
    var m=item.m||{};
    var teams=m.teams||{};
    var home=teams.home&&teams.home.name||'Echipa gazdă necunoscută';
    var away=teams.away&&teams.away.name||'Echipa oaspete necunoscută';
    var league=m.league&&m.league.name||'';
    var date=m.fixture&&m.fixture.date?new Date(m.fixture.date).toLocaleString('ro-RO'):'Data indisponibilă';
    var state=item.type==='live'?'LIVE':'PROGRAMAT';
    return date+' | '+state+' | '+league+' | '+home+' - '+away+' | ID: '+item.fid;
  });
  var output='ALOHA SCAN — LISTA MEA DE MECIURI PREFERATE\n'+lines.join('\n');
  // Clipboard API poate raporta succes fara sa scrie efectiv in clipboard pe iOS/PWA.
  // Folosim copierea sincrona din gestul utilizatorului, compatibila cu Safari iOS.
  var ta=document.createElement('textarea');
  ta.value=output;
  ta.setAttribute('readonly','');
  ta.style.position='fixed';
  ta.style.left='0';
  ta.style.top='0';
  ta.style.width='1px';
  ta.style.height='1px';
  ta.style.opacity='0.01';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0,ta.value.length);
  var copied=false;
  try{copied=document.execCommand('copy');}catch(e){}
  document.body.removeChild(ta);
  if(copied){
    alert('Lista celor '+d.items.length+' meciuri a fost copiată. Revino în conversație și lipește-o aici.');
  }else{
    window.prompt('Copierea automată nu a reușit. Ține apăsat pe text, selectează tot și apasă Copiază:',output);
  }
}
// Scor live pentru Preferate: ia meciul din ST.ms (conectat la LIVE) sau din /api/football (cache 25 s, când nu ești conectat).
var _favLiveT=0;
function _favFetchLive(){
  if(ST.connected||Date.now()-_favLiveT<25000)return;
  _favLiveT=Date.now();
  fetch('/api/football').then(function(r){return r.ok?r.json():null;}).then(function(d){
    if(!d||(d._debug&&d._debug.error))return;
    var raw=Array.isArray(d.response)?d.response:(Array.isArray(d)?d:[]);
    var c={};raw.forEach(function(m){if(m.fixture&&m.fixture.id)c[m.fixture.id]=m;});
    window._favLiveCache=c;
    var t=document.getElementById('tab-fav');
    if(t&&t.classList.contains('active'))renderFavs();
  }).catch(function(){});
}
function _favLiveOf(fid){
  var lm=ST.ms.find(function(x){return x.fixture&&x.fixture.id===fid;});
  return lm||(window._favLiveCache&&window._favLiveCache[fid])||null;
}
function renderFavs(){
  var d=loadFavs();
  var body=document.getElementById('fav-body');
  if(!body)return;
  if(!d.items.length){
    body.innerHTML='<div class="empty"><div class="empty-icon">⭐</div><div class="empty-t">Niciun favorit</div><div class="empty-s">Apasă ⭐ pe orice meci pentru a-l salva</div></div>';
    return;
  }
  _favFetchLive();
  var sp=body.scrollTop;
  var ec=function(v){return v==null?'#888':v>=70?'#22c55e':v>=50?'#f59e0b':'#ef4444';};
  function favCard(item){
    var m=item.m;if(!m)return '';
    var lm=_favLiveOf(item.fid);                    // meciul live (scor/minut real), indiferent cum a fost salvat
    if(lm)m=lm;
    var isLiveItem=!!lm||item.type==='live';
    var fid=item.fid;
    var hid=m.teams&&m.teams.home&&m.teams.home.id||0;
    var aid=m.teams&&m.teams.away&&m.teams.away.id||0;
    var hn=m.teams&&m.teams.home&&m.teams.home.name||'—';
    var an=m.teams&&m.teams.away&&m.teams.away.name||'—';
    var lg=m.league&&m.league.name||'';
    var flag=m.league&&m.league.flag?'<img src="'+m.league.flag+'" style="width:12px;height:9px;object-fit:cover;border-radius:2px;margin-right:4px;">':'';
    var ed=isLiveItem?(m.enrichData||_genLiveEnrich[fid]||_pmEnrich[fid]||item.ed):(_pmEnrich[fid]||item.ed);
    var hg=m.goals?m.goals.home||0:0;
    var ag=m.goals?m.goals.away||0:0;
    var timeStr='';
    if(isLiveItem){
      var mn=m.fixture&&m.fixture.status&&m.fixture.status.elapsed||0;
      var sh=m.fixture&&m.fixture.status&&m.fixture.status.short||'';
      var ex=m.fixture&&m.fixture.status&&m.fixture.status.extra;
      var isLv=['1H','2H','HT','ET','P'].indexOf(sh)>=0;
      var _fb=matchTimeBadge(sh,mn,ex);
      timeStr=isLv?'<span style="color:'+_fb.c+';font-size:10px;font-family:monospace">'+(_fb.dot?'● ':'')+_fb.t+'</span>':'<span style="color:#6b7280;font-size:10px">FINAL</span>';
    }else{
      timeStr=m.fixture&&m.fixture.date?'<span style="font-size:10px;color:var(--mu)">🕐 '+new Date(m.fixture.date).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})+'</span>':'';
    }
    // λ de dinainte de meci (din pontul salvat; fallback: pontul de azi din _dpPicks pentru favoritele salvate înainte)
    // λ v2 exclusiv (nu mai folosim λ clasic din pontul salvat / _dpPicks); gol dacă lipsește v2.
    var lamHtml=(typeof _lamV2Span==='function')?_lamV2Span(fid,'position:absolute;top:10px;right:14px;font-size:13px;font-weight:700;color:var(--gold)','λ ',''):'';
    var s='<div class="pm-card">';
    s+='<div class="pm-header" style="cursor:pointer;position:relative" onclick="mdOpen('+fid+','+hid+','+aid+',this)">'+lamHtml;
    s+='<div class="pm-kickoff"><button class="star-btn active" onclick="event.stopPropagation();removeFav('+fid+')">⭐</button>'+flag+lg+' · '+timeStr+'</div>';
    s+='<div class="pm-teams">'+tLogo(m.teams&&m.teams.home,32)+'<span>'+hn+'</span><span style="color:var(--mu)">'+hg+' - '+ag+'</span>'+tLogo(m.teams&&m.teams.away,32)+'<span>'+an+'</span></div>';
    s+='</div>';
    if(ed&&ed.homeWin!=null){
      s+='<div class="pm-body" style="cursor:pointer" onclick="mdOpen('+fid+','+hid+','+aid+',this)">';
      s+='<div class="pm-meter-row"><div class="pm-meter-label">Over 1.5</div><div class="pm-meter-bar"><div class="pm-meter-fill" style="width:'+Math.min(Number(ed.over15Prob)||0,100)+'%;background:'+ec(ed.over15Prob)+'"></div></div><div class="pm-meter-pct" style="color:'+ec(ed.over15Prob)+'">'+pctTxt(ed.over15Prob)+'</div></div>';
      var _x=p1x2(ed);
      s+='<div class="enrich-row hda-row"><span style="color:'+ec(_x.h)+'">H:'+pctTxt(_x.h)+'</span><span style="color:'+ec(_x.d)+'">D:'+pctTxt(_x.d)+'</span><span style="color:'+ec(_x.a)+'">A:'+pctTxt(_x.a)+'</span></div>';
      s+='</div>';
    }
    s+='</div>';
    return s;
  }
  var html='<div class="fav-header"><span class="fav-header-t">'+d.items.length+' meciuri salvate</span><div style="display:flex;gap:6px;align-items:center"><button onclick="exportFavsList()" style="background:#16a34a;color:#fff;border:0;border-radius:7px;padding:7px 9px;font-size:11px;font-weight:700">EXPORTĂ LISTA</button><button class="fav-clear-btn" onclick="clearAllFavs()">Sterge toate</button></div></div>';
  var live=d.items.filter(function(x){return x.type==='live'||_favLiveOf(x.fid);});
  var pre=d.items.filter(function(x){return x.type!=='live'&&!_favLiveOf(x.fid);});
  if(live.length){
    html+='<div class="pm-summary"><span class="pm-summary-t">⚽ LIVE ('+live.length+')</span></div>';
    html+=live.map(favCard).join('');
  }
  if(pre.length){
    html+='<div class="pm-summary"><span class="pm-summary-t">📅 UPCOMING ('+pre.length+')</span></div>';
    html+=pre.map(favCard).join('');
  }
  body.innerHTML=html;
  body.scrollTop=sp;
}


// ── INIT ──────────────────────────────────────────────────────
renderWR(loadWR());fetchSupabaseWinRate();
updateFavBadge();
// auto-connect disabled — splash screen handles first connect
// 30s auto-refresh for PM and Favs tabs
setInterval(function(){
  var tabPre=document.getElementById('tab-pre');
  var tabFav=document.getElementById('tab-fav');
  // Bug fix: dacă userul a navigat pe altă zi în date picker (pmLoadDate
  // setează PM_DATE), NU forțez reload-ul la /api/today — altfel view-ul
  // istoric/viitor era suprascris cu meciurile de azi după 30s.
  var todayLocal=(typeof pmTodayStr==='function')?pmTodayStr():null;
  var onOtherDay=(typeof PM_DATE==='string')&&PM_DATE&&todayLocal&&PM_DATE!==todayLocal;
  if(!onOtherDay&&tabPre&&tabPre.classList.contains('active')&&_pmMatches.length){
    fetch('/api/today').then(function(r){return r.json();}).then(function(d){
      var raw=Array.isArray(d.response)?d.response:Array.isArray(d)?d:[];
      if(!raw.length)return;
      var body=document.getElementById('pm-body');
      var sp=body?body.scrollTop:0;
      _pmMatches=raw.sort(function(a,b){return new Date(a.fixture.date)-new Date(b.fixture.date);});
      renderPM();
      if(body)body.scrollTop=sp;
    }).catch(function(){});
  }
  if(tabFav&&tabFav.classList.contains('active')){renderFavs();}
},30000);


/* ─── SPLASH SCREEN CONTROLLER (PNG logo) ────────────────────── */
(function(){
  var tapped = false;
  window.splashTap = function(){
    if(tapped) return;
    tapped = true;
    var logo   = document.getElementById('spl-logo');
    var splash = document.getElementById('splash');
    if(logo){ logo.classList.remove('spl-idle'); logo.classList.add('spl-tapped'); }
    if(splash) splash.classList.add('spl-exit');
    setTimeout(function(){
      if(splash) splash.style.display = 'none';
      if(typeof setTab === 'function') setTab('live');
      if(typeof connect === 'function') connect();
    }, 750);
  };
  document.addEventListener('DOMContentLoaded', function(){
    /* Idle pulse pe logo dupa 1.5s (cand fade-in s-a terminat) */
    setTimeout(function(){
      var logo = document.getElementById('spl-logo');
      if(logo && !tapped) logo.classList.add('spl-idle');
    }, 1500);
  });
})();
// adjustPageTop no-op — wr-bar este acum INTERIORUL .page (sticky), zero gap.
function adjustPageTop(){}


if ('serviceWorker' in navigator) {
  window.addEventListener('load', function() {
    navigator.serviceWorker.register('/service-worker.js')
      .then(function(r) { console.log('[SW] registered, scope:', r.scope); })
      .catch(function(e) { console.warn('[SW] registration failed:', e); });
  });
}

