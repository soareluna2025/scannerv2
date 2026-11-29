// AlohaScan — tab "PDF" in Simulator (al 4-lea, dupa Compus). Fara API/DB.
// 1) Plan compus interactiv, deschis IN aplicatie (cu buton Inapoi), bifari salvate in localStorage (cheia pdf_plan_v1).
// 2) Lista PDF-uri din /pdf/lista.json: [{titlu,fisier,data}] — doar descarcare (deschiderea in fila noua blocheaza aplicatia pe iPhone).
(function(){
var inited=false,KEY="pdf_plan_v1";
var R=0.115,START=100,CAP=10000,FX=0.9;
var PLAN=[["Duminică 29 nov",10],["Luni 30 nov",5],["Marți 1 dec",5],["Miercuri 2 dec",5],["Joi 3 dec",5],["Vineri 4 dec",5],["Sâmbătă 5 dec",10],["Duminică 6 dec",5],["Luni 7 dec",3],["Marți 8 dec",3],["Miercuri 9 dec",3],["Joi 10 dec",3],["Vineri 11 dec",5],["Sâmbătă 12 dec",5],["Duminică 13 dec",5]];
var f2=new Intl.NumberFormat("de-DE",{minimumFractionDigits:2,maximumFractionDigits:2}),f0=new Intl.NumberFormat("de-DE",{maximumFractionDigits:0});
function g(i){return document.getElementById(i);}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function fdate(d){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d||"");return m?m[3]+"."+m[2]+"."+m[1]:esc(d);}
function loadChecks(){try{return JSON.parse(localStorage.getItem(KEY)||"{}")||{};}catch(e){return {};}}
function saveChecks(c){try{localStorage.setItem(KEY,JSON.stringify(c));}catch(e){}}
function buildPlan(){
var bank=START,out=[],sal=0;
PLAN.forEach(function(p,di){var rows=[],start=bank;
for(var i=1;i<=p[1];i++){var w=bank*R;rows.push({n:i,m:bank,w:w,t:bank+w});bank+=w;}
var fin=bank,scos=0;if(di>=6){scos=fin-CAP;bank=CAP;}sal+=scos*FX;
out.push({name:p[0],rows:rows,fin:fin,scos:scos,eur:scos*FX,sal:sal,idx:di});});
return out;}
function planHtml(){
var ch=loadChecks(),days=buildPlan(),tot=0,done=0,h='';
days.forEach(function(d){
var dd=0;
h+='<div class="ps-card pdf-day"><div class="ps-title" style="font-size:15px">'+esc(d.name)+' <span class="pdf-cnt" id="pdf-cnt-'+d.idx+'"></span></div><table class="pdf-tb"><thead><tr><th>#</th><th>Miză</th><th>Câștig</th><th>Total</th><th>✓</th></tr></thead><tbody>';
d.rows.forEach(function(r){var id="d"+d.idx+"_"+r.n,on=!!ch[id];tot++;if(on){done++;dd++;}
h+='<tr class="'+(on?"ok":"")+'" id="pdf-r-'+id+'"><td>'+r.n+'</td><td>'+f2.format(r.m)+'</td><td>'+f2.format(r.w)+'</td><td>'+f2.format(r.t)+'</td><td><input type="checkbox" class="pdf-ck" data-id="'+id+'" data-d="'+d.idx+'"'+(on?" checked":"")+' aria-label="Executat"></td></tr>';});
h+='</tbody></table><div class="pdf-sum">Final zi: <b>'+f2.format(d.fin)+' USDC</b></div>';
if(d.scos>0)h+='<div class="pdf-sum">Scos: <b>'+f2.format(d.scos)+' USDC</b> → <b>'+f0.format(d.eur)+' €</b> la saltea · Rămân 10.000,00 USDC · Saltea cumulat: <b>'+f0.format(d.sal)+' €</b></div>';
h+='</div>';});
var last=days[days.length-1];
return '<div class="pdf-top"><button type="button" class="ps-btn" id="pdf-back">← Înapoi</button><div class="pdf-prog" id="pdf-prog"></div></div><div class="ps-card"><div class="ps-title">Plan compus Polymarket</div><div class="ps-sub">29 nov – 13 dec 2026 · +11,5% net / pariu · 1 USDC = 0,9 € · bifează pariurile executate</div><div class="ps-note">Simulare teoretică, maxim teoretic: la sume mari lichiditatea și slippage-ul pot reduce randamentul real. După 13 dec: saltea ≈ '+f0.format(last.sal)+' €, plus 10.000 USDC pe Polymarket.</div></div>'+h+'<div class="ps-btns"><button type="button" class="ps-btn" id="pdf-back2">← Înapoi la listă</button><button type="button" class="ps-btn" id="pdf-reset">Resetează bifările</button></div>';}
function updProg(){
var ch=loadChecks(),days=buildPlan(),tot=0,done=0;
days.forEach(function(d){var dd=0;d.rows.forEach(function(r){tot++;if(ch["d"+d.idx+"_"+r.n]){done++;dd++;}});var e=g("pdf-cnt-"+d.idx);if(e)e.textContent=dd+"/"+d.rows.length;});
var p=g("pdf-prog");if(p)p.textContent=done+" / "+tot+" executate";}
function openPlan(){
var box=g("pdf-plan");g("pdf-list").style.display="none";box.style.display="";box.innerHTML=planHtml();updProg();
box.scrollIntoView&&window.scrollTo(0,0);
g("pdf-back").addEventListener("click",closePlan);g("pdf-back2").addEventListener("click",closePlan);
g("pdf-reset").addEventListener("click",function(){if(confirm("Ștergi toate bifările?")){saveChecks({});openPlan();}});
box.addEventListener("change",function(e){var t=e.target;if(!t.classList||!t.classList.contains("pdf-ck"))return;var c=loadChecks();if(t.checked)c[t.getAttribute("data-id")]=1;else delete c[t.getAttribute("data-id")];saveChecks(c);var r=g("pdf-r-"+t.getAttribute("data-id"));if(r)r.className=t.checked?"ok":"";updProg();});}
function closePlan(){g("pdf-plan").style.display="none";g("pdf-plan").innerHTML="";g("pdf-list").style.display="";window.scrollTo(0,0);}
var IDS=["perp","poly","cp"];
function show(on){
var v=g("ps-view-pdf"),b=g("ps-mode-pdf");if(!v||!b)return;
v.style.display=on?"":"none";b.className=on?"on":"";
if(on){IDS.forEach(function(k){var e=g("ps-view-"+k),m=g("ps-mode-"+k);if(e)e.style.display="none";if(m)m.className="";});}}
function load(){
var box=g("pdf-list");if(!box)return;
var planCard='<div class="ps-card"><div class="ps-title" style="font-size:15px">Plan compus Polymarket 29 nov – 13 dec</div><div class="ps-sub">Interactiv · bifezi fiecare pariu executat</div><div class="ps-btns"><button type="button" class="ps-btn pri" id="pdf-open-plan">Deschide planul</button></div></div>';
function setList(extra){box.innerHTML=planCard+extra;g("pdf-open-plan").addEventListener("click",openPlan);}
fetch("/pdf/lista.json",{cache:"no-cache"}).then(function(r){if(!r.ok)throw 0;return r.json();}).then(function(a){
if(!Array.isArray(a))a=[];
a=a.filter(function(d){return d&&d.fisier;}).sort(function(x,y){return String(y.data||"").localeCompare(String(x.data||""));});
setList(a.map(function(d){var u="/pdf/"+encodeURIComponent(d.fisier);
return '<div class="ps-card"><div class="ps-title" style="font-size:15px">'+esc(d.titlu)+'</div><div class="ps-sub">'+fdate(d.data)+' · PDF</div><div class="ps-btns"><a class="ps-btn" style="text-align:center;text-decoration:none" href="'+u+'" download>Descarcă PDF</a></div></div>';}).join(""));
}).catch(function(){setList("");});}
function pdfInit(m){
if(inited)return;var seg=g("ps-mode-poly"),poly=g("ps-view-poly");if(!seg||!seg.parentNode||!poly)return;inited=true;
var b=document.createElement("button");b.type="button";b.id="ps-mode-pdf";b.textContent="PDF";seg.parentNode.appendChild(b);seg.parentNode.classList.remove("cp-3");seg.parentNode.classList.add("pdf-4");
var v=document.createElement("div");v.id="ps-view-pdf";v.style.display="none";v.innerHTML='<div id="pdf-list"></div><div id="pdf-plan" style="display:none"></div>';
var last=g("ps-view-cp")||poly;last.parentNode.insertBefore(v,last.nextSibling);
b.addEventListener("click",function(){show(true);load();try{localStorage.setItem("ps_mode","pdf");}catch(e){}});
IDS.forEach(function(k){var e=g("ps-mode-"+k);if(e)e.addEventListener("click",function(){var x=g("ps-view-pdf"),y=g("ps-mode-pdf");if(x)x.style.display="none";if(y)y.className="";});});
if(m==="pdf"){show(true);load();}}
var orig=window.psInit;
window.psInit=function(){var m="";try{m=localStorage.getItem("ps_mode")||"";}catch(e){}if(typeof orig==="function")orig.apply(this,arguments);try{pdfInit(m);}catch(e){if(window.console)console.error("pdf-tab",e);}};
})();
