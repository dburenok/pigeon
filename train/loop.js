// node train/loop.js --players 3 [--minutes 120]
//
// Trains in short rounds until the time is up or you press Ctrl-C. Each round:
//   1. the best net so far plays itself, sometimes with weaker players mixed in
//   2. two candidates learn from the recent games: one the same size, one twice as big
//   3. both play the best net, and the better one plays a second match on new openings
// A candidate that wins both replaces nets/<N>-players.net and the app is rebuilt, so stopping is always safe.
const fs = require('node:fs'),
  path = require('node:path');
const {spawn} = require('node:child_process');
const {loadNet, cpus} = require('./lib.js');

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : Number(process.argv[i + 1]);
};
const P = arg('players', 2);
// The shape net in nets/3-players-shape.net corrects the small three-player net, so replacing that one alone would break it.
if (P === 3) {
  console.error('The three-player nets depend on each other; this script only trains two-player nets.');
  process.exit(1);
}
const end = Date.now() + arg('minutes', 1e6) * 60000;

// Three-player results are mostly luck, so those nets learn mainly from the search's own judgment.
const SETTINGS = {
  2: {searchWeight: 0.6, weightDecay: 1e-4, epochs: 6, mix: 0.1, keep: 1},
  3: {searchWeight: 0.9, weightDecay: 0.05, epochs: 5, mix: 0.3, keep: 0.8},
}[P];
const PLAY_SECONDS = 480,
  DEPTH = 4,
  WINDOW = 6,
  MOVE_MS = 20,
  MAX_SIZE = 64;

const root = path.join(__dirname, '..'),
  work = path.join(__dirname, 'work');
const best = path.join(root, 'nets', `${P}-players.net`);
const file = (name) => path.join(work, `${P}p-${name}`);
const stateFile = file('state.json');
fs.mkdirSync(work, {recursive: true});
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile)) : {round: 0, wins: 0};

function log(text) {
  const line = `${new Date().toTimeString().slice(0, 5)}  ${text}`;
  console.log(line);
  fs.appendFileSync(file('log.txt'), line + '\n');
}
function run(cmd, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args.map(String), {cwd: root, env: {...process.env, ...env}});
    let out = '',
      err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('exit', (code) =>
      code ? reject(new Error(`${args[0]} failed:\n${err.slice(-800)}`)) : resolve(out.trim()),
    );
  });
}
/** Points above an even score, in percent. */
async function match(net, games, workers, seed) {
  const out = await run('node', ['train/match.js', P, games, MOVE_MS, net, best], {W: workers, SEED: seed});
  const [, won, even] = out.match(/= ([\d.]+)% \(even = ([\d.]+)%/);
  return {won: +won, even: +even, lead: won - even};
}

async function round() {
  const n = ++state.round,
    size = loadNet(best, P).H;
  log(`round ${n}: playing for ${PLAY_SECONDS / 60} minutes`);
  log(
    '  ' +
      (await run('node', ['train/datagen.js', P, best, 1e7, DEPTH, file(`games${n}`)], {
        SECS: PLAY_SECONDS,
        MIX: SETTINGS.mix,
        KEEP: SETTINGS.keep,
        W: cpus,
      })),
  );

  const data = [];
  for (let i = n; i > Math.max(0, n - WINDOW); i--) data.push(file(`games${i}`));
  for (const f of fs.readdirSync(work))
    if (f.startsWith(`${P}p-games${n - WINDOW}.`)) fs.unlinkSync(path.join(work, f));

  const sizes = size < MAX_SIZE ? [size, size * 2] : [size];
  const threads = Math.floor(cpus / sizes.length);
  const candidates = await Promise.all(
    sizes.map(async (h) => {
      const net = file(`size${h}.net`);
      const from = h === size ? best : fs.existsSync(net) ? net : ''; // a bigger net keeps growing between rounds
      await run('python3', ['train/train.py', P, h, net, ...data], {
        LAM: SETTINGS.searchWeight,
        WD: SETTINGS.weightDecay,
        EPOCHS: SETTINGS.epochs,
        THREADS: threads,
        INIT: from,
      });
      return {h, net};
    }),
  );

  await Promise.all(candidates.map(async (c) => (c.first = await match(c.net, 210, threads, n * 1000))));
  for (const c of candidates) log(`  size ${c.h}: ${c.first.won}% (even ${c.first.even}%)`);
  const top = candidates.sort((a, b) => b.first.lead - a.first.lead)[0];
  if (top.first.lead > 0) {
    const second = await match(top.net, 300, cpus, n * 1000 + 500);
    log(`  size ${top.h} again, new openings: ${second.won}% (even ${second.even}%)`);
    if (second.lead >= 2) {
      fs.copyFileSync(top.net, best);
      state.wins++;
      await run('node', ['build.js']);
      log(`  NEW BEST (number ${state.wins}), now in the app`);
    }
  }
  fs.writeFileSync(stateFile, JSON.stringify(state));
}

(async () => {
  const start = file('start.net');
  if (!fs.existsSync(start)) fs.copyFileSync(best, start); // kept so progress can be measured at the end
  while (Date.now() < end) await round();
  log(`done: ${state.round} rounds, ${state.wins} improvements`);
})().catch((e) => {
  log(String(e.message || e));
  process.exit(1);
});
