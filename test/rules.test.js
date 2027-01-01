const assert = require('node:assert'),
  test = require('node:test');
const G = require('../src/engine.js');
const idx = (x, z) => G.cells.findIndex((c) => c.x === x && c.z === z);
const empty = (P) => ({P, board: new Int8Array(121), turn: 0, winner: -1, ply: 0});

test('board: 121 holes, 10-hole triangles, symmetric seats', () => {
  assert.equal(G.cells.length, 121);
  for (const P of [2, 3])
    for (let p = 0; p < P; p++) {
      assert.equal(G.modes[P].home[p].length, 10);
      assert.equal(G.modes[P].target[p].length, 10);
      assert.equal(new Set(G.modes[P].rot[p]).size, 121);
      assert.equal(G.rowsLeft(G.initial(P), p), 120);
    }
  // rotation keeps neighbours neighbours
  for (const P of [2, 3])
    for (let p = 0; p < P; p++)
      for (let c = 0; c < 121; c++)
        for (let d = 0; d < 6; d++) {
          const n = G.NB[c * 6 + d];
          if (n < 0) continue;
          const r = G.modes[P].rot[p];
          assert([0, 1, 2, 3, 4, 5].some((e) => G.NB[r[c] * 6 + e] === r[n]));
        }
});
test('opening has 14 moves for every player', () => {
  for (const P of [2, 3]) for (let p = 0; p < P; p++) assert.equal(G.legalMoves(G.initial(P, p)).length, 14);
});
test('three-player homes and targets never overlap', () => {
  const all = [0, 1, 2].flatMap((p) => [...G.modes[3].home[p], ...G.modes[3].target[p]]);
  assert.equal(new Set(all).size, 60);
});
test('hops chain, are optional, only over the adjacent piece, and never mix with a step', () => {
  const s = empty(2),
    a = idx(0, 4),
    over1 = idx(0, 3),
    l1 = idx(0, 2),
    over2 = idx(0, 1),
    l2 = idx(0, 0);
  s.board[a] = 1;
  s.board[over1] = 2;
  s.board[over2] = 1;
  const d = G.destinations(s, a);
  assert.deepEqual(d.get(l1), [a, l1]);
  assert.deepEqual(d.get(l2), [a, l1, l2]);
  assert.equal(d.has(idx(0, -1)), false);
  const far = empty(2);
  far.board[a] = 1;
  far.board[l1] = 2; // gap of one: a long hop, not allowed
  assert.equal(G.destinations(far, a).has(idx(0, 0)), false);
});
test('side triangles: free to stop in by default, pass-through only under the house rule', () => {
  assert(G.modes[2].ok[0].every((x) => x));
  G.setSideStops(false);
  for (const P of [2, 3])
    for (const c of G.cells.keys()) {
      const k = G.cells[c],
        tri = Math.max(Math.abs(k.x), Math.abs(k.y), Math.abs(k.z)) > 4,
        own = Math.abs(k.z) >= 5;
      assert.equal(!!G.modes[P].ok[0][c], !tri || own);
    }
  G.setSideStops(true);
});
test('a piece in the target stays in the target', () => {
  const s = empty(2),
    t = G.modes[2].target[0].find((c) => G.cells[c].z === -5);
  s.board[t] = 1;
  for (const to of G.destinations(s, t).keys()) assert(G.modes[2].inT[0][to]);
});
test('a hop chain cannot pass through the target and come back out', () => {
  const s = empty(2); // rows -4 -> -6 -> -4 around the top triangle
  const a = G.cells.findIndex((c) => c.z === -4 && c.x === 3 && c.y === 1),
    T = G.modes[2].inT[0];
  s.board[a] = 1;
  for (let c = 0; c < 121; c++) if (G.cells[c].z === -5) s.board[c] = 2;
  const D = G.destinations(s, a);
  assert(
    [...D.keys()].some((c) => T[c]),
    'can hop in',
  );
  for (const path of D.values()) {
    const i = path.findIndex((c) => T[c]);
    if (i >= 0) assert(path.slice(i).every((c) => T[c]));
  }
});
test('winning, including pieces the opponent left at home', () => {
  const s = empty(2),
    T = G.modes[2].target[0];
  T.forEach((c) => (s.board[c] = 1));
  assert(G.hasFinished(s, 0));
  s.board[T[0]] = 2;
  assert(G.hasFinished(s, 0));
  s.board[T[0]] = 0;
  assert(!G.hasFinished(s, 0));
  T.forEach((c, i) => (s.board[c] = i < 4 ? 1 : 2));
  assert(!G.hasFinished(s, 0));
  assert(!G.hasFinished(G.initial(2), 0));
});
test('search move generator matches the reference on random games; make/unmake restores state', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (const P of [2, 3]) {
    const e = new G.Searcher(P, null, {ttBits: 10});
    for (let g = 0; g < 15; g++) {
      let s = G.initial(P);
      for (let i = 0; i < 120 && s.winner < 0; i++) {
        const ref = G.legalMoves(s).sort((a, b) => a - b);
        if (!ref.length) break;
        e.load(s);
        const n = e.gen(s.turn, 0, -99);
        assert.deepEqual(
          [...e.moves.slice(0, n)].sort((a, b) => a - b),
          ref,
        );
        const before = [e.hl, e.hh, ...e.board, ...e.occT, ...e.ownT].join();
        const m = ref[rnd(ref.length)],
          nx = (s.turn + 1) % P,
          me = rnd(P);
        const lazy = e.evalFor(me, 0, nx, s.turn, m & 127, m >> 7),
          w = e.winnerAfter(s.turn, m & 127, m >> 7);
        e.make(s.turn, m & 127, m >> 7, 0);
        const made = e.evalFor(me, 1, nx, 0, -1, -1);
        e.unmake(s.turn, m & 127, m >> 7);
        assert.equal([e.hl, e.hh, ...e.board, ...e.occT, ...e.ownT].join(), before);
        assert(Math.abs(lazy - made) <= 1);
        s = G.play(s, m);
        assert.equal(s.winner, w);
        e.load(s);
        assert(Math.abs(e.evalFor(me, 0, s.turn, 0, -1, -1) - made) <= 1);
      }
    }
  }
});
test('search finds a win in one', () => {
  const s = empty(2),
    T = G.modes[2].target[0];
  T.forEach((c) => (s.board[c] = 1));
  const front = T.find((c) => G.cells[c].z === -5),
    below = [0, 1, 2, 3, 4, 5].map((d) => G.NB[front * 6 + d]).find((n) => n >= 0 && G.cells[n].z === -4);
  s.board[front] = 0;
  s.board[below] = 1;
  G.modes[2].target[1].forEach((c, i) => {
    if (i < 10) s.board[c] = 2;
  });
  const o = G.modes[2].target[1];
  s.board[o[0]] = 0;
  s.board[idx(0, 2)] = 2;
  const r = new G.Searcher(2).think(s, {depth: 4});
  assert.equal(r.lines[0].move, G.mv(below, front));
  assert(r.lines[0].score > G.WINISH);
});
