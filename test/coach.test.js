const assert = require('node:assert'),
  test = require('node:test');
const G = require('../src/engine.js'),
  C = require('../src/coach.js'),
  {loadNet} = require('../train/lib.js'),
  cfg = require('../src/nets.json');
const eng = (P) => new G.Searcher(P, loadNet(cfg[P], P), {ttBits: 16, ...cfg.opts[P]});
const races = (() => {
  const e = eng(2),
    out = [];
  let seed = 3;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let g = 0; g < 8; g++) {
    let s = G.initial(2);
    for (let i = 0; i < 8; i++) {
      const L = G.legalMoves(s);
      s = G.play(s, L[Math.floor(rnd() * L.length)]);
    }
    const seen = new Set();
    while (s.winner < 0 && s.ply < 250) {
      if (C.isRace(s)) {
        out.push(s);
        break;
      }
      const r = e.think(s, {depth: 3, avoid: seen});
      seen.add(G.hashOf(s));
      s = G.play(s, r.lines[0].move);
    }
  }
  return out;
})();

test('race turn counts are achievable: the moves are legal and finish on the stated turn', () => {
  assert(races.length >= 4, 'enough races: ' + races.length);
  for (const s0 of races)
    for (const p of [0, 1]) {
      const r = C.raceTurns(s0, p, 500);
      let s = {...s0, turn: p};
      assert.equal(r.moves.length, r.turns);
      r.moves.forEach((m, i) => {
        assert(G.legalMoves(s, p).includes(m));
        s = {...G.play(s, m), turn: p};
        assert.equal(G.hasFinished(s, p), i === r.turns - 1);
      });
    }
});
test('the race solver is never slower than a much wider search by more than one turn', () => {
  let same = 0,
    n = 0;
  for (const s of races)
    for (const p of [0, 1]) {
      const a = C.raceTurns(s, p, 500).turns,
        b = C.raceTurns(s, p, 4000).turns;
      assert(a - b <= 1, `${a} vs ${b}`);
      same += a === b;
      n++;
    }
  console.log(`# race solver matched the wide search in ${same} of ${n}`);
});
test('explanations state facts that hold on the board', () => {
  for (const P of [2, 3]) {
    const e = eng(P);
    let s = G.initial(P);
    for (let i = 0; i < 50 && s.winner < 0; i++) {
      const m = e.think(s, {depth: 2}).lines[0].move,
        f = C.facts(s, m),
        t = C.explain(s, m),
        A = G.modes[P].adv[s.turn];
      assert.equal(f.gain, A[f.to] - A[f.from]);
      const said = t.match(/(\d+) rows? forward/);
      if (said) assert.equal(+said[1], f.gain);
      const next = t.match(/(\d+)-row jump for next turn/);
      if (next) {
        const n = {...G.play(s, m), turn: s.turn};
        assert.equal(+next[1], Math.max(...G.legalMoves(n).map((x) => A[x >> 7] - A[x & 127])));
      }
      assert(!/undefined|NaN/.test(t));
      s = G.play(s, m);
    }
  }
});
test('every level returns a legal move', () => {
  for (const P of [2, 3]) {
    const e = eng(P),
      s = G.play(G.initial(P), G.legalMoves(G.initial(P))[3]);
    for (let l = 0; l < C.LEVELS.length - 1; l++) assert(G.legalMoves(s).includes(C.pickMove(e, s, l, new Set())));
  }
});
