// Pagina ISTORIC (25.12.2026): Over 0.5 dupa λ v2 (/api/over05-history) + cat de reale sunt procentele (/api/calibration).
// Doar citire si afisare.
(function(){
  // edges = marginile treptelor de la server; a treia e pragul ales în Ponturi
  function bandName(i){var e=hist.edges;return i===0?'sub '+lamTxt(e[0]):i===e.length?'peste '+lamTxt(e[i-1]):lamTxt(e[i-1])+' – '+lamTxt(e[i]);}
  var MODS=[['goals_total_1.5','Over 1.5'],['goals_total_2.5','Over 2.5'],['gg','GG']];
  var GRPS=[['','Toate ligile'],['_high','Goluri multe'],['_mid','Medii'],['_low','Puține']];
  var hist=null,cal=null,errH=false,errC=false,open={},grp={},seq=0;
  var $=function(id){return document.getElementById(id);};
  var pc=function(x){return x.toFixed(1).replace('.',',');};
  var num=function(n){return String(n).replace(/\B(?=(\d{3})+$)/g,'.');};
  var de=function(n){var r=n%100;return n===0||(n>0&&r===0)||r>19?' de':'';};
  var CHEV='<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9l7 7 7-7"/></svg>';
  var wait=function(err){return '<div class="hs-w">'+(err?'Nu s-au putut încărca datele. Trage în jos pentru a reîncerca.':'Se încarcă…')+'</div>';};
  var sec=function(t,s){return '<div class="hs-t">'+t+'</div>'+(s?'<div class="hs-s">'+s+'</div>':'');};

  function over(){
    if(!hist)return wait(errH);
    var t=hist.top,h='';
    if(t.n){
      var g=t.n-t.zero;
      h+='<div class="hs-hero"><small>Over 0.5 · meciuri cu λ de la '+lamTxt(hist.min)+' în sus</small><strong>'+pc(100*g/t.n)+'%</strong>'
        +'<p>au avut cel puțin un gol: '+num(g)+' din '+num(t.n)+'.<br>'
        +(t.zero?num(t.zero)+(t.zero===1?' s-a':' s-au')+' terminat 0–0, adică 1 din '+Math.round(t.n/t.zero)+'.':'Niciunul nu s-a terminat 0–0.')+'</p></div>';
    }
    var d=hist.since?new Date(hist.since).toLocaleDateString('ro-RO',{day:'numeric',month:'long'}):'';
    var r=hist.bands.map(function(b){return b.n?100*b.zero/b.n:0;}),mx=Math.max.apply(null,r)||1;
    h+=sec('Câte se termină 0–0','După λ'+(d?', meciurile din '+d+' încoace':'')+'. Bara scurtă e mai bună.')
      +'<div class="hs-r hd"><span>λ</span><i></i><b>0–0</b><em>meciuri</em></div>';
    hist.bands.forEach(function(b,i){
      h+='<div class="hs-r'+(i>2?' ok':'')+'"><span>'+bandName(i)+'</span><i><u style="width:'+(r[i]/mx*100).toFixed(1)+'%"></u></i><b>'+(b.n?pc(r[i])+'%':'–')+'</b><em>'+num(b.n)+'</em></div>';
    });
    // De la ce procent ieși pe plus, la prețurile din bot: un pariu pierdut ia tot prețul de cumpărare, unul câștigat aduce diferența.
    var buy=buyLimit(hist.min),sell=window._sellC||99,be=buy>0&&buy<sell?100*buy/sell:null;
    h+=sec('Încă 0–0 la minutul…','De câte ori a mai căzut gol până la final (λ de la '+lamTxt(hist.min)+'). '
      +(be==null?'Fără culori: nu știm acum prețurile din bot.':'La prețurile din bot, cumperi la '+centTxt(buy)+' și vinzi la '+centTxt(sell)+', ieși pe plus de la <b>'+pc(be)+'%</b>.'))
      +(be==null?'':'<div class="hs-k"><span class="g">pe plus</span><span class="a">puțin sub</span><span class="r">pe minus</span></div>')+'<div class="hs-g">';
    hist.minutes.forEach(function(m){
      var p=m.n?100*m.goal/m.n:0,few=m.n<30;
      h+='<div class="'+(few||be==null?'':p>be?'g':p>be-3?'a':'r')+'"><small>'+m.minute+'\'</small><b>'+(m.n?Math.round(p)+'%':'–')+'</b><em>'+(m.n?'din '+num(m.n):'')+'</em></div>';
    });
    return h+'</div>';
  }

  // Verdict: Brier ≥ 0.25 = nu mai bun decât o monedă; altfel abaterea medie (real − afișat) pe procentele de la 60% în sus.
  function verdict(m){
    var s=0,n=0,hi=null;
    m.buckets.forEach(function(b){
      if(b.min>=60){s+=(b.pct-(b.min+Math.min(b.max,100))/2)*b.n;n+=b.n;}
      if(b.n>=100)hi=b;
    });
    var d=n?s/n:0;
    var v=m.brier!=null&&m.brier>=.25?['r','Nu te baza']:d<-5?['a','Exagerează']:d>5?['a','Spune prea puțin']:['g','Bun'];
    return {c:v[0],t:v[1],hi:hi};
  }
  var rng=function(b){return b.min+'–'+Math.min(b.max,100)+'%';};
  function mods(){
    if(!cal)return sec('Cât te poți baza pe procente')+wait(errC);
    var h='';
    MODS.forEach(function(x){
      var k=x[0],g=grp[k]||'',m=cal.modules[k+g];
      if(!m||!m.buckets)return;
      var v=verdict(m),o=!!open[k];
      h+='<div class="hs-m"><button type="button" class="hs-mh" data-m="'+k+'" aria-expanded="'+o+'"><span><b>'+x[1]+'</b><small>'+(v.hi?'zice '+rng(v.hi)+', ies '+v.hi.pct+'%':'date puține')+'</small></span><em class="'+v.c+'">'+v.t+'</em>'+CHEV+'</button>';
      if(o){
        h+='<div class="hs-c">'+GRPS.filter(function(q){return cal.modules[k+q[0]];}).map(function(q){return '<button type="button" data-m="'+k+'" data-g="'+q[0]+'"'+(q[0]===g?' class="on"':'')+'>'+q[1]+'</button>';}).join('')+'</div>'
          +'<div class="hs-b hd"><span>Aplicația zice</span><b>A ieșit</b><em>Meciuri</em></div>';
        m.buckets.forEach(function(b){
          if(b.n<30)return;
          var d=b.pct-(b.min+Math.min(b.max,100))/2;
          h+='<div class="hs-b"><span>'+rng(b)+'</span><b class="'+(Math.abs(d)<=5?'g':Math.abs(d)<=10?'a':'r')+'">'+b.pct+'%</b><em>'+num(b.n)+'</em></div>';
        });
      }
      h+='</div>';
    });
    if(!h)return sec('Cât te poți baza pe procente')+'<div class="hs-w">Încă nu există date de calibrare.</div>';
    var u=cal.generated_at?new Date(cal.generated_at):null,g0=cal.modules['goals_total_1.5'];
    return sec('Cât te poți baza pe procente')+h+'<div class="hs-f">'+(g0?num(g0.n)+de(g0.n)+' predicții':'')
      +(u?' · actualizat '+u.toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit'})+', '+u.toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'}):'')+'</div>';
  }
  function render(){var a=$('hs-over'),b=$('hs-mods');if(a)a.innerHTML=over();if(b)b.innerHTML=mods();}

  function load(){
    var q=++seq;
    var get=function(u){return fetch(u,{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){if(!d||!d.ok)throw 0;return d;});};
    errH=errC=false;
    get('/api/over05-history').then(function(d){if(q===seq){hist=d;render();}},function(){if(q===seq){errH=true;render();}});
    get('/api/calibration').then(function(d){if(q===seq){cal=d;render();}},function(){if(q===seq){errC=true;render();}});
  }
  // Tras in jos = refresh: randurile deschise se strang (regula din toata aplicatia)
  window.addEventListener('bot-prices',function(){if(hist&&$('hs-overlay').classList.contains('open'))render();});
  window.addEventListener('lam-min',function(){if($('hs-overlay').classList.contains('open'))load();});
  window.hsRefresh=function(){open={};grp={};render();load();};
  window.showHistoricModal=function(){$('hs-overlay').classList.add('open');$('hs-body').scrollTop=0;hsRefresh();};
  window.hsClose=function(){$('hs-overlay').classList.remove('open');};
  $('hs-mods').addEventListener('click',function(e){
    var b=e.target.closest('button[data-m]');if(!b)return;
    var k=b.getAttribute('data-m');
    if(b.hasAttribute('data-g'))grp[k]=b.getAttribute('data-g');else open[k]=!open[k];
    render();
  });
})();
