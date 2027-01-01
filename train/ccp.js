// Pigeon as an engine speaking CCP (the Chinese Checkers Protocol used by JumpStar's public referee), two players.
// node train/ccp.js [net] [optsJson]      Their player 0 starts at the top, which is player 1 here.
const {G, loadNet} = require('./lib.js'),
  C = require('../src/coach.js'),
  rl = require('node:readline').createInterface({input: process.stdin});
const net = require('node:path').resolve(__dirname, '..', process.argv[2] || require('../src/nets.json')[2]),
  e = new G.Searcher(
    2,
    loadNet(net, 2),
    process.argv[3] ? JSON.parse(process.argv[3]) : require('../src/nets.json').opts[2],
  );
let s = null,
  seen = new Set(),
  last = 1e9;
const say = (t) => process.stdout.write(t + '\n');
rl.on('line', (line) => {
  const w = line.trim().split(/\s+/),
    arg = (k) => w[w.indexOf(k) + 1];
  if (w[0] === 'ccp') {
    say('id name Pigeon');
    say('ccpok');
  } else if (w[0] === 'protocol') say('protocol ccp 1');
  else if (w[0] === 'isready') say('readyok');
  else if (w[0] === 'position') {
    const ply = +(w.includes('ply') ? arg('ply') : 0);
    if (ply <= last) seen = new Set();
    last = ply; // a new game started
    s = {
      P: 2,
      board: Int8Array.from(w[2], (c) => (c === '0' ? 2 : c === '1' ? 1 : 0)),
      turn: 1 - +arg('player'),
      winner: -1,
      ply,
    };
    seen.add(G.hashOf(s));
  } else if (w[0] === 'go') {
    const ms = w.includes('movetime') ? +arg('movetime') * 0.95 : 1000;
    let m;
    if (C.isRace(s)) {
      const r = C.raceTurns(s, s.turn, 500);
      m = r.moves[0];
    }
    if (m === undefined) m = e.think(s, {ms, avoid: seen}).lines[0].move;
    seen.add(G.hashOf(G.play(s, m)));
    say('bestmove ' + G.destinations(s, G.mFrom(m)).get(G.mTo(m)).join('-'));
  } else if (w[0] === 'quit') process.exit(0);
});
