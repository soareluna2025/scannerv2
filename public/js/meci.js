// Interiorul meciului (25.12.2026): Sumar, Formații, Jucători, Formă, Clasament, Statistici + piesele comune cu pagina echipei.
// DOAR afișare: probabilitățile vin din calcScoringProb / _mdV2Stats / calcScore / liveHistoryAt + liveHistoryLam (app-ui.js, app-state.js), neschimbate.
// Stilul: public/css/meci.css, sub clasa .mdx. Fila ML rămâne în app-ui.js (mdRenderML).
var MDX_CH='<svg class="mdx-ch" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
var _mdxOpen={};               // ce secțiuni sunt deschise; actualizarea automată le păstrează, „tras în jos" le strânge
var _standingsCache={},_venueWeatherCache={},_venueAsked={};
function mdxReset(){_mdxOpen={};}
function mdxToggle(k){
  _mdxOpen[k]=!_mdxOpen[k];
  document.querySelectorAll('#md-body [data-f="'+k+'"]').forEach(function(e){e.classList.toggle('open',!!_mdxOpen[k]);});
  if(k==='mc'&&_mdxOpen[k])mdxSimLoad();
}
function mdxTabView(ov){
  var o=document.getElementById(ov),b=o.querySelector('.md-body'),a=o.querySelector('.md-tab.active');
  if(b)b.scrollTop=0;
  if(a&&a.scrollIntoView)a.scrollIntoView({inline:'center',block:'nearest'});
}
function mdxCol(p){return p==null?'#8fa0c4':p>=70?'#22c55e':p>=50?'#f59e0b':'#ff6b78';}
function mdxH(t,sub){return '<div class="md-section-title">'+t+(sub?'<small>'+sub+'</small>':'')+'</div>';}
function mdxRow(l,v){return '<div class="lp-row"><span class="lp-label">'+l+'</span><span class="lp-val">'+v+'</span></div>';}
// Rând cu bară. o.exp = explicație la apăsare (o.key = cheia stării), o.raw = fără %.
function mdxBar(l,v,o){
  o=o||{};var n=Number(v);n=v==null||!isFinite(n)?null:Math.round(n);var c=o.c||mdxCol(n),op=o.exp&&_mdxOpen[o.key]?' open':'';
  return '<div class="mdx-b'+(o.exp?' tap'+op:'')+'"'+(o.exp?' data-f="'+o.key+'" onclick="mdxToggle(\''+o.key+'\')"':'')+'><span>'+l+'</span><i><u style="width:'+Math.min(100,n||0)+'%;background:'+c+'"></u></i><b style="color:'+c+'">'+(n==null?'—':n+(o.raw?'':'%'))+'</b>'+(o.exp?MDX_CH:'')+'</div>'
    +(o.exp?'<div class="mdx-exp'+op+'" data-f="'+o.key+'">'+o.exp+'</div>':'');
}
function mdxFold(k,t,v,html){
  var op=_mdxOpen[k]?' open':'';
  return '<button type="button" class="mdx-f'+op+'" data-f="'+k+'" onclick="mdxToggle(\''+k+'\')"><b>'+t+'</b><em>'+(v||'')+'</em>'+MDX_CH+'</button><div class="mdx-fb'+op+'" data-f="'+k+'">'+html+'</div>';
}
// Comparație gazde | oaspeți: cifra mai mare e albă, bara se împarte după proporție.
function mdxDuel(l,h,a,fmt){
  var num=function(v){v=v==null||v===''||v==='N/A'?NaN:parseFloat(v);return isFinite(v)?v:null;};
  h=num(h);a=num(a);if(h==null&&a==null)return '';
  var t=(h||0)+(a||0),w=t>0?Math.round((h||0)/t*100):50,f=function(v){return v==null?'—':fmt?fmt(v):v;};
  return '<div class="mdx-d"><b'+((h||0)>=(a||0)?' class="w"':'')+'>'+f(h)+'</b><span>'+l+'</span><b'+((a||0)>=(h||0)?' class="w"':'')+'>'+f(a)+'</b><i><u style="width:'+w+'%"></u></i></div>';
}
function mdxPct(v){return v+'%';}
function mdxF2(v){return Number(v).toFixed(2);}
function mdxDec(v,n){return v==null||!isFinite(Number(v))?'—':Number(v).toFixed(n).replace('.',',');}
function mdxRes(r){return {W:'V',D:'E',L:'Î'}[r]||'E';}
function mdxDate(v){var d=v?new Date(v):null;return d&&!isNaN(d)?String(d.getDate()).padStart(2,'0')+'.'+String(d.getMonth()+1).padStart(2,'0')+'.'+String(d.getFullYear()).slice(2):'';}
function mdxEmpty(t,s){return '<div class="empty"><div class="empty-t">'+t+'</div><div class="empty-s">'+s+'</div></div>';}
function mdxNames(d){var t=d.fixture&&d.fixture.teams||{};return [t.home&&t.home.name||'Gazde',t.away&&t.away.name||'Oaspeți'];}
function mdxStatus(d){var s=d.fixture&&d.fixture.fixture&&d.fixture.fixture.status||{};return s.short||'NS';}
var MDX_LIVE=['1H','2H','HT','ET','BT','P','LIVE','INT'],MDX_FT=['FT','AET','PEN','AWD','WO'];

// ── Numărătoarea până la start (o singură secundă-cheie pentru ecranul deschis)
function mdxWhen(ko){
  var d=ko-Date.now(),k=new Date(ko),z=new Date();z.setHours(0,0,0,0);
  var day=Math.round((new Date(k).setHours(0,0,0,0)-z)/864e5);
  var dn=day===0?'azi':day===1?'mâine':day===-1?'ieri':mdxDate(ko);
  if(d<=0)return dn;
  return d<864e5?dn+' · în '+_dpCd(d).replace(/^0/,''):dn+(day>1?' · peste '+day+' zile':'');
}
setInterval(function(){
  if(document.hidden)return;
  var e=document.querySelector('#md-body [data-mdko]');if(e)e.textContent=mdxWhen(Number(e.getAttribute('data-mdko')));
},1000);

