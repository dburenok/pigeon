const fs = require('node:fs'),
  os = require('node:os'),
  {fork} = require('node:child_process');
const G = require('../src/engine.js');
const rng = (seed) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
/** Net file: int32 [P, H], then float32 W, B, psq, V, hb. "hand" gives the built-in starter net. */
function loadNet(file, P) {
  if (!file || file === 'hand') return G.handNet(P);
  const b = fs.readFileSync(file),
    i = new Int32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 8)),
    H = i[1];
  const f = new Float32Array(b.buffer.slice(b.byteOffset + 8, b.byteOffset + b.length));
  let o = 0;
  const take = (n) => f.slice(o, (o += n));
  return {P: i[0], H, W: take(i[0] * 121 * H), B: take(H), psq: take(i[0] * 121), V: take(i[0] * H), hb: take(i[0])};
}
/** Shape net file: int32 [channels, layers, move features], then float32 arrays in the order of PigeonShape.sizes. */
function loadShape(file) {
  const S = require('../src/shape.js'),
    b = fs.readFileSync(file),
    [C, L, K] = new Int32Array(b.buffer.slice(b.byteOffset, b.byteOffset + 12));
  const f = new Float32Array(b.buffer.slice(b.byteOffset + 12, b.byteOffset + b.length));
  let o = 0;
  return {C, L, K, arrays: S.sizes(C, L, K).map((n) => f.slice(o, (o += n)))};
}
/** Varied but sensible opening: random plies picked by softmax over a shallow look. */
function opening(P, eng, rnd, plies, temp = 0.35) {
  let s = G.initial(P);
  for (let i = 0; i < plies && s.winner < 0; i++) {
    const L = eng.think(s, {depth: 1, all: true}).lines;
    if (!L.length) {
      s = G.pass(s);
      continue;
    }
    const w = L.map((l) => Math.exp(Math.max(-30, (l.score - L[0].score) / G.S / temp))),
      t = w.reduce((a, b) => a + b);
    let r = rnd() * t,
      k = 0;
    while (k < w.length - 1 && (r -= w[k]) > 0) k++;
    s = G.play(s, L[k].move);
  }
  return s;
}
/** Run `file` in n worker processes, each with its own args; resolves with messages. */
function pool(file, jobs, onMsg) {
  return Promise.all(
    jobs.map(
      (j) =>
        new Promise((res, rej) => {
          const c = fork(file, [JSON.stringify(j)]),
            out = [];
          c.on('message', (m) => {
            out.push(m);
            onMsg && onMsg(m);
          });
          c.on('exit', (code) => (code ? rej(new Error('worker exit ' + code)) : res(out)));
        }),
    ),
  );
}
module.exports = {G, rng, loadNet, loadShape, opening, pool, cpus: os.cpus().length};
