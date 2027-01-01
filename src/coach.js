'use strict';
/*
 * Coach logic on top of the engine: endgame race solver, difficulty levels, move facts and wording.
 * Everything said about a move is computed from the position, never guessed.
 */
const PigeonCoach = ((G) => {
  const {N, modes, NB, JP} = G;
  const adv = (s, p, c) => modes[s.P].adv[p][c];

  // ---------- race solver ----------
  /** True when p's pieces can no longer meet anyone else's (two-player games only). */
  function isRace(s) {
    if (s.P !== 2) return false;
    let back = 99,
      front = 99;
    for (let c = 0; c < N; c++) {
      const v = s.board[c];
      if (!v) continue;
      const a = modes[2].adv[0][c];
      if (v === 1) back = Math.min(back, a);
      else front = Math.min(front, 16 - a);
    }
    return back > 16 - front; // my last piece is past their last piece
  }
  /** Beam search for the fewest turns player p needs to get home, everyone else frozen. Returns {turns, moves}. */
  function raceTurns(s, p, width = 400, limit = 40) {
    const M = modes[s.P],
      A = M.adv[p],
      T = M.inT[p],
      ok = M.ok[p],
      rot = M.rot[p],
      base = new Uint8Array(N);
    let filled = 0;
    for (let c = 0; c < N; c++)
      if (s.board[c] && s.board[c] !== p + 1) {
        base[c] = 1;
        if (T[c]) filled++;
      }
    const need = G.PIECES - filled,
      start = [];
    for (let c = 0; c < N; c++) if (s.board[c] === p + 1) start.push(c);
    const inside = (a) => {
      let k = 0;
      for (const c of a) k += T[c];
      return k;
    };
    if (inside(start) >= need) return {turns: 0, moves: []};
    const worth = new Float64Array(N);
    for (let c = 0; c < N; c++) {
      const k = G.cells[rot[c]],
        a = A[c],
        left = 16 - a;
      worth[c] = a - 0.06 * left * left - (0.12 * Math.abs(k.x - k.y)) / 2 + (T[c] ? 1.5 : 0);
    }
    const Z =
      raceTurns.z ||
      (raceTurns.z = Array.from({length: N}, (_, i) => {
        let x = Math.imul(i + 1, 0x9e3779b1);
        x ^= x >>> 15;
        x = Math.imul(x, 0x85ebca77);
        let y = Math.imul(i + 77, 0xc2b2ae3d);
        y ^= y >>> 13;
        y = Math.imul(y, 0x27d4eb2f);
        return (x >>> 0) * 1048576 + ((y ^ (y >>> 16)) >>> 12);
      }));
    const key = (a) => {
      let l = 0,
        h = 0;
      for (const c of a) {
        const z = Z[c];
        l ^= (z % 4294967296) | 0;
        h ^= (z / 4294967296) | 0;
      }
      return (h & 0xfffff) * 4294967296 + (l >>> 0);
    };
    let beam = [{a: start, v: 0, up: null, m: 0}];
    const visited = new Set([key(start)]);
    const occ = new Uint8Array(N),
      seen = new Int32Array(N),
      stack = [];
    let st = 0;
    for (let t = 1; t <= limit; t++) {
      const next = [];
      for (const b of beam) {
        occ.set(base);
        for (const c of b.a) occ[c] = 1;
        const inN = inside(b.a);
        for (let i = 0; i < b.a.length; i++) {
          const from = b.a[i],
            lock = T[from];
          occ[from] = 0;
          seen[from] = ++st;
          stack.length = 0;
          stack.push(from);
          const tos = [];
          while (stack.length) {
            const at = stack.pop(),
              c = at * 6;
            for (let d = c; d < c + 6; d++) {
              const o = NB[d];
              if (o < 0 || !occ[o]) continue;
              const l = JP[d];
              if (l < 0 || occ[l] || seen[l] === st || (T[at] && !T[l])) continue;
              seen[l] = st;
              stack.push(l);
              tos.push(l);
            }
          }
          for (let d = from * 6; d < from * 6 + 6; d++) {
            const l = NB[d];
            if (l >= 0 && !occ[l] && seen[l] !== st) tos.push(l);
          }
          occ[from] = 1;
          for (const to of tos) {
            if (!ok[to] || A[to] < A[from] || (lock && !T[to])) continue;
            const node = {a: b.a, i, to, v: b.v + worth[to] - worth[from], up: b, m: G.mv(from, to)};
            if (inN + T[to] - lock >= need) {
              const moves = [];
              for (let n = node; n.up; n = n.up) moves.unshift(n.m);
              return {turns: t, moves};
            }
            next.push(node);
          }
        }
      }
      if (!next.length) break;
      next.sort((x, y) => y.v - x.v);
      beam = [];
      for (const n of next) {
        const a = n.a.slice();
        a[n.i] = n.to;
        const k = key(a);
        if (visited.has(k)) continue;
        visited.add(k);
        n.a = a;
        beam.push(n);
        if (beam.length >= width) break;
      }
    }
    return {turns: Infinity, moves: []};
  }

  // ---------- levels ----------
  // temp: how loosely it picks among good-looking moves (in logits). Steps are set by matches, see train/levels.js.
  const LEVELS = [
    {name: 'Beginner', depth: 1, temp: 0.14},
    {name: 'Novice', depth: 1, temp: 0.1},
    {name: 'Casual', depth: 1, temp: 0.07},
    {name: 'Improving', depth: 1, temp: 0.045},
    {name: 'Club', depth: 2, temp: 0.065, temp3: 0.035},
    {name: 'Strong', depth: 2, temp: 0.035, temp3: 0.02},
    {name: 'Expert', depth: 3, temp: 0.065, depth3: 4, temp3: 0.025},
    {name: 'Master', depth: 4, temp: 0.045, depth3: 4, temp3: 0.01},
    {name: 'Elite', depth: 5, temp: 0.03, depth3: 6, temp3: 0.008},
    {name: 'Full strength', depth: 30, temp: 0, ms: 2500},
  ];
  function pickMove(eng, s, level, avoid, rnd = Math.random) {
    const L = LEVELS[level];
    if (!G.legalMoves(s).length) return null;
    if (!L.temp) {
      if (level === LEVELS.length - 1 && isRace(s)) {
        const r = raceTurns(s, s.turn, 500);
        if (r.moves.length) return r.moves[0];
      }
      return eng.think(s, {depth: L.depth, ms: L.ms, avoid}).lines[0].move;
    }
    const temp = s.P === 3 && L.temp3 ? L.temp3 : L.temp; // scores sit closer together with three players
    const lines = eng.think(s, {depth: (s.P === 3 && L.depth3) || L.depth, ms: 1500, avoid, all: true}).lines;
    if (lines[0].score > G.WINISH) return lines[0].move;
    const w = lines.map((l) => Math.exp(Math.max(-40, (l.score - lines[0].score) / G.S / temp)));
    let r = rnd() * w.reduce((a, b) => a + b);
    for (let i = 0; i < w.length; i++) if ((r -= w[i]) <= 0) return lines[i].move;
    return lines[0].move;
  }

  // ---------- facts about a move ----------
  function bestGain(s, p) {
    let best = {gain: 0, from: -1, to: -1, path: []};
    for (let c = 0; c < N; c++)
      if (s.board[c] === p + 1)
        for (const [to, path] of G.destinations(s, c)) {
          const g = adv(s, p, to) - adv(s, p, c);
          if (g > best.gain) best = {gain: g, from: c, to, path};
        }
    return best;
  }
  const rear = (s, p) => {
    let m = 99,
      n = 0;
    for (let c = 0; c < N; c++)
      if (s.board[c] === p + 1) {
        const a = adv(s, p, c);
        if (a < m) {
          m = a;
          n = 1;
        } else if (a === m) n++;
      }
    return {row: m, count: n};
  };
  function facts(s, m) {
    const p = s.turn,
      from = G.mFrom(m),
      to = G.mTo(m),
      path = G.destinations(s, from).get(to),
      n = G.play(s, m),
      T = modes[s.P].inT[p],
      jump = !NB.slice(from * 6, from * 6 + 6).includes(to) || path.length > 2;
    const rivals = [];
    for (let q = 0; q < s.P; q++) if (q !== p) rivals.push({q, before: bestGain(s, q), after: bestGain(n, q)});
    const r = rear(s, p);
    return {
      p,
      from,
      to,
      path,
      jump,
      hops: jump ? path.length - 1 : 0,
      gain: adv(s, p, to) - adv(s, p, from),
      wins: n.winner === p,
      enters: !!(T[to] && !T[from]),
      inside: !!T[from],
      last: adv(s, p, from) === r.row && r.count <= 2,
      rearAfter: rear(n, p),
      next: bestGain(n, p),
      nextBefore: bestGain(s, p),
      rivals,
      piecesHome: modes[s.P].target[p].filter((c) => n.board[c] === p + 1).length,
    };
  }
  const rows = (n) => `${n} row${n === 1 ? '' : 's'}`;
  const names = ['You', 'Red', 'Blue'];
  /** One or two short sentences on what the move does. */
  function explain(s, m, f = facts(s, m)) {
    if (f.wins) return 'Fills the triangle and wins.';
    const out = [];
    if (f.jump && f.gain > 0) out.push(`${f.hops > 1 ? f.hops + ' hops' : 'One hop'}, ${rows(f.gain)} forward`);
    else if (f.jump) out.push(f.gain === 0 ? 'Hops sideways' : `Hops back ${rows(-f.gain)}`);
    else out.push(f.gain > 0 ? 'Steps forward' : f.gain === 0 ? 'Steps sideways' : 'Steps back');
    if (f.last && f.gain > 1) out[0] += ' with your last piece';
    else if (f.enters) out[0] += `, into the triangle (${f.piecesHome} of 10 in)`;
    else if (f.inside) out[0] += ' inside the triangle to make room';
    const block = f.rivals
      .filter((r) => r.before.gain - r.after.gain >= 3)
      .sort((a, b) => b.before.gain - b.after.gain - (a.before.gain - a.after.gain))[0];
    const setup = f.next.gain - f.nextBefore.gain;
    if (f.next.gain >= 4 && (setup >= 2 || f.gain <= 1))
      out.push(`${setup >= 2 ? 'Sets up' : 'Keeps'} a ${f.next.gain}-row jump for next turn`);
    if (block) out.push(`Cuts ${names[block.q]}'s longest jump from ${block.before.gain} rows to ${block.after.gain}`);
    return out.slice(0, 3).join('. ') + '.';
  }
  /** Why `m` was worse than `best`: the largest concrete difference between the two. */
  function compare(s, m, best, brief) {
    const a = facts(s, m),
      b = facts(s, best),
      d = [];
    if (b.wins) return 'You had a winning move.';
    const worst = (f) => f.rivals.reduce((x, r) => (r.after.gain > x.after.gain ? r : x), f.rivals[0]);
    const wa = worst(a),
      wb = worst(b),
      give = wa.after.gain - wb.after.gain;
    if (give >= 2)
      d.push([
        give * 1.1,
        `It leaves ${names[wa.q]} a ${wa.after.gain}-row jump. The best move holds them to ${wb.after.gain}.`,
      ]);
    const gain = b.gain - a.gain;
    if (gain >= 2)
      d.push([
        gain,
        a.gain < 0
          ? `It goes back ${rows(-a.gain)}. The best move gains ${b.gain}.`
          : `It gains ${a.gain ? rows(a.gain) : 'no ground'}. The best move gains ${b.gain}.`,
      ]);
    const nxt = b.next.gain - a.next.gain;
    if (nxt >= 2)
      d.push([
        nxt * 0.9,
        `Your longest jump next turn is ${rows(a.next.gain)}. After the best move it would be ${b.next.gain}.`,
      ]);
    if (b.last && b.gain > 1 && !a.last)
      d.push([2.5, 'Your last piece is still stuck at the back. The best move brings it up.']);
    if (!d.length)
      return brief ? '' : 'The difference only shows up several moves later. Play out the best line to see it.';
    d.sort((x, y) => y[0] - x[0]);
    return d
      .slice(0, brief ? 1 : 2)
      .map((x) => x[1])
      .join(' ');
  }

  const chance = (score) => 1 / (1 + Math.exp(-score / G.S));
  const GRADES = [
    {max: 0.015, name: 'Best move', key: 'best'},
    {max: 0.04, name: 'Good move', key: 'good'},
    {max: 0.09, name: 'Inaccuracy', key: 'meh'},
    {max: 0.18, name: 'Mistake', key: 'bad'},
    {max: 9, name: 'Blunder', key: 'awful'},
  ];
  const grade = (loss) => GRADES.find((g) => loss < g.max);
  return {
    isRace,
    raceTurns,
    LEVELS,
    pickMove,
    facts,
    bestGain,
    explain,
    compare,
    chance,
    GRADES,
    grade,
    names,
    setNames: (a) => a.forEach((x, i) => (names[i] = x)),
  };
})(typeof Pigeon !== 'undefined' ? Pigeon : require('./engine.js'));
if (typeof module !== 'undefined') module.exports = PigeonCoach;