// ── Meciuri directe: un rând pe meci; apăsat → golurile, cartonașele și statisticile lui (starea în localStorage, ca înainte)
function toggleH2H(id){
  var b=document.getElementById(id);if(!b)return;
  var on=b.classList.toggle('open');
  if(b.previousElementSibling)b.previousElementSibling.classList.toggle('open',on);
  try{if(on)localStorage.setItem(id,'1');else localStorage.removeItem(id);}catch(e){}
}
function mdxH2HNorm(h){
  var hg=h.score&&h.score.home!=null?h.score.home:h.homeGoals!=null?h.homeGoals:h.home_goals,ag=h.score&&h.score.away!=null?h.score.away:h.awayGoals!=null?h.awayGoals:h.away_goals;
  if(hg==null&&typeof h.score==='string'){var m=h.score.match(/^(\d+)-(\d+)$/);if(m){hg=+m[1];ag=+m[2];}}
  return {h:h.homeTeam||h.home_team&&h.home_team.name||h.home||'?',a:h.awayTeam||h.away_team&&h.away_team.name||h.away||'?',hg:hg,ag:ag};
}
function mdxH2HRow(h,i){
  var n=mdxH2HNorm(h),hId=h.home_team&&h.home_team.id||h.home_team_id,dt=h.date||h.match_date,ht=h.score_ht;
  var ev=(Array.isArray(h.events)?h.events:[]).filter(function(e){return e.type==='Goal'||e.type==='Card';}).sort(function(a,b){return (a.elapsed||0)-(b.elapsed||0);});
  var st=Array.isArray(h.stats)?h.stats:[],has=ev.length||st.length>1,id='h2h_'+(h.fixture_id!=null?h.fixture_id:(h.home_team_id||'i')+'_'+(dt?String(dt).slice(0,10):i));
  var op='';try{if(has&&localStorage.getItem(id)==='1')op=' open';}catch(e){}
  var o='<div class="mdx-h'+(has?' tap'+op+'" onclick="toggleH2H(\''+id+'\')"':'"')+'><small>'+mdxDate(dt)+'</small><span class="'+(n.hg>n.ag?'w':'')+'">'+htmlEsc(n.h)+'</span><b>'+(n.hg==null?'—':n.hg+' – '+n.ag)+'</b><span class="'+(n.ag>n.hg?'w':'')+'">'+htmlEsc(n.a)+'</span>'+(has?MDX_CH:'')+'</div>';
  if(!has)return o;
  o+='<div id="'+id+'" class="mdx-fb'+op+'">';
  if(ht&&(ht.home!=null||ht.away!=null))o+='<div class="mdx-n">La pauză '+(ht.home!=null?ht.home:'-')+' – '+(ht.away!=null?ht.away:'-')+'</div>';
  if(ev.length)o+=mdxTimeline(ev.map(function(e){
    return {home:hId!=null&&Number(e.team_id)===Number(hId),min:e.elapsed!=null?e.elapsed+"'":'',icon:e.type==='Goal'?'⚽':/Red/.test(e.detail||'')?'🟥':'🟨',body:'<b>'+htmlEsc(e.player||'?')+'</b>'+(e.type==='Goal'&&e.assist?' <small>'+htmlEsc(e.assist)+'</small>':'')};
  }));
  if(st.length>1){
    var a=st.find(function(s){return hId!=null&&Number(s.team_id)===Number(hId);})||st[0],b=st.find(function(s){return s!==a;})||st[1];
    o+=mdxDuel('Posesie',a.ball_possession,b.ball_possession,mdxPct)+mdxDuel('Șuturi pe poartă',a.shots_on_goal,b.shots_on_goal)+mdxDuel('Șuturi',a.shots_total,b.shots_total)+mdxDuel('Cornere',a.corner_kicks,b.corner_kicks);
    if(Number(a.expected_goals)>0||Number(b.expected_goals)>0)o+=mdxDuel('xG',a.expected_goals,b.expected_goals,mdxF2);
    o+=mdxDuel('Pase precise',a.passes_accurate,b.passes_accurate);
  }
  return o+'</div>';
}
function mdxH2H(list){
  if(!list||!list.length)return '';
  var s=list.map(mdxH2HNorm).filter(function(x){return x.hg!=null&&x.ag!=null;}),n=s.length,g=0,z=0;
  s.forEach(function(x){g+=Number(x.hg)+Number(x.ag);if(!(x.hg+x.ag))z++;});
  return '<div class="md-section">'+mdxH('Meciuri directe',n?n+(n===1?' meci':' meciuri')+' · '+(z?z+' cu 0–0':'niciun 0–0')+' · '+mdxDec(g/n,1)+' goluri':'')+list.map(mdxH2HRow).join('')+'</div>';
}
function mdxTimeline(l){
  return '<div class="mdx-tl">'+l.map(function(e){
    return '<div class="'+(e.home?'h':'a')+'"><time>'+e.min+'</time><i>'+e.icon+'</i><span>'+e.body+'</span></div>';
  }).join('')+'</div>';
}

