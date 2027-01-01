// node train/calibrate.js P games ms: does a predicted win chance match how often that player goes on to win? Prints the best scale.
const {G, rng, loadNet, opening, pool} = require('./lib.js'),
  cfg = require('../src/nets.json');
if (process.argv[2][0] === '{') {
  const a = JSON.parse(process.argv[2]),
    rnd = rng(a.seed),
    e = new G.Searcher(a.P, loadNet(cfg[a.P], a.P), cfg.opts[a.P]);
  for (let g = 0; g < a.games; g++) {
    let s = opening(a.P, e, rnd, 4 + Math.floor(rnd() * 10), 0.8);
    const L = [],
      seen = new Set();
    while (s.winner < 0 && s.ply < 300) {
      const r = e.think(s, {ms: a.ms, avoid: seen}).lines[0];
      if (!r) {
        s = G.pass(s);
        continue;
      }
      if (Math.abs(r.score) < G.WINISH && rnd() < 0.3) L.push([r.score / G.S, s.turn]);
      seen.add(G.hashOf(s));
      s = G.play(s, r.move);
    }
    if (s.winner >= 0) process.send(L.map(([v, t]) => [v, +(t === s.winner)]));
  }
} else {
  const [P, games, ms] = process.argv.slice(2).map(Number),
    W = +(process.env.W || 6);
  pool(
    __filename,
    Array.from({length: W}, (_, i) => ({P, ms, games: Math.ceil(games / W), seed: 77 + i * 1013})),
  ).then((r) => {
    const X = r.flat(2),
      sg = (v) => 1 / (1 + Math.exp(-v)),
      loss = (k) => X.reduce((t, [v, y]) => t - Math.log(Math.max(1e-9, y ? sg(k * v) : 1 - sg(k * v))), 0) / X.length;
    let best = 1;
    for (let k = 0.2; k < 5; k += 0.02) if (loss(k) < loss(best)) best = k;
    console.log(
      `P${P}: ${X.length} positions, ${r.flat().length} games. best scale ${best.toFixed(2)} (loss ${loss(best).toFixed(4)}, unscaled ${loss(1).toFixed(4)})`,
    );
    const B = Array.from({length: 10}, () => [0, 0, 0]);
    for (const [v, y] of X) {
      const p = sg(best * v),
        b = B[Math.min(9, Math.floor(p * 10))];
      b[0] += p;
      b[1] += y;
      b[2]++;
    }
    console.log(
      B.map((b, i) =>
        b[2] > 20
          ? `says ${((b[0] / b[2]) * 100).toFixed(0)}% -> wins ${((b[1] / b[2]) * 100).toFixed(0)}% (${b[2]})`
          : '',
      )
        .filter(Boolean)
        .join('\n'),
    );
  });
}
