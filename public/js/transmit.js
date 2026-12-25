// AlohaScan — selecție manuală în Ponturi + TRIMITE MECIURILE SELECTATE (api/transmit.js).
(function(){
var SEL={},SENT={},LIST=[],CONF=true,AUTO=false,busy=false;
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
// Bara de titlu din Ponturi (25.12.2026): câte meciuri sunt / câte sunt la bot + comutatorul Manual/Automat;
// butonul de trimitere plutește jos DOAR când există selecție. Întoarce avertismentul de configurare pentru pagină.
function head(){
  var P=typeof _dpPolyOnly==='function'?_dpPolyOnly():[],k=P.filter(function(p){return SENT[p.fixture_id];}).length;
  var sub=document.getElementById('dp-sub'),md=document.getElementById('dp-mode'),b=document.getElementById('dp-send'),ov=document.getElementById('dp-overlay');
  if(sub)sub.textContent=P.length?P.length+(P.length===1?' meci':' meciuri')+' · '+k+' la bot':'niciun meci';
  if(md)md.innerHTML='<button type="button" class="'+(AUTO?'':'on')+'" aria-pressed="'+!AUTO+'" onclick="txm.setAuto(false)">Manual</button>'+
    '<button type="button" class="'+(AUTO?'on':'')+'" aria-pressed="'+AUTO+'" onclick="txm.setAuto(true)">Automat</button>';
  var n=Object.keys(SEL).length;
  if(b){b.hidden=!n;b.disabled=busy;b.textContent=busy?'Se trimite…':'Trimite '+n+(n===1?' meci':' meciuri')+' la bot';}
  if(ov)ov.classList.toggle('has-sel',n>0);
  return CONF?'':'<div class="tx-warn">Serviciul extern nu e configurat încă.</div>';
}
function sentList(){
  if(!LIST.length)return '';
  return '<div class="tx-list"><div class="tx-title">Meciuri transmise ('+LIST.length+')</div>'+LIST.map(function(m){
    var d=new Date(m.kickoff);
    return '<div class="tx-row"><div><b>'+_dpEsc(m.home)+' vs '+_dpEsc(m.away)+'</b><br><span>'+
      d.toLocaleString('ro-RO',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+' · '+(ST[m.status]||m.status)+
      (m.status==='scheduled'?'':' '+m.score.home+'-'+m.score.away)+' · '+(SY[m.sync]||m.sync)+(m.error?' ('+_dpEsc(m.error)+')':'')+'</span></div>'+
      (m.sync==='removing'?'':'<button type="button" class="tx-b" onclick="txm.remove('+m.fixture_id+')">Retrage</button>')+'</div>';
  }).join('')+'</div>';
}
window.txm={setAuto:setAuto,toggle:toggle,remove:remove,send:send,btn:btn,head:head,list:sentList,load:load};
var od=window.dpOpen;
if(typeof od==='function')window.dpOpen=function(){var r=od.apply(this,arguments);load();return r;};
setInterval(function(){var ov=document.getElementById('dp-overlay');if(ov&&ov.classList.contains('open')&&!document.hidden&&!busy)load();},15000);
load();
})();
