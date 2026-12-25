// Ecran lat (de la 1024px): meniul în stânga, lista la mijloc, meciul ales în dreapta. Aranjarea e în public/css/desktop.css.
// Sub 1024px nu face nimic: telefonul rămâne cum e.
(function(){
  var mq=window.matchMedia('(min-width:1024px)'),$=function(i){return document.getElementById(i);};
  var shut={dp:function(){dpClose();},hs:function(){hsClose();},gen:function(){gen2Close();}};
  function closeAll(but){Object.keys(shut).forEach(function(k){var o=$(k==='gen'?'gen2-ov':k+'-overlay');if(k!==but&&o&&o.classList.contains('open'))shut[k]();});}
  // Meniul e mereu la vedere: ce deschizi din el închide pagina deschisă înainte
  function wrap(name,but){var f=window[name];if(typeof f!=='function')return;window[name]=function(){if(mq.matches)closeAll(but);return f.apply(this,arguments);};}
  wrap('setTab');wrap('dpOpen','dp');wrap('showHistoricModal','hs');wrap('gen2Open','gen');
  // Meciul ales rămâne marcat în listă și după ce lista se redesenează
  var st=document.head.appendChild(document.createElement('style')),mo=window.mdOpen;
  window.mdOpen=function(fid,hid,aid){
    if(mq.matches)tpClose();
    var r=mo.apply(this,arguments);
    if(Number(fid)&&hid&&aid)st.textContent='@media (min-width:1024px){[onclick^="mdOpen('+Number(fid)+',"],[onclick^="dpMatch('+Number(fid)+')"]{border-color:rgba(0,212,168,.75)!important;background:linear-gradient(135deg,rgba(0,212,168,.2),rgba(0,120,200,.08))!important}}';
    return r;
  };
  // Ce pagină e deschisă peste listă → meniul o arată ca activă
  function mark(){
    var o=$('dp-overlay').classList.contains('open')?'dp':$('hs-overlay').classList.contains('open')?'his':'';
    document.body.classList.toggle('dk-ov',!!o||$('gen2-ov').classList.contains('open'));
    $('nav-dp').classList.toggle('on',o==='dp');$('nav-his').classList.toggle('on',o==='his');
  }
  var ob=new MutationObserver(mark);['dp-overlay','hs-overlay','gen2-ov'].forEach(function(i){ob.observe($(i),{attributes:true,attributeFilter:['class']});});
})();