// ── SUMAR ────────────────────────────────────────────────────
function mdRenderSumar(d){
  var fix=d.fixture||{},fx=fix.fixture||{},st=fx.status||{},en=_mdEnMerged(d),fk=String(fx.id||_md.fixtureId||0);
  var hg=fix.goals&&fix.goals.home!=null?fix.goals.home:0,ag=fix.goals&&fix.goals.away!=null?fix.goals.away:0,mn=st.elapsed||0,sh=mdxStatus(d);
  var nm=mdxNames(d),hn=htmlEsc(nm[0]),an=htmlEsc(nm[1]),live=MDX_LIVE.indexOf(sh)>=0,ft=MDX_FT.indexOf(sh)>=0;
  var lg=fix.league&&fix.league.id||0,th=fix.teams&&fix.teams.home||{},ta=fix.teams&&fix.teams.away||{};
  _mdV2Load(fk);
  var pp=_mdV2Stats(en,fk),lt=pp.lambdaTotal!=null&&(pp._v2||!live)?Number(pp.lambdaTotal):null;
  var stale=pp.over15Prob!=null&&Number(pp.lambdaTotal||0)<0.5;
  var moved=live&&(mn>15||hg+ag>0);            // meciul a evoluat → estimarea dinainte de start nu mai e bună de pariat
  var out='';

  // Cartonașul de sus: echipe, ora sau scorul, cele patru cifre
  var team=function(t,n,id){return '<div class="mdx-t" onclick="tpOpen('+(t.id||id||0)+','+lg+')">'+tLogo(t,58)+'<b>'+n+'</b></div>';},mid;
  if(live||ft){
    var rc=liveReds(d.events,th.id||_md.homeId,ta.id||_md.awayId),rd=function(n,c){return n?'<i class="lv-red'+(c||'')+'" role="img" aria-label="cartonaș roșu">'+(n>1?n:'')+'</i>':'';};   // ca pe cartonașul din listă
    var b=matchTimeBadge(sh,mn,st.extra),ht=fix.score&&fix.score.halftime;
    var lab=live?b.t:{FT:'Final',AET:'Final, după prelungiri',PEN:'Final, după penalty-uri',AWD:'La masa verde',WO:'Neprezentare'}[sh];
    mid='<strong>'+rd(rc[0])+hg+' – '+ag+rd(rc[1],' a')+'</strong><small'+(live?' style="color:'+b.c+'"':' class="m"')+'>'+(b.dot&&live?'<i class="mdx-dot" style="background:'+b.c+'"></i>':'')+lab+'</small>'
      +(ht&&ht.home!=null&&sh!=='1H'&&sh!=='HT'?'<small class="m">pauză '+ht.home+' – '+ht.away+'</small>':'');
  }else{
    var ko=fx.date?Date.parse(fx.date):NaN,off={PST:'Amânat',CANC:'Anulat',ABD:'Abandonat',SUSP:'Suspendat',TBD:'Oră nestabilită'}[sh];
    mid=(isNaN(ko)?'<strong class="k">—</strong>':'<strong class="k">'+new Date(ko).toLocaleTimeString('ro-RO',{hour:'2-digit',minute:'2-digit',hour12:false})+'</strong>')
      +(off?'<small class="m">'+off+'</small>':isNaN(ko)?'':'<small data-mdko="'+ko+'">'+mdxWhen(ko)+'</small>');
  }
  var cell=function(l,v,c){return '<div><small>'+l+'</small>'+(/^</.test(v)?v:'<b'+(c?' style="color:'+c+'"':'')+'>'+v+'</b>')+'</div>';};
  var hasPm=!!(window._pmLinks||{})[fk],px=hasPm?_pmLivePx(fk,hg+ag):'—',cs=en.confidenceScore,nums='',note='';
  if(live){
    // Aceleași cifre ca pe cartonașul LIVE: liveGoalPct și liveGoal15Pct.
    var sm=ST.ms.find(function(x){return x.fixture&&String(x.fixture.id)===fk;});
    if(sm){if(typeof sm._ng==='number')fix._ng=sm._ng;if(typeof sm._ng15==='number')fix._ng15=sm._ng15;}
    if(!calibLiveFresh())loadCalibLive(function(){if(_md.tabIdx===0&&String(_md.fixtureId)===fk)mdRender();});
    var ng=liveGoalPct(fix,d.events),n15=liveGoal15Pct(fix,d.events);
    nums=cell('Încă un gol',ng==null?'—':ng+'%',ng==null?'':ng>=80?'#22c55e':ng>=60?'#f59e0b':'#ff6b78')+cell('În 15 min',n15==null?'—':n15+'%',n15==null?'':n15>=40?'#22c55e':n15>=25?'#f59e0b':'#ff6b78');
    note=ng==null&&mn>=90?'După minutul 90 nu mai calculăm „Încă un gol”.':'';
  }else nums=cell('Over 0.5',lt==null||stale?'—':pctTxt((1-Math.exp(-lt))*100),lt==null||stale?'':mdxCol((1-Math.exp(-lt))*100));
  if(!ft)nums+=cell(live?'Over '+(hg+ag)+'.5':'Polymarket',px);
  nums+=cell(live?'λ înainte':'λ total',lt==null?'—':lt.toFixed(2),lt==null?'':lt>=lamMin()?'#22c55e':'#f59e0b');
  if(!live)nums+=cell('Încredere',cs==null?'—':cs+'%',cs==null?'':cs>=70?'#22c55e':cs>=55?'#f59e0b':'#ff6b78');
  out+='<div class="mdx-hero"><div class="mdx-tm">'+team(th,hn,_md.homeId)+'<div class="mdx-mid">'+mid+'</div>'+team(ta,an,_md.awayId)+'</div><div class="mdx-4">'+nums+'</div>'+(note?'<p>'+note+'</p>':'')+'</div>';

  // Pe ecran lat .mdx-c se așază pe două coloane; pe telefon curg una sub alta
  out+='<div class="mdx-c"><div>';
  // Goluri + cine câștigă
  var rH=calcScoringProb(d,'home'),rA=calcScoringProb(d,'away');
  var who=function(k,n,r,w){return r?mdxBar(n+' '+w,r.prob,{key:k,exp:buildScoringExplain(k==='ms_h'?nm[0]:nm[1],r)}):'';};
  var x3=p1x2(pp),win='';
  if(x3){
    var mx=Math.max(x3.h||0,x3.d||0,x3.a||0),seg=function(l,v){return '<div class="'+(v===mx?'on':'')+'" style="flex-grow:'+Math.max(1,v||0)+'"><small>'+l+'</small>'+pctTxt(v)+'</div>';};
    win=mdxH('Cine câștigă',ft?'înainte de meci':'')+'<div class="mdx-x">'+seg('1',x3.h)+seg('X',x3.d)+seg('2',x3.a)+'</div><div class="mdx-x2"><span>Gazde sau egal <b>'+pctTxt(x3.h+x3.d)+'</b></span><span>Egal sau oaspeți <b>'+pctTxt(x3.d+x3.a)+'</b></span></div>';
  }
  var src=pp._v2?'λ v2: '+pp.lambdaHome.toFixed(2)+' + '+pp.lambdaAway.toFixed(2):'formula veche',base=pp.over15Prob==null?'':mdxBar('Over 1.5',pp.over15Prob)+mdxBar('Over 2.5',pp.over25Prob)+mdxBar('GG',pp.ggProb);
  if(moved){
    var mr=who('ms_h',hn,rH,rH&&rH.live?'mai marchează':'marchează')+who('ms_a',an,rA,rA&&rA.live?'mai marchează':'marchează');
    if(mr)out+='<div class="md-section">'+mdxH('Cine mai marchează','până la final')+mr+'</div>';
  }else if(base||rH||rA){
    out+='<div class="md-section">'+mdxH('Goluri',(ft||live?'înainte de meci · ':'')+src)
      +(stale?'<div class="mdx-w">Datele acestui meci sunt incomplete (λ '+Number(pp.lambdaTotal||0).toFixed(2)+'), deci procentele nu sunt de încredere.</div>':base+who('ms_h',hn,rH,rH&&rH.live?'mai marchează':'marchează')+who('ms_a',an,rA,rA&&rA.live?'mai marchează':'marchează'))+'</div>';
    if(win&&!stale)out+='<div class="md-section">'+win+'</div>';
  }

  // Evenimente
  var evs=(d.events||[]).slice().sort(function(a,b){var p=a.time||{},q=b.time||{};return (p.elapsed||0)-(q.elapsed||0)||(p.extra||0)-(q.extra||0);});
  if(evs.length)out+='<div class="md-section">'+mdxH('Evenimente')+mdxTimeline(evs.map(function(e){
    var t=(e.type||'').toLowerCase(),de=(e.detail||'').toLowerCase(),tm=e.time||{},pl=htmlEsc(e.player&&e.player.name||'?'),as=e.assist&&e.assist.name?htmlEsc(e.assist.name):'',ic='•',bd=htmlEsc(e.detail||e.type||'');
    if(t==='goal'){ic=de==='missed penalty'?'✕':'⚽';bd='<b>'+pl+'</b>'+(de==='own goal'?' <small>autogol</small>':de==='missed penalty'?' <small>penalty ratat</small>':de.indexOf('penalty')>=0?' <small>penalty</small>':as?' <small>'+as+'</small>':'');}
    else if(t==='card'){ic=/red|second yellow/.test(de)?'🟥':'🟨';bd='<b>'+pl+'</b>';}
    else if(t==='subst'||t==='substitution'){ic='⇄';bd=pl+(as?' <small>↔ '+as+'</small>':'');}
    else if(t==='var'){ic='VAR';}
    return {home:!!(e.team&&e.team.id===(th.id||_md.homeId)),min:(tm.elapsed!=null?tm.elapsed:'?')+(tm.extra?'+'+tm.extra:'')+"'",icon:ic,body:bd};
  }))+'</div>';

  // Statistici din teren
  var sts=fix.statistics||[],gs=function(i,t){var a=sts[i]&&sts[i].statistics,e=Array.isArray(a)&&a.find(function(s){return s.type===t;});return e?e.value:null;};
  var sx=[['Posesie','Ball Possession',mdxPct],['Șuturi pe poartă','Shots on Goal'],['Șuturi pe lângă','Shots off Goal'],['Total șuturi','Total Shots'],['Atacuri periculoase','Dangerous Attacks'],['Cornere','Corner Kicks'],['Faulturi','Fouls'],['Cartonașe galbene','Yellow Cards'],['xG','expected_goals',mdxF2]]
    .map(function(s){return mdxDuel(s[0],gs(0,s[1]),gs(1,s[1]),s[2]);}).join('');
  if(!gs(0,'expected_goals')&&!gs(1,'expected_goals')){
    var eh=(parseFloat(gs(0,'Shots on Goal'))||0)*0.35,ea=(parseFloat(gs(1,'Shots on Goal'))||0)*0.35;
    if(eh||ea)sx+=mdxDuel('xG estimat',eh,ea,mdxF2);
  }
  if(sx)out+='<div class="md-section">'+mdxH('Statistici')+sx+'</div>';

  out+='</div><div>'+mdxH2H(en.h2hForm);

  // Detalii (strânse)
  var det='';
  if(moved&&(base||win))det+=mdxFold('pre','Estimarea dinainte de meci',stale?'incompletă':'','<div class="mdx-n">Făcută înainte de start, pentru tot meciul. Acum contează cifrele de sus.</div>'+(stale?'':base+mdxBar(hn+' marchează',pp.homeScoreRate)+mdxBar(an+' marchează',pp.awayScoreRate)+win));
  if(cs!=null){
    var bd=en.breakdown||{},cf=[['Poisson',bd.poisson],['Formă',bd.forma],['Meciuri directe',bd.h2h],['Live',bd.live],['Consistență',bd.consistenta],['Puterea echipelor',bd.putereEchipe]].filter(function(x){return x[1]!=null;}).map(function(x){return mdxBar(x[0],x[1]);}).join('');
    if(bd.h2h==null)cf+=mdxRow('Meciuri directe','date insuficiente');
    det+=mdxFold('cs','De ce '+cs+'% încredere',en.eloAdjusted?'ajustat cu ELO':'',cf+mdxFactors(en));
  }
  if(en.teamStrengthHome>0||en.teamStrengthAway>0){
    var p1=en.teamStrengthHome>0?en.teamStrengthHome:null,p2=en.teamStrengthAway>0?en.teamStrengthAway:null;
    det+=mdxFold('pw','Puterea echipelor',(p1||'—')+' – '+(p2||'—'),mdxBar(hn,p1,{raw:1})+mdxBar(an,p2,{raw:1})+(p1<40||p2<40?'<div class="mdx-n">Sub 40 înseamnă de obicei că avem puține date despre jucători.</div>':''));
  }
  det+=mdxPattern(live,sh,mn,hg,ag,fk,rc);
  if(!ft)det+=mdxFold('mc','Simulare','scoruri și minute','<div id="mdx-mc">'+mdxSimHtml()+'</div>');
  var sp=[['Cartonașe peste 3.5',pp.cardsOver35],['Cartonașe peste 4.5',pp.cardsOver45],['Cornere peste 8.5',pp.cornersOver85],['Cornere peste 9.5',pp.cornersOver95]].filter(function(x){return x[1]>0;});
  if(sp.length)det+=mdxFold('sp','Cartonașe și cornere',sp.length===1?'o piață':sp.length+' piețe',sp.map(function(x){return mdxBar(x[0],x[1]);}).join(''));
  if(en.leagueStats){
    var ls=en.leagueStats;
    det+=mdxFold('lg','Liga',ls.avg_goals_per_match!=null?mdxDec(ls.avg_goals_per_match,2)+' goluri / meci':'',mdxRow('Tip',{open:'Deschisă',closed:'Închisă',aggressive:'Agresivă'}[ls.league_type]||'Echilibrată')+mdxBar('Over 1.5',ls.pct_over_15)+mdxBar('Over 2.5',ls.pct_over_25)+mdxBar('GG',ls.pct_gg));
  }
  det+=mdxReferee(fx.referee,en.refereeStats)+mdxVenue(fx);
  if(det)out+='<div class="md-section">'+mdxH('Detalii')+det+'</div>';
  out+='</div></div>';
  document.getElementById('md-body').innerHTML=out;
  if(hasPm&&!ft)mdxPrice(fk,hg+ag);
}
// Prețul liniei curente, cerut la deschidere (apoi îl ține _pmLiveTick, la 5 s)
var _mdxPxAsk='';
function mdxPrice(fk,g){
  var k=fk+':'+g;if(_pmLiveC(fk,g)!=null||_mdxPxAsk===k)return;_mdxPxAsk=k;
  fetch('/api/polymarket-prices?ids='+k).then(function(r){return r.json();}).then(function(d){
    var p=d&&d.ok&&d.prices&&d.prices[fk];if(!p)return;
    window._pmLivePxMap[fk]={g:p.g||0,c:p.lc==null?null:p.lc};_pmLivePaint();
  }).catch(function(){}).then(function(){setTimeout(function(){if(_mdxPxAsk===k)_mdxPxAsk='';},5000);});
}
// Simularea Monte Carlo (/api/simulate, 10.000 de meciuri): pornește doar când deschizi secțiunea
var _mdxSim={};
function mdxSimLoad(){
  var id=_md.fixtureId,c=_mdxSim[id],lg=_md.data&&_md.data.fixture&&_md.data.fixture.league;
  if(c&&(c.busy||(c.d&&Date.now()-c.at<120000)))return;
  _mdxSim[id]=c={busy:true,d:c&&c.d};
  var paint=function(){var e=document.getElementById('mdx-mc');if(e&&_md.fixtureId===id)e.innerHTML=mdxSimHtml();};
  paint();
  fetch('/api/simulate?fixture_id='+id+'&home_id='+_md.homeId+'&away_id='+_md.awayId+'&league_id='+(lg&&lg.id||0)).then(function(r){return r.json();}).then(function(d){
    if(d.error||!d.simulation)throw 0;_mdxSim[id]={d:d.simulation,at:Date.now()};
  }).catch(function(){_mdxSim[id]={err:true};}).then(paint);
}
function mdxSimHtml(){
  var c=_mdxSim[_md.fixtureId]||{},s=c.d,T={c:'#14f5d4'};
  if(!s)return '<div class="mdx-n">'+(c.err?'Simularea nu a mers. Închide secțiunea și deschide-o din nou.':'Se simulează 10.000 de meciuri…')+'</div>';
  var g=Object.entries(s.goalMinuteDistribution||s.goalTiming||{}),o=mdxH(s.isLive?'Scor final probabil':'Scoruri probabile')+(s.scoreDistribution||[]).slice(0,5).map(function(x){return mdxBar(htmlEsc(String(x.score).replace('-',' – ')),x.prob,T);}).join('');
  if(g.length)o+=mdxH('Când se dau golurile',s.goalMinuteCount?'din '+s.goalMinuteCount+' de goluri':'')+g.map(function(x){return mdxBar('Minutele '+htmlEsc(x[0].replace('-','–')),x[1],T);}).join('');
  return o+'<div class="mdx-n">Simularea are formula ei, de aceea poate diferi puțin de cifrele de sus, făcute din λ v2.</div>';
}
// Ce a mișcat estimarea (date deja calculate de enrich)
function mdxFactors(en){
  var r=[],fm=function(f){var v=Math.round((f-1)*100);return (v>=0?'+':'')+v+'%';},ha=function(x){return 'gazde '+fm(x.h)+' · oaspeți '+fm(x.a);};
  var ts=_msParseHA(en._topScorerFactor),il=_msParseHA(en._injuryLambda),mt=String(en._venueMeteoImpact||''),alt=Number(en._venueAltitude),b=en.breakdown||{};
  if(ts)r.push(['Golgheteri',ha(ts)]);
  if(il&&(il.h<0.99||il.a<0.99))r.push(['Accidentați',ha(il)]);
  if(mt)r.push(['Stadion',htmlEsc(mt.replace(/altitude_extreme/g,'altitudine extremă').replace(/altitude_high/g,'altitudine mare').replace(/altitude_mid/g,'altitudine medie').replace(/artificial_turf/g,'gazon artificial'))]);
  if(en._venueSurface==='artificial'&&mt.indexOf('artificial')<0)r.push(['Gazon','artificial']);
  if(isFinite(alt)&&alt>1500&&mt.indexOf('altitude')<0)r.push(['Altitudine',alt+' m']);
  if(en._coachImpact)r.push(['Antrenori','luați în calcul']);
  if(b.injuries&&b.injuries.note)r.push(['Absențe',htmlEsc(b.injuries.note)]);
  if(b.squads&&b.squads.penalty<0)r.push(['Lot incomplet','gazde '+b.squads.home+' · oaspeți '+b.squads.away+' ('+b.squads.penalty+' pp)']);
  return r.map(function(x){return mdxRow(x[0],x[1]);}).join('');
}
function redTxt(r){var t=function(n,w){return n?w+' în '+(11-n):'';};return [t(r[0],'gazdele'),t(r[1],'oaspeții')].filter(Boolean).join(', ');}
function mdxPattern(live,sh,mn,hg,ag,fk,reds){
  if(!live)return '';
  if(!calibLiveFresh()){loadCalibLive(function(){if(_md.tabIdx===0&&String(_md.fixtureId)===fk)mdRender();});if(!_calibCache)return '';}
  var r=liveHistoryLam(liveHistoryAt(_calibCache,sh,mn,hg,ag),hg,ag,_lamBase(fk),reds);
  if(!r)return '';
  var g=hg+ag,v=function(p){return p<1?'sub 1%':p>99?'peste 99%':Math.round(p)+'%';},h='',n2=r.n%100;
  [[0,'încă un gol'],[1,'încă două goluri'],[2,'încă trei goluri']].forEach(function(x){var p=r['over'+(g+x[0])+'5'];if(p!=null)h+=mdxRow('Over '+(g+x[0])+'.5 · '+x[1],'<span style="color:'+mdxCol(p)+'">'+v(p)+'</span>');});
  if(r.gg!=null)h+=mdxRow('Au marcat ambele echipe'+(r.reds?' · '+redTxt(r.reds):''),'<span style="color:'+mdxCol(r.gg)+'">'+v(r.gg)+'</span>');
  return mdxFold('pt','Meciuri asemănătoare',r['over'+g+'5']!=null?'gol '+v(r['over'+g+'5']):'',
    '<div class="mdx-n">'+r.n.toLocaleString('ro-RO')+(r.n>=20&&(n2===0||n2>=20)?' de':'')+' meciuri din istoric erau '+hg+' – '+ag+(sh==='HT'?' la pauză':' în minutul '+r.min)+'.'+(r.lam?' Potrivit la λ '+r.lam.toFixed(2)+', până la final:':' Până la final:')+'</div>'+h
    +'<div class="mdx-n">'+(r.lam?'Pornim de la toate meciurile din istoric, apoi urcăm sau coborâm șansa după λ-ul acestui meci.':'Intră toate meciurile, indiferent de echipe. Meciul nu are λ.')+(r.reds?' Cartonașul roșu schimbă doar „Au marcat ambele”: la totalul de goluri, în istoric, nu ajută la estimare.':'')+'</div>');
}
function mdxReferee(name,rs){
  var ok=rs&&Number(rs.total_matches)>=5,h='',f=function(v){return mdxDec(v||0,1)+' / meci';};
  if(ok){
    var y=parseFloat(rs.avg_yellow_cards||0),g=parseFloat(rs.avg_goals||0),t=[];
    h=mdxRow('Stil',{strict:'Strict',lenient:'Permisiv',open:'Ofensiv',high_scorer:'Ofensiv',closed:'Defensiv',low_scorer:'Defensiv'}[rs.referee_style]||'Neutru')+mdxRow('Goluri',f(rs.avg_goals))+mdxRow('Cartonașe galbene',f(rs.avg_yellow_cards))+mdxRow('Cartonașe roșii',f(rs.avg_red_cards));
    if(rs.avg_corners!=null)h+=mdxRow('Cornere',f(rs.avg_corners));
    if(rs.avg_penalties!=null)h+=mdxRow('Penalty-uri',f(rs.avg_penalties));
    if(y>4.5)t.push('Arbitru sever: intervine des, echipele agresive sunt dezavantajate.');else if(y<2.5)t.push('Arbitru permisiv: lasă jocul să curgă, meciurile tind spre mai multe goluri.');
    if(g>2.8)t.push('Over 2.5 are istoric bun cu acest arbitru.');
    if(parseFloat(rs.pct_gg||0)>55)t.push('În meciurile lui marchează des ambele echipe.');
    if(t.length)h+='<div class="mdx-n">'+t.join('<br>')+'</div>';
  }else h=mdxRow('Statistici','nu avem destule meciuri');
  return mdxFold('rf','Arbitru',name?htmlEsc(String(name).split(',')[0]):'necunoscut',h);
}
function mdxVenue(fx){
  var fid=_md.fixtureId,vn=fx.venue||{},c=_venueWeatherCache[fid];
  if(!c&&vn.id&&fx.date&&!(Date.now()-_venueAsked[fid]<60000)){
    _venueAsked[fid]=Date.now();
    fetch('/api/venue-weather?venue_id='+vn.id+'&dt='+encodeURIComponent(fx.date)).then(function(r){return r.json();}).then(function(d){
      if(!d||d.error)return;_venueWeatherCache[fid]=d;
      if(_md.fixtureId===fid&&_md.tabIdx===0)mdRender();
    }).catch(function(){});
  }
  var v=c&&c.venue,w=c&&c.weather,name=v&&v.name||vn.name,city=v&&v.city||vn.city;
  if(!name&&!city&&!w)return '';
  var h='';
  if(name)h+=mdxRow('Stadion',htmlEsc(name));
  if(city)h+=mdxRow('Oraș',htmlEsc(city)+(v&&v.country?', '+htmlEsc(v.country):''));
  if(v&&Number(v.capacity)>0)h+=mdxRow('Capacitate',Number(v.capacity).toLocaleString('ro-RO')+' locuri');
  if(v&&v.surface)h+=mdxRow('Teren',v.surface==='artificial'?'gazon artificial':v.surface==='grass'?'gazon natural':htmlEsc(v.surface));
  if(w){
    h+=mdxRow('Vremea la ora meciului',htmlEsc(w.description||'—'))+(w.temperature!=null?mdxRow('Temperatură',w.temperature+'°C'):'')+mdxRow('Vânt',w.wind+' km/h')+mdxRow('Precipitații',w.precipitation+' mm');
    if(w.influence&&w.influence.length)h+='<div class="mdx-n">'+w.influence.map(function(x){return htmlEsc(x);}).join('<br>')+'</div>';
  }else h+=mdxRow('Vremea',c?'indisponibilă':'se încarcă…');
  return mdxFold('vn','Stadion și vreme',w&&w.temperature!=null?w.temperature+'°C':htmlEsc(city||''),h);
}

