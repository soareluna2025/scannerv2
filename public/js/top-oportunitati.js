// Top oportunități (Pre-meci, 26.12.2026): cele mai mari șanse din ziua aleasă în calendar, pe piețe. DOAR afișare.
// Procentele: Poisson din λ v2, aceleași ca pe cartonașe, în ecranul meciului și în Generează. Fără bonus de ligă: măsurat pe
// 136.329 de meciuri (2024-2026), liga nu aduce nimic peste λ. Înainte: formula veche + calibrare pe trepte, deci multe procente
// egale (81%, 65%, 58%), iar la egalitate rămânea primul meci din listă, nu cel mai bun.
(function(){
  var over=function(l,k){var t=Math.exp(-l),c=t;for(var i=1;i<=k;i++){t*=l/i;c+=t;}return 1-c;},one=function(l){return 1-Math.exp(-l);};
  // [cheie, nume, șansa din λ gazdă + λ oaspete, linia Polymarket sau null]
  var MK=[['o05','Over 0.5',function(h,a){return over(h+a,0);},0],['o15','Over 1.5',function(h,a){return over(h+a,1);},1],['o25','Over 2.5',function(h,a){return over(h+a,2);},2],
    ['gg','GG',function(h,a){return one(h)*one(a);},null],['h','Gazde marchează',function(h){return one(h);},null],['a','Oaspeți marchează',function(h,a){return one(a);},null]];
  var STAR='<svg width="21" height="21" viewBox="0 0 24 24" fill="FILL" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.3 6.4L12 17.1l-5.8 3.2 1.3-6.4L2.8 9.5l6.4-.8z"/></svg>';
  var S={mk:'o05',pm:false,n:10},px={},pxKey='',pxAt=0,asked='',loading=false,seq=0;
  try{var s=JSON.parse(localStorage.getItem('to_state')||'null');if(s){S.pm=!!s.pm;if(MK.some(function(m){return m[0]===s.mk;}))S.mk=s.mk;}}catch(e){}
  function save(){try{localStorage.setItem('to_state',JSON.stringify({mk:S.mk,pm:S.pm}));}catch(e){}}
  function pn(){return document.getElementById('top-opps-panel');}
  function open(){return pn().style.display!=='none';}
  function label(t){var l=document.querySelector('#btn-topopps span');if(l)l.textContent=t;}
  function day(d){var x=new Date(d);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0');}
  // Meciurile neîncepute din ziua aleasă
  function coming(){
    var d=(typeof PM_DATE==='string'&&PM_DATE)||pmTodayStr(),now=Date.now();
    return _pmList().filter(function(m){return m.fixture&&m.fixture.date&&m.teams&&m.teams.home&&m.teams.away&&Date.parse(m.fixture.date)>now&&day(m.fixture.date)===d;});
  }
  function col(p){return p>=.7?'#22c55e':p>=.5?'#f59e0b':'#ff6b78';}
  function price(k){return px[k]==null?'':centTxt(px[k]);}
  function row(x,mk){
    var m=x.m,f=m.fixture.id,h=m.teams.home,a=m.teams.away,fav=isFav(f),k=f+':'+mk[3];
    return '<div class="to-r" onclick="mdOpen('+f+','+h.id+','+a.id+',this)"><span class="tl-t">'+new Date(m.fixture.date).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit',hour12:false})+'</span>'
      +'<div class="to-n">'+htmlEsc(h.name||'?')+' <i>–</i> '+htmlEsc(a.name||'?')+'<small><b>λ '+x.t.toFixed(2).replace('.',',')+'</b> · '+htmlEsc((m.league&&m.league.name||'')+(m.league&&m.league.country?', '+m.league.country:''))+'</small></div>'
      +'<div class="to-p"><b style="color:'+col(x.p)+'">'+Math.round(x.p*100)+'%</b>'+(x.pm&&mk[3]!=null?'<small data-to="'+k+'">'+price(k)+'</small>':'')+'</div>'
      +'<button type="button" class="to-s'+(fav?' on':'')+'" data-star="'+f+'" aria-pressed="'+fav+'" aria-label="'+(fav?'Scoate din':'Adaugă la')+' Preferate">'+STAR.replace('FILL',fav?'currentColor':'none')+'</button></div>';
  }
  function empty(t,s){return '<div class="empty"><div class="empty-t">'+t+'</div><div class="empty-s">'+s+'</div></div>';}
  function draw(){
    if(!open())return;
    var mk=MK.filter(function(m){return m[0]===S.mk;})[0],links=window._pmLinks||{},all=coming(),l=[];
    all.forEach(function(m){var v=_lamBase(m.fixture.id),t=_lamV2Total(m.fixture.id);if(t!=null)l.push({m:m,t:t,p:mk[2](v[0],v[1]),pm:!!links[m.fixture.id]});});
    var n0=l.length;if(S.pm)l=l.filter(function(x){return x.pm;});
    l.sort(function(x,y){return y.p-x.p||y.t-x.t;});
    var o=pn().querySelector('.gn-g'),sx=o?o.scrollLeft:0;
    var h='<div class="gn-g m">'+MK.map(function(m){return '<button type="button" data-mk="'+m[0]+'" aria-pressed="'+(m[0]===S.mk)+'"'+(m[0]===S.mk?' class="on"':'')+'>'+m[1]+'</button>';}).join('')+'</div>'
      +'<div class="gn-f"><b>'+(l.length?(l.length>S.n?'Top '+S.n:l.length===1?'1 meci':l.length+' meciuri')+(l.length>S.n?'<small>din '+l.length+'</small>':''):'')+'</b><button type="button" data-pm class="p'+(S.pm?' on':'')+'" aria-pressed="'+S.pm+'">Polymarket</button></div>';
    if(l.length)h+='<div class="tl-g">'+l.slice(0,S.n).map(function(x){return row(x,mk);}).join('')+'</div>'+(l.length>S.n?'<button type="button" class="gn-more" data-more>Arată încă '+Math.min(10,l.length-S.n)+'</button>':'');
    else if(loading||!all.length&&(document.getElementById('btn-pm')||{}).disabled)h+='<div class="spinner"><div class="spin"></div></div>';
    else if(n0)h+=empty('Niciun meci pe Polymarket',n0===1?'Un meci e ascuns de filtru.':n0+' meciuri sunt ascunse de filtru.');
    else h+=empty(all.length?'Încă nu avem λ pentru meciurile acestea':'Niciun meci neînceput în ziua aceasta',all.length?'Se calculează de câteva ori pe zi.':'Alege altă zi din calendar.');
    pn().innerHTML=h;
    var g=pn().querySelector('.gn-g'),on=g.querySelector('.on');if(o)g.scrollLeft=sx;
    if(on&&(on.offsetLeft-g.offsetLeft<g.scrollLeft||on.offsetLeft-g.offsetLeft+on.offsetWidth>g.scrollLeft+g.clientWidth))g.scrollLeft=on.offsetLeft-g.offsetLeft-12;
    lambdas(all);prices();
  }
  // λ v2 pentru meciurile zilei care nu-l au încă în memorie
  function lambdas(all){
    var ids=all.map(function(m){return m.fixture.id;}).filter(function(f){return !_lamBase(f);}).slice(0,300),k=ids.join(',');
    if(!k||k===asked)return;
    asked=k;loading=true;var q=++seq;
    fetch('/api/pre-lambda?ids='+k).then(function(r){return r.json();}).then(function(d){if(d&&d.v2)Object.keys(d.v2).forEach(function(i){window._preLamV2[i]=d.v2[i];});})
      .catch(function(){asked='';}).then(function(){if(q===seq){loading=false;draw();}});
  }
  // Prețul Polymarket pe linia aleasă, doar pentru rândurile de pe ecran
  function prices(){
    var ids=[].map.call(pn().querySelectorAll('[data-to]'),function(e){return e.getAttribute('data-to');}).slice(0,40),k=ids.join(',');
    if(!k||(k===pxKey&&Date.now()-pxAt<15000))return;
    pxKey=k;pxAt=Date.now();
    fetch('/api/polymarket-prices?ids='+k).then(function(r){return r.json();}).then(function(d){
      if(!d||!d.ok||!d.prices)return;
      Object.keys(d.prices).forEach(function(i){var p=d.prices[i];px[i+':'+(p.g||0)]=p.lc;});
      pn().querySelectorAll('[data-to]').forEach(function(e){e.textContent=price(e.getAttribute('data-to'));});
    }).catch(function(){});
  }
  window.loadTopOpps=function(){
    if(open()){_pmTopClose();return;}
    S.n=10;asked='';pn().style.display='block';label('Închide');draw();
  };
  pn().addEventListener('click',function(e){
    var b=e.target.closest('button');if(!b)return;
    e.stopPropagation();
    if(b.hasAttribute('data-mk')){S.mk=b.getAttribute('data-mk');S.n=10;}
    else if(b.hasAttribute('data-pm')){S.pm=!S.pm;S.n=10;}
    else if(b.hasAttribute('data-more'))S.n+=10;
    else if(b.hasAttribute('data-star')){
      var f=Number(b.getAttribute('data-star')),m=_pmList().filter(function(x){return x.fixture&&x.fixture.id===f;})[0],mk=MK.filter(function(x){return x[0]===S.mk;})[0],v=_lamBase(f);
      if(!m||!v)return;
      var p=Math.round(mk[2](v[0],v[1])*100);
      _toggleFavCommon(f,'pre',m,_pmEnrich[f]||null,null,isFav(f)?null:{market:mk[1],minCota:(100/p).toFixed(2),cal:p});
    }
    else return;
    save();draw();
  },true);
  setInterval(function(){if(!open()||document.hidden||!document.getElementById('tab-pre').classList.contains('active'))return;draw();},15000);
})();
