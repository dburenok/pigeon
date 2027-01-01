// node train/datagen.js P net positions depth out
const {G, rng, loadNet, opening, pool, cpus} = require('./lib.js'),
  fs = require('node:fs'),
  C = require('../src/coach.js');
if (process.argv[2][0] === '{') {
  const a = JSON.parse(process.argv[2]),
    {P} = a,
    rnd = rng(a.seed),
    e = new G.Searcher(P, loadNet(a.net, P), {ttBits: 16, ...a.opts});
  const R = P * 10 + 8,
    buf = Buffer.alloc((a.positions + 1000) * R);
  let n = 0,
    games = 0,
    plies = 0,
    draws = 0;
  const t0 = Date.now();
  while (n < a.positions && !(a.secs && Date.now() - t0 > a.secs * 1000)) {
    // SECS: stop after a time limit, keep what there is
    let s = opening(P, e, rnd, Math.floor(rnd() * 14), 0.2 + rnd() * 0.8);
    const first = n,
      seen = new Set(),
      mixed = rnd() < (a.mix || 0),
      weak = Array.from({length: P}, () => (mixed && rnd() < 0.6 ? 2 + Math.floor(rnd() * 4) : -1));
    while (s.winner < 0 && s.ply < 260) {
      const d = a.depth + (rnd() < 0.25 ? 1 : 0),
        explore = rnd() < 0.06;
      const r = e.think(s, {depth: d, avoid: seen}),
        l = r.lines[0];
      if (!l) {
        s = G.pass(s);
        continue;
      }
      if (Math.abs(l.score) < G.WINISH && (!a.keep || rnd() < a.keep) && n < a.positions + 900) {
        const c = [0, 0, 0],
          o = n * R;
        for (let i = 0; i < 121; i++) {
          const p = s.board[i] - 1;
          if (p >= 0) buf[o + p * 10 + c[p]++] = i;
        }
        buf[o + P * 10] = s.turn;
        buf.writeFloatLE(l.score / G.S, o + P * 10 + 4);
        n++;
      }
      seen.add(G.hashOf(s));
      let m = l.move;
      if (explore) {
        const L = e.think(s, {depth: 1, all: true}).lines;
        m = L[Math.floor(rnd() * Math.min(8, L.length))].move;
      }
      if (weak[s.turn] >= 0) m = C.pickMove(e, s, weak[s.turn], seen, rnd);
      s = G.play(s, m);
    }
    if (s.winner < 0) {
      draws++;
      n = first;
      continue;
    }
    for (let i = first; i < n; i++) buf[i * R + P * 10 + 1] = weak.some((x) => x >= 0) ? 255 : s.winner;
    games++;
    plies += s.ply;
  }
  fs.writeFileSync(a.out, buf.subarray(0, n * R));
  process.send({n, games, plies, draws});
} else {
  const [P, net, positions, depth, out] = process.argv.slice(2),
    W = +(process.env.W || cpus),
    t = Date.now();
  const jobs = Array.from({length: W}, (_, i) => ({
    P: +P,
    net,
    positions: Math.ceil(positions / W),
    depth: +depth,
    keep: +(process.env.KEEP || 0),
    mix: +(process.env.MIX || 0),
    secs: +(process.env.SECS || 0),
    opts: require('../src/nets.json').opts[P],
    seed: (Date.now() & 0xffffff) + i * 7919,
    out: `${out}.${i}`,
  }));
  pool(__filename, jobs).then((r) => {
    const f = r.flat(),
      sum = (k) => f.reduce((a, b) => a + b[k], 0);
    console.log(
      `P${P} ${net}: ${sum('n')} positions, ${sum('games')} games, avg ${(sum('plies') / sum('games')).toFixed(1)} plies, ${sum('draws')} discarded, ${((Date.now() - t) / 1000).toFixed(0)}s`,
    );
  });
}
