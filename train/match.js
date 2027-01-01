// node train/match.js P games ms netA netB [optsA json] [optsB json]: A vs B from paired random openings
const {G, rng, loadNet, opening, pool} = require('./lib.js');
if (process.argv[2][0] === '{') {
  const a = JSON.parse(process.argv[2]),
    {P} = a,
    rnd = rng(a.seed),
    mk = (n, o) => new G.Searcher(P, loadNet(n, P), {ttBits: 18, ...o});
  const E = [mk(a.A, a.oA), mk(a.B, a.oB)],
    book = new G.Searcher(P, null, {ttBits: 8});
  for (let g = 0; g < a.games; g++) {
    const start = opening(P, book, rnd, 4 + Math.floor(rnd() * 8), 0.6),
      odd = g & 1;
    for (let k = 0; k < P; k++) {
      // every seating of the same opening
      const seat = P === 2 ? [k, 1 - k] : [0, 1, 2].map((i) => (((i + k) % 3 === 0) === !odd ? 0 : 1));
      let s = start;
      const seen = new Set();
      let d = [0, 0],
        c = [0, 0];
      while (s.winner < 0 && s.ply < 300) {
        const w = seat[s.turn],
          r = E[w].think(s, {...(a.ms > 0 ? {ms: a.ms} : {depth: -a.ms}), avoid: seen});
        d[w] += r.depth;
        c[w]++;
        seen.add(G.hashOf(s));
        s = r.lines.length ? G.play(s, r.lines[0].move) : G.pass(s);
      }
      const nA = seat.filter((x) => !x).length;
      process.send({
        won: s.winner < 0 ? 0.5 : seat[s.winner] ? 0 : 1,
        exp: nA / P,
        d: [d[0] / c[0], d[1] / c[1]],
        cap: s.winner < 0 ? 1 : 0,
      });
    }
  }
} else {
  const [P, games, ms, A, B, oA, oB] = process.argv.slice(2),
    own = JSON.stringify(require('../src/nets.json').opts[P]),
    W = +(process.env.W || 6);
  const jobs = Array.from({length: W}, (_, i) => ({
    P: +P,
    games: Math.ceil(games / P / W),
    ms: +ms,
    A,
    B,
    oA: JSON.parse(oA || own),
    oB: JSON.parse(oB || own),
    seed: 1000 + i * 7919 + (+process.env.SEED || 0),
  }));
  pool(__filename, jobs).then((r) => {
    const f = r.flat(),
      n = f.length,
      w = f.reduce((a, b) => a + b.won, 0),
      e = f.reduce((a, b) => a + b.exp, 0),
      dv = (i) => (f.reduce((a, b) => a + b.d[i], 0) / n).toFixed(1);
    const p = w / n,
      se = Math.sqrt((p * (1 - p)) / n);
    console.log(
      `P${P} ${ms > 0 ? ms + 'ms' : 'd' + -ms} | ${A} ${oA || ''} vs ${B} ${oB || ''}: A won ${w}/${n} = ${(p * 100).toFixed(1)}% (even = ${((e / n) * 100).toFixed(1)}%, +-${(se * 196).toFixed(1)}) depth ${dv(0)} v ${dv(1)}${f.some((x) => x.cap) ? ' capped ' + f.filter((x) => x.cap).length : ''}`,
    );
  });
}
