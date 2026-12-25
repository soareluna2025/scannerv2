// AlohaScan — selecție manuală în Ponturi + TRIMITE MECIURILE SELECTATE (api/transmit.js).
(function(){
var SEL={},SENT={},LIST=[],CONF=true,AUTO=false,busy=false;
var TAB='all',OPEN={};   // tab-ul din Ponturi (all | bot | new) și zilele deschise din „La bot" (implicit: doar azi)
var ST={scheduled:'programat',live:'LIVE',half_time:'pauză',finished:'terminat',interrupted:'întrerupt',postponed:'amânat',cancelled:'anulat'};
var SY={sent:'Transmis ✓',pending:'În așteptare',error:'Eroare, reîncerc',removing:'Se retrage'};
function ls(k,v){try{if(v===undefined)return localStorage.getItem(k)||'';localStorage.setItem(k,v);}catch(e){return '';}}
function say(t){try{alert(t);}catch(e){}}
function redraw(){
  var ov=document.getElementById('dp-overlay');
  if(ov&&ov.classList.contains('open')){var b=document.getElementById('dp-page-body'),y=b.scrollTop;dpRenderPage();b.scrollTop=y;}
}
function load(){
  return fetch('/api/transmit',{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){
    if(!d||!d.matches)return;
    CONF=d.configured;AUTO=d.auto===true;LIST=d.matches;SENT={};
    LIST.forEach(function(m){if(m.sync!=='removing'){SENT[m.fixture_id]=m;delete SEL[m.fixture_id];}});
    redraw();
  }).catch(function(){});
}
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
  if(!window.confirm('Retrag meciul din serviciul extern?'))return;
  run(function(){return api('DELETE','/api/transmit?fixture_id='+fid);});
}
function send(){
  var ids=Object.keys(SEL).map(Number);if(!ids.length)return;
  run(function(){return api('POST','/api/transmit',{fixture_ids:ids}).then(function(j){
    if(!j)return;SEL={};
    if(!j.configured)say('Salvat. Serviciul extern nu e configurat încă (lipsesc URL-ul și tokenul), deci nu pleacă nimic.');
  });});
}
function setAuto(on){
  if(on===AUTO)return;
  if(on&&!window.confirm('Pornesc AUTOMAT? Pleacă singure toate meciurile cu λ ≥ 2.9, fără ligile cu risc 0–0.'))return;
  run(function(){return api('POST','/api/transmit',{auto:on});});
}
function btn(fid){
  var s=SENT[fid],on=!!SEL[fid];
  return '<button type="button" class="tx-b'+(on?' on':'')+(s?' sent':'')+'" onclick="event.stopPropagation();txm.toggle('+fid+')">'+
    (s?(SY[s.sync]||s.sync)+'<small>retrage</small>':(on?'✓ Selectat':'Selectează'))+'</button>';
}
// Bara de titlu din Ponturi (25.12.2026): câte meciuri sunt + comutatorul Manual/Automat;
// butonul de trimitere plutește jos DOAR când există selecție. Întoarce avertismentul de configurare pentru pagină.
function head(){
  var P=typeof _dpPolyOnly==='function'?_dpPolyOnly():[];
  var sub=document.getElementById('dp-sub'),md=document.getElementById('dp-mode'),b=document.getElementById('dp-send'),ov=document.getElementById('dp-overlay');
  if(sub)sub.textContent=P.length?P.length+(P.length===1?' meci':' meciuri'):'niciun meci';
  if(md)md.innerHTML='<button type="button" class="'+(AUTO?'':'on')+'" aria-pressed="'+!AUTO+'" onclick="txm.setAuto(false)">Manual</button>'+
    '<button type="button" class="'+(AUTO?'on':'')+'" aria-pressed="'+AUTO+'" onclick="txm.setAuto(true)">Automat</button>';
  var n=Object.keys(SEL).length;
  if(b){b.hidden=!n;b.disabled=busy;b.textContent=busy?'Se trimite…':'Trimite '+n+(n===1?' meci':' meciuri')+' la bot';}
  if(ov)ov.classList.toggle('has-sel',n>0);
  return CONF?'':'<div class="tx-warn">Serviciul extern nu e configurat încă.</div>';
}
// ── Tab-uri: Toate / La bot / Netrimise ──
function vis(){return LIST.filter(function(m){return !m.hidden;});}
function show(p){return TAB!=='new'||!SENT[p.fixture_id];}
function tabs(){
  var P=_dpPolyOnly(),n=P.filter(function(p){return !SENT[p.fixture_id];}).length;
  return '<div class="tx-tabs">'+[['all','Toate',P.length],['bot','La bot',vis().length],['new','Netrimise',n]].map(function(t){
    return '<button type="button" class="'+(TAB===t[0]?'on':'')+'" aria-pressed="'+(TAB===t[0])+'" onclick="txm.setTab(\''+t[0]+'\')">'+t[1]+' <b>'+t[2]+'</b></button>';
  }).join('')+'</div>';
}
function setTab(t){TAB=t;dpRenderPage();document.getElementById('dp-page-body').scrollTop=0;}
// ── Lista „La bot": 0–0 azi/ieri, apoi Live, Azi, zilele următoare, Ieri și mai vechi ──
function dkey(t){var d=new Date(t);return d.getFullYear()+'-'+(d.getMonth()+1)+'-'+d.getDate();}
function rel(n){var d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()+n);return dkey(d);}
function isLive(m){return !m.over&&(m.status==='live'||m.status==='half_time'||m.status==='interrupted');}
function isFin(m){return m.over&&m.status==='finished';}
function isZero(m){return isFin(m)&&m.score.home===0&&m.score.away===0;}
function days(){
  var g={};
  vis().forEach(function(m){if(isLive(m))return;var k=dkey(m.kickoff);(g[k]=g[k]||[]).push(m);});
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
function rowHtml(m){
  var lv=isLive(m),can=m.home_id&&m.away_id,sc=m.score.home+'–'+m.score.away;
  var t=lv?(m.status==='half_time'?'PAUZĂ':m.status==='interrupted'?'STOP':'LIVE'):new Date(m.kickoff).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'});
  var st=lv||isFin(m)?'<span class="tl-sc'+(isZero(m)?' z':'')+'">'+sc+'</span>':m.status==='scheduled'?'':'<span class="tl-p">'+(ST[m.status]||m.status)+'</span>';
  var sy=m.sync==='sent'?'':'<span class="tl-p"'+(m.error?' title="'+_dpEsc(m.error).replace(/"/g,'&quot;')+'"':'')+'>'+(m.sync==='error'?'reîncearcă':m.sync==='removing'?'se retrage':'în așteptare')+'</span>';
  return '<div class="tl-r"'+(can?' onclick="txm.open('+m.fixture_id+')"':'')+'><span class="tl-t'+(lv?' lv':'')+'">'+t+'</span>'
    +'<span class="tl-n">'+_dpEsc(m.home)+' <i>–</i> '+_dpEsc(m.away)+'</span>'+sy+st
    +(m.sync==='removing'?'':'<button type="button" class="tl-x" aria-label="Șterge meciul" onclick="event.stopPropagation();txm.del('+m.fixture_id+')">'+IX+'</button>')+'</div>';
}
function zero(l,k){
  var f=LIST.filter(function(m){return isFin(m)&&dkey(m.kickoff)===k;}),z=f.filter(isZero).length;
  return '<div class="'+(z?'z':'')+'"><small>0–0 '+l+'</small><p><b>'+z+'</b> din '+f.length+(f.length===1?' terminat':' terminate')+'</p></div>';
}
function sentList(){
  var out='<div class="tl-0">'+zero('azi',rel(0))+zero('ieri',rel(-1))+'</div>',L=vis().filter(isLive);
  if(!vis().length)return out+'<div class="empty"><div class="empty-t">Niciun meci la bot</div></div>';
  if(L.length)out+='<div class="tl-h"><b class="lv">Live acum</b><em>'+L.length+'</em></div><div class="tl-g">'+L.map(rowHtml).join('')+'</div>';
  days().forEach(function(d){
    var n=nm(d.k,d.t),o=OPEN[d.k]!=null?OPEN[d.k]:d.k===rel(0),z=d.ms.filter(isZero).length;
    out+='<div class="tl-h dd" onclick="txm.day(\''+d.k+'\')"><b>'+n[0]+'</b><span>'+n[1]+'</span>'+(z?'<span class="tl-z">'+z+'× 0–0</span>':'')+'<em>'+d.ms.length+'</em>'
      +'<button type="button" class="tl-dx" aria-label="Șterge toată ziua" onclick="event.stopPropagation();txm.delDay(\''+d.k+'\')">'+IX+'ziua</button>'
      +'<svg class="'+(o?'o':'')+'" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></div>'
      +(o?'<div class="tl-g">'+d.ms.map(rowHtml).join('')+'</div>':'');
  });
  return out;
}
function day(k){OPEN[k]=!(OPEN[k]!=null?OPEN[k]:k===rel(0));redraw();}
function openMatch(fid){
  var m=LIST.filter(function(x){return x.fixture_id===fid;})[0];if(!m||!m.home_id||!m.away_id)return;
  mdOpen(fid,m.home_id,m.away_id,null);
  var ov=document.getElementById('md-overlay');if(ov)ov.style.zIndex='520';
}
function clear(ids){run(function(){return api('DELETE','/api/transmit?fixture_ids='+ids.join(',')).then(function(j){
  if(j&&j.skipped)say(j.skipped===1?'Un meci a început deja, așa că a rămas la bot.':j.skipped+' meciuri au început deja, așa că au rămas la bot.');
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
    +(up?'\n• '+c(up,'meci neînceput se retrage','meciuri neîncepute se retrag')+' de la bot. Automat nu le mai trimite.':'')
    +(ov?'\n• '+c(ov,'meci terminat dispare','meciuri terminate dispar')+' doar din listă.':'')
    +(lv?'\n• '+c(lv,'meci live rămâne','meciuri live rămân')+' la bot.':'')))return;
  clear(ms.map(function(m){return m.fixture_id;}));
}
// Tras în jos în Ponturi: zilele se strâng (ca în restul aplicației), apoi se reîncarcă ponturile și starea.
function refresh(){days().forEach(function(d){OPEN[d.k]=false;});redraw();loadDailyPicks();load();}
window.txm={setAuto:setAuto,toggle:toggle,remove:remove,send:send,btn:btn,head:head,list:sentList,load:load,tabs:tabs,tab:function(){return TAB;},setTab:setTab,show:show,day:day,open:openMatch,del:del,delDay:delDay,refresh:refresh};
var od=window.dpOpen;
if(typeof od==='function')window.dpOpen=function(){TAB='all';var r=od.apply(this,arguments);load();return r;};
setInterval(function(){var ov=document.getElementById('dp-overlay');if(ov&&ov.classList.contains('open')&&!document.hidden&&!busy)load();},15000);
load();
})();