// ── FORMAȚII ─────────────────────────────────────────────────
function mdRenderFormatii(d){
  var body=document.getElementById('md-body'),l=d.lineups||[],nm=mdxNames(d),sh=mdxStatus(d);
  if(!l.length){
    var co=d.coaches||{},h='';
    if(co.home&&co.home.name||co.away&&co.away.name)h='<div class="md-section">'+mdxH('Antrenori')+mdxRow(htmlEsc(nm[0]),htmlEsc(co.home&&co.home.name||'—'))+mdxRow(htmlEsc(nm[1]),htmlEsc(co.away&&co.away.name||'—'))+'</div>';
    body.innerHTML=h+mdxEmpty('Formațiile nu au apărut',MDX_FT.indexOf(sh)>=0?'Nu au fost transmise pentru acest meci.':MDX_LIVE.indexOf(sh)>=0?'Nu se transmit pentru această competiție.':'Apar de obicei cu o oră înainte de start.');
    return;
  }
  var row=function(p){
    var pl=p.player||{},m=(d.players||[]).find(function(x){return x.id===pl.id;}),r=m&&m.rating;
    return '<div class="mdx-p"><small>'+(pl.number||'')+'</small><span>'+htmlEsc(pl.name||'?')+'</span>'+mdxRate(r)+'</div>';
  };
  body.innerHTML='<div class="mdx-c">'+l.map(function(t,i){
    var s=t.substitutes||[];
    return '<div class="md-section">'+mdxH(htmlEsc(t.team&&t.team.name||'?'),htmlEsc(t.formation||'')+(t.coach&&t.coach.name?' · '+htmlEsc(t.coach.name):''))
      +(t.startXI||[]).map(row).join('')+(s.length?mdxFold('sub'+i,'Rezerve',s.length,s.map(row).join('')):'')+'</div>';
  }).join('')+'</div>';
}
function mdxRate(r){return r?'<b class="mdx-r" style="color:'+(r>=7.5?'#22c55e':r>=6.5?'#f59e0b':'#ff6b78')+'">'+Number(r).toFixed(1)+'</b>':'';}

