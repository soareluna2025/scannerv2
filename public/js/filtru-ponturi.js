// Filtrul din Ponturi, containerul „Toate". O singură sursă, ca să nu difere niciodată: îl citesc ecranul (app-state.js, transmit.js)
// și serverul (api/utils/transmit-core.js, care pe Automat pune singur în Alese ce trece de el).
(function(g){
  // Din over05_exclusions.json: id ligă -> 1 = ligă cu risc 0–0, 2 = cupă.
  g.pontKinds=function(d){
    var o={};(d.cups||[]).forEach(function(id){o[id]=2;});(d.risk_leagues||[]).forEach(function(id){o[id]=1;});return o;
  };
  // p = { lambda_total, league_id }; f = { min, noCups, noRisk }
  g.pontPasses=function(p,f,kinds){
    var k=kinds[p.league_id];return p.lambda_total>=f.min&&!(f.noCups&&k===2)&&!(f.noRisk&&k===1);
  };
})(typeof window!=='undefined'?window:globalThis);
