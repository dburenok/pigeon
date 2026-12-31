'use strict';
/*
 * Pigeon engine: rules, evaluation and search for 2- and 3-player Chinese checkers.
 * Plain script: runs in a Web Worker, on the page, and in Node (module.exports at the end).
 */
const Pigeon = (() => {
  const N = 121, PIECES = 10, MIN_OWN = 5;

  // ---------- geometry ----------
  // Cube coordinates x+y+z=0; z is the row, -8 (top) to 8 (bottom).
  const cells = [];
  for (let z = -8; z <= 8; z++) {
    const row = [];
    for (let x = -8; x <= 8; x++) {
      const y = -x - z;
      if (Math.max(x, y, z) <= 4 || Math.min(x, y, z) >= -4) row.push({ x, y, z });
    }
    row.sort((a, b) => (a.x - a.y) - (b.x - b.y));
    cells.push(...row);
  }
  const keyOf = (x, y, z) => (x + 10) * 400 + (y + 10) * 20 + (z + 10);
  const lookup = new Map(cells.map((c, i) => [keyOf(c.x, c.y, c.z), i]));
  const at = (x, y, z) => { const v = lookup.get(keyOf(x, y, z)); return v === undefined ? -1 : v; };
  const DIRS = [[1, -1, 0], [1, 0, -1], [0, 1, -1], [-1, 1, 0], [-1, 0, 1], [0, -1, 1]];
  const NB = new Int16Array(N * 6), JP = new Int16Array(N * 6);
  cells.forEach((c, i) => DIRS.forEach(([dx, dy, dz], d) => {
    NB[i * 6 + d] = at(c.x + dx, c.y + dy, c.z + dz);
    JP[i * 6 + d] = at(c.x + 2 * dx, c.y + 2 * dy, c.z + 2 * dz);
  }));
  const MIRROR = new Uint8Array(cells.map(c => at(c.y, c.x, c.z)));

  // Seats: each maps a cell into the frame where that player sits at the bottom.
  // Two players: bottom, top. Three: bottom, upper left, upper right (clockwise order).
  const SEATS = {
    2: [c => at(c.x, c.y, c.z), c => at(-c.x, -c.y, -c.z)],
    3: [c => at(c.x, c.y, c.z), c => at(c.z, c.x, c.y), c => at(c.y, c.z, c.x)],
  };
  const isTri = c => Math.max(Math.abs(c.x), Math.abs(c.y), Math.abs(c.z)) > 4;
  const modes = {};
  for (const P of [2, 3]) {
    const rot = [], adv = [], inT = [], inH = [], ok = [], target = [], home = [];
    for (let p = 0; p < P; p++) {
      const r = new Uint8Array(cells.map(SEATS[P][p]));
      const a = new Int8Array(N), t = new Uint8Array(N), h = new Uint8Array(N), o = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        const z = cells[r[i]].z;
        a[i] = 8 - z;
        t[i] = z <= -5 ? 1 : 0;
        h[i] = z >= 5 ? 1 : 0;
        o[i] = 1; // may stop here (see setSideStops)
      }
      rot.push(r); adv.push(a); inT.push(t); inH.push(h); ok.push(o);
      target.push([...Array(N).keys()].filter(i => t[i]));
      home.push([...Array(N).keys()].filter(i => h[i]));
    }
    modes[P] = { P, rot, adv, inT, inH, ok, target, home };
  }

  /** House rule: may pieces stop in triangles that are neither their home nor their target? */
  function setSideStops(allowed) {
    for (const P of [2, 3]) for (let p = 0; p < P; p++) for (let i = 0; i < N; i++)
      modes[P].ok[p][i] = allowed || !isTri(cells[i]) || modes[P].inT[p][i] || modes[P].inH[p][i] ? 1 : 0;
  }

  // ---------- zobrist ----------
  let seed = 0x9e3779b9;
  const rnd32 = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return (t ^ t >>> 14) | 0; };
  const ZL = new Int32Array(3 * N).map(rnd32), ZH = new Int32Array(3 * N).map(rnd32);
  const ZTL = new Int32Array(3).map(rnd32), ZTH = new Int32Array(3).map(rnd32);
  const ZRL = new Int32Array(3).map(rnd32), ZRH = new Int32Array(3).map(rnd32);

  // ---------- positions (plain, for UI / harness) ----------
  function initial(P, turn = 0) {
    const board = new Int8Array(N);
    for (let p = 0; p < P; p++) for (const c of modes[P].home[p]) board[c] = p + 1;
    return { P, board, turn, winner: -1, ply: 0 };
  }
  const clone = s => ({ P: s.P, board: s.board.slice(), turn: s.turn, winner: s.winner, ply: s.ply });
  const mv = (from, to) => from | to << 7, mFrom = m => m & 127, mTo = m => m >> 7;

  /** All destinations of the piece on `from`: Map(to -> path of cells including both ends). */
  function destinations(s, from) {
    const p = s.board[from] - 1, M = modes[s.P], out = new Map();
    if (p < 0) return out;
    const b = s.board, locked = M.inT[p][from], fits = c => M.ok[p][c] && (!locked || M.inT[p][c]);
    const prev = new Map([[from, -1]]), queue = [from];
    b[from] = 0;
    for (let qi = 0; qi < queue.length; qi++) {
      const c = queue[qi];
      for (let d = 0; d < 6; d++) {
        const o = NB[c * 6 + d], l = JP[c * 6 + d];
        if (o < 0 || l < 0 || !b[o] || b[l] || prev.has(l) || (M.inT[p][c] && !M.inT[p][l])) continue;   // once in the goal, stay in it, even mid-chain
        prev.set(l, c); queue.push(l);
      }
    }
    b[from] = p + 1;
    for (const c of queue) {
      if (c === from || !fits(c)) continue;
      const path = []; for (let k = c; k !== -1; k = prev.get(k)) path.unshift(k);
      out.set(c, path);
    }
    for (let d = 0; d < 6; d++) {
      const l = NB[from * 6 + d];
      if (l >= 0 && !b[l] && fits(l)) out.set(l, [from, l]); // a plain step is the simplest path
    }
    return out;
  }
  function legalMoves(s, p = s.turn) {
    const out = [];
    for (let c = 0; c < N; c++) if (s.board[c] === p + 1) for (const to of destinations(s, c).keys()) out.push(mv(c, to));
    return out;
  }
  /** Finished: the target is full, and any foreign pieces in it are ones still sitting at home. */
  function hasFinished(s, p) {
    let own = 0;
    for (const c of modes[s.P].target[p]) { if (!s.board[c]) return false; if (s.board[c] === p + 1) own++; }
    return own >= MIN_OWN;
  }
  function play(s, m) {
    const n = clone(s), f = mFrom(m), t = mTo(m);
    n.board[t] = n.board[f]; n.board[f] = 0; n.ply++;
    for (let i = 0; i < s.P; i++) { const p = (s.turn + i) % s.P; if (hasFinished(n, p)) { n.winner = p; break; } }
    n.turn = (s.turn + 1) % s.P;
    return n;
  }
  function pass(s) { const n = clone(s); n.turn = (s.turn + 1) % s.P; n.ply++; return n; }
  /** Rows still to travel for player p (120 at the start). */
  function rowsLeft(s, p) {
    let a = 0; for (let c = 0; c < N; c++) if (s.board[c] === p + 1) a += modes[s.P].adv[p][c];
    return 140 - a;
  }
  function hashOf(s) {
    let l = ZTL[s.turn], h = ZTH[s.turn];
    for (let c = 0; c < N; c++) if (s.board[c]) { const z = (s.board[c] - 1) * N + c; l ^= ZL[z]; h ^= ZH[z]; }
    return l + ':' + h;
  }

  // ---------- nets ----------
  // value of player q = head bias + piece-square sum + sum_i V[head][i] * clamp(acc_i, 0, 1)^2
  // features are (relative player, cell in q's frame); head = turns until q moves.
  function handNet(P) {
    const H = 4, net = { P, H, W: new Float32Array(P * N * H), B: new Float32Array(H), psq: new Float32Array(P * N), V: new Float32Array(P * H), hb: new Float32Array(P) };
    for (let c = 0; c < N; c++) {
      const { x, y, z } = cells[c], a = 8 - z, side = Math.abs(x - y) / 2;
      net.psq[c] = 0.13 * a - 0.0045 * (16 - a) * (16 - a) * 0.5 - 0.035 * side;
    }
    net.hb[0] = 0.4;
    return net;
  }

  /** Nets ship as 16-bit integers, each array with its own scale. */
  function unpackNet({ P, H, s, d }) {
    const b = Uint8Array.from(atob(d), c => c.charCodeAt(0)), v = new Int16Array(b.buffer); let o = 0;
    const take = (n, i) => Float32Array.from(v.subarray(o, o += n), x => x * s[i]);
    return { P, H, W: take(P * N * H, 0), B: take(H, 1), psq: take(P * N, 2), V: take(P * H, 3), hb: take(P, 4) };
  }

  // ---------- searcher ----------
  // Compiled from simd.wat; without WebAssembly SIMD the plain loops below give the same results.
  const SIMD = 'AGFzbQEAAAABEgJgBX9/f39/AX1gBX9/f39/AAIIAQFlAW0CAAEDAwIAAQcQAgVkZWx0YQAABG1vdmUAAQq8AQJ8AgR7AX9DAACAP/0TIQcDQCAHIAggACAJav0ABAAgASAJav0ABAD95AEgAiAJav0ABAD95QH96QH96AEhBiAFIAYgBv3mASADIAlq/QAEAP3mAf3kASEFIAlBEGoiCSAESQ0ACyAF/R8AIAX9HwGSIAX9HwIgBf0fA5KSCz0BAX8DQCABIAVqIAAgBWr9AAQAIAIgBWr9AAQA/eQBIAMgBWr9AAQA/eUB/QsEACAFQRBqIgUgBEkNAAsL';
  let simdModule = null;
  try { simdModule = new WebAssembly.Module(Uint8Array.from(atob(SIMD), c => c.charCodeAt(0))); } catch { /* plain loops */ }

  const S = 400;                       // score units per logit
  const WIN = 1e6, INF = 1e7, WINISH = WIN - 1000;
  const MAXPLY = 40, MAXM = 700;

  class Searcher {
    constructor(P, net, opts = {}) {
      this.P = P; this.M = modes[P];
      this.o = Object.assign({ ttBits: 20, lmr: true, minGain: -1, cap: 0, nullMove: false, selfish: 0, maxn: null }, opts);
      this.setNet(net || handNet(P));
      const size = 1 << this.o.ttBits;
      this.ttMask = size - 1; this.ttKey = new Int32Array(size); this.ttData = new Int32Array(size); this.ttVal = new Int32Array(size);
      this.board = new Int8Array(N); this.pos = new Uint8Array(P * PIECES); this.slot = new Uint8Array(N);
      this.occT = new Int32Array(P); this.ownT = new Int32Array(P);
      this.moves = new Int32Array((MAXPLY + 2) * MAXM); this.mscore = new Int32Array((MAXPLY + 2) * MAXM);
      this.seen = new Int32Array(N); this.stamp = 0; this.stack = new Int16Array(N * 6);
      this.killers = new Int32Array((MAXPLY + 2) * 2); this.hist = new Int32Array(P * 128 * 128);
      this.pv = new Int32Array((MAXPLY + 2) * (MAXPLY + 2)); this.pvLen = new Int32Array(MAXPLY + 2);
      this.nv = new Float64Array(3); this.vec = new Float64Array((MAXPLY + 2) * 3);
      this.now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();
    }
    setNet(net) {
      const H = net.H, P = this.P, nA = (MAXPLY + 2) * P * H; this.H = H;
      this.ps = new Float64Array((MAXPLY + 2) * P); this.k = null;
      if (simdModule && H % 4 === 0 && this.o.simd !== false) {
        // Weights and accumulators live in wasm memory: [W][V][acc]
        const bytes = (P * N * H + P * H + nA) * 4, memory = new WebAssembly.Memory({ initial: Math.ceil(bytes / 65536) });
        this.k = new WebAssembly.Instance(simdModule, { e: { m: memory } }).exports;
        const W = new Float32Array(memory.buffer, 0, P * N * H), V = new Float32Array(memory.buffer, P * N * H * 4, P * H);
        W.set(net.W); V.set(net.V); this.net = { ...net, W, V };
        this.vp = P * N * H * 4; this.ap = this.vp + P * H * 4; this.acc = new Float32Array(memory.buffer, this.ap, nA);
      } else { this.net = net; this.acc = new Float32Array(nA); }
    }
    load(s) {
      const { P, H, net, M } = this;
      this.board.set(s.board); this.turn = s.turn; this.hl = ZTL[s.turn]; this.hh = ZTH[s.turn];
      const n = [0, 0, 0]; this.occT.fill(0); this.ownT.fill(0);
      for (let q = 0; q < P; q++) { this.ps[q] = 0; for (let i = 0; i < H; i++) this.acc[q * H + i] = net.B[i]; }
      for (let c = 0; c < N; c++) {
        const p = s.board[c] - 1; if (p < 0) continue;
        this.pos[p * PIECES + n[p]] = c; this.slot[c] = n[p]++;
        this.hl ^= ZL[p * N + c]; this.hh ^= ZH[p * N + c];
        for (let q = 0; q < P; q++) {
          if (M.inT[q][c]) { this.occT[q]++; if (p === q) this.ownT[q]++; }
          const f = ((p - q + P) % P) * N + M.rot[q][c];
          this.ps[q] += net.psq[f];
          for (let i = 0; i < H; i++) this.acc[q * H + i] += net.W[f * H + i];
        }
      }
    }
    /** Net output of player q at `ply`, optionally as if player p had moved from->to. */
    nval(q, ply, head, p, from, to) {
      const H = this.H, net = this.net, W = net.W, V = net.V, A = this.acc, P = this.P;
      const a0 = (ply * P + q) * H, v0 = head * H;
      let sum = 0;
      if (from >= 0) {
        const r = this.M.rot[q]; let sl = p - q; if (sl < 0) sl += P;
        const ff = sl * N + r[from], ft = sl * N + r[to], wf = ff * H, wt = ft * H;
        if (this.k !== null) return this.k.delta(this.ap + a0 * 4, wt * 4, wf * 4, this.vp + v0 * 4, H * 4) + this.ps[ply * P + q] + net.psq[ft] - net.psq[ff] + net.hb[head];
        for (let i = 0; i < H; i++) {
          let x = A[a0 + i] + W[wt + i] - W[wf + i];
          if (x > 0) { if (x > 1) x = 1; sum += x * x * V[v0 + i]; }
        }
        return sum + this.ps[ply * P + q] + net.psq[ft] - net.psq[ff] + net.hb[head];
      }
      for (let i = 0; i < H; i++) { let x = A[a0 + i]; if (x > 0) { if (x > 1) x = 1; sum += x * x * V[v0 + i]; } }
      return sum + this.ps[ply * P + q] + net.hb[head];
    }
    /** Static score for `me` against everyone else; `stm` is the side to move after the optional move. */
    evalFor(me, ply, stm, p, from, to) {
      const P = this.P;
      if (P === 2) {
        const a = this.nval(me, ply, me === stm ? 0 : 1, p, from, to), b = this.nval(1 - me, ply, me === stm ? 1 : 0, p, from, to);
        return Math.round((a - b) * S);
      }
      const q = (me + 1) % 3, r = (me + 2) % 3;
      const a = this.nval(me, ply, (me - stm + 3) % 3, p, from, to), b = this.nval(q, ply, (q - stm + 3) % 3, p, from, to), c = this.nval(r, ply, (r - stm + 3) % 3, p, from, to);
      const hi = b > c ? b : c, lo = b > c ? c : b;
      return Math.round((a - hi - Math.log1p(Math.exp(lo - hi))) * S);
    }
    make(p, from, to, ply) {
      const { P, H, M, net } = this, W = net.W, A = this.acc;
      const k = this.slot[from];
      this.board[from] = 0; this.board[to] = p + 1; this.pos[p * PIECES + k] = to; this.slot[to] = k;
      this.hl ^= ZL[p * N + from] ^ ZL[p * N + to]; this.hh ^= ZH[p * N + from] ^ ZH[p * N + to];
      for (let q = 0; q < P; q++) {
        const T = M.inT[q], dt = T[to] - T[from]; this.occT[q] += dt; if (p === q) this.ownT[q] += dt;
        const r = M.rot[q]; let sl = p - q; if (sl < 0) sl += P;
        const ff = sl * N + r[from], ft = sl * N + r[to], wf = ff * H, wt = ft * H, a = (ply * P + q) * H, b = a + P * H;
        if (this.k !== null) this.k.move(this.ap + a * 4, this.ap + b * 4, wt * 4, wf * 4, H * 4);
        else for (let i = 0; i < H; i++) A[b + i] = A[a + i] + W[wt + i] - W[wf + i];
        this.ps[(ply + 1) * P + q] = this.ps[ply * P + q] + net.psq[ft] - net.psq[ff];
      }
    }
    unmake(p, from, to) {
      const { P, M } = this, k = this.slot[to];
      this.board[to] = 0; this.board[from] = p + 1; this.pos[p * PIECES + k] = from; this.slot[from] = k;
      this.hl ^= ZL[p * N + from] ^ ZL[p * N + to]; this.hh ^= ZH[p * N + from] ^ ZH[p * N + to];
      for (let q = 0; q < P; q++) { const T = M.inT[q], dt = T[to] - T[from]; this.occT[q] -= dt; if (p === q) this.ownT[q] -= dt; }
    }
    setTurn(t) { this.hl ^= ZTL[this.turn] ^ ZTL[t]; this.hh ^= ZTH[this.turn] ^ ZTH[t]; this.turn = t; }
    gen(p, base, minGain) {
      const { board, seen, stack, moves, M } = this, inT = M.inT[p], ok = M.ok[p], adv = M.adv[p];
      let n = base;
      for (let k = p * PIECES, e = k + PIECES; k < e; k++) {
        const from = this.pos[k], lim = adv[from] + minGain, locked = inT[from], st = ++this.stamp;
        board[from] = 0; seen[from] = st; let sp = 0; stack[sp++] = from;
        while (sp) {
          const at = stack[--sp], c = at * 6, inside = inT[at];
          for (let d = c; d < c + 6; d++) {
            const o = NB[d]; if (o < 0 || board[o] === 0) continue;
            const l = JP[d]; if (l < 0 || board[l] !== 0 || seen[l] === st || (inside && !inT[l])) continue;
            seen[l] = st; stack[sp++] = l;
            if (ok[l] && adv[l] >= lim && (!locked || inT[l])) moves[n++] = from | l << 7;
          }
        }
        const f6 = from * 6;
        for (let d = f6; d < f6 + 6; d++) {
          const l = NB[d];
          if (l >= 0 && board[l] === 0 && seen[l] !== st && ok[l] && adv[l] >= lim && (!locked || inT[l])) moves[n++] = from | l << 7;
        }
        board[from] = p + 1;
      }
      return n - base;
    }
    /** Winner after player p moved from->to (move not yet made), or -1. */
    winnerAfter(p, from, to) {
      const { P, M, occT, ownT } = this;
      for (let i = 0; i < P; i++) {
        const q = (p + i) % P, T = M.inT[q], dt = T[to] - T[from];
        if (occT[q] + dt === PIECES && ownT[q] + (q === p ? dt : 0) >= MIN_OWN) return q;
      }
      return -1;
    }
    /** Alpha-beta. Scores are for the team of `p` (root player vs the rest; same as p vs opponent in 2p). */
    search(p, depth, alpha, beta, ply, allowNull) {
      if ((++this.calls & 127) === 0 && this.now() > this.deadline) this.abort = true;
      this.nodes++;
      if (this.abort) return 0;
      const P = this.P, root = this.root, me = P === 2 ? p : root, sign = P === 2 || p === root ? 1 : -1;
      const nx = p + 1 === P ? 0 : p + 1, sameTeam = P === 3 && p !== root && nx !== root;
      this.pvLen[ply] = 0;
      const base = ply * MAXM, moves = this.moves, ms = this.mscore;

      if (depth <= 1 || ply >= MAXPLY - 1) {
        // Frontier: score every move statically, no need to make it.
        let n = this.gen(p, base, this.o.minGain); if (!n) n = this.gen(p, base, -99);
        if (!n) return sign * this.evalFor(me, ply, nx, 0, -1, -1);
        let best = -INF, bm = 0;
        if (this.o.selfish && P === 3 && p !== root) {
          for (let i = base; i < base + n; i++) {
            const m = moves[i], w = this.winnerAfter(p, m & 127, m >> 7), v = w === p ? WIN : w >= 0 ? -WIN : this.evalFor(p, ply, nx, p, m & 127, m >> 7);
            if (v > best) { best = v; bm = m; }
          }
          this.nodes += n;
          const w = this.winnerAfter(p, bm & 127, bm >> 7); this.pv[ply * (MAXPLY + 2)] = bm; this.pvLen[ply] = 1;
          return w >= 0 ? (w === root ? -(WIN - ply) : WIN - ply) : -this.evalFor(root, ply, nx, p, bm & 127, bm >> 7);
        }
        for (let i = base; i < base + n; i++) {
          const m = moves[i], f = m & 127, t = m >> 7; let v;
          const w = this.winnerAfter(p, f, t);
          if (w >= 0) v = (P === 2 ? w === p : (w === root) === (p === root)) ? WIN - ply : -(WIN - ply);
          else v = sign * this.evalFor(me, ply, nx, p, f, t);
          this.nodes++;
          if (v > best) { best = v; bm = m; if (v >= beta) break; }
        }
        this.pv[ply * (MAXPLY + 2)] = bm; this.pvLen[ply] = 1;
        return best;
      }

      const kl = this.hl ^ (P === 3 ? ZRL[root] : 0), idx = (this.hh ^ (P === 3 ? ZRH[root] : 0)) & this.ttMask;
      let ttm = 0; const a0 = alpha;
      if (this.ttKey[idx] === kl && this.ttData[idx]) {
        const d = this.ttData[idx]; ttm = d & 16383;
        if ((d >> 16) >= depth && beta - alpha === 1) {
          const f = d >> 14 & 3; let v = this.ttVal[idx];
          if (v > WINISH) v -= ply; else if (v < -WINISH) v += ply;
          if (f === 0 || (f === 1 && v >= beta) || (f === 2 && v <= alpha)) return v;
        }
      }
      if (this.o.nullMove && P === 2 && allowNull && depth >= 3 && beta - alpha === 1 && beta < WINISH && this.ownT[p] < 7) {
        // Passing is almost never useful; if we still beat beta after passing, stop here.
        const st = this.evalFor(p, ply, p, 0, -1, -1);
        if (st >= beta) {
          this.acc.copyWithin((ply + 1) * P * this.H, ply * P * this.H, (ply + 1) * P * this.H);
          for (let q = 0; q < P; q++) this.ps[(ply + 1) * P + q] = this.ps[ply * P + q];
          this.setTurn(nx);
          const v = -this.search(nx, depth - 3, -beta, -beta + 1, ply + 1, false);
          this.setTurn(p);
          if (this.abort) return 0;
          if (v >= beta) return v > WINISH ? beta : v;
        }
      }
      let n = this.gen(p, base, this.o.minGain); if (!n) n = this.gen(p, base, -99);
      if (!n) {
        this.acc.copyWithin((ply + 1) * P * this.H, ply * P * this.H, (ply + 1) * P * this.H);
        for (let q = 0; q < P; q++) this.ps[(ply + 1) * P + q] = this.ps[ply * P + q];
        this.setTurn(nx);
        const v = sameTeam ? this.search(nx, depth - 1, alpha, beta, ply + 1, false) : -this.search(nx, depth - 1, -beta, -alpha, ply + 1, false);
        this.setTurn(p); return v;
      }
      const k0 = this.killers[ply * 2], k1 = this.killers[ply * 2 + 1], hb = p * 16384;
      // Three players: an opponent considers only the few moves that look best for themselves.
      const own = this.o.selfish > 0 && P === 3 && p !== root;
      for (let i = base; i < base + n; i++) {
        const m = moves[i], f = m & 127, t = m >> 7;
        if (this.winnerAfter(p, f, t) === p) { this.pv[ply * (MAXPLY + 2)] = m; this.pvLen[ply] = 1; return WIN - ply; }
        ms[i] = own ? this.evalFor(p, ply, nx, p, f, t) : m === ttm ? INF : sign * this.evalFor(me, ply, nx, p, f, t) + (m === k0 ? 60 : m === k1 ? 40 : 0) + (this.hist[hb + m] >> 4);
      }
      let best = -INF, bm = 0;
      const cap = own ? Math.min(n, this.o.selfish) : this.o.cap ? Math.min(n, this.o.cap + depth * 4) : n;
      for (let i = 0; i < cap; i++) {
        let bi = base + i; for (let j = bi + 1; j < base + n; j++) if (ms[j] > ms[bi]) bi = j;
        const m = moves[bi], sc = ms[bi]; moves[bi] = moves[base + i]; ms[bi] = ms[base + i]; moves[base + i] = m; ms[base + i] = sc;
        const f = m & 127, t = m >> 7, w = this.winnerAfter(p, f, t); let v;
        if (w >= 0) v = (P === 2 ? w === p : (w === root) === (p === root)) ? WIN - ply : -(WIN - ply);
        else {
          this.make(p, f, t, ply); this.setTurn(nx);
          let r = 0; if (this.o.lmr && depth >= 3 && i >= 4) r = i >= 16 ? 2 : 1; if (depth - 1 - r < 1) r = depth - 2;
          if (sameTeam) {
            if (i === 0) v = this.search(nx, depth - 1, alpha, beta, ply + 1, true);
            else {
              v = this.search(nx, depth - 1 - r, alpha, alpha + 1, ply + 1, true);
              if (r && v > alpha) v = this.search(nx, depth - 1, alpha, alpha + 1, ply + 1, true);
              if (v > alpha && v < beta) v = this.search(nx, depth - 1, alpha, beta, ply + 1, true);
            }
          } else if (i === 0) v = -this.search(nx, depth - 1, -beta, -alpha, ply + 1, true);
          else {
            v = -this.search(nx, depth - 1 - r, -alpha - 1, -alpha, ply + 1, true);
            if (r && v > alpha) v = -this.search(nx, depth - 1, -alpha - 1, -alpha, ply + 1, true);
            if (v > alpha && v < beta) v = -this.search(nx, depth - 1, -beta, -alpha, ply + 1, true);
          }
          this.setTurn(p); this.unmake(p, f, t);
          if (this.abort) return 0;
        }
        if (v > best) {
          best = v; bm = m;
          if (v > alpha) {
            alpha = v;
            const L = MAXPLY + 2, len = w >= 0 ? 0 : this.pvLen[ply + 1]; this.pv[ply * L] = m;
            for (let j = 0; j < len; j++) this.pv[ply * L + 1 + j] = this.pv[(ply + 1) * L + j];
            this.pvLen[ply] = len + 1;
          }
          if (v >= beta) {
            if (k0 !== m) { this.killers[ply * 2 + 1] = k0; this.killers[ply * 2] = m; }
            if ((this.hist[hb + m] += depth * depth * 4) > 1600) for (let j = hb; j < hb + 16384; j++) this.hist[j] >>= 1;
            break;
          }
        }
      }
      let sv = best; if (sv > WINISH) sv += ply; else if (sv < -WINISH) sv -= ply;
      this.ttKey[idx] = kl; this.ttVal[idx] = sv;
      this.ttData[idx] = bm | (best >= beta ? 1 : best > a0 ? 0 : 2) << 14 | depth << 16;
      return best;
    }

    /** Win chances of all three players after p moves from->to (or as things stand if from < 0), into this.vec[ply]. */
    odds3(ply, stm, p, from, to) {
      const o = this.vec, i = ply * 3; let hi = -INF, t = 0;
      for (let q = 0; q < 3; q++) { const v = this.nval(q, ply, (q - stm + 3) % 3, p, from, to); this.nv[q] = v; if (v > hi) hi = v; }
      for (let q = 0; q < 3; q++) t += this.nv[q] = Math.exp(this.nv[q] - hi);
      for (let q = 0; q < 3; q++) o[i + q] = this.nv[q] / t;
    }
    /** Everyone for themselves: each player picks the move with the best win chance for that player (max^n, with a beam). */
    searchN(p, depth, ply) {
      if ((++this.calls & 127) === 0 && this.now() > this.deadline) this.abort = true;
      if (this.abort) return;
      const base = ply * MAXM, moves = this.moves, ms = this.mscore, o = this.vec, i3 = ply * 3, nx = (p + 1) % 3, L = MAXPLY + 2;
      let n = this.gen(p, base, this.o.minGain); if (!n) n = this.gen(p, base, -99);
      this.nodes += n; this.pvLen[ply] = 0;
      if (!n) { this.odds3(ply, nx, 0, -1, -1); return; }
      let bi = base;
      for (let i = base; i < base + n; i++) {
        const m = moves[i], w = this.winnerAfter(p, m & 127, m >> 7);
        if (w >= 0) ms[i] = w === p ? INF : -INF; else { this.odds3(ply, nx, p, m & 127, m >> 7); ms[i] = o[i3 + p] * 1e6; }
        if (ms[i] > ms[bi]) bi = i;
      }
      const m0 = moves[bi]; this.pv[ply * L] = m0; this.pvLen[ply] = 1;
      if (ms[bi] === INF) { o[i3] = o[i3 + 1] = o[i3 + 2] = 0; o[i3 + p] = 1; return; }
      if (depth <= 1) { this.odds3(ply, nx, p, m0 & 127, m0 >> 7); return; }
      const [a, b] = this.o.maxn, cap = Math.min(n, p === this.root ? a : b); let best = -1, r0 = 0, r1 = 0, r2 = 0;
      for (let i = 0; i < cap; i++) {
        bi = base + i; for (let j = bi + 1; j < base + n; j++) if (ms[j] > ms[bi]) bi = j;
        const m = moves[bi], sc = ms[bi]; if (sc === -INF) break; moves[bi] = moves[base + i]; ms[bi] = ms[base + i]; moves[base + i] = m; ms[base + i] = sc;
        this.make(p, m & 127, m >> 7, ply); this.setTurn(nx); this.searchN(nx, depth - 1, ply + 1); this.setTurn(p); this.unmake(p, m & 127, m >> 7);
        if (this.abort) return;
        const c = i3 + 3, v = o[c + p];
        if (v > best) {
          best = v; r0 = o[c]; r1 = o[c + 1]; r2 = o[c + 2]; const len = this.pvLen[ply + 1]; this.pv[ply * L] = m;
          for (let j = 0; j < len; j++) this.pv[ply * L + 1 + j] = this.pv[(ply + 1) * L + j]; this.pvLen[ply] = len + 1;
        }
      }
      if (best >= 0) { o[i3] = r0; o[i3 + 1] = r1; o[i3 + 2] = r2; } else this.odds3(ply, nx, p, m0 & 127, m0 >> 7);
    }

    /**
     * Search the position. opts: { depth, ms, multi, only:[moves], avoid:Set(hash strings), onDepth }
     * Returns { lines:[{move, score, pv}], depth, nodes, ms }, lines sorted best first.
     */
    think(s, opts = {}) {
      const { depth = 30, ms = 1e9, multi = 1, only, avoid, onDepth, all = false } = opts;
      const t0 = this.now(); this.deadline = t0 + ms; this.abort = false; this.nodes = 0; this.calls = 0;
      this.root = s.turn; this.killers.fill(0); this.hist.fill(0); this.load(s);
      const p = s.turn, P = this.P, nx = (p + 1) % P;
      let list = legalMoves(s); if (only) list = list.filter(m => only.includes(m));
      let rm = list.map(m => ({ move: m, score: 0, pv: [m], st: 0, win: this.winnerAfter(p, m & 127, m >> 7), rep: false }));
      for (const r of rm) {
        r.st = r.win === p ? WIN : r.win >= 0 ? -WIN : this.evalFor(p, 0, nx, p, r.move & 127, r.move >> 7);
        if (avoid && avoid.size && avoid.has(hashOf(play(s, r.move)))) { r.rep = true; r.st -= 4 * S; }
        r.score = r.st;
      }
      rm.sort((a, b) => b.st - a.st);
      const pack = (d) => ({ lines: rm.slice(0, all ? rm.length : multi).map(r => ({ move: r.move, score: r.score, pv: r.pv.slice() })), depth: d, nodes: this.nodes, ms: this.now() - t0 });
      let result = pack(1); if (!rm.length) return result;
      const K = Math.min(all ? rm.length : multi, rm.length), L = MAXPLY + 2;
      const child = (r, d, a, b) => {
        if (r.win >= 0) return r.win === p ? WIN : -WIN;
        const f = r.move & 127, t = r.move >> 7; this.make(p, f, t, 0); this.setTurn(nx);
        let v;
        if (P === 3 && this.o.maxn) { this.searchN(nx, d - 1, 1); const c = Math.min(1 - 1e-6, Math.max(1e-6, this.vec[3 + p])); v = Math.round(Math.log(c / (1 - c)) * S); }
        else v = -this.search(nx, d - 1, -b, -a, 1, true);
        this.setTurn(p); this.unmake(p, f, t); return v;
      };
      for (let d = 2; d <= depth; d++) {
        const done = [];
        for (let k = 0; k < K && !this.abort; k++) {
          let alpha = -INF, best = null; const rest = rm.filter(r => !done.includes(r));
          for (let i = 0; i < rest.length; i++) {
            const r = rest[i], pen = r.rep ? 4 * S : 0; let v;
            if (i === 0) v = child(r, d, -INF, INF) - pen;
            else {
              const red = this.o.lmr && d >= 4 && i >= 8 ? (i >= 24 ? 2 : 1) : 0;
              v = child(r, d - red, alpha + pen, alpha + pen + 1) - pen;
              if (red && v > alpha && !this.abort) v = child(r, d, alpha + pen, alpha + pen + 1) - pen;
              if (v > alpha && !this.abort) v = child(r, d, alpha + pen, INF) - pen;
            }
            if (this.abort) break;
            if (v > alpha) {
              alpha = v; best = r; r.score = v;
              r.pv = [r.move]; if (r.win < 0) for (let j = 0; j < this.pvLen[1]; j++) r.pv.push(this.pv[L + j]);
              if (!K || K === 1) { rm = [r, ...rm.filter(x => x !== r)]; }
            }
          }
          if (this.abort) { if (best && k === 0 && best !== rm[0]) rm = [best, ...rm.filter(x => x !== best)]; break; }
          done.push(best);
        }
        if (this.abort) { if (K === 1) result = pack(d - 1); break; }
        done.sort((a, b) => b.score - a.score);
        rm = [...done, ...rm.filter(r => !done.includes(r))];
        result = pack(d); if (onDepth) onDepth(result);
        if (Math.abs(rm[0].score) > WINISH && WIN - Math.abs(rm[0].score) <= d && K === 1) break;
        if (rm.length === 1 && !opts.full) break;
      }
      result.nodes = this.nodes; result.ms = this.now() - t0;
      return result;
    }
    /** Raw per-player net outputs for the position (softmax gives win chances). */
    raw(s) { this.load(s); return Array.from({ length: this.P }, (_, q) => this.nval(q, 0, (q - s.turn + this.P) % this.P, 0, -1, -1)); }
  }

  return { N, PIECES, MIN_OWN, cells, NB, JP, MIRROR, modes, setSideStops, isTri, S, WIN, WINISH, initial, clone, mv, mFrom, mTo, destinations, legalMoves, hasFinished, play, pass, rowsLeft, hashOf, handNet, unpackNet, Searcher };
})();
if (typeof module !== 'undefined') module.exports = Pigeon;