// ── JUCĂTORI ─────────────────────────────────────────────────
function mdRenderJucatori(d){
  var body=document.getElementById('md-body'),sh=mdxStatus(d),l=(d.players||[]).slice(0,20).filter(function(p){return p.rating||p.goals||p.assists;});
  if(!l.length){
    body.innerHTML=mdxEmpty('Fără note încă',MDX_FT.indexOf(sh)>=0?'Statisticile jucătorilor nu au fost transmise pentru acest meci.':MDX_LIVE.indexOf(sh)>=0?'Nu se transmit pentru această competiție.':'Notele și statisticile jucătorilor apar după ce începe meciul.');
    return;
  }
  body.innerHTML='<div class="md-section">'+mdxH('Jucători','după notă')+l.map(function(p){
    var s=[];
    if(p.goals)s.push('<b>'+p.goals+(p.goals===1?' gol':' goluri')+'</b>');
    if(p.assists)s.push('<b>'+p.assists+(p.assists===1?' pasă de gol':' pase de gol')+'</b>');
    if(p.shots_total!=null)s.push('șuturi '+p.shots_total+' ('+(p.shots_on_target||0)+' pe poartă)');
    if(p.passAcc)s.push('pase '+p.passAcc+'%');
    if(p.dribbles)s.push('driblinguri '+p.dribbles);
    if(p.yellowCards)s.push('galben');if(p.redCards)s.push('roșu');
    s.push(p.minutes+' min');
    return '<div class="mdx-p j"><div><span>'+htmlEsc(p.name||'?')+'</span><small>'+htmlEsc(p.teamName||'')+(p.position?' · '+htmlEsc(({G:'portar',D:'fundaș',M:'mijlocaș',F:'atacant'})[p.position]||p.position):'')+'</small><p>'+s.join(' · ')+'</p></div>'+mdxRate(p.rating)+'</div>';
  }).join('')+'</div>';
}

