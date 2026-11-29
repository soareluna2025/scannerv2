// AlohaScan — tab "PDF" in Simulator (al 4-lea, dupa Compus). Lista din /pdf/lista.json: [{titlu,fisier,data}]. Fara API/DB.
(function(){
var inited=false;
function g(i){return document.getElementById(i);}
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function fdate(d){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(d||"");return m?m[3]+"."+m[2]+"."+m[1]:esc(d);}
var IDS=["perp","poly","cp"];
function show(on){
var v=g("ps-view-pdf"),b=g("ps-mode-pdf");if(!v||!b)return;
v.style.display=on?"":"none";b.className=on?"on":"";
if(on){IDS.forEach(function(k){var e=g("ps-view-"+k),m=g("ps-mode-"+k);if(e)e.style.display="none";if(m)m.className="";});}}
function load(){
var box=g("pdf-list");if(!box)return;
fetch("/pdf/lista.json",{cache:"no-cache"}).then(function(r){if(!r.ok)throw 0;return r.json();}).then(function(a){
if(!Array.isArray(a)||!a.length){box.innerHTML='<div class="ps-note">Nu există documente.</div>';return;}
a.sort(function(x,y){return String(y.data||"").localeCompare(String(x.data||""));});
box.innerHTML=a.map(function(d){var u="/pdf/"+encodeURIComponent(d.fisier||"");
return '<div class="ps-card"><div class="ps-title" style="font-size:15px">'+esc(d.titlu)+'</div><div class="ps-sub">'+fdate(d.data)+' · PDF</div><div class="ps-btns" style="flex-direction:row"><a class="ps-btn pri" style="flex:1;text-align:center;text-decoration:none" href="'+u+'" target="_blank" rel="noopener">Deschide</a><a class="ps-btn" style="flex:1;text-align:center;text-decoration:none" href="'+u+'" download>Descarcă</a></div></div>';}).join("");
}).catch(function(){box.innerHTML='<div class="ps-note">Nu există documente.</div>';});}
function pdfInit(m){
if(inited)return;var seg=g("ps-mode-poly"),poly=g("ps-view-poly");if(!seg||!seg.parentNode||!poly)return;inited=true;
var b=document.createElement("button");b.type="button";b.id="ps-mode-pdf";b.textContent="PDF";seg.parentNode.appendChild(b);seg.parentNode.classList.remove("cp-3");seg.parentNode.classList.add("pdf-4");
var v=document.createElement("div");v.id="ps-view-pdf";v.style.display="none";v.innerHTML='<div id="pdf-list"></div>';
var last=g("ps-view-cp")||poly;last.parentNode.insertBefore(v,last.nextSibling);
b.addEventListener("click",function(){show(true);load();try{localStorage.setItem("ps_mode","pdf");}catch(e){}});
IDS.forEach(function(k){var e=g("ps-mode-"+k);if(e)e.addEventListener("click",function(){var x=g("ps-view-pdf"),y=g("ps-mode-pdf");if(x)x.style.display="none";if(y)y.className="";});});
if(m==="pdf"){show(true);load();}}
var orig=window.psInit;
window.psInit=function(){var m="";try{m=localStorage.getItem("ps_mode")||"";}catch(e){}if(typeof orig==="function")orig.apply(this,arguments);try{pdfInit(m);}catch(e){if(window.console)console.error("pdf-tab",e);}};
})();
