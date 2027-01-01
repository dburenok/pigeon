'use strict';
/* Runs inside a Web Worker. The coach and the opponents each get their own copy, so they think at the same time. */
const engines = {};
const engine = (P) => engines[P] || (engines[P] = new Pigeon.Searcher(P, Pigeon.unpackNet(NETS[P]), NETS.opts[P]));
const G = Pigeon,
  C = PigeonCoach;
const chance = (score, P) => C.chance(score * NETS.scale[P]); // measured on self-play games, see train/calibrate.js

function split(s, mine) {
  // win chances per player; the search decides mine, the net divides the rest
  const raw = engine(s.P).raw(s),
    me = s.turn,
    out = Array(s.P).fill(0);
  let t = 0;
  for (let q = 0; q < s.P; q++) if (q !== me) t += out[q] = Math.exp(raw[q] - Math.max(...raw));
  for (let q = 0; q < s.P; q++) out[q] = q === me ? mine : t ? (out[q] / t) * (1 - mine) : (1 - mine) / (s.P - 1);
  return out;
}
const raceScore = (margin) => 4 * (margin + 0.5) * G.S;
function race(s, only) {
  const p = s.turn,
    q = 1 - p,
    theirs = C.raceTurns(s, q, 500).turns,
    best = C.raceTurns(s, p, 700),
    A = G.modes[s.P].adv[p];
  const lines = [];
  for (const m of only || G.legalMoves(s)) {
    if (!only && A[G.mTo(m)] < A[G.mFrom(m)]) continue;
    const n = G.play(s, m);
    let r = n.winner === p ? {turns: 0, moves: []} : C.raceTurns(n, p, only ? 500 : 120);
    if (m === best.moves[0]) r = {turns: best.turns - 1, moves: best.moves.slice(1)};
    const turns = r.turns + 1,
      score = n.winner === p ? G.WIN : raceScore(theirs - turns);
    lines.push({
      move: m,
      turns,
      score,
      chance: C.chance(score),
      pv: [m, ...r.moves],
      solo: true,
      gain: A[G.mTo(m)] - A[G.mFrom(m)],
    });
  }
  lines.sort((a, b) => a.turns - b.turns || (b.move === best.moves[0]) - (a.move === best.moves[0]) || b.gain - a.gain);
  return {lines, race: {mine: lines.length ? lines[0].turns : 0, theirs}, depth: 0};
}
const lineOf = (l, P) => ({...l, chance: chance(l.score, P)});

const jobs = {
  analyze({state: s, ms, multi, avoid}, id) {
    if (C.isRace(s)) {
      const r = race(s);
      r.split = split(s, r.lines[0] ? r.lines[0].chance : 0.5);
      return r;
    }
    const pack = (r) => ({
      lines: r.lines.map((l) => lineOf(l, s.P)),
      depth: r.depth,
      split: split(s, r.lines.length ? chance(r.lines[0].score, s.P) : 0.5),
    });
    return pack(
      engine(s.P).think(s, {
        ms,
        multi,
        avoid: new Set(avoid),
        full: true,
        onDepth: (r) => {
          if (r.depth > 2 && r.ms > 40) postMessage({id, info: pack(r)});
        },
      }),
    );
  },
  score({state: s, move, depth}) {
    if (C.isRace(s)) return race(s, [move]).lines[0];
    return lineOf(engine(s.P).think(s, {only: [move], depth: Math.max(depth, 2), ms: 5000, full: true}).lines[0], s.P);
  },
  move({state, level, avoid}) {
    return C.pickMove(engine(state.P), state, level, new Set(avoid));
  },
};
onmessage = ({data}) => {
  G.setSideStops(data.sideStops);
  postMessage({id: data.id, result: jobs[data.type](data, data.id)});
};
