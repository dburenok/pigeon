const assert = require('node:assert'),
  test = require('node:test');
const {loadNet, loadShape} = require('../train/lib.js'),
  cfg = require('../src/nets.json'),
  G = require('../src/engine.js'),
  S = require('../src/shape.js');
const engine = (o) =>
  new S.Engine(loadShape(cfg.shape), new G.Searcher(3, loadNet(cfg[3], 3), {ttBits: 8, ...cfg.opts[3]}), o);
const sum = (a) => a.reduce((x, y) => x + y, 0),
  close = (a, b, e = 1e-4) => assert(Math.abs(a - b) < e, `${a} vs ${b}`);

test('a turned board gets the same answer: the net sees every player from their own side', () => {
  const e = engine();
  let s = G.initial(3);
  for (let i = 0; i < 20; i++) {
    const L = G.legalMoves(s);
    s = G.play(s, L[(i * 31) % L.length]);
  }
  const M = G.modes[3],
    look = (p) => {
      e.base.load(p);
      return e.evaluate(
        p,
        G.legalMoves(p).sort(
          (a, b) =>
            M.rot[p.turn][a & 127] * 128 + M.rot[p.turn][a >> 7] - M.rot[p.turn][b & 127] * 128 - M.rot[p.turn][b >> 7],
        ),
      );
    };
  const back = Array.from({length: 121}, (_, c) => M.rot[1].indexOf(c)),
    t = {...s, board: new Int8Array(121), turn: (s.turn + 1) % 3}; // turn the board one seat
  for (let c = 0; c < 121; c++) if (s.board[c]) t.board[back[c]] = (s.board[c] % 3) + 1;
  const a = look(s),
    b = look(t);
  a.prior.forEach((x, i) => close(x, b.prior[i]));
  for (let q = 0; q < 3; q++) close(a.value[q], b.value[(q + 1) % 3]);
});
test('suggestions are legal, best first, and chances add up', () => {
  const e = engine({sharpen: 1.8});
  let s = G.initial(3);
  for (let i = 0; i < 24; i++) {
    const r = e.think(s, {ms: 40, multi: 3}),
      legal = G.legalMoves(s);
    assert(r.lines.every((l) => legal.includes(l.move) && l.chance > 0 && l.chance < 1));
    for (const l of r.lines) {
      assert(l.chance <= r.lines[0].chance + 1e-9);
      let p = s;
      for (const m of l.pv) {
        assert(G.legalMoves(p).includes(m));
        p = G.play(p, m);
      }
    }
    close(sum(r.split), 1);
    s = G.play(s, r.lines[0].move);
  }
});
test('it takes a win in one, and a bad move scores lower than the best', () => {
  const s = {P: 3, board: new Int8Array(121), turn: 0, winner: -1, ply: 0},
    M = G.modes[3],
    T = M.target[0];
  T.forEach((c) => (s.board[c] = 1));
  M.home[1].forEach((c) => (s.board[c] = 2));
  M.home[2].forEach((c) => (s.board[c] = 3));
  const gap = T.find((c) => G.cells[c].z === -5),
    from = [0, 1, 2, 3, 4, 5].map((d) => G.NB[gap * 6 + d]).find((n) => n >= 0 && G.cells[n].z === -4 && !s.board[n]);
  s.board[gap] = 0;
  s.board[from] = 1;
  const e = engine(),
    r = e.think(s, {ms: 60});
  assert.equal(r.lines[0].move, G.mv(from, gap));
  close(r.lines[0].chance, 1);
  const o = G.initial(3),
    best = e.think(o, {ms: 300}).lines[0];
  assert(e.score(o, G.mv(M.home[0][0], G.NB[M.home[0][0] * 6 + 1]), 500).chance < best.chance + 0.02);
});
