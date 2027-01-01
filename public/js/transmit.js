// AlohaScan — Ponturi în trei containere: Toate = Alese + Nealese (api/transmit.js). Doar din Alese pleacă meciuri la bot.
// Toate: ponturile care trec de filtre + ce e ales deja. Alese: ce alege Vlad, iar pe Automat și tot ce trece de filtre. Automat: Aloha ține la bot primele șase; Manual: trimite și retrage el.
(function(){
var SENT={},LIST=[],CONF=true,AUTO=false,busy=0;
var MIN=lamMin(),NOCUP=false,NORISK=false,LAST=null,NEXT=0;   // filtrele din Toate + minutul din bot + când se refac primele șase
// „1,5”: toate meciurile, doar de văzut pe ecranul ăsta. Filtrul salvat (cel după care lucrează Automat) rămâne neatins.
var SEE=1.5,WIDE=null;   // WIDE = {nc,nr} cât e apăsat 1,5
var TAB='all',PG=false,DONE=false,OPEN={},TOAST=null;
var STT={scheduled:'programat',live:'LIVE',half_time:'pauză',finished:'terminat',interrupted:'întrerupt',postponed:'amânat',cancelled:'anulat'};
var WHY={pret:'peste BUY','fara statistici':'fără șuturi încă','se aduna date':'se adună date','fara actiune acum':'fără acțiune acum','fara piata':'fără piață Over 0.5','nu e pe Polymarket':'fără Polymarket','cartonase necunoscute':'cartonașe neștiute','pret necunoscut':'preț necunoscut',minut:'peste minutul din bot'};
// De ce nu e la bot, pe scurt. lost = [[punctele lui din ultimele 10 minute, minutul lui], [ale ultimului intrat]].
function why(m){
  var w=/^asteapta minutul (\d+)$/.exec(m.why||''),a=m.lost&&m.lost[0],b=m.lost&&m.lost[1];
  if(m.pulled)return 'retras de tine';
  if(WHY[m.why])return WHY[m.why];
  if(w)return 'așteaptă minutul '+w[1];
  if(m.lost)return a[0]!==b[0]?'locuri ocupate: '+a[0]+' sub '+b[0]:'puncte egale, '+(a[1]!==b[1]?'meci mai vechi':'λ mai mic');
  return m.place?'locul '+m.place:'se verifică';
}
function ls(k,v){try{if(v===undefined)return localStorage.getItem(k)||'';localStorage.setItem(k,v);}catch(e){return '';}}
function say(t){try{alert(t);}catch(e){}}
function isOpen(){var ov=document.getElementById('dp-overlay');return !!ov&&ov.classList.contains('open');}
function redraw(){if(isOpen()){var b=document.getElementById('dp-page-body'),y=b.scrollTop;dpRenderPage();b.scrollTop=y;}}
function index(){SENT={};LIST.forEach(function(m){if(m.sync!=='removing')SENT[m.fixture_id]=m;});}
function load(){
  return fetch('/api/transmit',{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
    if(!d||!d.matches||busy)return;
    CONF=d.configured;AUTO=d.auto===true;MIN=d.min_lambda||2.9;setLamMin(MIN);NOCUP=d.no_cups===true;NORISK=d.no_risk===true;LAST=d.last_minute;NEXT=Date.now()+(d.next_in||0);LIST=d.matches;
    var was=window._buyC+'|'+window._sellC;window._buyC=d.buy_cents==null?null:d.buy_cents;window._sellC=d.sell_cents==null?null:d.sell_cents;
    if(was!==window._buyC+'|'+window._sellC)window.dispatchEvent(new Event('bot-prices'));
    index();redraw();live();prices();
  }).catch(function(){});
}
// Butonul e și în PolyMarket și Preferate; se redesenează acolo când se schimbă lista.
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
// Ecranul se schimbă imediat; starea adevărată vine de la server după fiecare cerere.
function run(p){
  busy++;redraw();live();
  return p().catch(function(){say('Fără conexiune la server');return null;}).then(function(j){busy--;return load().then(function(){return j;});});
}
function toast(t,f){
  var b=document.getElementById('dp-toast');if(!b)return;clearTimeout(TOAST);
  b.innerHTML='<span>'+htmlEsc(t)+'</span>'+(f?'<button type="button">Anulează</button>':'');b.hidden=false;
  if(f)b.lastChild.onclick=function(){b.hidden=true;f();};
  TOAST=setTimeout(function(){b.hidden=true;},5000);
}
function name(m){return m.home+' – '+m.away;}
// Pontul din listă, în forma meciurilor alese.
function item(p){return {fixture_id:p.fixture_id,home:p.home,away:p.away,home_id:p.home_id,away_id:p.away_id,home_logo:p.home_logo,away_logo:p.away_logo,kickoff:p.kickoff,status:'scheduled',score:{home:0,away:0},minute:null,
  lambda:p.lambda_total,prob:p.p_cal,market:p.market,league_id:p.league_id,league_name:p.league_name,country:p.country,over:false,bot:false,sync:'waiting'};}
function choose(fid,quiet,wasAuto){
  var p=_dpPicks.filter(function(x){return x.fixture_id===fid;})[0];if(!p||SENT[fid])return;
  var m=item(p);m.auto=!!wasAuto;LIST=LIST.filter(function(x){return x.fixture_id!==fid;}).concat(m);index();
  if(!quiet)toast(name(m)+' a trecut în Alese',function(){drop(fid,true);});
  run(function(){return api('POST','/api/transmit',{fixture_ids:[fid],was_auto:!!wasAuto}).then(function(j){if(j&&!j.added&&j.missing)say('Meciul nu mai e în ponturi, așa că nu s-a putut alege.');return j;});});
}
function drop(fid,quiet){
  var m=SENT[fid];if(!m)return;
  LIST=LIST.filter(function(x){return x.fixture_id!==fid;});index();
  var back=_dpPicks.some(function(x){return x.fixture_id===fid;});
  if(!quiet)toast(name(m)+(back?' a trecut în Nealese':' a ieșit din Alese'),back?function(){choose(fid,true,m.auto);}:null);
  run(function(){return api('DELETE','/api/transmit?fixture_id='+fid);}).then(function(){if(SENT[fid]&&SENT[fid].held)say('Botul are pariu sau ordin pe acest meci, așa că rămâne până se închide.');});
}
// Trimite / Retrage: cartonașele live din PolyMarket, Preferate și Alese.
function liveBtn(m,reds){
  var f=m.fixture||{},s=f.status&&f.status.short,g=m.goals||{},x=SENT[f.id],ok=['1H','HT','2H'].indexOf(s)>=0&&!(g.home||0)&&!(g.away||0)&&!reds&&(window._pmLinks||{})[f.id];
  if(!ok&&!(x&&x.bot))return '';
  return '<button type="button" class="tx-lv'+(x&&x.bot?' sent':'')+'" onclick="event.stopPropagation();txm.sendLive('+f.id+')">'+(x&&x.bot?'Retrage':'Trimite')+'</button>';
}
function sendLive(fid){
  var x=SENT[fid];
  if(x&&x.bot){
    if(!window.confirm('Retrag '+name(x)+' de la bot?\n\nRămâne în Alese.'+(AUTO?' Aloha îl trimite din nou doar dacă îi cresc punctele din ultimele 10 minute.':'')))return;
    x.bot=false;x.sync='waiting';x.pulled=true;
    run(function(){return api('DELETE','/api/transmit?fixture_id='+fid+'&bot=1');}).then(function(){if(SENT[fid]&&SENT[fid].held)say('Botul are pariu sau ordin pe acest meci, așa că rămâne până se închide.');});
    return;
  }
  var m=ST.ms.filter(function(y){return y.fixture&&y.fixture.id===fid;})[0],t=m&&m.teams||{};
  if(!window.confirm((AUTO?'Trimit în Alese ':'Trimit la bot ')+(m?t.home.name+' – '+t.away.name:x?name(x):'meciul')+'?'+(AUTO?'\n\nAloha îl pune la bot dacă e între cele mai bune șase.':'')))return;
  run(function(){return api('POST','/api/transmit',{live_fixture_id:fid}).then(function(j){if(j&&!j.configured)say('Salvat, dar legătura cu botul nu e configurată.');return j;});}).then(function(j){
    var y=SENT[fid];if(j&&AUTO&&y&&!y.bot)say('E în Alese. Acum nu intră la bot: '+why(y)+'.');
  });
}
// ── Filtrele, în Toate. Pe Automat, serverul potrivește imediat și Alese (moved = câte au intrat și au ieșit) ──
function filter(min,nc,nr){MIN=min;NOCUP=nc;NORISK=nr;run(function(){return api('POST','/api/transmit',{filter:{min:min,no_cups:nc,no_risk:nr}});}).then(function(j){
  if(j&&AUTO)toast(j.moved?'Alese: au intrat '+j.moved.added+', au ieșit '+j.moved.removed:'Listele nu se pot citi acum. Alese rămâne cum e și se verifică din nou în 30 s.');
});}
function pickMin(v){
  if(v===SEE){WIDE={nc:false,nr:false};redraw();_dpRestFetch();return;}
  var was=WIDE;WIDE=null;if(was&&v===MIN)redraw();else filter(v,NOCUP,NORISK);
}
function pickCups(){if(WIDE){WIDE.nc=!WIDE.nc;redraw();}else filter(MIN,!NOCUP,NORISK);}
function pickRisk(){if(WIDE){WIDE.nr=!WIDE.nr;redraw();}else filter(MIN,NOCUP,!NORISK);}
function shown(){return WIDE?{min:SEE,noCups:WIDE.nc,noRisk:WIDE.nr}:{min:MIN,noCups:NOCUP,noRisk:NORISK};}
function wide(){return !!WIDE;}
function pgToggle(){PG=!PG;redraw();}
var CHEV=function(o){return '<svg class="'+(o?'o':'')+'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';};
function pgHtml(){
  var tag=function(t,on){return '<em class="'+(on?'on':'')+'">'+t+'</em>';};
  var sw=function(t,on,fn){return '<button type="button" class="pg-s" role="switch" aria-checked="'+on+'" onclick="txm.'+fn+'()"><span>'+t+'</span><i class="'+(on?'on':'')+'"></i></button>';};
  var f=shown();
  var h='<div class="pg"><button type="button" class="pg-h" aria-label="Filtrele" aria-expanded="'+PG+'" onclick="txm.pgToggle()"><span class="pg-t">'
    +tag('λ ≥ '+lamTxt(f.min),true)+tag(f.noCups?'fără cupe':'cu cupe',f.noCups)+tag(f.noRisk?'fără risc 0–0':'cu risc 0–0',f.noRisk)+'</span>'+CHEV(PG)+'</button>';
  var see=WIDE?'<div class="tl-n pg-n">Doar le vezi. '+(AUTO?'Automat lucrează mai departe cu λ ≥ '+lamTxt(MIN)+(NOCUP?', fără cupe':'')+(NORISK?', fără risc 0–0':'')+'.':'În Alese intră doar ce alegi tu.')+'</div>':'';
  if(!PG)return h+see+'</div>';
  return h+'<div class="pg-b"><div class="pg-l" role="group" aria-label="λ minim"><span>λ minim</span>'+[SEE,2.75,2.9,3,3.1].map(function(v){
    return '<button type="button" class="'+(v===f.min?'on':'')+'" aria-pressed="'+(v===f.min)+'" onclick="txm.pickMin('+v+')">'+lamTxt(v)+'</button>';}).join('')+'</div>'
    +'<div class="pg-w">'+sw('Fără cupe',f.noCups,'pickCups')+sw('Fără risc 0–0',f.noRisk,'pickRisk')+'</div></div>'+see+'</div>';
}
function passes(p){return pontPasses(p,shown(),RISK00_LEAGUES);}   // filtru-ponturi.js, același ca pe server
function setAuto(on){
  if(on===AUTO)return;
  if(!window.confirm(on?'Pornesc AUTOMAT?\n\nToate meciurile din filtru (λ ≥ '+lamTxt(MIN)+(NOCUP?', fără cupe':'')+(NORISK?', fără risc 0–0':'')+') intră singure în Alese și pot fi cumpărate de bot.\n\nAloha trimite la bot cele mai bune șase meciuri live din Alese și le reface la 30 de secunde.':'Trec pe MANUAL? Aloha nu mai adaugă și nu mai trimite nimic singură. Ce e în Alese rămâne. Ce e la bot rămâne acolo până îl retragi, până la gol sau până la minutul din bot.'))return;
  AUTO=on;run(function(){return api('POST','/api/transmit',{auto:on});});
}
function head(){
  var sub=document.getElementById('dp-sub'),md=document.getElementById('dp-mode');
  if(sub)sub.textContent=AUTO?'Aloha trimite primele 6':'trimiți tu la bot';
  if(md)md.innerHTML='<button type="button" class="'+(AUTO?'':'on')+'" aria-pressed="'+!AUTO+'" onclick="txm.setAuto(false)">Manual</button>'+
    '<button type="button" class="'+(AUTO?'on':'')+'" aria-pressed="'+AUTO+'" onclick="txm.setAuto(true)">Automat</button>';
  return CONF?'':'<div class="tx-warn">Legătura cu botul nu e configurată încă.</div>';
}
// ── Cele trei containere ──
// Scorul și minutul vin din aceeași listă live ca în restul aplicației (WebSocket); fără ea, din starea trimisă botului.
var LS={'1H':'live','2H':'live',ET:'live',P:'live',LIVE:'live',HT:'half_time',BT:'half_time',SUSP:'interrupted',INT:'interrupted'};
function liveMap(){var L={};((typeof ST!=='undefined'&&ST.ms)||[]).forEach(function(x){if(x.fixture)L[x.fixture.id]=x;});return L;}
function fresh(m,L){
  var x=L[m.fixture_id],s=x&&!m.over&&LS[x.fixture.status&&x.fixture.status.short];
  if(!s)return m;
  var o={},g=x.goals||{};for(var k in m)o[k]=m[k];
  o.status=s;o.minute=x.fixture.status.elapsed;o.score={home:g.home||0,away:g.away||0};o.act=x._act?x._act.last10:null;
  o.red=o.red||(x.events||[]).some(function(e){return e.type==='Card'&&/Red|Second Yellow/.test(e.detail||'');});return o;
}
function isLive(m){return !m.over&&(m.status==='live'||m.status==='half_time'||m.status==='interrupted');}
// Încheiat pentru bot: gol, roșu, minutul din bot sau meci terminat.
function isDone(m){return m.over||m.score.home+m.score.away>0||!!m.red||(LAST!=null&&isLive(m)&&m.minute>=LAST)||m.status==='cancelled';}
function byTime(a,b){return Date.parse(a.kickoff)-Date.parse(b.kickoff);}
function boxes(){
  var L=liveMap(),now=Date.now(),mine=LIST.filter(function(m){return !m.hidden&&m.sync!=='removing';}).map(function(m){return fresh(m,L);});
  var mark={};mine.forEach(function(m){mark[m.fixture_id]=1;});
  // Bot are pariu pe el: rămâne sus, chiar dacă s-a dat gol.
  var open=mine.filter(function(m){return !isDone(m)||(m.bot&&m.held&&!m.over);}).sort(byTime),done=mine.filter(function(m){return open.indexOf(m)<0;});
  var rest=_dpPolyOnly().filter(function(p){return !mark[p.fixture_id]&&passes(p);}).map(function(p){return fresh(item(p),L);})
    .filter(function(m){return !isDone(m)&&(isLive(m)||Date.parse(m.kickoff)>now-2*3600e3);});
  return {open:open,done:done,rest:rest,all:open.concat(rest).sort(byTime)};
}
function tabs(b){
  return '<div class="tx-tabs">'+[['all','Toate',b.all.length],['bot','Alese',b.open.length],['new','Nealese',b.rest.length]].map(function(t){
    return '<button type="button" class="'+(TAB===t[0]?'on':'')+'" aria-pressed="'+(TAB===t[0])+'" onclick="txm.setTab(\''+t[0]+'\')">'+t[1]+' <b>'+t[2]+'</b></button>';
  }).join('')+'</div>';
}
function setTab(t){TAB=t;dpRenderPage();document.getElementById('dp-page-body').scrollTop=0;}
var IX='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
function pickOf(m){
  var p=_dpPicks.filter(function(x){return x.fixture_id===m.fixture_id;})[0]||{};
  return {fixture_id:m.fixture_id,kickoff:m.kickoff,home:m.home,away:m.away,home_id:m.home_id,away_id:m.away_id,home_logo:m.home_logo||p.home_logo,away_logo:m.away_logo||p.away_logo,
    league_id:m.league_id,league_name:m.league_name,country:m.country,flag:p.flag,market:m.market||p.market||'Over 0.5',p_cal:m.prob,lambda_total:m.lambda,
    confidence:p.confidence!=null?p.confidence:m.prob!=null?m.prob*100:null};
}
function sentPick(fid){var m=LIST.filter(function(x){return x.fixture_id==fid;})[0];return m?pickOf(m):null;}
function big(t,s,fn,cls){return '<button type="button" class="tx-b'+(cls?' '+cls:'')+'" onclick="event.stopPropagation();txm.'+fn+'">'+t+(s?'<small>'+s+'</small>':'')+'</button>';}
function note(t,s,g){return '<span class="tx-n'+(g?' g':'')+'">'+t+(s?'<small>'+s+'</small>':'')+'</span>';}
// Mijlocul cartonașului. În Toate și Nealese: alegerea. În Alese: doar legătura cu botul (Retrage; pe Manual și Trimite).
function picked(m){return m.auto?'Ales automat':'Ales ✓';}
function middle(m,mine){
  var f=m.fixture_id,s=SENT[f];
  if(!mine)return s?big(picked(s),'scoate','drop('+f+')','on'):big('Alege','','choose('+f+')');
  if(m.held)return note('La bot ✓','are pariu',true);
  if(m.bot)return big('Retrage','','sendLive('+f+')','sent');
  if(!isLive(m))return note(picked(m),AUTO?'așteaptă startul':'îl trimiți tu când e live');
  if(!AUTO)return big('Trimite','','sendLive('+f+')');
  return note('Așteaptă',why(m).replace(/^așteaptă /,''));
}
function cardHtml(m,mine){
  var lv=isLive(m),end=isDone(m)&&!m.held,z=m.over&&m.status==='finished'&&!m.score.home&&!m.score.away,o={},st=STT[m.status]||m.status;
  o.open=m.home_id&&m.away_id?'txm.open('+m.fixture_id+')':'';
  o.cls=m.bot&&!end?' bk-top':z?' bk-z':'';
  if(lv||(m.over&&m.status==='finished'))o.big='<b class="bk-sc'+(z?' z':'')+'">'+m.score.home+'–'+m.score.away+'</b>';
  if(lv)o.time='<div class="bk-t lv">'+(m.status==='half_time'?'PAUZĂ':m.status==='interrupted'?'STOP':'LIVE'+(m.minute?' '+m.minute+"'":''))+'</div>';
  else if(m.over||m.status!=='scheduled')o.time='<div class="bk-t">'+new Date(m.kickoff).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'})+'</div><small class="bk-n">'+st+'</small>';
  if(lv&&mine&&!end&&m.act!=null)o.tag='<span class="bk-m'+(m.bot?' g':'')+'">'+(m.place?m.place+' · ':'')+m.act+' pct · ultimele 10 min</span>';
  if(mine)o.corner='<button type="button" class="bk-x" aria-label="'+(m.over?'Șterge din listă':'Scoate din Alese')+'" onclick="event.stopPropagation();txm.'+(m.over?'hide':'drop')+'('+m.fixture_id+')">'+IX+'</button>';
  if(end){
    o.btn='<span></span>';if(m.over)o.pm='';
    o.px='<span class="bk-r'+(z?' z':m.over&&m.status!=='finished'?' n':'')+'">'+(m.score.home+m.score.away>0?'cu gol ✓':z?'0–0':m.red?'cartonaș roșu':m.over?st:'a trecut de '+LAST+"'")+'</span>';
  }else o.btn=middle(m,mine);
  return dpCardHtml(pickOf(m),o);
}
function cards(ms,mine){return ms.map(function(m){return cardHtml(m,mine);}).join('');}
function empty(t,s){return '<div class="empty"><div class="empty-t">'+t+'</div>'+(s?'<div class="empty-s">'+s+'</div>':'')+'</div>';}
// ── Alese: La bot acum, live, ce urmează pe zile, apoi Încheiate (strâns) ──
function dkey(t){var d=new Date(t);return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();}
function rel(n){var d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()+n);return dkey(d);}
function nm(k,t){
  var l=k===rel(0)?'azi':k===rel(1)?'mâine':k===rel(-1)?'ieri':'';
  return l||new Date(t).toLocaleDateString('ro-RO',{weekday:'long',day:'2-digit',month:'2-digit'});
}
function group(ms){
  var g=[],at={};ms.forEach(function(m){var k=dkey(m.kickoff);if(!at[k])g.push(at[k]={k:k,t:m.kickoff,ms:[]});at[k].ms.push(m);});return g;
}
function h(t,n,c,x){return '<div class="tl-h"><b class="'+(c||'')+'">'+t+'</b><em>'+(x||'')+n+'</em></div>';}
function left(){return 'se refac în '+Math.max(0,Math.ceil((NEXT-Date.now())/1000))+' s';}
function sentList(b){
  var pos=function(m){return m.place||99;},rank=function(x,y){return pos(x)-pos(y);};
  var bet=b.open.filter(function(m){return m.bot&&m.held;}),at=b.open.filter(function(m){return m.bot&&!m.held;}).sort(rank),lv=b.open.filter(function(m){return !m.bot&&isLive(m);}).sort(rank),next=b.open.filter(function(m){return !m.bot&&!isLive(m);});
  var out='';
  if(!b.open.length)out+=empty('Alese e gol',AUTO?'Pe Automat intră singure ponturile care trec de filtre.':'Alege meciuri din Nealese. La bot ajung doar cele de aici.');
  else{
    if(bet.length)out+=h(bet.length>1?'Pariurile boților':'Pariul botului',bet.length,'bt')+cards(bet,true);
    out+=h('La bot acum',at.length,'gr',AUTO?'<i id="tx-left">'+left()+'</i>':'');
    if(at.some(function(m){return m.alone;}))out+='<div class="tl-n">Un singur meci trece regulile: botul așteaptă cel mult 60 de secunde altul, apoi îl ia doar cu minimum 3 puncte în ultimele 10 minute.</div>';
    if(at.length)out+=cards(at,true);
    else out+='<div class="tl-n">'+(lv.length?(AUTO?'Niciun meci live din Alese nu are voie la bot acum.':'Apasă „Trimite” pe un meci live.'):next.length?'Urmează '+htmlEsc(name(next[0]))+', '+nm(dkey(next[0].kickoff),next[0].kickoff)+' la '+new Date(next[0].kickoff).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'})+'.':'')+'</div>';
    if(lv.length)out+=h(AUTO?'Live, așteaptă':'Live, le poți trimite',lv.length,'pk')+cards(lv,true);
    group(next).forEach(function(d){out+=h('Urmează '+nm(d.k,d.t),d.ms.length)+cards(d.ms,true);});
  }
  return out+doneHtml(b.done);
}
function zero(l,k){
  var f=LIST.filter(function(m){return m.over&&m.status==='finished'&&dkey(m.kickoff)===k;}),z=f.filter(function(m){return !m.score.home&&!m.score.away;}).length;
  return '<div class="'+(z?'z':'')+'"><span>'+l+'</span><b>'+z+'</b><small>din '+f.length+'</small></div>';
}
function doneHtml(ms){
  if(!ms.length)return '';
  var out='<button type="button" class="tl-d" aria-expanded="'+DONE+'" onclick="txm.done()"><span><b>Încheiate</b><small>gol, cartonaș roșu sau minutul din bot</small></span><em>'+ms.length+'</em>'+CHEV(DONE)+'</button>';
  if(!DONE)return out;
  out+='<div class="tl-0" aria-label="Meciuri terminate 0–0"><strong>0–0</strong>'+zero('azi',rel(0))+zero('ieri',rel(-1))+'</div>';
  group(ms.slice().sort(function(a,b){return byTime(b,a);})).forEach(function(d){
    var o=OPEN[d.k]!=null?OPEN[d.k]:d.k===rel(0),n=nm(d.k,d.t);
    out+='<div class="tl-h dd" onclick="txm.day(\''+d.k+'\')"><b>'+n.charAt(0).toUpperCase()+n.slice(1)+'</b><em>'+d.ms.length+'</em>'
      +'<button type="button" class="tl-dx" aria-label="Șterge toată ziua" onclick="event.stopPropagation();txm.delDay(\''+d.k+'\')">'+IX+'ziua</button>'+CHEV(o)+'</div>'+(o?cards(d.ms,true):'');
  });
  return out;
}
function done(){DONE=!DONE;redraw();}
function day(k){OPEN[k]=!(OPEN[k]!=null?OPEN[k]:k===rel(0));redraw();}
function page(){
  var b=boxes(),out=head()+tabs(b);
  if(TAB==='bot')return out+sentList(b);
  var ms=TAB==='all'?b.all:b.rest;
  return out+(TAB==='all'?pgHtml():'')+(cards(ms,false)||empty(TAB==='all'?'Niciun pont nu trece de filtre':'Nu a rămas nimic de ales',TAB==='all'?'Lasă un λ mai mic sau oprește un filtru.':''));
}
// Prețul live și pentru meciurile alese care nu mai sunt în ponturi (începute, trimise din PolyMarket).
var PX='';
function ids(){return LIST.filter(function(m){return !m.over&&!m.hidden&&(window._pmLinks||{})[m.fixture_id];}).map(function(m){return m.fixture_id;});}
function prices(){var k=ids().join(',');if(k!==PX&&isOpen()){PX=k;if(k)_dpRestFetch();}}
// Un gol, minutul sau începutul unui meci se văd imediat, fără să aștepte reîncărcarea de la 15 s.
var SIG='';
setInterval(function(){
  if(busy||document.hidden||!isOpen())return;
  var e=document.getElementById('tx-left');if(e)e.textContent=left();
  if(AUTO&&NEXT&&Date.now()>NEXT+3000){NEXT=0;load();}
  var b=boxes(),k=b.all.concat(b.done).map(function(m){return isLive(m)?[m.fixture_id,m.status,m.minute,m.score.home,m.score.away,m.act].join(':'):'';}).join('|')+b.all.length;
  if(k!==SIG){SIG=k;redraw();}
},1000);
function openMatch(fid){
  var m=LIST.concat(_dpPicks).filter(function(x){return x.fixture_id===fid;})[0];if(!m||!m.home_id||!m.away_id)return;
  mdOpen(fid,m.home_id,m.away_id,null);
  var ov=document.getElementById('md-overlay');if(ov)ov.style.zIndex='520';
}
// Terminate: dispar doar din listă, botul nu e anunțat.
function clear(ids){LIST=LIST.filter(function(m){return ids.indexOf(m.fixture_id)<0;});index();run(function(){return api('DELETE','/api/transmit?fixture_ids='+ids.join(','));});}
function hide(fid){clear([fid]);}
function delDay(k){
  var ms=boxes().done.filter(function(m){return m.over&&dkey(m.kickoff)===k;});
  if(!ms.length){say('Aici sunt doar meciuri încă în joc. Le poți șterge după ce se termină.');return;}
  if(window.confirm('Șterg din listă meciurile terminate din '+nm(k,ms[0].kickoff)+' ('+ms.length+')?'))clear(ms.map(function(m){return m.fixture_id;}));
}
function refresh(){OPEN={};DONE=false;redraw();loadDailyPicks();load();}
function atBot(fid){return !!(SENT[fid]&&SENT[fid].bot);}
window.txm={page:page,wide:wide,liveBtn:liveBtn,sendLive:sendLive,choose:choose,drop:drop,hide:hide,setAuto:setAuto,pickMin:pickMin,pickCups:pickCups,pickRisk:pickRisk,pgToggle:pgToggle,ids:ids,sentPick:sentPick,atBot:atBot,load:load,setTab:setTab,done:done,day:day,open:openMatch,delDay:delDay,refresh:refresh};
var od=window.dpOpen;
if(typeof od==='function')window.dpOpen=function(){TAB='all';WIDE=null;var r=od.apply(this,arguments);load();return r;};
setInterval(function(){if(isOpen()&&!document.hidden&&!busy)load();},15000);
setInterval(function(){if(!document.hidden&&!busy&&!isOpen())load();},60000);   // butoanele din PolyMarket și Preferate, verdele din Live
load();
})();
