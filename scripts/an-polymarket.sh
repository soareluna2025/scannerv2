#!/bin/bash
# Simularea pe un an (Vlad, 02.01.2027). Ruleaza dintr-o copie in /tmp, in fundal; nu atinge aplicatia si nu scrie in baza.
# Prima rulare porneste, urmatoarele arata unde a ajuns sau rezultatul.
set -u
COD=$(cd "$(dirname "$0")/.." && pwd); OUT=/tmp/an-polymarket; APP=${APP_DIR:-/root/scannerv2}
mkdir -p $OUT; ln -sfn $APP/node_modules $COD/node_modules
if [ -f $OUT/rezultat.txt ] && grep -q GATA $OUT/rezultat.txt; then
  [ "${1:-}" = raport ] && { cd $COD && nice -n 15 node scripts/an-polymarket.mjs raport $APP/.env > $OUT/rezultat.txt 2>&1; }
  cat $OUT/rezultat.txt; exit
fi
if [ -f $OUT/pid ] && kill -0 "$(cat $OUT/pid)" 2>/dev/null; then echo "INCA LUCREAZA:"; tail -n 4 $OUT/mers.txt; exit; fi
cat > $OUT/porneste.sh <<S
cd $COD && set -a && . $APP/.env && set +a
[ -s $OUT/lambda.csv ] || python3 ml/an_lambda.py $OUT/lambda.csv "\$(date -u -d '366 days ago' +%F)" || exit 1
node scripts/an-polymarket.mjs strange $APP/.env && node scripts/an-polymarket.mjs raport $APP/.env > $OUT/rezultat.txt 2>&1 && echo "TERMINAT: ruleaza inca o data comanda ca sa vezi rezultatul" || { echo OPRIT; tail -n 5 $OUT/rezultat.txt; }
S
nohup nice -n 15 setsid bash $OUT/porneste.sh > $OUT/mers.txt 2>&1 < /dev/null &
echo $! > $OUT/pid
for i in $(seq 1 ${WAIT:-20}); do sleep 5; kill -0 "$(cat $OUT/pid)" 2>/dev/null || break; done
echo "PORNIT. Pana acum:"; cat $OUT/mers.txt | tail -n 15
