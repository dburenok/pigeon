// node build.js [net2] [net3]: packs everything into one file, pigeon.html
const fs = require('node:fs'),
  {G, loadNet, loadShape} = require('./train/lib.js'),
  R = (f) => fs.readFileSync(__dirname + '/src/' + f, 'utf8');
const cfg = JSON.parse(R('nets.json'));
/** Arrays as 16-bit integers in base64, each with its own scale. */
function shrink(arrays) {
  const s = arrays.map((a) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0) / 32767 || 1),
    ints = Int16Array.from(arrays.flatMap((a, i) => [...a].map((x) => Math.round(x / s[i]))));
  return {s, d: Buffer.from(ints.buffer).toString('base64')};
}
const pack = (P) => {
  const n = loadNet(cfg[P] === 'hand' ? 'hand' : __dirname + '/' + cfg[P], P);
  return {P, H: n.H, ...shrink([n.W, n.B, n.psq, n.V, n.hb])};
};
const packShape = () => {
  const {C, L, K, arrays} = loadShape(__dirname + '/' + cfg.shape);
  return {C, L, K, ...shrink(arrays)};
};
const core = [
    R('engine.js'),
    R('shape.js'),
    R('coach.js'),
    `const NETS = ${JSON.stringify({2: pack(2), 3: pack(3), shape: packShape(), opts: cfg.opts, scale: cfg.scale})};`,
  ].join('\n'),
  put = (h, k, v) => h.replace(`/*${k}*/`, () => v);
let h = R('index.html');
for (const [k, v] of [
  ['STYLE', R('style.css')],
  ['CORE', core],
  ['WORKER', R('worker.js')],
  ['APP', R('app.js')],
]) {
  if (/<\/script/i.test(v)) throw Error(k + ' contains a closing script tag');
  h = put(h, k, v);
}
fs.writeFileSync(__dirname + '/pigeon.html', h);
console.log('pigeon.html', (h.length / 1024).toFixed(0) + ' KB');
