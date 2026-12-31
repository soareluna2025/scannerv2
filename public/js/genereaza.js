// Tab „Generează" (25.12.2026): cele mai bune meciuri pentru piața aleasă, pe zile, și șansa ca toate cele alese să iasă.
// DOAR afișare. Golurile: Poisson din λ v2, la fel ca în ecranul meciului (_mdV2Stats). Live: liveGoalPct și liveGoal15Pct (λ v2 + timpul rămas), ca pe cartonașele LIVE.
(function(){
  var over=function(l,k){var t=Math.exp(-l),c=t;for(var i=1;i<=k;i++){t*=l/i;c+=t;}return 1-c;},one=function(l){return 1-Math.exp(-l);};
  // [cheie, nume, șansa 0-1, linia Polymarket (goluri) sau null]
  var PRE=[['o05','Over 0.5',function(m){return over(m.t,0);},0],['o15','Over 1.5',function(m){return over(m.t,1);},1],['o25','Over 2.5',function(m){return over(m.t,2);},2],
    ['gg','GG',function(m){return one(m.lam[0])*one(m.lam[1]);}],['h','Gazde marchează',function(m){return one(m.lam[0]);}],['a','Oaspeți marchează',function(m){return one(m.lam[1]);}],
    ['y35','Cartonașe 3.5',function(m){return m.y35==null?null:m.y35/100;}],['k85','Cornere 8.5',function(m){return m.k85==null?null:m.k85/100;}]];
  var LIVE=[['ng','Încă un gol',function(x){var p=liveGoalPct(x);return p==null?null:p/100;}],['n15','În 15 min',function(x){var p=liveGoal15Pct(x);return p==null?null:p/100;}]];
  var S={day:'azi',mk:{pre:'o05',live:'ng'},lam:true,pm:false,n:10,panel:false},data=null,err=false,busy=false,at=0,picks={},px={},drawn='';
  try{var s=JSON.parse(localStorage.getItem('gn_state')||'null');if(s){S.lam=s.lam!==false;S.pm=!!s.pm;if(PRE.some(function(p){return p[0]===s.mk;}))S.mk.pre=s.mk;}}catch(e){}
  function save(){try{localStorage.setItem('gn_state',JSON.stringify({lam:S.lam,pm:S.pm,mk:S.mk.pre}));}catch(e){}}
  function $(i){return document.getElementById(i);}
  function on(){return $('tab-gen').classList.contains('active');}
  function dkey(t){var d=new Date(t);return d.getFullYear()*1e4+d.getMonth()*100+d.getDate();}
  function dayOf(m){var k=dkey(m.ko),t=new Date();if(k===dkey(t))return 'azi';t.setDate(t.getDate()+1);return k===dkey(t)?'maine':'';}
  function hm(t){return new Date(t).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit',hour12:false});}
  function pc(p){return Math.round(p*100)+'%';}
  function col(p){return p>=.7?'#22c55e':p>=.5?'#f59e0b':'#ff6b78';}
  function live(){return (ST.ms||[]).filter(function(x){return x.fixture&&x.fixture.status&&['1H','HT','2H','ET','BT','P'].indexOf(x.fixture.status.short)>=0;});}
  function market(){var l=S.day==='live'?LIVE:PRE,k=S.day==='live'?S.mk.live:S.mk.pre;return l.filter(function(x){return x[0]===k;})[0];}
  function coming(d){return (data||[]).filter(function(m){return Date.parse(m.ko)>Date.now()&&dayOf(m)===d;});}
  // Lista ordonată: șansa cea mai mare prima
  function list(){
    var mk=market(),L=S.day==='live';
    var a=(L?live():coming(S.day)).map(function(x){
      return L?{id:x.fixture.id,hid:x.teams.home.id,aid:x.teams.away.id,h:x.teams.home.name,a:x.teams.away.name,hl:x.teams.home.logo,al:x.teams.away.logo,t:_lamV2Total(x.fixture.id),pm:!!(window._pmLinks||{})[x.fixture.id],p:mk[2](x),x:x}
        :{id:x.id,hid:x.hid,aid:x.aid,h:x.h,a:x.a,hl:x.hl,al:x.al,t:x.t,pm:x.pm,p:mk[2](x),m:x};
    });
    var all=a.length;
    a=a.filter(function(m){return m.p!=null&&(!S.lam||m.t>=lamMin())&&(!S.pm||m.pm);}).sort(function(x,y){return y.p-x.p;});
    a.all=all;return a;
  }
  function seg(l,cur,at){return l.map(function(x){return '<button type="button" '+at+'="'+x[0]+'" aria-pressed="'+(x[0]===cur)+'"'+(x[0]===cur?' class="on"':'')+'>'+x[1]+'</button>';}).join('');}
  var OK='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',PL='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
  function rowHtml(m,i,mk){
    var L=!!m.x,sel=picks[m.id],b=L?matchTimeBadge(m.x.fixture.status.short,m.x.fixture.status.elapsed,m.x.fixture.status.extra):null;
    var sub=L?'<time style="color:'+b.c+'">'+b.t+'</time> · <b>'+(m.x.goals.home||0)+' – '+(m.x.goals.away||0)+'</b>':'<time>'+hm(m.m.ko)+'</time>';
    if(m.t!=null)sub+=' · λ '+m.t.toFixed(2);
    return '<div class="gn-r'+(sel?' s':'')+(L?' l':'')+'" onclick="mdOpen('+m.id+','+m.hid+','+m.aid+',this)"><i>'+(i+1)+'</i><div class="gn-t">'+teamLine({logo:m.hl,name:m.h,id:m.hid},m.h)+teamLine({logo:m.al,name:m.a,id:m.aid},m.a)+'<small>'+sub+'</small>'+(m.m&&m.m.lg?'<small class="gn-lg">'+htmlEsc(m.m.lg+(m.m.co?' · '+m.m.co:''))+'</small>':'')+'</div>'
      +'<div class="gn-p"><b style="color:'+col(m.p)+'">'+pc(m.p)+'</b>'+(!L&&m.pm&&mk[3]!=null?'<small data-gp="'+m.id+':'+mk[3]+'">'+price(m.id+':'+mk[3])+'</small>':'')+'</div>'
      +(L?'':'<button type="button" class="gn-c" data-pick="'+m.id+'" aria-pressed="'+!!sel+'" aria-label="'+(sel?'Scoate din':'Adaugă la')+' compus: '+htmlEsc((m.h||'')+' – '+(m.a||''))+'">'+(sel?OK:PL)+'</button>')+'</div>';
  }
  function price(k){return centTxt(px[k]);}
  function empty(t,s,b){return '<div class="empty"><div class="empty-t">'+t+'</div><div class="empty-s">'+s+'</div>'+(b||'')+'</div>';}
  function draw(){
    if(!on())return;
    var L=S.day==='live',mk=market(),l=list(),n=function(d){return data?coming(d).length:'';},h;
    h='<div class="gn-g">'+seg([['live','Live <em>'+live().length+'</em>'],['azi','Azi <em>'+n('azi')+'</em>'],['maine','Mâine <em>'+n('maine')+'</em>']],S.day,'data-day')+'</div>'
      +'<div class="gn-g m" id="gn-mk">'+seg(L?LIVE:PRE,mk[0],'data-mk')+'</div>'
      +'<div class="gn-f"><b>'+(l.length?(l.length>S.n?'Top '+S.n:l.length===1?'1 meci':l.length+' meciuri'):'')+(l.length&&l.length>S.n?'<small>din '+l.length+'</small>':'')+'</b><button type="button" data-fl="lam" class="g'+(S.lam?' on':'')+'" aria-pressed="'+S.lam+'">λ de la '+lamTxt()+'</button><button type="button" data-fl="pm" class="p'+(S.pm?' on':'')+'" aria-pressed="'+S.pm+'">Polymarket</button></div>';
    if(L&&!ST.connected&&!live().length)h+=empty('Nu ești conectat la Live','Conectează-te ca să vezi meciurile în desfășurare.','<button type="button" class="btn-connect" style="margin-top:16px" onclick="connect()">CONECTARE</button>');
    else if(!L&&!data)h+=err?empty('Meciurile nu s-au încărcat','Verifică conexiunea și încearcă din nou.','<button type="button" class="gn-more" data-again>Încearcă din nou</button>'):'<div class="spinner"><div class="spin"></div></div>';
    else if(!l.length)h+=l.all?empty('Niciun meci cu filtrele alese',l.all+(l.all===1?' meci e ascuns.':' meciuri sunt ascunse.')+' Oprește un filtru ca să le vezi.'):empty(L?'Niciun meci live acum':'Niciun meci '+(S.day==='azi'?'azi':'mâine'),L?'Aici apar când începe primul.':'Încă nu avem meciuri cu λ pentru ziua asta.');
    else{
      h+=l.slice(0,S.n).map(function(m,i){return rowHtml(m,i,mk);}).join('');
      if(l.length>S.n)h+='<button type="button" class="gn-more" data-more>Arată încă '+Math.min(10,l.length-S.n)+'</button>';
      if(L)h+='<p class="gn-n">'+(mk[0]==='ng'?'Aceleași procente ca pe cartonașele Live. Apar după minutul 10.':'Estimare brută: sub 30% nu spune nimic.')+'</p>';
      else if(mk[3]==null&&(mk[0]==='y35'||mk[0]==='k85'))h+='<p class="gn-n">Din media arbitrului sau a ligii, nu din λ.</p>';
    }
    if(h!==drawn){
      var o=$('gn-mk'),x=o?o.scrollLeft:0;
      $('gn-body').innerHTML=drawn=h;$('gn-mk').scrollLeft=x;
      var a=$('gn-mk').querySelector('.on');if(a&&!o)a.scrollIntoView({inline:'nearest',block:'nearest'});
    }
    bar();prices();
  }
  // ── Compusul: meciurile alese, unul după altul ──
  function chosen(){
    Object.keys(picks).forEach(function(k){if(Date.parse(picks[k].ko)<=Date.now())delete picks[k];});
    return Object.keys(picks).map(function(k){return picks[k];}).sort(function(a,b){return Date.parse(a.ko)-Date.parse(b.ko);});
  }
  function bar(){
    var c=chosen(),e=$('gn-bar');e.hidden=!c.length;$('tab-gen').classList.toggle('has-bar',!!c.length);
    if(!c.length){S.panel=false;return;}
    var p=c.reduce(function(s,x){return s*x.p;},1),h='';
    if(S.panel){
      // Reinvestit pe rând: un meci durează cam 2 ore, deci cele mai apropiate nu încap unul după altul
      var clash=c.filter(function(x,i){return i&&Date.parse(x.ko)-Date.parse(c[i-1].ko)<2*36e5;}).length;
      h='<div class="gn-l">'+c.map(function(x){return '<div><time>'+(dayOf(x)==='maine'?'mâine ':'')+hm(x.ko)+'</time><span>'+htmlEsc(x.h+' – '+x.a)+'<small>'+x.mk+' · '+pc(x.p)+'</small></span><button type="button" data-pick="'+x.id+'" aria-label="Scoate meciul">×</button></div>';}).join('')+'</div>';
      var r=window.psChain&&psChain(c.length);
      if(r)h+='<p>Cu '+r.cap+' USDC, cumpărând la '+r.buy+'¢ și vânzând la '+r.sell+'¢ de fiecare dată, ajungi la <b>'+r.fin+' USDC</b>. Valorile sunt cele din Simulator → Compus.</p>';
      if(c.length>1)h+='<p>Dacă reinvestești tot, un singur meci pierdut ia toată suma.'+(clash?' <em>'+(clash===1?'Două meciuri se suprapun':'Unele meciuri se suprapun')+', deci nu poți pune banii pe rând.</em>':'')+'</p>';
      h+='<div class="gn-b2"><button type="button" data-clear>Golește</button><button type="button" data-sim>Deschide Simulatorul</button></div>';
    }
    h+='<div class="gn-b"><div><b>'+c.length+(c.length===1?' meci':' meciuri')+' · '+pc(p)+'</b><small>'+(c.length===1?'șansa să iasă':'șansa să iasă toate')+'</small></div><button type="button" data-panel aria-expanded="'+S.panel+'">'+(S.panel?'Închide':'Vezi compusul')+'</button></div>';
    if(e.innerHTML!==h)e.innerHTML=h;
  }
  // ── Date ──
  var pxAt=0,pxKey='';
  function prices(){
    var ids=[].map.call(document.querySelectorAll('#gn-body [data-gp]'),function(e){return e.getAttribute('data-gp');}),k=ids.join(',');
    if(!k||(k===pxKey&&Date.now()-pxAt<10000))return;
    pxKey=k;pxAt=Date.now();
    fetch('/api/polymarket-prices?ids='+ids.slice(0,40).join(',')).then(function(r){return r.json();}).then(function(d){
      if(!d||!d.ok||!d.prices)return;
      Object.keys(d.prices).forEach(function(i){var p=d.prices[i];px[i+':'+(p.g||0)]=p.lc;});
      document.querySelectorAll('#gn-body [data-gp]').forEach(function(e){e.textContent=price(e.getAttribute('data-gp'));});
      drawn='';   // textul s-a schimbat pe loc → următoarea desenare compară cu ce e pe ecran
    }).catch(function(){});
  }
  function load(force){
    if(busy||(!force&&data&&Date.now()-at<120000))return;
    busy=true;err=false;var first=!data;
    fetch('/api/top-matches').then(function(r){return r.json();}).then(function(d){
      if(!d||!d.ok)throw 0;
      d.matches.forEach(function(m){m.t=m.lam[0]+m.lam[1];});data=d.matches;at=Date.now();
      if(first&&S.day==='azi'&&!coming('azi').length)S.day='maine';
    }).catch(function(){if(!data)err=true;}).then(function(){busy=false;draw();});
  }
  // Apelat din setTab la orice schimbare de pagină
  window.gnTab=function(t){if(t!=='gen'){$('gn-bar').hidden=true;return;}load();draw();};
  // Tras în jos: compusul deschis și lista lungită se strâng, apoi se reîncarcă. Meciurile alese rămân.
  window.gnRefresh=function(){S.panel=false;S.n=10;pxAt=0;load(true);draw();};
  setInterval(function(){if(!on()||document.hidden)return;if(S.day!=='live')load();draw();},5000);
  window.addEventListener('lam-min',draw);
  function click(e){
    var b=e.target.closest('button');if(!b)return;
    var g=function(a){return b.getAttribute(a);};
    if(g('data-day')){S.day=g('data-day');S.n=10;$('page').scrollTop=0;}
    else if(g('data-mk')){S.mk[S.day==='live'?'live':'pre']=g('data-mk');S.n=10;}
    else if(g('data-fl')){S[g('data-fl')]=!S[g('data-fl')];S.n=10;}
    else if(g('data-pick')){
      e.stopPropagation();var id=g('data-pick');
      if(picks[id])delete picks[id];
      else{var m=(data||[]).filter(function(x){return String(x.id)===id;})[0],mk=market();if(m)picks[id]={id:m.id,h:m.h,a:m.a,ko:m.ko,mk:mk[1],p:mk[2](m)};}
    }
    else if(b.hasAttribute('data-more'))S.n+=10;
    else if(b.hasAttribute('data-panel'))S.panel=!S.panel;
    else if(b.hasAttribute('data-clear')){picks={};S.panel=false;}
    else if(b.hasAttribute('data-sim')){setTab('sim');psMode('cp');return;}
    else if(b.hasAttribute('data-again'))load(true);
    else return;
    save();draw();
  }
  $('tab-gen').addEventListener('click',click,true);$('gn-bar').addEventListener('click',click);
})();