// ── FORMĂ ────────────────────────────────────────────────────
function mdRenderForma(d){
  var en=d.enrich||{},mg=_mdEnMerged(d),nm=mdxNames(d);
  var sec=function(n,f){
    f=f||[];var c={W:0,D:0,L:0};f.forEach(function(x){c[c[x.result]!=null?x.result:'D']++;});
    return '<div class="md-section">'+mdxH(htmlEsc(n),f.length?c.W+' V · '+c.D+' E · '+c.L+' Î':'')+(f.length?f.map(function(x){
      return '<div class="md-form-row"><div class="md-form-badge '+(x.result||'D')+'">'+mdxRes(x.result)+'</div><div class="md-form-score">'+htmlEsc(String(x.score||'').replace('-',' – '))+'</div><div class="md-form-opp">'+(x.opponent&&x.opponent!=='?'?htmlEsc(x.opponent):'adversar necunoscut')+(x.home!=null?'<small>'+(x.home?'acasă':'deplasare')+'</small>':'')+'</div><div class="md-form-date">'+mdxDate(x.date)+'</div></div>';
    }).join(''):'<div class="mdx-n">Nu avem meciuri terminate.</div>')+'</div>';
  };
  var out='<div class="mdx-c">'+sec(nm[0],en.homeForm)+sec(nm[1],en.awayForm)+'</div>'+mdxH2H(mg.h2hForm&&mg.h2hForm.length?mg.h2hForm:en.h2hForm);
  if(en.h2hSample>0&&en.h2hOver15!=null)out+='<div class="md-section">'+mdxH('Goluri în meciurile directe',en.h2hSample+(en.h2hSample===1?' meci':' meciuri'))+mdxBar('Over 1.5',en.h2hOver15)+mdxBar('GG',en.h2hGG)+'</div>';
  document.getElementById('md-body').innerHTML=out;
}

