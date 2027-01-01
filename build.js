// node build.js [net2] [net3]: packs everything into one file, pigeon.html
const fs = require('node:fs'),
  {G, loadNet} = require('./train/lib.js'),
  R = (f) => fs.readFileSync(__dirname + '/src/' + f, 'utf8');
const cfg = JSON.parse(R('nets.json')),
  pack = (P) => {
    const n = loadNet(cfg[P] === 'hand' ? 'hand' : __dirname + '/' + cfg[P], P),
      A = [n.W, n.B, n.psq, n.V, n.hb],
      s = A.map((a) => Math.max(...a.map(Math.abs)) / 32767 || 1);
    return {
      P,
      H: n.H,
      s,
      d: Buffer.from(Int16Array.from(A.flatMap((a, i) => [...a].map((x) => Math.round(x / s[i])))).buffer).toString(
        'base64',
      ),
    };
  };
const core = [
    R('engine.js'),
    R('coach.js'),
    `const NETS = ${JSON.stringify({2: pack(2), 3: pack(3), opts: cfg.opts, scale: cfg.scale})};`,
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
