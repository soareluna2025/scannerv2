// AlohaScan — selecție manuală în Ponturi + TRIMITE MECIURILE SELECTATE (api/transmit.js).
(function(){
var SEL={},SENT={},LIST=[],CONF=true,AUTO=false,busy=false;
var MIN=2.9,NOCUP=false,NORISK=false,PG={open:false,plan:null,seq:0};   // pragul automatului: ce e salvat + ce se încearcă acum
var TAB='all',OPEN={};   // tab-ul din Ponturi (all | bot | new) și zilele deschise din „La bot" (implicit: doar azi)
var STT={scheduled:'programat',live:'LIVE',half_time:'pauză',finished:'terminat',interrupted:'întrerupt',postponed:'amânat',cancelled:'anulat'};
var SY={sent:'La bot ✓',pending:'În așteptare',error:'Eroare, reîncerc',removing:'Se scoate',waiting:'Ales ✓'};
function ls(k,v){try{if(v===undefined)return localStorage.getItem(k)||'';localStorage.setItem(k,v);}catch(e){return '';}}
function say(t){try{alert(t);}catch(e){}}
function redraw(){
  var ov=document.getElementById('dp-overlay');
  if(ov&&ov.classList.contains('open')){var b=document.getElementById('dp-page-body'),y=b.scrollTop;dpRenderPage();b.scrollTop=y;}
}
function load(){
  return fetch('/api/transmit',{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
    if(!d||!d.matches)return;
    CONF=d.configured;AUTO=d.auto===true;MIN=d.min_lambda||2.9;NOCUP=d.no_cups===true;NORISK=d.no_risk===true;LIST=d.matches;SENT={};
    LIST.forEach(function(m){if(m.sync!=='removing'){SENT[m.fixture_id]=m;delete SEL[m.fixture_id];}});
    redraw();live();prices();
  }).catch(function(){});
}
// Butonul e doar în PolyMarket și Preferate (cerut de Vlad, 26.12.2026); se redesenează acolo când se schimbă lista.
function seen(i){var t=document.getElementById(i);return !!t&&t.classList.contains('active');}
function live(){try{if(seen('tab-poly'))renderPoly();if(seen('tab-fav'))renderFavs();}catch(e){}}
function api(method,url,body){
  var k=ls('aloha_cal_key')||ls('aloha_admin_key');
  if(!k){k=(window.prompt('Cheie de acces (o singură dată pe acest dispozitiv):')||'').trim();if(!k)return Promise.resolve(null);ls('aloha_cal_key',k);}
  var o={method:method,headers:{'x-api-key':k}};
  if(body){o.headers['Content-Type']='application/json';o.body=JSON.stringify(body);}
  return fetch(url,o).then(function(r){
    if(r.status===401){ls('aloha_cal_key','');say('Cheie respinsă. Apasă din nou și introdu cheia corectă.');return null;}
    return r.json().then(function(j){if(!j.ok){say('Eroare: '+(j.error||r.status));return null;}return j;});
  });
}
function run(p){
  if(busy)return;busy=true;head();
  p().then(function(){return load();}).catch(function(){say('Fără conexiune la server');}).then(function(){busy=false;redraw();});
}
function toggle(fid){
  if(SENT[fid]){remove(fid);return;}
  if(SEL[fid])delete SEL[fid];else SEL[fid]=1;
  redraw();
}
function remove(fid){
  if(!window.confirm(SENT[fid]&&SENT[fid].bot?'Scot meciul de la bot?\n\nPeste un minut Aloha îl recalculează și îl pune înapoi dacă e între cele mai bune trei.':'Scot meciul din cele alese?'+(AUTO?'\n\nCând e live, Aloha îl recalculează și îl pune înapoi dacă trece de filtre.':'')))return;
  run(function(){return api('DELETE','/api/transmit?fixture_id='+fid);});
}
function send(){
  var ids=Object.keys(SEL).map(Number);if(!ids.length)return;
  run(function(){return api('POST','/api/transmit',{fixture_ids:ids}).then(function(j){
    if(!j)return;SEL={};
    if(!j.configured)say('Salvat. Serviciul extern nu e configurat încă (lipsesc URL-ul și tokenul), deci nu pleacă nimic.');
  });});
}
// ── Meci deja început: buton în PolyMarket și Preferate, doar la 0–0, fără roșu și cu Polymarket ──
function liveBtn(m,reds){
  var f=m.fixture||{},s=f.status&&f.status.short,g=m.goals||{},x=SENT[f.id],ok=['1H','HT','2H'].indexOf(s)>=0&&!(g.home||0)&&!(g.away||0)&&!reds&&(window._pmLinks||{})[f.id];
  if(!ok)return '';
  var at=x&&x.bot,t=!x||x.sync==='waiting'?'Trimite la bot':(x.sync==='sent'?'La bot ✓':SY[x.sync]||x.sync)+'<small>scoate</small>';
  return '<button type="button" class="tx-lv'+(at?' sent':'')+'" onclick="event.stopPropagation();txm.sendLive('+f.id+')">'+t+'</button>';
}
function sendLive(fid){
  if(SENT[fid]&&SENT[fid].bot){remove(fid);return;}
  var m=ST.ms.filter(function(y){return y.fixture&&y.fixture.id===fid;})[0],t=m&&m.teams||{};
  var n=m?t.home.name+' – '+t.away.name:'meciul';
  if(!window.confirm('Trimit la bot '+n+'?\n\nÎl poate cumpăra doar până la minutul din sliderul botului, la prețul tău BUY. După un minut rămâne acolo doar dacă e între cele mai bune trei.'))return;
  run(function(){return api('POST','/api/transmit',{live_fixture_id:fid}).then(function(j){
    if(j&&!j.configured)say('Salvat, dar legătura cu botul nu e configurată.');
  });});
}
function lam(v,d){return Number(v).toFixed(d).replace('.',',');}
// ── Regulile automatului (λ minim, fără cupe, fără risc 0–0): întâi se vede ce se schimbă, apoi „Aplică" ──
function pick(min,nc,nr){
  var q=++PG.seq;
  if(min===MIN&&nc===NOCUP&&nr===NORISK){PG.plan=null;redraw();return;}
  PG.plan={min:min,noCups:nc,noRisk:nr,wait:true,remove:[]};redraw();
  fetch('/api/transmit?min='+min+'&no_cups='+(nc?1:0)+'&no_risk='+(nr?1:0),{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
    if(q!==PG.seq)return;
    if(!d||!d.plan)throw 0;
    PG.plan=d.plan;redraw();
  }).catch(function(){if(q!==PG.seq)return;PG.plan=null;redraw();say('Nu pot calcula acum ce se schimbă. Încearcă din nou.');});
}
function cur(){return PG.plan||{min:MIN,noCups:NOCUP,noRisk:NORISK};}
function pickMin(v){var c=cur();pick(v,c.noCups,c.noRisk);}
function pickCups(){var c=cur();pick(c.min,!c.noCups,c.noRisk);}
function pickRisk(){var c=cur();pick(c.min,c.noCups,!c.noRisk);}
function pgToggle(){PG.open=!PG.open;if(!PG.open){PG.seq++;PG.plan=null;}redraw();}
function pgCancel(){PG.seq++;PG.plan=null;redraw();}
function pgApply(){
  var p=PG.plan;if(!p||p.wait||busy)return;
  run(function(){return api('POST','/api/transmit',{filter:{min:p.min,no_cups:p.noCups,no_risk:p.noRisk}}).then(function(j){if(j){PG.plan=null;PG.open=false;}});});
}
function pgHtml(){
  if(!AUTO)return '';
  var p=PG.plan,c=cur();
  var tag=function(t,on){return '<em class="'+(on?'on':'')+'">'+t+'</em>';};
  var sw=function(t,on,fn){return '<button type="button" class="pg-s" role="switch" aria-checked="'+on+'" onclick="txm.'+fn+'()"><span>'+t+'</span><i class="'+(on?'on':'')+'"></i></button>';};
  var h='<div class="pg"><button type="button" class="pg-h" aria-label="Regulile automatului" aria-expanded="'+PG.open+'" onclick="txm.pgToggle()"><span class="pg-t">'
    +tag('λ ≥ '+lam(MIN,1),true)+tag(NOCUP?'fără cupe':'cu cupe',NOCUP)+tag(NORISK?'fără risc 0–0':'cu risc 0–0',NORISK)+'</span>'
    +'<svg class="'+(PG.open?'o':'')+'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button>';
  if(!PG.open)return h+'</div>';
  h+='<div class="pg-b"><div class="pg-l" role="group" aria-label="λ minim"><span>λ minim</span>'+[2.9,3,3.1,3.3].map(function(v){
    return '<button type="button" class="'+(v===c.min?'on':'')+'" aria-pressed="'+(v===c.min)+'" onclick="txm.pickMin('+v+')">'+lam(v,1)+'</button>';}).join('')+'</div>'
    +'<div class="pg-w">'+sw('Fără cupe',c.noCups,'pickCups')+sw('Fără risc 0–0',c.noRisk,'pickRisk')+'</div></div>';
  if(p){
    var n=p.remove.length,back=['revii la '+lam(MIN,1)];
    if(p.noCups&&!NOCUP)back.push('cu cupe');
    if(p.noRisk&&!NORISK)back.push('cu risc 0–0');
    if(p.min===MIN)back[0]='revii';
    var t=p.wait?'Se calculează…':!n&&!p.add?'Lista aleasă nu se schimbă acum.':
      (n?'Rămân <b>'+p.keep+'</b> alese, se scot <b class="w">'+n+'</b>.':'Toate cele <b>'+p.keep+'</b> rămân alese.')+(p.add?' Se adaugă <b>'+p.add+'</b>.':'');
    h+='<div class="pg-q"><p>'+t+'</p>'+(n?'<small>Cele scoase se întorc singure dacă '+back.join(' ')+'.</small>':'')
      +'<div><button type="button" onclick="txm.pgCancel()">Renunță</button><button type="button" class="ok" '+(p.wait||busy?'disabled ':'')+'onclick="txm.pgApply()">'+(busy?'Se aplică…':'Aplică')+'</button></div></div>';
  }
  return h+'</div>';
}
function setAuto(on){
  if(on===AUTO)return;
  if(on&&!window.confirm('Pornesc AUTOMAT? Se aleg singure meciurile cu λ ≥ '+lam(MIN,1)+(NOCUP?', fără cupe':'')+(NORISK?', fără risc 0–0':'')+'. La bot ajung doar cele mai bune trei, live.'))return;
  run(function(){return api('POST','/api/transmit',{auto:on});});
}
function btn(fid){
  var s=SENT[fid],on=!!SEL[fid];
  return '<button type="button" class="tx-b'+(on?' on':'')+(s?(s.bot?' sent':' wait'):'')+'" onclick="event.stopPropagation();txm.toggle('+fid+')">'+
    (s?(SY[s.sync]||s.sync)+'<small>scoate</small>':(on?'✓ De ales':'Alege'))+'</button>';
}
// Bara de titlu din Ponturi (25.12.2026): câte meciuri sunt + comutatorul Manual/Automat;
// butonul de trimitere plutește jos DOAR când există selecție. Întoarce avertismentul de configurare pentru pagină.
function head(){
  var sub=document.getElementById('dp-sub'),md=document.getElementById('dp-mode'),b=document.getElementById('dp-send'),ov=document.getElementById('dp-overlay');
  if(sub)sub.textContent=AUTO?'alege singur λ ≥ '+lam(MIN,1):'alegi tu meciurile';   // numărul de meciuri e pe tab-uri
  if(md)md.innerHTML='<button type="button" class="'+(AUTO?'':'on')+'" aria-pressed="'+!AUTO+'" onclick="txm.setAuto(false)">Manual</button>'+
    '<button type="button" class="'+(AUTO?'on':'')+'" aria-pressed="'+AUTO+'" onclick="txm.setAuto(true)">Automat</button>';
  var n=Object.keys(SEL).length;
  if(b){b.hidden=!n;b.disabled=busy;b.textContent=busy?'Se salvează…':'Alege '+n+(n===1?' meci':' meciuri');}
  if(ov)ov.classList.toggle('has-sel',n>0);
  return CONF?'':'<div class="tx-warn">Serviciul extern nu e configurat încă.</div>';
}
// ── Tab-uri: Toate / Alese / Nealese ──
// Scorul și minutul vin din aceeași listă live ca în restul aplicației (WebSocket); fără ea, din starea trimisă botului.
var LS={'1H':'live','2H':'live',ET:'live',P:'live',LIVE:'live',HT:'half_time',BT:'half_time',SUSP:'interrupted',INT:'interrupted'};
function fresh(m,L){
  var x=L[m.fixture_id],s=x&&!m.over&&LS[x.fixture.status&&x.fixture.status.short];
  if(!s)return m;
  var o={},g=x.goals||{};for(var k in m)o[k]=m[k];
  o.status=s;o.minute=x.fixture.status.elapsed;o.score={home:g.home||0,away:g.away||0};return o;
}
function vis(){
  var L={};((typeof ST!=='undefined'&&ST.ms)||[]).forEach(function(x){if(x.fixture)L[x.fixture.id]=x;});
  return LIST.filter(function(m){return !m.hidden;}).map(function(m){return fresh(m,L);});
}
function show(p){return TAB!=='new'||!SENT[p.fixture_id];}
function tabs(){
  var P=_dpPolyOnly(),n=P.filter(function(p){return !SENT[p.fixture_id];}).length;
  return '<div class="tx-tabs">'+[['all','Toate',P.length],['bot','Alese',vis().length],['new','Nealese',n]].map(function(t){
    return '<button type="button" class="'+(TAB===t[0]?'on':'')+'" aria-pressed="'+(TAB===t[0])+'" onclick="txm.setTab(\''+t[0]+'\')">'+t[1]+' <b>'+t[2]+'</b></button>';
  }).join('')+'</div>';
}
function setTab(t){TAB=t;dpRenderPage();document.getElementById('dp-page-body').scrollTop=0;}
// ── Lista „Alese": 0–0 azi/ieri, cele trei de la bot, apoi Live, Azi, zilele următoare, Ieri și mai vechi ──
function dkey(t){var d=new Date(t);return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();}
function rel(n){var d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()+n);return dkey(d);}
function isLive(m){return !m.over&&(m.status==='live'||m.status==='half_time'||m.status==='interrupted');}
function isFin(m){return m.over&&m.status==='finished';}
function isZero(m){return isFin(m)&&m.score.home===0&&m.score.away===0;}
function days(){
  var g={};
  vis().forEach(function(m){if(isLive(m)||(m.bot&&!m.over))return;var k=dkey(m.kickoff);(g[k]=g[k]||[]).push(m);});
  var t0=new Date();t0.setHours(0,0,0,0);
  return Object.keys(g).map(function(k){return {k:k,t:new Date(g[k][0].kickoff).getTime(),ms:g[k]};}).sort(function(a,b){
    var pa=a.t<t0.getTime(),pb=b.t<t0.getTime();
    return pa!==pb?(pa?1:-1):pa?b.t-a.t:a.t-b.t;
  });
}
function nm(k,t){
  var l=k===rel(0)?'Azi':k===rel(1)?'Mâine':k===rel(-1)?'Ieri':'',d=new Date(t);
  var x=d.toLocaleDateString('ro-RO',{weekday:'long'}),y=d.toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit'});
  return l?[l,x+', '+y]:[x.charAt(0).toUpperCase()+x.slice(1),y];
}
var IX='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
// Același cartonaș ca la „Toate" (dpCardHtml din app-state.js); se schimbă doar ce ține de starea meciului.
function pickOf(m){
  var p=_dpPicks.filter(function(x){return x.fixture_id===m.fixture_id;})[0]||{};
  return {fixture_id:m.fixture_id,kickoff:m.kickoff,home:m.home,away:m.away,home_id:m.home_id,away_id:m.away_id,home_logo:m.home_logo||p.home_logo,away_logo:m.away_logo||p.away_logo,
    league_id:m.league_id,league_name:m.league_name,country:m.country,flag:p.flag,market:m.market||p.market||'Over 0.5',p_cal:m.prob,lambda_total:m.lambda,
    confidence:p.confidence!=null?p.confidence:m.prob!=null?m.prob*100:null};
}
function sentPick(fid){var m=LIST.filter(function(x){return x.fixture_id==fid;})[0];return m?pickOf(m):null;}
function cardHtml(m){
  var lv=isLive(m),fin=isFin(m),z=isZero(m),o={},sc=m.score.home+'–'+m.score.away,st=STT[m.status]||m.status;
  o.open=m.home_id&&m.away_id?'txm.open('+m.fixture_id+')':'';
  o.cls=(m.bot&&!m.over?' bk-top':lv?' bk-lv':z?' bk-z':'')+(PG.plan&&PG.plan.remove.indexOf(m.fixture_id)>=0?' off':'');
  if(lv||fin)o.big='<b class="bk-sc'+(z?' z':'')+'">'+sc+'</b>';
  if(lv)o.time='<div class="bk-t lv">'+(m.status==='half_time'?'PAUZĂ':m.status==='interrupted'?'STOP':'LIVE'+(m.minute?' '+m.minute+"'":''))+'</div>';
  else if(m.over||m.status!=='scheduled')o.time='<div class="bk-t">'+new Date(m.kickoff).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'})+'</div><small class="bk-n">'+st+'</small>';
  if(m.sync==='removing')o.btn='<span class="tx-b bk-w">Se scoate…</span>';
  else if(m.over)o.btn='<button type="button" class="tx-b bk-d" onclick="event.stopPropagation();txm.del('+m.fixture_id+')">Șterge<small>din listă</small></button>';
  if(m.over){o.pm='';o.px=fin?'<span class="bk-r'+(z?' z':'')+'">'+(z?'0–0':'cu gol ✓')+'</span>':'<span class="bk-r n">'+st+'</span>';}
  return dpCardHtml(pickOf(m),o);
}
function zero(l,k){
  var f=LIST.filter(function(m){return isFin(m)&&dkey(m.kickoff)===k;}),z=f.filter(isZero).length;
  return '<div class="'+(z?'z':'')+'"><span>'+l+'</span><b>'+z+'</b><small>din '+f.length+'</small></div>';
}
function sentList(){
  var out=pgHtml()+'<div class="tl-0" aria-label="Meciuri terminate 0–0"><strong>0–0</strong>'+zero('azi',rel(0))+zero('ieri',rel(-1))+'</div>',A=vis(),B=A.filter(function(m){return m.bot&&!m.over;}),L=A.filter(function(m){return isLive(m)&&!m.bot;});
  if(!vis().length)return out+'<div class="empty"><div class="empty-t">Niciun meci ales</div></div>';
  out+='<div class="tl-h"><b class="gr">La bot acum</b><em>'+B.length+'</em></div>'+(B.length?B.map(cardHtml).join(''):'<div class="tl-n">Cele mai bune trei intră singure când încep meciurile și apar suturile.</div>');
  if(L.length)out+='<div class="tl-h"><b class="lv">Celelalte live</b><em>'+L.length+'</em></div>'+L.map(cardHtml).join('');
  days().forEach(function(d){
    var n=nm(d.k,d.t),o=OPEN[d.k]!=null?OPEN[d.k]:d.k===rel(0),z=d.ms.filter(isZero).length;
    out+='<div class="tl-h dd" onclick="txm.day(\''+d.k+'\')"><b>'+n[0]+'</b><span>'+n[1]+'</span>'+(z?'<span class="tl-z">'+z+'× 0–0</span>':'')+'<em>'+d.ms.length+'</em>'
      +'<button type="button" class="tl-dx" aria-label="Șterge toată ziua" onclick="event.stopPropagation();txm.delDay(\''+d.k+'\')">'+IX+'ziua</button>'
      +'<svg class="'+(o?'o':'')+'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></div>'
      +(o?d.ms.map(cardHtml).join(''):'');
  });
  return out;
}
function day(k){OPEN[k]=!(OPEN[k]!=null?OPEN[k]:k===rel(0));redraw();}
// Prețul live și pentru meciurile de la bot care nu mai sunt în ponturi (începute, trimise de mână).
var PX='';
function ids(){return vis().filter(function(m){return !m.over&&(window._pmLinks||{})[m.fixture_id];}).map(function(m){return m.fixture_id;});}
function prices(){
  var ov=document.getElementById('dp-overlay'),k=ids().join(',');
  if(k!==PX&&ov&&ov.classList.contains('open')){PX=k;if(k)_dpRestFetch();}
}
// Un gol, minutul sau începutul unui meci se văd imediat, fără să aștepte reîncărcarea de la 15 s.
var SIG='';
setInterval(function(){
  var ov=document.getElementById('dp-overlay');if(TAB!=='bot'||busy||document.hidden||!ov||!ov.classList.contains('open'))return;
  var k=vis().filter(isLive).map(function(m){return [m.fixture_id,m.status,m.minute,m.score.home,m.score.away,m.bot].join(':');}).join('|');
  if(k!==SIG){SIG=k;redraw();}
},2000);
function openMatch(fid){
  var m=LIST.filter(function(x){return x.fixture_id===fid;})[0];if(!m||!m.home_id||!m.away_id)return;
  mdOpen(fid,m.home_id,m.away_id,null);
  var ov=document.getElementById('md-overlay');if(ov)ov.style.zIndex='520';
}
function clear(ids){run(function(){return api('DELETE','/api/transmit?fixture_ids='+ids.join(',')).then(function(j){
  if(j&&j.skipped)say(j.skipped===1?'Un meci a început deja, așa că a rămas în listă.':j.skipped+' meciuri au început deja, așa că au rămas în listă.');
});});}
// Terminat → doar dispare din listă (botul nu e anunțat); altfel se retrage de la bot, ca „retrage" de pe cartonaș.
function del(fid){
  var m=LIST.filter(function(x){return x.fixture_id===fid;})[0];if(!m)return;
  if(!m.over){remove(fid);return;}
  if(window.confirm('Șterg '+m.home+' – '+m.away+' din listă?'))clear([fid]);
}
function delDay(k){
  var d=days().filter(function(x){return x.k===k;})[0];if(!d)return;
  var ms=d.ms.filter(function(m){return m.sync!=='removing';}),ov=ms.filter(function(m){return m.over;}).length,up=ms.length-ov;
  var lv=vis().filter(function(m){return isLive(m)&&dkey(m.kickoff)===k;}).length;
  if(!ms.length)return;
  var c=function(n,a,b){return n===1?'1 '+a:n+(n%100>=20||n%100===0?' de ':' ')+b;};
  if(!window.confirm('Șterg toată ziua: '+nm(k,d.t).join(', ')+'?\n'
    +(up?'\n• '+c(up,'meci neînceput se scoate','meciuri neîncepute se scot')+' din cele alese.':'')
    +(ov?'\n• '+c(ov,'meci terminat dispare','meciuri terminate dispar')+' doar din listă.':'')
    +(lv?'\n• '+c(lv,'meci live rămâne','meciuri live rămân')+' în listă.':'')))return;
  clear(ms.map(function(m){return m.fixture_id;}));
}
// Tras în jos în Ponturi: zilele se strâng (ca în restul aplicației), apoi se reîncarcă ponturile și starea.
function refresh(){days().forEach(function(d){OPEN[d.k]=false;});redraw();loadDailyPicks();load();}
window.txm={liveBtn:liveBtn,sendLive:sendLive,setAuto:setAuto,pickMin:pickMin,pickCups:pickCups,pickRisk:pickRisk,pgToggle:pgToggle,pgCancel:pgCancel,pgApply:pgApply,toggle:toggle,remove:remove,send:send,btn:btn,head:head,ids:ids,sentPick:sentPick,list:sentList,load:load,tabs:tabs,tab:function(){return TAB;},setTab:setTab,show:show,day:day,open:openMatch,del:del,delDay:delDay,refresh:refresh};
var od=window.dpOpen;
if(typeof od==='function')window.dpOpen=function(){TAB='all';var r=od.apply(this,arguments);load();return r;};
setInterval(function(){var ov=document.getElementById('dp-overlay');if(ov&&ov.classList.contains('open')&&!document.hidden&&!busy)load();},15000);
setInterval(function(){if(!document.hidden&&!busy&&(seen('tab-poly')||seen('tab-fav')))load();},60000);   // starea butoanelor din PolyMarket și Preferate
load();
})();