// ── STATISTICI ───────────────────────────────────────────────
function mdRenderStatistici(d){
  var ms=d.matchStats||{},H=ms.home,A=ms.away,body=document.getElementById('md-body'),nm=mdxNames(d),sh=mdxStatus(d);
  if(!H&&!A){body.innerHTML=mdxEmpty('Fără statistici încă',MDX_FT.indexOf(sh)>=0?'Statisticile nu au fost colectate pentru acest meci.':MDX_LIVE.indexOf(sh)>=0?'Cele din timpul meciului sunt în Sumar. Aici apar după final.':'Apar după ce se termină meciul.');return;}
  H=H||{};A=A||{};
  var sec=function(t,l){var h=l.map(function(x){return mdxDuel(x[0],H[x[1]],A[x[1]],x[2]);}).join('');return h?'<div class="md-section">'+mdxH(t)+h+'</div>':'';};
  body.innerHTML='<div class="mdx-vs"><b>'+htmlEsc(H.team_name||nm[0])+'</b><b>'+htmlEsc(A.team_name||nm[1])+'</b></div>'
    +sec('Atac',[['xG','expected_goals',mdxF2],['Șuturi','shots_total'],['Șuturi pe poartă','shots_on_goal'],['Din careu','shots_insidebox'],['Din afara careului','shots_outsidebox'],['Șuturi blocate','blocked_shots'],['Cornere','corner_kicks'],['Ofsaiduri','offsides']])
    +sec('Posesie și pase',[['Posesie','ball_possession',mdxPct],['Pase','total_passes'],['Pase precise','passes_accurate'],['Precizie','pass_percentage',mdxPct]])
    +sec('Apărare',[['Intervenții portar','goalkeeper_saves'],['Faulturi','fouls'],['Cartonașe galbene','yellow_cards'],['Cartonașe roșii','red_cards']]);
}

