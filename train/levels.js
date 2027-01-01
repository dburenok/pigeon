// node train/levels.js P games: each opponent level against the one below it
const {G, rng, loadNet, opening, pool} = require('./lib.js'),
  C = require('../src/coach.js'),
  cfg = require('../src/nets.json');
if (process.argv[2][0] === '{') {
  const a = JSON.parse(process.argv[2]),
    rnd = rng(a.seed),
    e = [0, 1].map(() => new G.Searcher(a.P, loadNet(cfg[a.P], a.P), {ttBits: 18, ...cfg.opts[a.P]}));
  let w = 0,
    n = 0,
    exp = 0;
  for (let g = 0; g < a.games; g++) {
    const start = opening(a.P, e[0], rnd, 2 + Math.floor(rnd() * 4), 0.8);
    for (let k = 0; k < a.P; k++) {
      const hi = (q) => (a.P === 2 ? q === k : ((q + k) % 3 === 0) === !(g & 1));
      let s = start;
      const seen = new Set();
      while (s.winner < 0 && s.ply < 300) {
        const m = C.pickMove(e[+hi(s.turn)], s, hi(s.turn) ? a.level : a.level - 1, seen, rnd);
        seen.add(G.hashOf(s));
        s = m === null ? G.pass(s) : G.play(s, m);
      }
      n++;
      w += s.winner < 0 ? 0.5 : +hi(s.winner);
      exp += [...Array(a.P).keys()].filter(hi).length / a.P;
    }
  }
  process.send({level: a.level, w, n, exp});
} else {
  const [P, games] = process.argv.slice(2).map(Number),
    only = process.argv[4] ? process.argv[4].split(',').map(Number) : [1, 2, 3, 4, 5, 6, 7];
  pool(
    __filename,
    only.map((level) => ({P, level, games: Math.ceil(games / P), seed: 5 + level})),
  ).then((r) =>
    r
      .flat()
      .sort((x, y) => x.level - y.level)
      .forEach((x) =>
        console.log(
          `P${P} ${C.LEVELS[x.level].name} beat ${C.LEVELS[x.level - 1].name}: ${x.w}/${x.n} = ${((x.w / x.n) * 100).toFixed(0)}% (even ${((x.exp / x.n) * 100).toFixed(0)}%)`,
        ),
      ),
  );
}
