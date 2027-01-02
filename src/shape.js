'use strict';
/*
 * The three-player engine: a net that sees shapes, and a guided search.
 *
 * Net: hex convolutions in which every hole sees its 6 neighbors and the 6 holes one hop away. One head scores each
 * legal move, another gives every player's win chance as a correction to the small net in engine.js.
 * Search: Monte Carlo tree search (PUCT). Each player picks what is best for themselves.
 */
const PigeonShape = ((G) => {
  const N = 121,
    INPUTS = 9,
    TAPS = 13,
    WIDE = 32, // units in the win-chance head
    M = G.modes[3];
  // Compiled from shape.wat: one layer, out = relu(bias + taps x inputs) (+ in), for 32 channels.
  const LAYER =
    'AGFzbQEAAAABCwFgB39/f39/f38AAggBAWUBbQIAAQMCAQAHCQEFbGF5ZXIAAArEBQHBBQMGfwF9CnsgBCEMA0AgA/0ABAAhECAD/QAEECERIAP9AAQgIRIgA/0ABDAhEyAD/QAEQCEUIAP9AARQIRUgA/0ABGAhFiAD/QAEcCEXIAIhC0EAIQgDQCAMKAIAIQogDEEEaiEMIApBAEgEQCALIAVBgAFsaiELBSAAIAogBUEEbGxqIQpBACEJA0AgCioCACENIA1DAAAAAFwEQCAN/RMhDiAQIA4gC/0ABAD95gH95AEhECARIA4gC/0ABBD95gH95AEhESASIA4gC/0ABCD95gH95AEhEiATIA4gC/0ABDD95gH95AEhEyAUIA4gC/0ABED95gH95AEhFCAVIA4gC/0ABFD95gH95AEhFSAWIA4gC/0ABGD95gH95AEhFiAXIA4gC/0ABHD95gH95AEhFwsgC0GAAWohCyAKQQRqIQogCUEBaiIJIAVJDQALCyAIQQFqIghBDUkNAAsgASAPIBD96QH9CwQAIAEgDyAR/ekB/QsEECABIA8gEv3pAf0LBCAgASAPIBP96QH9CwQwIAEgDyAU/ekB/QsEQCABIA8gFf3pAf0LBFAgASAPIBb96QH9CwRgIAEgDyAX/ekB/QsEcCAGBEAgASAB/QAEACAAIAdBgAFsav0ABAD95AH9CwQAIAEgAf0ABBAgACAHQYABbGr9AAQQ/eQB/QsEECABIAH9AAQgIAAgB0GAAWxq/QAEIP3kAf0LBCAgASAB/QAEMCAAIAdBgAFsav0ABDD95AH9CwQwIAEgAf0ABEAgACAHQYABbGr9AARA/eQB/QsEQCABIAH9AARQIAAgB0GAAWxq/QAEUP3kAf0LBFAgASAB/QAEYCAAIAdBgAFsav0ABGD95AH9CwRgIAEgAf0ABHAgACAHQYABbGr9AARw/eQB/QsEcAsgAUGAAWohASAHQQFqIgdB+QBJDQALCw==';
  const DIRS = [
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
  ];
  const OFFSETS = [[0, 0], ...DIRS, ...DIRS.map(([x, z]) => [2 * x, 2 * z])];
  const at = new Map(G.cells.map((c, i) => [c.x + ',' + c.z, i]));
  const bit = (b) => (b ? 1 : 0);
  // What never changes about a hole: progress, my goal, my home, distance from the centre line, the others' goals.
  const STATIC = new Float32Array(N * INPUTS);
  G.cells.forEach(({x, y, z}, i) => {
    const fixed = [(8 - z) / 16, bit(z <= -5), bit(z >= 5), Math.abs(x - y) / 12, bit(y <= -5), bit(x <= -5)];
    STATIC.set([0, 0, 0, ...fixed], i * INPUTS);
  });

  /** Array lengths, in file order: every layer's weights and biases, then the heads. */
  const sizes = (C, L, K) => [
    ...Array.from({length: L}, (_, l) => [TAPS * (l ? C : INPUTS) * C, C]).flat(),
    (K + 1) * C,
    K + 1,
    (K + 1) * C,
    K + 1,
    WIDE * 4 * C,
    WIDE,
    3 * WIDE,
    3,
    1,
  ];
  /** Nets ship as 16-bit integers, each array with its own scale. */
  function unpack({C, L, K, s, d}) {
    const v = new Int16Array(Uint8Array.from(atob(d), (c) => c.charCodeAt(0)).buffer);
    let o = 0;
    return {C, L, K, arrays: sizes(C, L, K).map((n, i) => Float32Array.from(v.subarray(o, (o += n)), (x) => x * s[i]))};
  }

  class Engine {
    /** base: a three-player Pigeon.Searcher, used for move generation and the small net's win chances. */
    constructor({C, L, K, arrays}, base, options = {}) {
      Object.assign(this, {C, L, K, base, o: {explore: 1.3, unseen: 0.08, width: 32, sharpen: 1, ...options}});
      const weights = arrays.slice(0, 2 * L).reduce((a, x) => a + x.length, 0);
      const memory = new WebAssembly.Memory({
        initial: Math.ceil(((weights + N * TAPS + (L + 1) * N * C + 64) * 4) / 65536),
      });
      const F = (this.F = new Float32Array(memory.buffer)),
        I = new Int32Array(memory.buffer);
      let p = 4;
      this.layers = [];
      for (let l = 0; l < L; l++) {
        const w = p;
        F.set(arrays[2 * l], p);
        p += arrays[2 * l].length;
        F.set(arrays[2 * l + 1], p);
        this.layers.push({w: w * 4, b: p * 4, inputs: l ? C : INPUTS});
        p += C;
      }
      this.taps = p * 4;
      G.cells.forEach((c, i) =>
        OFFSETS.forEach(([x, z], k) => (I[p + i * TAPS + k] = at.get(c.x + x + ',' + (c.z + z)) ?? -1)),
      );
      p = (p + N * TAPS + 3) & ~3;
      this.x = Array.from({length: L + 1}, (_, l) => p + l * N * C);
      const code = Uint8Array.from(atob(LAYER), (c) => c.charCodeAt(0));
      this.layer = new WebAssembly.Instance(new WebAssembly.Module(code), {e: {m: memory}}).exports.layer;
      [this.fromW, this.fromB, this.toW, this.toB, this.w1, this.b1, this.w2, this.b2, [this.scale]] = arrays.slice(
        2 * L,
      );
      this.from = new Float32Array(N * (K + 1));
      this.to = new Float32Array(N * (K + 1));
      this.seen = new Int32Array(N);
      this.stamp = 0;
      this.last = null;
    }

    /** Move head output for one hole: K shared features and a score of its own. */
    head(out, w, b, c) {
      const {C, K, F} = this,
        h = this.x[this.L] + c * C;
      for (let k = 0; k <= K; k++) {
        let sum = b[k];
        for (let i = 0; i < C; i++) sum += w[k * C + i] * F[h + i];
        out[c * (K + 1) + k] = sum;
      }
    }

    /** {prior: one share per move, value: win chance per player}. Call after base.load(s). */
    evaluate(s, moves) {
      const {C, K, L, F, x} = this,
        t = s.turn,
        R = M.rot[t],
        pieces = [[], [], []];
      F.set(STATIC, x[0]);
      for (let c = 0; c < N; c++) {
        if (!s.board[c]) continue;
        const q = (s.board[c] + 2 - t) % 3;
        F[x[0] + R[c] * INPUTS + q] = 1;
        pieces[q].push(R[c]);
      }
      this.layers.forEach(({w, b, inputs}, l) => this.layer(x[l] * 4, x[l + 1] * 4, w, b, this.taps, inputs, bit(l)));

      const prior = new Float32Array(moves.length),
        stamp = ++this.stamp;
      let max = -Infinity,
        sum = 0;
      for (const c of pieces[0]) this.head(this.from, this.fromW, this.fromB, c);
      moves.forEach((m, i) => {
        const f = R[G.mFrom(m)] * (K + 1),
          c = R[G.mTo(m)],
          g = c * (K + 1);
        if (this.seen[c] !== stamp) {
          this.seen[c] = stamp;
          this.head(this.to, this.toW, this.toB, c);
        }
        let a = this.from[f + K] + this.to[g + K];
        for (let k = 0; k < K; k++) a += this.from[f + k] * this.to[g + k];
        prior[i] = a;
        max = Math.max(max, a);
      });
      for (let i = 0; i < prior.length; i++) sum += prior[i] = Math.exp(prior[i] - max);
      for (let i = 0; i < prior.length; i++) prior[i] /= sum;

      const pool = new Float32Array(4 * C),
        h = x[L];
      for (let c = 0; c < N; c++) for (let i = 0; i < C; i++) pool[i] += F[h + c * C + i] / N;
      pieces.forEach((cells, q) => {
        for (const c of cells) for (let i = 0; i < C; i++) pool[(q + 1) * C + i] += F[h + c * C + i] / G.PIECES;
      });
      const logits = [0, 1, 2].map((q) => this.base.nval((t + q) % 3, 0, q, 0, -1, -1) * this.scale + this.b2[q]);
      for (let j = 0; j < WIDE; j++) {
        let a = this.b1[j];
        for (let i = 0; i < 4 * C; i++) a += this.w1[j * 4 * C + i] * pool[i];
        if (a > 0) for (let q = 0; q < 3; q++) logits[q] += this.w2[q * WIDE + j] * a;
      }
      const top = Math.max(...logits),
        e = logits.map((v) => Math.exp(v - top)),
        total = e[0] + e[1] + e[2],
        value = [0, 0, 0];
      for (let q = 0; q < 3; q++) value[(t + q) % 3] = e[q] / total;
      return {prior, value};
    }

    node(s, avoid) {
      if (s.winner >= 0) return {s, over: true, value: [0, 1, 2].map((p) => bit(p === s.winner))};
      const base = this.base;
      base.load(s);
      let moves = Array.from(base.moves.subarray(0, base.gen(s.turn, 0, -99)));
      const win = moves.find((m) => base.winnerAfter(s.turn, G.mFrom(m), G.mTo(m)) === s.turn);
      const {prior, value} = this.evaluate(s, moves);
      let order = [...moves.keys()];
      if (win !== undefined) order = [moves.indexOf(win)];
      else if (avoid && avoid.size) {
        const fresh = order.filter((i) => !avoid.has(G.hashOf(G.play(s, moves[i]))));
        if (fresh.length) order = fresh;
      }
      order.sort((a, b) => prior[b] - prior[a]);
      const all = {moves, prior};
      order.length = Math.min(order.length, this.o.width);
      return {
        s,
        all,
        moves: order.map((i) => moves[i]),
        prior: order.map((i) => prior[i]),
        visits: order.map(() => 0),
        wins: order.map(() => 0),
        kids: order.map(() => null),
        n: 0,
        value,
        sum: [0, 0, 0],
      };
    }

    /** One playout from the root; `force` fixes the first move. */
    playout(root, force = -1) {
      const path = [];
      let node = root,
        value;
      for (;;) {
        if (node.over) {
          value = node.value;
          break;
        }
        if (!node.moves.length) {
          // No legal move: the turn passes.
          const known = node.next;
          if (!known) node.next = this.node(G.pass(node.s));
          node = node.next;
          if (known) continue;
          value = node.value;
          break;
        }
        const p = node.s.turn,
          unseen = node.value[p] - this.o.unseen,
          u = this.o.explore * Math.sqrt(node.n + 1);
        let best = node === root && force >= 0 ? force : -1;
        if (best < 0) {
          let top = -Infinity;
          for (let i = 0; i < node.moves.length; i++) {
            const v = node.visits[i],
              score = (v ? node.wins[i] / v : unseen) + (u * node.prior[i]) / (1 + v);
            if (score > top) {
              top = score;
              best = i;
            }
          }
        }
        path.push([node, best]);
        const kid = node.kids[best];
        if (!kid) {
          value = (node.kids[best] = this.node(G.play(node.s, node.moves[best]))).value;
          break;
        }
        node = kid;
      }
      for (const [d, i] of path) {
        d.n++;
        d.visits[i]++;
        d.wins[i] += value[d.s.turn];
        for (let q = 0; q < 3; q++) d.sum[q] += value[q];
      }
    }

    /** My shown win chance: search values are too cautious, so they are raised to a power measured on self-play games. */
    shown(root, mine) {
      const k = this.o.sharpen,
        me = root.s.turn,
        others = root.sum.filter((_, q) => q !== me),
        rest = others[0] + others[1],
        part = (v) => ((1 - mine) * (rest ? v / rest : 0.5)) ** k,
        a = mine ** k;
      return a / (a + part(others[0]) + part(others[1]));
    }
    /** The most visited continuation after a root move. */
    line(root, i) {
      const pv = [root.moves[i]];
      for (let d = root.kids[i]; d && d.n;) {
        const b = d.visits.indexOf(Math.max(...d.visits));
        pv.push(d.moves[b]);
        d = d.kids[b];
      }
      return pv;
    }
    report(root, multi) {
      const order = [...root.moves.keys()].sort(
        (a, b) => root.visits[b] - root.visits[a] || root.prior[b] - root.prior[a],
      );
      const chance = (i) => this.shown(root, root.visits[i] ? root.wins[i] / root.visits[i] : root.value[root.s.turn]);
      const best = chance(order[0]);
      const lines = order
        .slice(0, multi)
        .map((i, k) => ({move: root.moves[i], chance: k ? Math.min(best, chance(i)) : best, pv: this.line(root, i)}));
      // The search settles my chance; the others share what is left in the proportions it found.
      const me = root.s.turn,
        power = root.sum.map((v, q) => (q === me ? 0 : v ** this.o.sharpen)),
        rest = power[0] + power[1] + power[2];
      const split = power.map((v, q) => (q === me ? best : rest ? (v / rest) * (1 - best) : (1 - best) / 2));
      return {lines, split, depth: lines[0].pv.length};
    }

    /** Think for `ms`. onUpdate gets the answer so far. Returns {lines: [{move, chance, pv}], split, depth}. */
    think(s, {ms, multi = 1, avoid, onUpdate}) {
      const start = performance.now(),
        root = this.node(s, avoid);
      this.last = {key: G.hashOf(s), root};
      if (!root.moves.length) return {lines: [], split: root.value, depth: 0};
      const alone = root.moves.length === 1;
      // Most of the time goes where the search wants; the rest makes the runners-up worth comparing.
      const main = multi > 1 ? ms * 0.8 : ms;
      let shown = start;
      for (let now = start; now - start < main && !(alone && root.n > 200); now = performance.now()) {
        this.playout(root);
        if (onUpdate && now - shown > 180) {
          shown = now;
          onUpdate(this.report(root, multi));
        }
      }
      if (multi > 1 && !alone) {
        const others = this.report(root, multi)
          .lines.slice(1)
          .map((l) => root.moves.indexOf(l.move));
        for (let k = 0; performance.now() - start < ms; k++) this.playout(root, others[k % others.length]);
      }
      return this.report(root, multi);
    }

    /** Win chance of one particular move, from the last search of this position when there is one. */
    score(s, move, ms) {
      const root = this.last && this.last.key === G.hashOf(s) ? this.last.root : this.node(s);
      let i = root.moves.indexOf(move);
      if (i < 0) {
        const j = root.all.moves.indexOf(move);
        i = root.moves.push(move) - 1;
        root.prior.push(root.all.prior[j]);
        root.visits.push(0);
        root.wins.push(0);
        root.kids.push(null);
      }
      const start = performance.now();
      while (root.visits[i] < 600 && performance.now() - start < ms) this.playout(root, i);
      return {move, chance: this.shown(root, root.wins[i] / root.visits[i]), pv: this.line(root, i)};
    }
  }
  return {Engine, sizes, unpack};
})(typeof Pigeon !== 'undefined' ? Pigeon : require('./engine.js'));
if (typeof module !== 'undefined') module.exports = PigeonShape;