// ── CLASAMENT ────────────────────────────────────────────────
function mdxTable(rows,ids){
  return '<div class="mdx-sc"><table class="standings-tbl"><thead><tr><th>#</th><th class="tn">Echipă</th><th>J</th><th>V</th><th>E</th><th>Î</th><th>Gol</th><th>Pct</th></tr></thead><tbody>'+rows.map(function(r){
    var me=ids.indexOf(Number(r.team_id))>=0;
    return '<tr'+(me?' class="me"':'')+'><td>'+r.rank+'</td><td class="tn"><span>'+(r.team_logo&&!fixLogo(r.team_logo)?teamLogo(null,r.team_name,0,20):r.team_logo?'<img src="'+htmlEsc(fixLogo(r.team_logo))+'" width="20" height="20" alt="" onerror="this.style.visibility=\'hidden\'">':'')+'<em>'+htmlEsc(r.team_name||'')+'</em></span></td><td>'+r.played+'</td><td>'+r.win+'</td><td>'+r.draw+'</td><td>'+r.lose+'</td><td>'+r.goals_for+':'+r.goals_against+'</td><td class="pt">'+r.points+'</td></tr>';
  }).join('')+'</tbody></table></div>';
}
async function mdRenderClasament(d){
  var body=document.getElementById('md-body'),fid=_md.fixtureId,fix=d.fixture||{},lg=fix.league||{},t=fix.teams||{},hid=Number(t.home&&t.home.id||_md.homeId),aid=Number(t.away&&t.away.id||_md.awayId);
  if(!lg.id){body.innerHTML=mdxEmpty('Fără clasament','Liga nu a putut fi identificată.');return;}
  var now=new Date(),season=lg.season||(now.getMonth()<6?now.getFullYear()-1:now.getFullYear()),key=lg.id+'_'+season+'_'+hid;   // cu echipa în cheie: la cupe, fiecare meci are altă grupă
  if(!_standingsCache[key]){
    body.innerHTML='<div class="spinner"><div class="spin"></div></div>';
    var err=null;
    try{
      var r=await(await fetch('/api/standings-data?league='+lg.id+'&season='+season+'&hid='+hid+'&aid='+aid)).json();
      if(r.error)throw new Error(r.error);
      _standingsCache[key]=r;
    }catch(e){err=e;}
    if(_md.tabIdx!==4||_md.fixtureId!==fid)return;   // între timp s-a ales altă filă sau alt meci
    if(err){body.innerHTML=mdxEmpty('Clasamentul nu s-a încărcat',htmlEsc(err.message));return;}
  }
  var sd=_standingsCache[key],rows=sd.standings||[];
  if(!rows.length){body.innerHTML=mdxEmpty('Fără clasament','Nu e disponibil pentru această competiție.');return;}
  body.innerHTML='<div class="md-section">'+mdxH(htmlEsc(sd.source==='group'&&sd.groupName||lg.name||'Clasament'),'sezon '+season)+mdxTable(rows,[hid,aid])+'</div>';
}
