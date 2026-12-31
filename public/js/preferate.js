// Tab „Preferate" (25.12.2026): Live, apoi pe zile, apoi Terminate. Lista rămâne în localStorage, aceeași cheie (loadFavs/saveFavs din app-live.js).
// DOAR afișare. Live: „Încă un gol” din liveGoalPct (λ v2 + timpul rămas); Over 0.5 și λ din λ v2; prețul prin _pmLivePx (îl ține _pmLiveTick). Scorurile finale: /api/fixture-status.
// Tot aici: lvCardHtml (cartonașul live) și rândul de echipă cu siglă, folosite și de alte pagini.
var LV_ON=['1H','HT','2H','ET','BT','P','LIVE','INT'],LV_END=['FT','AET','PEN','AWD','WO'];
var FAV_STAR='<svg width="20" height="20" viewBox="0 0 24 24" fill="#f5b83d" aria-hidden="true"><path d="M12 2.5l2.9 6.2 6.8.8-5 4.6 1.4 6.7L12 17.4l-6.1 3.4 1.4-6.7-5-4.6 6.8-.8z"/></svg>';
function teamLine(t,n){return '<div class="tm-l"><span>'+tLogo(t||{name:n},22)+'</span><b>'+htmlEsc(n||'?')+'</b></div>';}
// Cartonașul unui meci live. m = formatul API-Football; star = html-ul butonului din colț.
function lvCardHtml(m,star,bot,act,top){   // bot = cu butonul „Trimite la bot”: doar in PolyMarket si Preferate; act = cu punctele din ultimele 10 minute: doar in Live si PolyMarket; top = locul la bot
  var f=m.fixture,st=f.status||{},t=m.teams||{},h=t.home||{},a=t.away||{},g=m.goals||{},hg=g.home||0,ag=g.away||0,el=st.elapsed||0,b=matchTimeBadge(st.short,el,st.extra),lg=m.league||{};
  var ng=liveGoalPct(m),lt=_lamV2Total(f.id),sl=(window._pmLinks||{})[f.id],pm=!!sl;
  var side=function(x){return '<div>'+tLogo(x,48)+'<b>'+htmlEsc(x.name||'?')+'</b></div>';};
  var red=function(id,c){var n=(m.events||[]).filter(function(e){return e.type==='Card'&&/Red|Second Yellow/.test(e.detail||'')&&e.team&&e.team.id===id;}).length;return n?'<i class="lv-red'+(c||'')+'">'+(n>1?n:'')+'</i>':'';};
  var ac=act?m._act:null,part=function(n,t){return '<span><i>'+n+'</i> '+t+'</span>';};
  return '<div class="lvk'+(act?' has-act':'')+(top?' is-top':'')+'" onclick="mdOpen('+f.id+','+(h.id||0)+','+(a.id||0)+',this)"><div class="lv-top"><span>'+htmlEsc([lg.name,String(lg.country||'').replace(/-/g,' ')].filter(Boolean).join(' · '))+'</span>'+(pm?'<a href="'+pmUrl(sl)+'" target="_blank" rel="noopener" onclick="event.stopPropagation();return pmOpen(event,this)" class="pk-pm">'+PM_ICON+'Polymarket</a>':'')+(star||'')+'</div>'
    +'<div class="lv-m">'+side(h)+'<div class="lv-sc"><strong>'+red(h.id)+hg+' – '+ag+red(a.id,' a')+'</strong><small style="color:'+b.c+'">'+(b.dot?'<i class="mdx-dot" style="background:'+b.c+'"></i>':'')+b.t+'</small></div>'+side(a)+'</div>'
    +'<div class="lv-f"><div><small>Încă un gol</small><b'+(ng==null?'':' style="color:'+(ng>=80?'#22c55e':ng>=60?'#f59e0b':'#ff6b78')+'"')+'>'+(ng==null?'—':ng+'%')+'</b></div><div><small>Over '+(hg+ag)+'.5</small>'+(pm?_pmLivePx(f.id,hg+ag):'<b>—</b>')+'</div>'+(act?'<div class="lv-act"><small>Ultimele 10 min</small><b>'+(ac&&ac.last10!=null?ac.last10:'—')+(top>=1&&top!==true?'<em> · locul '+top+'</em>':'')+'</b></div>':'')+'<div><small>λ înainte</small><b'+(lt==null?'':' style="color:'+(lt>=2.9?'#22c55e':'#f59e0b')+'"')+'>'+(lt==null?'—':lt.toFixed(2))+'</b></div></div>'+(act?'<div class="lv-parts">'+(ac?part(ac.shots_on_target,'pe poartă')+part(ac.other_shots,'alte șuturi')+part(ac.corners,'cornere')+(ac.source?'<span>'+htmlEsc(ac.source)+'</span>':''):'<span>fără statistici live</span>')+'</div>':'')+(bot&&window.txm&&txm.liveBtn?txm.liveBtn(m,red(h.id)||red(a.id)):'')+'</div>';
}
(function(){
  var fx={},fxAt=0,fxKey='',cache={},cacheAt=0,liveAsk=0,ask=false,undo=null,last='';
  function $(i){return document.getElementById(i);}
  function on(){return $('tab-fav').classList.contains('active');}
  function day0(t){var d=new Date(t);d.setHours(0,0,0,0);return d.getTime();}
  function liveOf(fid){
    var m=ST.ms.filter(function(x){return x.fixture&&x.fixture.id===fid;})[0];
    if(!m&&!ST.connected&&Date.now()-cacheAt<90000)m=cache[fid];
    return m||null;
  }
  // Starea reală a unui meci salvat, indiferent când a fost salvat
  window.favState=function(it){
    var m=it.m||{},lm=liveOf(it.fid),s=fx[it.fid]||{},ko=Date.parse(s.ko||m.fixture&&m.fixture.date)||0,ls=lm&&lm.fixture.status&&lm.fixture.status.short;
    if(lm&&LV_ON.indexOf(ls)>=0)return {k:'live',m:lm,ko:ko};
    if(lm&&LV_END.indexOf(ls)>=0)return {k:'end',ko:ko,h:lm.goals&&lm.goals.home,a:lm.goals&&lm.goals.away};
    if(LV_END.indexOf(s.s)>=0)return {k:'end',ko:ko,h:s.h,a:s.a};
    var off={PST:'amânat',CANC:'anulat',ABD:'abandonat',SUSP:'suspendat'}[s.s];
    if(off)return {k:'next',ko:ko,off:off};
    if(ko&&Date.now()-ko>4*36e5)return {k:'end',ko:ko};          // trebuie să se fi terminat, dar scorul nu a ajuns încă
    return {k:'next',ko:ko,off:ko&&ko<Date.now()?'a început':''};
  };
  function fetchLive(){
    if(ST.connected||Date.now()-liveAsk<25000)return;liveAsk=Date.now();
    fetch('/api/football').then(function(r){return r.ok?r.json():null;}).then(function(d){
      if(!d||(d._debug&&d._debug.error))return;
      var c={};(Array.isArray(d.response)?d.response:Array.isArray(d)?d:[]).forEach(function(m){if(m.fixture&&m.fixture.id)c[m.fixture.id]=m;});
      cache=c;cacheAt=Date.now();renderFavs();
    }).catch(function(){});
  }
  // Doar meciurile al căror scor final nu îl știm deja
  function fetchStatus(l){
    var ids=l.filter(function(x){return LV_END.indexOf((fx[x.fid]||{}).s)<0;}).map(function(x){return x.fid;}),k=ids.join(',');
    if(!k||(k===fxKey&&Date.now()-fxAt<60000))return;fxKey=k;fxAt=Date.now();
    fetch('/api/fixture-status?ids='+k).then(function(r){return r.json();}).then(function(d){if(d&&d.ok){Object.assign(fx,d.fx);renderFavs();}}).catch(function(){});
  }
  function star(fid,n){return '<button type="button" class="fv-s" data-un="'+fid+'" aria-label="Scoate din preferate: '+htmlEsc(n)+'">'+FAV_STAR+'</button>';}
  function names(it){var t=it.m&&it.m.teams||{};return [t.home||{},t.away||{}];}
  function open(it,t){return 'onclick="mdOpen('+Number(it.fid)+','+(Number(t[0].id)||0)+','+(Number(t[1].id)||0)+',this)"';}
  function title(t){
    var n=Math.round((t-day0(Date.now()))/864e5);
    if(!t)return 'Fără dată';if(n===0)return 'Azi';if(n===1)return 'Mâine';if(n===-1)return 'Ieri';
    var s=new Date(t).toLocaleDateString('ro-RO',{weekday:'long',day:'numeric',month:'long'});return s.charAt(0).toUpperCase()+s.slice(1);
  }
  function next(it,s){
    var t=names(it),pm=!!(window._pmLinks||{})[it.fid];
    return '<div class="fv-r" '+open(it,t)+'><time>'+(s.ko?new Date(s.ko).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit',hour12:false}):'—')+(s.off?'<small>'+s.off+'</small>':'')+'</time><div>'+teamLine(t[0],t[0].name)+teamLine(t[1],t[1].name)+'</div>'
      +'<div class="fv-n"><b class="g" data-o05="'+it.fid+'">'+_lam05Txt(it.fid)+'</b><small>'+_lamV2Span(it.fid,'','λ ','λ —')+'</small></div><div class="fv-n">'+(pm?_pmLivePx(it.fid,0):'<b>—</b>')+'<small>preț</small></div>'+star(it.fid,t[0].name+' – '+t[1].name)+'</div>';
  }
  function done(it,s){
    var t=names(it),k=s.h!=null&&s.a!=null,z=k&&!(Number(s.h)+Number(s.a)),n=title(day0(s.ko));
    return '<div class="fv-r d" '+open(it,t)+'><time>'+(n==='Azi'||n==='Ieri'?n.toLowerCase():s.ko?new Date(s.ko).toLocaleDateString('ro-RO',{day:'numeric',month:'short'}).replace('.',''):'—')+'</time><div>'+teamLine(t[0],t[0].name)+teamLine(t[1],t[1].name)+'</div>'
      +'<strong>'+(k?s.h+' – '+s.a:'—')+'</strong><em class="'+(k?z?'z':'':'n')+'">'+(k?z?'0–0 ✗':'gol ✓':'fără scor')+'</em>'+star(it.fid,t[0].name+' – '+t[1].name)+'</div>';
  }
  window.renderFavs=function(){
    var l=loadFavs().items.filter(function(x){return x.m;}),e=$('fav-body');
    if(!on())return;
    var un=undo&&Date.now()-undo.at<6000?'<div class="fv-u"><span>'+htmlEsc(undo.n)+' a ieșit din listă</span><button type="button" data-undo>Pune la loc</button></div>':'',h=un;
    if(!l.length)h+='<div class="empty"><div class="empty-t">Niciun meci salvat</div><div class="empty-s">Apasă pe steluță la orice meci din Pre-meci, Live sau Ponturi și îl găsești aici.</div></div>';
    else{
      fetchLive();fetchStatus(l);
      var L=[],N=[],D=[];
      l.forEach(function(it){var s=favState(it);(s.k==='live'?L:s.k==='end'?D:N).push([it,s]);});
      N.sort(function(a,b){return (a[1].ko||9e15)-(b[1].ko||9e15);});D.sort(function(a,b){return b[1].ko-a[1].ko;});
      h+='<div class="fv-h"><div><b>'+l.length+(l.length===1?' meci salvat':' meciuri salvate')+'</b><small>'+[L.length?L.length+' live':'',N.length?N.length+(N.length===1?' urmează':' urmează'):'',D.length?D.length+(D.length===1?' terminat':' terminate'):''].filter(Boolean).join(' · ')+'</small></div>'
        +'<button type="button" data-copy aria-label="Copiază lista"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M9 9h11v11H9zM5 15H4V4h11v1"/></svg></button><button type="button" data-del aria-expanded="'+ask+'" aria-label="Șterge din listă"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button></div>';
      if(ask)h+='<div class="fv-a"><b>Ce ștergi?</b><div>'+(D.length?'<button type="button" data-rm="end">'+(D.length===1?'Meciul terminat':'Cele '+D.length+' terminate')+'</button>':'')+'<button type="button" class="r" data-rm="all">'+(l.length===1?'Meciul':'Toate '+l.length)+'</button><button type="button" data-del>Renunță</button></div></div>';
      if(L.length)h+='<h3>Live</h3>'+L.map(function(x){var t=names(x[0]);return lvCardHtml(x[1].m,star(x[0].fid,t[0].name+' – '+t[1].name),true);}).join('');
      var d=null;N.forEach(function(x){var k=x[1].ko?day0(x[1].ko):0;if(k!==d){d=k;h+='<h3>'+title(k)+'</h3>';}h+=next(x[0],x[1]);});
      if(D.length){
        var K=D.filter(function(x){return x[1].h!=null&&x[1].a!=null;}),g=K.filter(function(x){return Number(x[1].h)+Number(x[1].a)>0;}).length;
        h+='<h3>Terminate'+(K.length?'<small>'+g+' din '+K.length+' cu gol</small>':'')+'</h3>'+D.map(function(x){return done(x[0],x[1]);}).join('');
      }
    }
    if(h!==last){e.innerHTML=last=h;}
  };
  $('fav-body').addEventListener('click',function(ev){
    var b=ev.target.closest('button');if(!b)return;ev.stopPropagation();
    var d=loadFavs(),A=function(a){return b.hasAttribute(a);};
    if(A('data-un')){
      var id=Number(b.getAttribute('data-un')),i=d.items.findIndex(function(x){return Number(x.fid)===id;});if(i<0)return;
      var it=d.items.splice(i,1)[0],t=names(it);undo={it:it,i:i,at:Date.now(),n:t[0].name+' – '+t[1].name};saveFavs(d);setTimeout(renderFavs,6100);
    }
    else if(A('data-undo')){if(undo&&!isFav(undo.it.fid)){d.items.splice(undo.i,0,undo.it);saveFavs(d);}undo=null;}
    else if(A('data-copy')){exportFavsList();return;}
    else if(A('data-del'))ask=!ask;
    else if(A('data-rm')){
      var all=b.getAttribute('data-rm')==='all';
      d.items=all?[]:d.items.filter(function(x){return !x.m||favState(x).k!=='end';});saveFavs(d);ask=false;undo=null;
    }
    else return;
    updateFavBadge();renderFavs();
  },true);
  // Tras în jos: întrebarea de ștergere se închide, apoi se reîncarcă
  window.favRefresh=function(){ask=false;fxAt=liveAsk=0;last='';renderFavs();};
})();
