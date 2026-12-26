// AlohaScan — tab „Simulator" (25.12.2026): Polymarket, Compus, Perpetuals. Rezultatul sus, datele dedesubt.
// Calcul 100% în browser; nu atinge scoring-ul / ML. Formulele sunt cele din vechile perp-sim.js și compus-sim.js, neschimbate.
// Valorile rămân în localStorage sub aceleași chei. De pe server vin doar șansa din Istoric (/api/over05-history, la Compus)
// și cursul real USDC/EUR (/api/fx, luat la 6 ore). Cursul nu se scrie de mână:
// apare sus în cartonaș, iar ora lui în „Detalii calcul”.
(function(){
  var DEF={
    po:{inv:'2500',buy:'85',sell:'99.99999',fx:'0.9348',bm:'l',sm:'l'},
    cp:{md:'s',n:'7',cap:'250',tgt:'1000',buy:'90',sell:'99.9',fx:'0.9348',bm:'l',sm:'l',wk:'2',we:'1',re:'1'},
    pr:{capital:'5000',coin:'AVAX',side:'long',lev:'3',entry:'6.5',exit:'11',fee:'0.05',funding:'0',mmr:'0.5'}
  };
  var KEYS={po:'pm_state_v1',cp:'cp_state_v1',pr:'ps_state_v1'};
  var MODE={poly:'po',cp:'cp',perp:'pr'},TABS=[['poly','Polymarket'],['cp','Compus'],['perp','Perpetuals']];
  var S={},mode='poly',open={},inited=false,rate=null,fx=null,fxAt=0;
  // Comisionul Polymarket la sport (docs.polymarket.com/trading/fees, verificat 26.12.2026): îl plătește doar ordinul executat
  // pe loc; ordinul limită care așteaptă în piață nu plătește nimic. Dacă Polymarket schimbă rata, se schimbă doar aici.
  var PM_FEE=0.05;
  function rateOf(m){return m==='d'?PM_FEE:0;}
  function $(id){return document.getElementById(id);}
  function num(s){var v=parseFloat(String(s).replace(/\s/g,'').replace(',','.'));return isFinite(v)?v:0;}
  function fmt(d){return new Intl.NumberFormat('de-DE',{minimumFractionDigits:d,maximumFractionDigits:d});}
  var f0=fmt(0),f1=fmt(1),f2=fmt(2),f4=fmt(4),f6=fmt(6);
  function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
  function neg(t){return t.replace('-','−');}
  function eur(v){return neg(f2.format(v))+'\u00a0€';}
  function usdc(v){return neg(f2.format(v))+'\u00a0USDC';}
  function usd(v){return neg(f2.format(v))+'\u00a0$';}
  function plus(v,t){return (v>0?'+':'')+t;}
  function de(n){var r=n%100;return n>=20&&(r===0||r>19)?' de':'';}

  // ── Formule (mutate neschimbate) ──
  function calcPerp(){
    var cap=num(S.pr.capital),lev=Math.max(num(S.pr.lev),0),entry=num(S.pr.entry),exit=num(S.pr.exit);
    var fee=num(S.pr.fee)/100,funding=num(S.pr.funding),mmr=num(S.pr.mmr)/100;
    var isLong=S.pr.side==='long';
    var notional=cap*lev;
    var qty=entry>0?notional/entry:0;
    var gross=isLong?qty*(exit-entry):qty*(entry-exit);
    var fees=notional*fee+qty*exit*fee;
    var net=gross-fees-funding;
    var liq=0;
    if(lev>0&&entry>0){
      liq=isLong?entry*(1-1/lev+mmr):entry*(1+1/lev-mmr);
      if(liq<0)liq=0;
    }
    var liquidated=lev>0&&entry>0&&(isLong?exit<=liq:exit>=liq);
    if(liquidated)net=-cap;
    return {cap:cap,notional:notional,qty:qty,gross:gross,fees:fees,funding:funding,net:net,
            roi:cap>0?net/cap*100:0,final:cap+net,liq:liq,liquidated:liquidated};
  }
  // fee = acțiuni × rată × p × (1−p); la cumpărare reținut în acțiuni, la vânzare scăzut din încasare.
  function calcPoly(){
    var inv=num(S.po.inv),b=num(S.po.buy)/100,s=num(S.po.sell)/100,fx=num(S.po.fx),rb=rateOf(S.po.bm),rs=rateOf(S.po.sm);
    var shares0=b>0?inv/b:0;
    var feeBuy=shares0*rb*b*(1-b);               // USDC
    var shares1=b>0?shares0-feeBuy/b:0;
    var gross=shares1*s;
    var feeSell=shares1*rs*s*(1-s);              // USDC
    var fin=gross-feeSell;
    var profit=fin-inv;
    return {inv:inv,fx:fx,shares0:shares0,shares1:shares1,feeBuy:feeBuy,feeSell:feeSell,
            fees:feeBuy+feeSell,gross:gross,fin:fin,profit:profit,roi:inv>0?profit/inv*100:0};
  }
function ev(c,b,s,rb,rs){var sh0=c/b,fb=sh0*rb*b*(1-b),sh1=sh0-fb/b,gr=sh1*s,fs=sh1*rs*s*(1-s),fin=gr-fs;return{fin:fin,profit:fin-c,fb:fb,fs:fs,fees:fb+fs};}
function days(n,wk,we){if(n<=0)return 0;if(wk*4+we*3<=0)return -1;var d=new Date().getDay(),cum=0,k=0;while(cum<n&&k<36500){cum+=(d>=1&&d<=4)?wk:we;d=(d+1)%7;k++;}return cum>=n?k:-1;}
function calcCp(){
var c=num(S.cp.cap),t=num(S.cp.tgt),b=num(S.cp.buy)/100,s=num(S.cp.sell)/100,fx=num(S.cp.fx),wk=Math.max(0,Math.floor(num(S.cp.wk))),we=Math.max(0,Math.floor(num(S.cp.we))),re=S.cp.re==="1";
var r={ok:false,msg:"",n:null,fin:null,days:null},sum=S.cp.md!=='n';   // sum: numărul de pariuri e ales, se află suma
if(!(c>0)){r.msg="Capitalul inițial trebuie să fie mai mare ca 0.";return r;}
if(!(b>0&&b<1)||!(s>0&&s<=1)){r.msg="Prețurile se introduc în cenți: cumpărare între 0 și 100, vânzare între 0 și 100.";return r;}
var e=ev(c,b,s,rateOf(S.cp.bm),rateOf(S.cp.sm)),n=null;r.ok=true;r.e=e;r.c=c;r.fx=fx;r.roi=e.profit/c*100;
if(sum){n=Math.floor(num(S.cp.n));if(!(n>=1&&n<=1000)){r.msg="Scrie câte pariuri faci, între 1 și 1.000.";n=null;}else if(e.profit<=0){r.msg="La aceste prețuri pariul nu aduce profit.";n=null;}}
else if(t<=c){n=0;}else if(e.profit<=0){r.msg="La aceste prețuri pariul nu aduce profit: ținta nu poate fi atinsă.";}
else if(re){n=Math.ceil(Math.log(t/c)/Math.log(e.fin/c)-1e-9);}else{n=Math.ceil((t-c)/e.profit-1e-9);}
if(n!==null&&n>1e6){r.msg="Ținta necesită peste 1.000.000 de pariuri.";n=null;}
if(n!==null){r.n=n;r.fin=re?c*Math.pow(e.fin/c,n):c+n*e.profit;r.days=days(n,wk,we);if(r.days<0&&!r.msg)r.msg="Durata nu poate fi estimată cu planificarea curentă: setează cel puțin un pariu pe zi.";}
return r;}

  // ── Bucăți de interfață ──
  function hero(id){return '<div class="sm-h"><div class="sm-k"><span id="'+id+'-k"></span><button type="button" class="sm-rs" data-rs aria-label="Resetează valorile inițiale"><b>Resetezi?</b><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a8 8 0 1 1 2.3 6M4 4v7h7"/></svg></button></div>'
    +'<strong id="'+id+'-v"></strong><p id="'+id+'-p"></p><div class="sm-3" id="'+id+'-3"></div></div><div class="sm-al" id="'+id+'-al" hidden></div>';}
  function lab(l,s,f){return '<label for="sm-'+f+'">'+l+(s?'<small>'+s+'</small>':'')+'</label>';}
  function inp(f,u,txt){return '<span class="sm-i"><input id="sm-'+f+'" data-f="'+f+'" type="text" '+(txt?'autocapitalize="characters"':'inputmode="decimal"')+' autocomplete="off">'+(u?'<i>'+u+'</i>':'')+'</span>';}
  function row(f,l,u,s,txt){return '<div class="sm-r">'+lab(l,s,f)+inp(f,u,txt)+'</div>';}
  function step(f,l){return '<div class="sm-r">'+lab(l,'',f)+'<button type="button" class="sm-b" data-st="'+f+'" data-d="-1" aria-label="'+l+': minus 1 cent">−</button>'+inp(f,'¢')+'<button type="button" class="sm-b" data-st="'+f+'" data-d="1" aria-label="'+l+': plus 1 cent">+</button></div>';}
  // Felul ordinului, lipit de prețul lui: Limită (așteaptă în piață, 0 comision) sau Direct (pe loc, cu comision).
  function price(k,f,l,m,ml){return '<div class="sm-o">'+step(k+'-'+f,l)+'<div class="sm-r"><label id="'+k+'-'+m+'-l">'+ml+'<small id="'+k+'-'+m+'-n"></small></label><span class="sm-g" role="group" aria-labelledby="'+k+'-'+m+'-l">'
    +'<button type="button" data-om="'+k+'-'+m+'" data-v="l">Limită</button><button type="button" data-om="'+k+'-'+m+'" data-v="d">Direct</button></span></div></div>';}
  function prices(k){return price(k,'buy','Cumperi la','bm','Cum cumperi')+price(k,'sell','Vinzi la','sm','Cum vinzi');}
  function orders(k,fb,fs){
    [['bm',fb],['sm',fs]].forEach(function(x){
      var d=S[k][x[0]]==='d',v=num(S[k].fx)*x[1];
      $(k+'-'+x[0]+'-n').textContent=!d?'0 comision':x[1]==null?'cu comision':'comision '+(v>0&&v<0.01?'sub 0,01\u00a0€':eur(v));
      document.querySelectorAll('[data-om="'+k+'-'+x[0]+'"]').forEach(function(b){var on=(b.getAttribute('data-v')==='d')===d;b.className=on?(d?'on d':'on l'):'';b.setAttribute('aria-pressed',on);});
    });
  }
  function sel(f,l){var o='';for(var k=0;k<=10;k++)o+='<option>'+k+'</option>';return '<div class="sm-r">'+lab(l,'',f)+'<span class="sm-i"><select id="sm-'+f+'" data-f="'+f+'">'+o+'</select></span></div>';}
  function fold(id,l,body){return '<button type="button" class="sm-f" data-fold="'+id+'" aria-expanded="false"><b>'+l+'</b><em id="'+id+'-e"></em><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="sm-fb" id="'+id+'" hidden>'+body+'</div>';}
  function three(id,a){$(id).innerHTML=a.map(function(x){return '<div><small>'+x[0]+'</small><b'+(x[2]?' class="'+x[2]+'"':'')+'>'+x[1]+'</b></div>';}).join('');}
  function lines(id,a){$(id).innerHTML=a.map(function(x){return '<div class="sm-l"><span>'+x[0]+'</span><b>'+x[1]+'</b></div>';}).join('');}
  function big(id,t,c){var e=$(id);e.textContent=t;e.className=(c||'')+(t.length>17?' xs':t.length>12?' s':'');}
  function alertBox(id,t){var e=$(id);e.hidden=!t;e.textContent=t||'';}

  function build(){
    $('tab-sim').innerHTML='<div class="sm-tabs" role="group" aria-label="Tip simulator">'+TABS.map(function(t){return '<button type="button" data-mode="'+t[0]+'">'+t[1]+'</button>';}).join('')+'</div>'
      +'<div id="sm-poly">'+hero('po')
        +row('po-inv','Investiție','USDC')+prices('po')
        +fold('po-d','Detalii calcul','<div id="po-dl"></div><p class="sm-n">Limită = ordinul așteaptă în piață până vine cineva la prețul tău: 0 comision, dar poate să nu se execute. Direct = pe loc: comision = acțiuni × 5% × preț × (1 − preț), regula Polymarket la sport; la cumpărare e scăzut din acțiuni. „Ieși pe zero la” = cât de des trebuie să câștigi, dacă la pierdere rămâi fără toată suma. La mize mari, Direct poate ieși mai scump: nu sunt destule acțiuni la același preț.</p>')+'</div>'
      +'<div id="sm-cp">'+hero('cp')+'<div class="sm-w" id="cp-w" hidden></div>'
        +'<div class="sm-r"><label id="cp-md-l">Ce afli</label><span class="sm-g sm-gw" role="group" aria-labelledby="cp-md-l"><button type="button" data-md="s">Suma</button><button type="button" data-md="n">Nr. pariuri</button></span></div>'
        +row('cp-cap','Pornești cu','USDC')
        +'<div class="sm-r" id="cp-rn">'+lab('După câte pariuri','','cp-n')+'<button type="button" class="sm-b" data-st="cp-n" data-d="-1" aria-label="Un pariu mai puțin">−</button>'+inp('cp-n','').replace('"decimal"','"numeric"')+'<button type="button" class="sm-b" data-st="cp-n" data-d="1" aria-label="Un pariu mai mult">+</button></div>'
        +'<div id="cp-rt">'+row('cp-tgt','Vrei să ajungi la','USDC')+'</div>'+prices('cp')
        +'<div class="sm-r">'+lab('Reinvestești profitul','','cp-re')+'<input class="sm-sw" id="sm-cp-re" data-f="cp-re" type="checkbox"></div>'
        +fold('cp-s','Pariuri pe zi',sel('cp-wk','Luni–Joi')+sel('cp-we','Vineri–Duminică'))
        +fold('cp-d','Detalii calcul','<div id="cp-dl"></div><p class="sm-n">Simulare teoretică: fiecare pariu e socotit câștigat, la prețurile introduse, fără spread, slippage sau execuții parțiale. Zilele se numără de azi, după câte pariuri faci pe zi.</p>')+'</div>'
      +'<div id="sm-perp">'+hero('pr')
        +'<div class="sm-r"><label>Direcție</label><span class="sm-g"><button type="button" data-side="long">Long</button><button type="button" data-side="short">Short</button></span></div>'
        +row('pr-capital','Capital','USD')+row('pr-coin','Monedă','','',true)
        +'<div class="sm-lv"><div class="sm-r">'+lab('Levier','','pr-lev')+inp('pr-lev','x')+'</div><input id="sm-range" type="range" min="1" max="100" step="1" aria-label="Levier"></div>'
        +row('pr-entry','Intrare','USD')+row('pr-exit','Ieșire','USD')
        +fold('pr-s','Comision, funding, marjă',row('pr-fee','Comision','%')+row('pr-funding','Funding','USD')+row('pr-mmr','Marjă de mentenanță','%'))
        +fold('pr-d','Detalii calcul','<div id="pr-dl"></div><button type="button" class="sm-cp" id="pr-copy">Copiază calculul</button><p class="sm-n">Formule simplificate: lichidarea folosește marja de mentenanță introdusă și nu include taxele de lichidare ale bursei.</p>')+'</div>';
  }

  // ── Calcul → ecran ──
  function drawPoly(){
    var b=num(S.po.buy),s=num(S.po.sell),ok=num(S.po.inv)>0&&b>0&&b<100&&s>0&&s<=100;
    $('po-k').innerHTML='Profit net <i>· '+fxTxt('po')+'</i>';
    orders('po',null,null);
    alertBox('po-al',ok?'':'Investiția trebuie să fie peste 0, iar prețurile între 0 și 100 de cenți.');
    if(!ok){big('po-v','–');$('po-p').textContent='';three('po-3',[['Ieși pe zero la','–'],['Dacă pierzi','–'],['Comisioane','–']]);$('po-dl').innerHTML='';return;}
    var r=calcPoly();orders('po',r.feeBuy,r.feeSell);var be=r.fin>0?100*r.inv/r.fin:Infinity;
    big('po-v',plus(r.profit,eur(r.profit*r.fx)),r.profit>=0?'g':'r');
    $('po-p').innerHTML='<b class="'+(r.profit>=0?'g':'r')+'">'+plus(r.roi,neg(f2.format(r.roi)))+'%</b> · din '+f2.format(r.inv).replace(',00','')+' ajungi la '+usdc(r.fin);
    three('po-3',[['Ieși pe zero la',be<=100?f1.format(be)+'%':'nu se poate','a'],['Dacă pierzi',eur(-r.inv*r.fx),'r'],['Comisioane',eur(r.fees*r.fx)]]);
    $('po-d-e').textContent='acțiuni, solduri';
    lines('po-dl',[fxLine('po'),['Acțiuni cumpărate',f4.format(r.shares0)],['Acțiuni după comision',f4.format(r.shares1)],['Valoare la vânzare',usdc(r.gross)],['Sold final',usdc(r.fin)],['Sold final în euro',eur(r.fin*r.fx)],['Profit net',usdc(r.profit)],['Comision cumpărare',usdc(r.feeBuy)],['Comision vânzare',usdc(r.feeSell)]]);
  }
  function bets(n){return n===1?'1 pariu':f0.format(n)+de(n)+' pariuri';}
  function money(v,u){return v>=1e12?'peste 1.000 mld.\u00a0'+u:v>=1e6?f0.format(v)+'\u00a0'+u:f2.format(v)+'\u00a0'+u;}   // sumele uriașe, fără zecimale
  function times(x){return x>=1e6?'peste 1 mil. ori':(x<100?f2:f0).format(x)+de(x<100?0.5:Math.round(x))+' ori';}
  function drawCp(){
    var r=calcCp();orders('cp',r.ok?r.e.fb:null,r.ok?r.e.fs:null);
    var sum=S.cp.md!=='n',cap=f2.format(num(S.cp.cap)).replace(',00','');
    $('cp-rn').hidden=!sum;$('cp-rt').hidden=sum;
    document.querySelectorAll('#sm-cp [data-md]').forEach(function(b){var on=(b.getAttribute('data-md')==='s')===sum;b.className=on?'on l':'';b.setAttribute('aria-pressed',on);});
    $('cp-k').innerHTML=(sum?cap+' USDC după '+(r.n?bets(r.n):'–'):'De la '+cap+' la '+f2.format(num(S.cp.tgt)).replace(',00','')+' USDC')+' <i class="l">'+fxTxt('cp')+'</i>';
    alertBox('cp-al',r.msg);
    $('cp-s-e').textContent=S.cp.wk+' / '+S.cp.we;
    var w=$('cp-w');
    if(!r.ok){big('cp-v','–');$('cp-p').textContent='';w.hidden=true;three('cp-3',[['Pe primul pariu','–'],['Randament','–'],['Capital final','–']]);$('cp-dl').innerHTML='';return;}
    var n=r.n,tot=r.fin===null?null:(r.fin-r.c)*r.fx,c=r.e.profit>=0?'g':'r';
    big('cp-v',n===null?'–':sum?money(r.fin,'USDC'):n===0?'Ținta e atinsă':bets(n),'t');
    $('cp-p').innerHTML=!n?'':((r.days>0?(r.days===1?'cam o zi':'cam '+f0.format(r.days)+de(r.days)+' zile')+' · ':'')+(sum?'profit':'la final')+' <b class="g">'+plus(tot,money(tot,'€'))+'</b>');
    three('cp-3',[['Pe primul pariu',plus(r.e.profit,eur(r.e.profit*r.fx)),c],['Randament',plus(r.roi,neg(f2.format(r.roi)))+'%',c],sum?['Banii cresc de',r.fin===null?'–':times(r.fin/r.c)]:['Capital final',r.fin===null?'–':money(r.fin,'USDC')]]);
    lines('cp-dl',[fxLine('cp'),['Profit pe primul pariu',usdc(r.e.profit)],['Comisioane pe primul pariu',usdc(r.e.fees)],['Capital final',r.fin===null?'–':money(r.fin,'USDC')],['Capital final în euro',r.fin===null?'–':money(r.fin*r.fx,'€')],['Profit total în euro',tot===null?'–':money(tot,'€')]]);
    w.hidden=!n;
    if(n){
      var p=rate==null?null:100*Math.pow(rate,n);
      w.innerHTML=(n===1?'Pariul trebuie să iasă.':'Trebuie să iasă <b>toate '+(n===2?'două':f0.format(n))+'</b>'+(S.cp.re==='1'?': un singur 0–0 pierde tot capitalul.':'.'))
        +(p==null?'':' La '+f1.format(rate*100)+'% fiecare (încă 0–0 la minutul 30, λ de la 2.9, din Istoric), șansa e <b>'+(p<0.1?'aproape zero':(p<1?'sub 1':f0.format(p))+'%')+'</b>.');
    }
  }
  function drawPerp(){
    var r=calcPerp(),coin=(S.pr.coin||'').trim().toUpperCase()||'—',c=r.net>=0?'g':'r',L=S.pr.side==='long';
    $('pr-k').textContent='Profit net · '+coin+' '+(L?'Long':'Short')+' '+(S.pr.lev||0)+'x';
    alertBox('pr-al',r.liquidated?'Prețul de ieșire trece de prețul de lichidare: poziția ar fi lichidată și pierzi tot capitalul.':'');
    big('pr-v',plus(r.net,usd(r.net)),c);
    $('pr-p').innerHTML='<b class="'+c+'">ROI '+plus(r.roi,neg(f2.format(r.roi)))+'%</b> · capital final '+usd(r.final);
    three('pr-3',[['Lichidare la',usd(r.liq),'r'],['Poziție',usd(r.notional)],['Comisioane',usd(r.fees)]]);
    $('pr-s-e').textContent=S.pr.fee+'% · '+S.pr.funding+' · '+S.pr.mmr+'%';
    lines('pr-dl',[['Cantitate',f6.format(r.qty)+' '+esc(coin)],['Valoarea poziției',usd(r.notional)],['Profit brut',usd(r.gross)],['Comisioane',usd(r.fees)],['Funding',usd(r.funding)],['Capital final',usd(r.final)]]);
    document.querySelectorAll('#sm-perp [data-side]').forEach(function(b){var on=b.getAttribute('data-side')===S.pr.side;b.className=on?(L?'on g':'on r'):'';b.setAttribute('aria-pressed',on);});
    $('sm-range').value=Math.min(Math.max(Math.round(num(S.pr.lev)),1),100);
  }
  var DRAW={po:drawPoly,cp:drawCp,pr:drawPerp};
  function draw(k){DRAW[k]();try{localStorage.setItem(KEYS[k],JSON.stringify(S[k]));}catch(e){}}
  function fill(k){Object.keys(DEF[k]).forEach(function(f){var e=$('sm-'+k+'-'+f);if(!e)return;if(e.type==='checkbox')e.checked=S[k][f]==='1';else e.value=S[k][f];});}
  function setMode(m){
    mode=MODE[m]?m:'poly';
    TABS.forEach(function(t){$('sm-'+t[0]).hidden=t[0]!==mode;var b=document.querySelector('#tab-sim [data-mode="'+t[0]+'"]');b.classList.toggle('on',t[0]===mode);b.setAttribute('aria-pressed',t[0]===mode);});
    try{localStorage.setItem('ps_mode',mode);}catch(e){}
    if(mode==='cp')loadRate();
  }
  function loadRate(){
    if(rate!=null)return;
    fetch('/api/over05-history').then(function(r){return r.json();}).then(function(d){
      var m=d&&d.ok&&(d.minutes||[]).filter(function(x){return x.minute===30;})[0];
      if(m&&m.n>=100){rate=m.goal/m.n;drawCp();}
    }).catch(function(){});
  }
  // Cursul real intră singur în calcul. Fără internet rămâne ultimul salvat pe telefon.
  function useFx(){
    if(!fx)return;
    ['po','cp'].forEach(function(k){if(S[k].fx!==String(fx.rate)||S[k].fxat!==fx.at){S[k].fx=String(fx.rate);S[k].fxat=fx.at;draw(k);}});
  }
  function fxTxt(k){return '1\u00a0USDC\u00a0=\u00a0'+f4.format(num(S[k].fx))+'\u00a0€';}
  function fxLine(k){
    var d=new Date(S[k].fxat||NaN),t='Curs';
    if(!isNaN(d))t+=Date.now()-d>864e5?' din '+d.toLocaleDateString('ro-RO',{day:'numeric',month:'long'}):' real, luat la '+d.toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit'});
    return [t,fxTxt(k)];
  }
  function loadFx(){
    if(Date.now()-fxAt<6e5)return;
    fxAt=Date.now();
    fetch('/api/fx',{cache:'no-store'}).then(function(r){return r.json();}).then(function(d){if(d&&d.ok&&d.rate>0){fx=d;useFx();}else fxAt=0;}).catch(function(){fxAt=0;});
  }
  function folds(){document.querySelectorAll('#tab-sim [data-fold]').forEach(function(b){var o=!!open[b.getAttribute('data-fold')];b.setAttribute('aria-expanded',o);$(b.getAttribute('data-fold')).hidden=!o;});}
  // Tras în jos = refresh: detaliile deschise se strâng (regula din toată aplicația). Valorile rămân.
  window.simCollapse=function(){if(!inited)return;open={};folds();};

  function copy(){
    var r=calcPerp(),coin=(S.pr.coin||'').trim().toUpperCase();
    var t=['Simulator Perpetuals — '+coin+' '+S.pr.side.toUpperCase()+' x'+S.pr.lev,
      'Capital: '+usd(r.cap),
      'Intrare: '+S.pr.entry+' USD | Ieșire: '+S.pr.exit+' USD',
      'Valoarea poziției: '+usd(r.notional),
      'Cantitate: '+f6.format(r.qty)+' '+coin,
      'Profit brut: '+usd(r.gross),
      'Comisioane: '+usd(r.fees),
      'Funding: '+usd(r.funding),
      'Profit/pierdere netă: '+usd(r.net)+' (ROI '+f2.format(r.roi)+'%)',
      'Capital final: '+usd(r.final),
      'Lichidare aproximativă: '+usd(r.liq)].join('\n');
    var b=$('pr-copy');
    function done(m){b.textContent=m;setTimeout(function(){b.textContent='Copiază calculul';},1600);}
    function fb(){
      var ta=document.createElement('textarea');ta.value=t;ta.style.cssText='position:fixed;opacity:0';
      document.body.appendChild(ta);ta.select();
      var ok=false;try{ok=document.execCommand('copy');}catch(e){}
      document.body.removeChild(ta);done(ok?'Copiat':'Copierea nu a reușit');
    }
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(t).then(function(){done('Copiat');},fb);
    else fb();
  }

  function onInput(e){
    var el=e.target,f=el.getAttribute('data-f');
    if(el.id==='sm-range'){S.pr.lev=el.value;$('sm-pr-lev').value=el.value;draw('pr');return;}
    if(!f)return;
    var k=f.slice(0,2);S[k][f.slice(3)]=el.type==='checkbox'?(el.checked?'1':'0'):el.value;draw(k);
  }
  function onClick(e){
    var b=e.target.closest('button');if(!b)return;
    var f;
    if(b.hasAttribute('data-mode'))setMode(b.getAttribute('data-mode'));
    else if(b.hasAttribute('data-fold')){f=b.getAttribute('data-fold');open[f]=!open[f];folds();}
    else if(b.hasAttribute('data-om')){f=b.getAttribute('data-om');S[f.slice(0,2)][f.slice(3)]=b.getAttribute('data-v');draw(f.slice(0,2));}
    else if(b.hasAttribute('data-md')){S.cp.md=b.getAttribute('data-md');draw('cp');}
    else if(b.hasAttribute('data-side')){S.pr.side=b.getAttribute('data-side');draw('pr');}
    else if(b.hasAttribute('data-st')){
      f=b.getAttribute('data-st');var k=f.slice(0,2),n=f.slice(3);
      var v=Math.min(n==='buy'?99:n==='n'?1000:100,Math.max(1,num(S[k][n])+Number(b.getAttribute('data-d'))));
      S[k][n]=String(+v.toFixed(5));$('sm-'+f).value=S[k][n];draw(k);
    }
    else if(b.hasAttribute('data-rs')){   // două apăsări, ca să nu ștergi valorile din greșeală
      if(!b.classList.contains('ask')){b.classList.add('ask');setTimeout(function(){b.classList.remove('ask');},3000);return;}
      b.classList.remove('ask');var m=MODE[mode];S[m]=Object.assign({},DEF[m]);fill(m);draw(m);useFx();
    }
    else if(b.id==='pr-copy')copy();
  }

  // Pentru Generează: n pariuri câștigate la rând, cu profitul reinvestit, la valorile din Compus.
  window.psChain=function(n){
    psInit();var c=num(S.cp.cap),b=num(S.cp.buy),s=num(S.cp.sell);
    if(!(c>0&&b>0&&b<100&&s>0&&s<=100))return null;
    return {cap:f2.format(c).replace(',00',''),buy:String(b).replace('.',','),sell:String(s).replace('.',','),fin:f2.format(c*Math.pow(ev(c,b/100,s/100,rateOf(S.cp.bm),rateOf(S.cp.sm)).fin/c,n))};
  };
  window.psMode=function(m){psInit();setMode(m);};

  // Apelat din setTab('sim'); construiește pagina o singură dată.
  window.psInit=function(){
    if(inited){loadFx();return;}inited=true;
    build();
    Object.keys(DEF).forEach(function(k){
      S[k]=Object.assign({},DEF[k]);
      try{var s=JSON.parse(localStorage.getItem(KEYS[k])||'null');if(s)Object.assign(S[k],s);}catch(e){}
      fill(k);draw(k);
    });
    var t=$('tab-sim');t.addEventListener('input',onInput);t.addEventListener('change',onInput);t.addEventListener('click',onClick);
    folds();loadFx();
    var m='poly';try{m=localStorage.getItem('ps_mode')||'poly';}catch(e){}
    setMode(m);
  };
})();
