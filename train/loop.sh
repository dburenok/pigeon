#!/bin/bash
# train/loop.sh P tag gens positions startNet H: self-play, train, match. A new net is kept only if it scores at least even.
# env: OPTS search options for self-play and matches, W processes, DEPTH self-play depth, MD match depth
set -e; cd "$(dirname "$0")/.."; P=$1 tag=$2 gens=$3 n=$4 best=$5; export H=${6:-64} W=${W:-4} OPTS=${OPTS:-'{}'}
mkdir -p train/data train/nets; data=""
for g in $(seq 1 $gens); do
  d=train/data/p${P}$tag$g; new=train/nets/p${P}$tag$g.net
  node train/datagen.js $P $best $n ${DEPTH:-3} $d; data="$d $data"
  INIT=$best EPOCHS=${EPOCHS:-8} python3 train/train.py $P $H $new $(echo $data | cut -d' ' -f1-3) | tail -2
  r=$(node train/match.js $P ${GAMES:-240} -${MD:-4} $new $best "$OPTS" "$OPTS"); echo "$r"
  # keep the new net when its score is at least the "even" figure
  if echo "$r" | node -e 'const t=require("fs").readFileSync(0,"utf8"),a=+t.match(/= ([\d.]+)% \(even/)[1],e=+t.match(/even = ([\d.]+)/)[1];process.exit(a>=e?0:1)'; then best=$new; echo "KEEP $best"; else echo "REJECT $new, still $best"; fi
done
echo "BEST $best"
