'use strict';
(() => {
  const G = Pigeon,
    C = PigeonCoach,
    $ = (q) => document.querySelector(q);
  const NAMES = C.names,
    SEAT = [0, 1, 2].map((i) => `var(--p${i})`),
    U = 43,
    V = (U * Math.sqrt(3)) / 2;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const XY = G.cells.map((c) => [((c.x - c.y) / 2) * U, c.z * V]);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pct = (x) => {
    const v = x * 100;
    return v > 99 && v < 100 ? '99%' : v < 1 && v > 0 ? '1%' : Math.round(v) + '%';
  };
  const turns = (n) => `${n} turn${n === 1 ? '' : 's'}`;
  const INK = {best: 'ok', good: 'ok', meh: 'meh', bad: 'bad', awful: 'awful'};
  const SLIP = ['meh', 'bad', 'awful'];

  // ---------- engines ----------
  const src = URL.createObjectURL(
    new Blob([$('#core').textContent, '\n', $('#worker').textContent], {type: 'text/javascript'}),
  );
  let jobId = 0;
  class Engine {
    constructor() {
      this.jobs = new Map();
      this.start();
    }
    start() {
      this.w = new Worker(src);
      this.w.onmessage = ({data}) => {
        const j = this.jobs.get(data.id);
        if (!j) return;
        if (data.info) return j.info && j.info(data.info);
        this.jobs.delete(data.id);
        j.done(data.result);
      };
      this.w.onerror = (e) => {
        console.error('engine error', e.message);
        this.reset();
      };
    }
    run(job, info) {
      const id = ++jobId;
      return new Promise((done) => {
        this.jobs.set(id, {done, info});
        this.w.postMessage({...job, id, sideStops: app.side});
      });
    }
    /** Drop whatever it is doing. Waiting callers get null. */
    reset() {
      if (!this.jobs.size) return;
      this.w.terminate();
      const j = [...this.jobs.values()];
      this.jobs.clear();
      this.start();
      j.forEach((x) => x.done(null));
    }
  }

  // ---------- state ----------
  const app = {
    P: 2,
    first: 0,
    side: true,
    states: [],
    recs: [],
    cur: 0,
    mode: 'show',
    levels: [0, 3, 3],
    manual: [false, false, false],
    auto: false,
    ms: 2000,
    threats: false,
    hold: false,
    sel: -1,
    hover: null,
    hint: 0,
    preview: null,
    token: 0,
    moving: Promise.resolve(),
  };
  const SAVE = 'pigeon.v1',
    keep = ['P', 'first', 'side', 'mode', 'levels', 'manual', 'ms', 'threats'];
  const save = () => {
    try {
      localStorage.setItem(
        SAVE,
        JSON.stringify({
          ...Object.fromEntries(keep.map((k) => [k, app[k]])),
          recs: app.recs.map(({m, grade, loss, lossTurns, best, chance, turn}) => ({
            m,
            grade,
            loss,
            lossTurns,
            best,
            chance,
            turn,
          })),
        }),
      );
    } catch {
      /* private window: nothing is kept */
    }
  };
  let coach, rival;
  const thoughts = new WeakMap(); // state -> { lines, depth, race, split, done, ready }
  const now = () => app.states[app.cur],
    end = () => app.states.length - 1,
    live = () => app.cur === end();
  const mine = (s) => s.turn === 0 || app.manual[s.turn];
  const past = (i) => app.states.slice(0, i + 1).map(G.hashOf);

  function think(i) {
    const s = app.states[i];
    let t = thoughts.get(s);
    if (t) return t;
    t = {lines: [], depth: 0, done: false};
    thoughts.set(s, t);
    const show = () => {
      if (now() !== s || app.preview) return;
      if (app.pressed) app.stale = true;
      else {
        panels();
        overlay();
      }
    }; // never redraw under a finger
    // Live answers while it looks deeper; the page marks them as unfinished until `done`.
    t.ready = coach
      .run({type: 'analyze', state: s, ms: app.ms, multi: 3, avoid: past(i)}, (r) => {
        Object.assign(t, r);
        show();
      })
      .then((r) => {
        if (!r) {
          if (thoughts.get(s) === t) thoughts.delete(s);
          return null;
        } // cancelled; a newer search may own this position
        Object.assign(t, r, {done: true});
        if (r.lines.length) app.recs[i] && app.recs[i].turn === 0 && (app.recs[i].chance = r.lines[0].chance);
        show();
        return t;
      });
    return t;
  }

  // ---------- game flow ----------
  function begin(states, recs) {
    coach.reset();
    rival.reset();
    Object.assign(app, {
      states,
      recs,
      cur: states.length - 1,
      hold: false,
      sel: -1,
      hint: 0,
      preview: null,
      hover: null,
    });
    go();
  }
  const fresh = () => begin([G.initial(app.P, app.first)], []);
  async function go() {
    const tk = ++app.token,
      s = now();
    app.sel = -1;
    app.hover = null;
    app.hint = 0;
    render();
    save();
    if (s.winner >= 0) return;
    if (!G.legalMoves(s).length) {
      app.states.length = app.cur + 1;
      app.recs.length = app.cur;
      app.recs.push({m: -1, turn: s.turn});
      app.states.push(G.pass(s));
      app.cur++;
      return go();
    }
    if (s.turn === 0) {
      const t = think(app.cur);
      if (app.auto && live()) {
        await Promise.all([t.ready, app.moving, sleep(500)]);
        if (tk === app.token && t.lines.length) play(t.lines[0].move);
      }
      return;
    }
    if (!live() || app.hold || app.manual[s.turn]) return;
    const [m] = await Promise.all([
      rival.run({type: 'move', state: s, level: app.levels[s.turn], avoid: past(app.cur)}),
      app.moving.then(() => sleep(350)),
    ]);
    if (tk === app.token && m !== null) play(m);
  }
  function play(m) {
    const s = now(),
      path = G.destinations(s, G.mFrom(m)).get(G.mTo(m));
    if (!path) return;
    const known = thoughts.get(s),
      rec = {m, turn: s.turn};
    app.states.length = app.cur + 1;
    app.recs.length = app.cur;
    app.recs.push(rec);
    app.states.push(G.play(s, m));
    app.cur++;
    if (s.turn === 0 && !app.auto) {
      app.hold = app.mode === 'test' && now().winner < 0;
      judge(app.cur - 1, rec, s, known);
    } else if (s.turn === 0 && known && known.lines.length)
      Object.assign(rec, {chance: known.lines[0].chance, grade: 'best', loss: 0, best: m});
    app.moving = slide(path, s.turn);
    go();
  }
  /** Compare the move just played with the best one, at the same search depth. */
  async function judge(i, rec, s, t) {
    t = t || think(i);
    rec.pending = true;
    await t.ready;
    if (app.recs[i] !== rec) return;
    const best = t.lines[0];
    let line = best && t.lines.find((l) => l.move === rec.m);
    if (best && !line) line = await coach.run({type: 'score', state: s, move: rec.m, depth: t.depth});
    if (app.recs[i] !== rec) return;
    rec.pending = false;
    if (best && line) {
      rec.chance = best.chance;
      rec.best = best.move;
      rec.loss = Math.max(0, best.chance - line.chance);
      rec.lossTurns = t.race ? Math.max(0, line.turns - best.turns) : undefined;
      let g = C.grade(rec.loss).key;
      if (rec.m === best.move) g = 'best';
      else if (rec.lossTurns && (g === 'best' || g === 'good')) g = 'meh';
      rec.grade = g;
    }
    if (app.hold) {
      app.hold = !!rec.grade && ['bad', 'awful'].includes(rec.grade);
      if (!app.hold && live()) return go();
    }
    save();
    if (!app.preview) {
      panels();
      overlay();
    }
  }
  function jump(i, cut) {
    if (i < 0 || i > end()) return;
    coach.reset();
    rival.reset();
    app.preview = null;
    app.hold = false;
    app.cur = i;
    if (cut) {
      app.states.length = i + 1;
      app.recs.length = i;
    }
    go();
  }
  function takeBack() {
    let i = app.cur - 1;
    while (i > 0 && app.states[i].turn !== 0) i--;
    if (i >= 0 && app.states[i].turn === 0) {
      app.auto = false;
      jump(i, true);
    }
  }
  async function watchLine() {
    const t = thoughts.get(now()),
      l = t && t.lines[0];
    if (!l) return;
    const tk = ++app.token;
    let s = now();
    for (const m of l.pv.slice(0, app.P === 3 ? 6 : 7)) {
      if (l.solo) s = {...s, turn: 0};
      const path = m && G.destinations(s, G.mFrom(m)).get(G.mTo(m));
      if (!path || s.board[G.mFrom(m)] !== s.turn + 1) break;
      const who = s.turn;
      s = G.play(s, m);
      app.preview = {s, path, who};
      render();
      await slide(path, who);
      await sleep(calm ? 1100 : 520);
      if (tk !== app.token) return;
      if (s.winner >= 0) break;
    }
    await sleep(900);
    if (tk === app.token) {
      app.preview = null;
      go();
    }
  }

  // ---------- board ----------
  const el = $('#board');
  const P = (c) => XY[c].map((v) => v.toFixed(1)).join(' '),
    pts = (a) => a.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  function arcs(path) {
    if (path.length === 2 && G.NB.slice(path[0] * 6, path[0] * 6 + 6).includes(path[1]))
      return `M${P(path[0])}L${P(path[1])}`;
    let d = `M${P(path[0])}`;
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = XY[path[i - 1]],
        [bx, by] = XY[path[i]],
        dx = bx - ax,
        dy = by - ay,
        side = dx > 0 || (dx === 0 && dy < 0) ? 1 : -1;
      d += `Q${((ax + bx) / 2 + dy * 0.2 * side).toFixed(1)} ${((ay + by) / 2 - dx * 0.2 * side).toFixed(1)} ${P(path[i])}`;
    }
    return d;
  }
  const route = (path, live) =>
    `<path class="hint${live ? ' live' : ''}" d="${arcs(path)}"/>${path
      .slice(1, -1)
      .map((c) => `<circle class="stop" cx="${XY[c][0]}" cy="${XY[c][1]}" r="4.500"/>`)
      .join('')}<circle class="halo" cx="${XY[path[0]][0]}" cy="${XY[path[0]][1]}" r="19.500"/>`;
  function scaffold() {
    const big = (s) => [
      [0, -8 * V * s],
      [6 * U, 4 * V * s],
      [-6 * U, 4 * V * s],
    ];
    el.innerHTML = `${['edge', 'base'].map((k) => `<polygon class="${k}" points="${pts(big(1))}"/><polygon class="${k}" points="${pts(big(-1))}"/>`).join('')}
      ${G.cells.map((_, i) => `<circle class="hole" cx="${XY[i][0]}" cy="${XY[i][1]}" r="4.500"/>`).join('')}<g id="under"></g><g id="pieces"></g><g id="over" pointer-events="none"></g><g id="mark" pointer-events="none"></g>
      ${G.cells.map((_, i) => `<circle class="hit" data-c="${i}" cx="${XY[i][0]}" cy="${XY[i][1]}" r="20.500"/>`).join('')}`;
  }
  const marble = (c, seat) =>
    `<g class="piece" data-p="${c}" style="--c:${SEAT[seat]};transform:translate(${XY[c][0]}px,${XY[c][1]}px)"><circle r="16"/></g>`;
  const revealing = () => app.hold && app.showBest && app.cur > 0;
  const shown = () => (app.preview ? app.preview.s : revealing() ? app.states[app.cur - 1] : now());
  function goals() {
    // the holes each player is heading for carry their color
    const M = G.modes[app.P],
      own = {};
    for (let p = 0; p < app.P; p++) for (const c of M.target[p]) own[c] = p;
    el.querySelectorAll('.hole').forEach((n, c) => {
      n.style.fill = own[c] === undefined ? '' : SEAT[own[c]];
      n.style.opacity = own[c] === undefined ? '' : 0.55;
    });
  }
  function slide(path, seat) {
    const g = $(`#pieces [data-p="${path[path.length - 1]}"]`);
    if (!g || calm) return sleep(calm ? 250 : 0);
    g.parentNode.appendChild(g);
    const at = (c, k) => `translate(${XY[c][0]}px,${XY[c][1]}px) scale(${k})`,
      hops = path.length - 1,
      fr = [];
    for (let i = 0; i <= hops; i++) {
      fr.push({transform: at(path[i], 1), offset: i / hops, easing: 'cubic-bezier(.45,.05,.55,.95)'});
      if (i < hops) {
        const a = XY[path[i]],
          b = XY[path[i + 1]];
        fr.push({
          transform: `translate(${(a[0] + b[0]) / 2}px,${(a[1] + b[1]) / 2 - 7}px) scale(1.18)`,
          offset: (i + 0.5) / hops,
        });
      }
    }
    return Promise.race([
      g.animate(fr, {duration: Math.min(1300, 170 + hops * 190)}).finished.catch(() => {}),
      sleep(1600),
    ]);
  }
  function board() {
    const s = shown();
    let h = '';
    for (let c = 0; c < G.N; c++) if (s.board[c]) h += marble(c, s.board[c] - 1);
    $('#pieces').innerHTML = h;
    const can = !app.preview && s.winner < 0 && mine(s) && !app.hold;
    el.querySelectorAll('.hit').forEach((n, c) => {
      const live = can && s.board[c] === s.turn + 1;
      n.classList.toggle('live', live);
      if (live) {
        n.setAttribute('tabindex', 0);
        n.setAttribute('role', 'button');
        n.setAttribute('aria-label', `Piece, row ${G.cells[c].z + 9}`);
      } else {
        n.removeAttribute('tabindex');
        n.removeAttribute('role');
        n.removeAttribute('aria-label');
      }
    });
  }
  const hinting = () => {
    const s = now(),
      t = thoughts.get(s);
    return !app.preview && !app.auto && s.winner < 0 && s.turn === 0 && t && t.lines.length ? t : null;
  };
  /** Your last move's grade, on the piece you moved. Drawn once per move, so its animation plays once. */
  function mark() {
    let i = app.cur - 1;
    while (i >= 0 && app.recs[i].turn !== 0) i--;
    const r = app.recs[i],
      c = r && r.m >= 0 ? G.mTo(r.m) : -1;
    let h = '';
    if (r && r.grade && !app.auto && !app.preview && !revealing() && now().board[c] === 1) {
      const [x, y] = XY[c],
        ink = `var(--${INK[r.grade]})`,
        fine = r.grade === 'best' || r.grade === 'good';
      h = `<g data-ply="${i}" style="--c:${ink};transform:translate(${x}px,${y}px)">${r.grade === 'best' ? '<circle class="burst" r="17"/>' : ''}<g class="grade"><circle cx="13" cy="-13" r="8.500"/><path d="${fine ? 'M9.200 -13 12 -10.200 17 -15.800' : 'M13 -17.300V-12.300M13 -9.300V-9.200'}"/></g></g>`;
    }
    put('#mark', h);
  }
  function overlay() {
    const s = shown();
    let u = '',
      o = '';
    const last = revealing()
      ? null
      : app.preview
        ? {path: app.preview.path, who: app.preview.who}
        : app.cur > 0 && app.recs[app.cur - 1].m >= 0
          ? {
              path: G.destinations(app.states[app.cur - 1], G.mFrom(app.recs[app.cur - 1].m)).get(
                G.mTo(app.recs[app.cur - 1].m),
              ),
              who: app.recs[app.cur - 1].turn,
            }
          : null;
    if (last && last.path)
      u += `<g style="--c:${SEAT[last.who]}"><path class="trace" d="${arcs(last.path)}"/><circle class="ghost" cx="${XY[last.path[0]][0]}" cy="${XY[last.path[0]][1]}" r="15"/></g>`;
    if (!app.preview && s.winner < 0) {
      if (app.threats)
        for (let q = 1; q < app.P; q++) {
          const b = C.bestGain(s, q);
          if (b.gain > 1) o += `<path class="threat" style="--c:${SEAT[q]}" d="${arcs(b.path)}"/>`;
        }
      const t = hinting(),
        one = app.hover && app.hover.move !== undefined ? app.hover.move : null,
        open = app.mode === 'show' || app.hint > 1 || !live();
      if (t && app.sel < 0 && open) {
        const L = t.lines.slice(0, 3);
        for (let i = 0; i < L.length; i++) {
          if (one !== null ? L[i].move !== one : i > 0) continue; // the others appear when pointed at in the list
          const path = G.destinations(s, G.mFrom(L[i].move)).get(G.mTo(L[i].move));
          if (!path) continue;
          const [x, y] = XY[path[path.length - 1]];
          o += route(path, !t.done) + `<circle class="pin" cx="${x}" cy="${y}" r="8"/>`;
        }
      } else if (t && app.sel < 0 && app.hint === 1) {
        const [x, y] = XY[G.mFrom(t.lines[0].move)];
        o += `<circle class="halo" cx="${x}" cy="${y}" r="20.500"/>`;
      }
      const rec = app.recs[app.cur - 1];
      if (app.hold && rec && app.showBest) {
        const path = G.destinations(app.states[app.cur - 1], G.mFrom(rec.best)).get(G.mTo(rec.best));
        if (path)
          o +=
            route(path) +
            `<circle class="pin" cx="${XY[path[path.length - 1]][0]}" cy="${XY[path[path.length - 1]][1]}" r="8"/>`;
      }
      if (app.sel >= 0) {
        const [x, y] = XY[app.sel];
        o += `<circle class="sel" cx="${x}" cy="${y}" r="19.500"/>`;
        const D = G.destinations(s, app.sel);
        for (const c of D.keys()) o += `<circle class="can" cx="${XY[c][0]}" cy="${XY[c][1]}" r="6.500"/>`;
        if (app.hover && D.has(app.hover.cell)) o += `<path class="way" d="${arcs(D.get(app.hover.cell))}"/>`;
      }
    }
    $('#under').innerHTML = u;
    $('#over').innerHTML = o;
    mark();
    const D = app.sel >= 0 && !app.preview ? G.destinations(s, app.sel) : null;
    el.querySelectorAll('.hit').forEach((n, c) => {
      if (D && D.has(c)) {
        n.classList.add('live');
        n.setAttribute('tabindex', 0);
        n.setAttribute('role', 'button');
        n.setAttribute('aria-label', `Move here, row ${G.cells[c].z + 9}`);
      } else if (!s.board[c]) {
        n.classList.remove('live');
        n.removeAttribute('tabindex');
        n.removeAttribute('role');
      }
    });
  }
  function tap(c) {
    const s = now();
    if (app.preview) {
      app.token++;
      app.preview = null;
      return go();
    }
    if (s.winner >= 0 || !mine(s) || app.hold) return;
    if (app.sel >= 0 && G.destinations(s, app.sel).has(c)) {
      app.auto = false;
      return play(G.mv(app.sel, c));
    }
    app.sel = s.board[c] === s.turn + 1 && app.sel !== c ? c : -1;
    app.hover = null;
    overlay();
  }

  // ---------- panel ----------
  // Only touch a section when its content really changed, so hover, focus and open menus survive.
  const drawn = {};
  const put = (id, html) => {
    if (drawn[id] === html) return false;
    drawn[id] = html;
    $(id).innerHTML = html;
    return true;
  };
  const pending = () => {
    const s = now(),
      t = thoughts.get(s);
    return !app.preview && s.winner < 0 && s.turn === 0 && !(t && t.done);
  };
  function status() {
    const s = now(),
      t = thoughts.get(s);
    if (app.preview || s.winner >= 0 || s.turn !== 0) return '';
    return t && t.done
      ? `<span class="state done">Done${t.depth > 1 ? `, ${t.depth} deep` : ''}</span>`
      : `<span class="state"><i></i>Thinking${t && t.depth > 1 ? `, ${t.depth} deep` : ''}</span>`;
  }
  function odds() {
    const s = shown();
    let sp = null;
    for (let i = app.cur; i >= 0 && !sp; i--) {
      const t = thoughts.get(app.states[i]);
      const r = app.recs[i - 1];
      if (t && t.split) sp = t.split;
      else if (r && r.turn === 0 && r.grade) {
        const c = r.chance - r.loss;
        sp = [c, ...Array(app.P - 1).fill((1 - c) / (app.P - 1))];
      } else if (app.recs[i] && app.recs[i].chance !== undefined && app.recs[i].turn === 0) {
        const c = app.recs[i].chance;
        sp = [c, ...Array(app.P - 1).fill((1 - c) / (app.P - 1))];
      }
    }
    if (s.winner >= 0) sp = Array.from({length: app.P}, (_, p) => +(p === s.winner));
    const blank = !sp;
    if (blank) sp = Array(app.P).fill(1 / app.P);
    const t = !app.preview && thoughts.get(s),
      race = t && t.race;
    put(
      '#odds',
      `<div class="row" style="align-items:baseline">${s.winner >= 0 ? `<span class="big">${s.winner ? NAMES[s.winner] + ' won' : 'You won'}</span>` : `<span class="big${blank || pending() ? ' soft' : ''}">${blank ? '–' : pct(sp[0])}</span><span>to win</span>`}</div>
      <div class="bar" role="img" aria-label="${sp.map((x, p) => `${NAMES[p]} ${pct(x)}`).join(', ')}">${sp.map((x, p) => `<i style="--c:${SEAT[p]};flex:${Math.max(x, 0.001)} 1 0"></i>`).join('')}</div>
      <div class="others">${
        race
          ? `You need ${turns(race.mine)}, ${NAMES[1]} needs ${race.theirs}`
          : sp
              .slice(1)
              .map(
                (x, k) =>
                  `<span><i class="dot" style="--c:${SEAT[k + 1]}"></i>${NAMES[k + 1]}${blank ? '' : ' ' + pct(x)}</span>`,
              )
              .join('')
      }</div>`,
    );
  }
  const dot = (g) => `<i class="dot" style="--c:var(--${INK[g]})"></i>`,
    gname = (g) => C.GRADES.find((x) => x.key === g).name;
  const cost = (r) =>
    r.lossTurns ? `${turns(r.lossTurns)} slower` : r.loss >= 0.005 ? `−${Math.round(r.loss * 100)}%` : '';
  function verdict() {
    let i = app.cur - 1;
    while (i >= 0 && app.recs[i].turn !== 0) i--;
    const r = app.recs[i];
    if (!r || r.m < 0 || app.auto) return '';
    if (r.pending) return `<p class="soft">Checking your move…</p>`;
    if (!r.grade) return '';
    const slip = r.m !== r.best && r.grade !== 'best',
      why =
        slip && SLIP.includes(r.grade)
          ? r.lossTurns
            ? 'There was a faster way to bring everyone home.'
            : C.compare(app.states[i], r.m, r.best, app.mode === 'show')
          : '';
    return `<div class="verdict"><div${r.grade === 'best' ? ' class="top-mark"' : ''}>${dot(r.grade)}<b>${gname(r.grade)}</b>${slip && cost(r) ? `<span class="soft">${cost(r)}</span>` : ''}</div>${why ? `<p class="soft">${why}</p>` : ''}
      ${app.hold ? `<div class="row"><button class="btn solid" data-act="back">Try again</button><button class="btn" data-act="reveal">${app.showBest ? 'Hide' : 'Show'} best</button><button class="btn" data-act="on">Play on</button></div>` : ''}</div>`;
  }
  function review() {
    const R = app.recs.filter((r) => r.turn === 0 && r.grade),
      ok = R.filter((r) => r.grade === 'best' || r.grade === 'good').length;
    return `${R.length ? `<p>${ok} of your ${R.length} graded moves were good or best (${Math.round((ok / R.length) * 100)}%).${R.some((r) => SLIP.includes(r.grade)) ? ' Pick a mistake below to replay it from that position.' : ''}</p>` : ''}<div class="row"><button class="btn solid" data-act="again">Play again</button></div>`;
  }
  function advice() {
    const s = now(),
      t = thoughts.get(s);
    if (app.preview) return `<p class="soft">Playing out the best line. Click the board to stop.</p>`;
    if (s.winner >= 0) return review();
    if (!live() && s.turn !== 0) return `<p class="soft">Move ${app.cur} of ${end()}, ${NAMES[s.turn]} to play.</p>`;
    if (app.hold) return '';
    if (s.turn !== 0)
      return `<p class="soft">${app.manual[s.turn] ? `Enter ${NAMES[s.turn]}'s move on the board.` : `${NAMES[s.turn]} is thinking…`}</p>`;
    if (app.auto) return `<p class="soft">The coach is playing your side.</p>`;
    if (!t || !t.lines.length) return `<p class="soft">Thinking…</p>`;
    if (app.mode === 'test' && app.hint < 2 && live())
      return `<p>${app.hint ? 'Move the marked piece. Where should it go?' : 'Your turn. Find the best move.'}</p><div class="row"><button class="btn" data-act="hint">${app.hint ? 'Show me the move' : 'Give me a hint'}</button></div>`;
    const L = app.mode === 'test' && live() ? t.lines.slice(0, 1) : t.lines.slice(0, 3);
    const also = (l) => (t.race ? turns(l.turns) : pct(l.chance)),
      brief = (l) =>
        C.explain(s, l.move)
          .split('. ')[0]
          .replace(/\.$/, '')
          .replace(/( rows?) forward/, '$1')
          .replace(' with your last piece', ', last piece');
    return `<ol class="lines"><li><button class="best" data-move="${L[0].move}">${C.explain(s, L[0].move)}</button><div class="row acts"><button class="btn solid" data-act="best">Play it</button><button class="btn" data-act="line">See what follows</button></div></li>
      ${L.slice(1)
        .map(
          (l) =>
            `<li><button class="also" data-move="${l.move}" title="${C.explain(s, l.move)}"><span>${brief(l)}</span><span>${also(l)}</span></button></li>`,
        )
        .join('')}</ol>`;
  }
  function panels() {
    odds();
    const a = document.activeElement,
      setF =
        a && $('#settings').contains(a)
          ? a.name === 'ms'
            ? 'input[name=ms]:checked'
            : `[data-set="${a.dataset.set}"]`
          : null,
      keepF = a && $('#coach').contains(a) ? a.dataset.act || a.dataset.move : null;
    put(
      '#coach',
      `<div class="row spread top"><div class="tabs" ${now().winner >= 0 ? 'hidden' : ''} role="radiogroup" aria-label="Coaching style">${[
        ['show', 'Show me'],
        ['test', 'Test me'],
      ]
        .map(
          ([k, n]) =>
            `<label><input type="radio" name="mode" value="${k}" ${app.mode === k ? 'checked' : ''}><span>${n}</span></label>`,
        )
        .join('')}</div>${status()}</div>
      ${now().winner >= 0 ? '' : verdict()}${advice()}`,
    );
    const wasOpen = $('#settings details') && $('#settings details').open;
    if (
      put(
        '#settings',
        `<details><summary>Options</summary><div><label class="switch"><span>Show ${app.P === 2 ? "my opponent's" : "opponents'"} longest jump</span><input type="checkbox" data-set="threats" ${app.threats ? 'checked' : ''}></label>
      <label class="switch"><span>Let the coach play my side</span><input type="checkbox" data-set="auto" ${app.auto ? 'checked' : ''}></label>
      <label class="switch"><span>I'll enter ${app.P === 2 ? "my opponent's" : "my opponents'"} moves</span><input type="checkbox" data-set="manual" ${app.manual[1] ? 'checked' : ''}></label>
      <div class="switch"><span>Thinking time</span><div class="tabs" role="radiogroup" aria-label="Coach thinking time">${[
        [700, 'Quick'],
        [2000, 'Normal'],
        [6000, 'Deep'],
      ]
        .map(
          ([v, n]) =>
            `<label><input type="radio" name="ms" value="${v}" ${app.ms === v ? 'checked' : ''}><span>${n}</span></label>`,
        )
        .join('')}</div></div></div></details>`,
      )
    )
      $('#settings details').open = !!wasOpen;
    if (setF) {
      const n = $(`#settings ${setF}`);
      n && n.focus();
    }
    if (keepF) {
      const n = $(`#coach [data-act="${keepF}"], #coach [data-move="${keepF}"]`);
      n && n.focus();
    } else if (a && a.name === 'mode') {
      const n = $('#coach input[name=mode]:checked');
      n && n.focus();
    }
    $('#back').disabled = !app.recs.slice(0, app.cur).some((r) => r.turn === 0);
    trail();
  }
  function rivals() {
    $('#rivals').innerHTML = Array.from({length: app.P - 1}, (_, i) => i + 1)
      .map(
        (q) =>
          `<div class="rival" style="--c:${SEAT[q]}"><span><i class="dot"></i>${NAMES[q]}</span><input type="range" style="--v:${(app.levels[q] / (C.LEVELS.length - 1)) * 100}%" min="0" max="${C.LEVELS.length - 1}" step="1" value="${app.levels[q]}" data-level="${q}" aria-label="${NAMES[q]} strength" ${app.manual[q] ? 'disabled' : ''}><span class="soft" id="lv${q}">${app.manual[q] ? 'You' : C.LEVELS[app.levels[q]].name}</span></div>`,
      )
      .join('');
  }
  let points = [];
  function trail() {
    points = app.recs.map((r, i) => ({i, ...r})).filter((r) => r.turn === 0 && r.chance !== undefined);
    const W = 288,
      H = 64,
      last = Math.max(points.length - 1, 12),
      X = (k) => 4 + (k * (W - 8)) / last,
      Y = (v) => 5 + (1 - v) * (H - 10),
      slips = points.filter((r) => SLIP.includes(r.grade));
    const on = points.findIndex((r) => r.i === app.cur);
    put(
      '#trail',
      !app.recs.length
        ? ''
        : `<div class="row spread"><h2>Your win chance</h2><div class="row"><button class="icon" data-act="prev" aria-label="Previous move" ${app.cur ? '' : 'disabled'}>‹</button><button class="icon" data-act="next" aria-label="Next move" ${live() ? 'disabled' : ''}>›</button></div></div>
      <svg id="graph" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Win chance by turn"><path d="M0 ${Y(1 / app.P)}H${W}" stroke="var(--line)"/><text class="mid" x="${W}" y="${Y(1 / app.P) - 5}">${points.length < last * 0.75 ? 'even' : ''}</text>
      ${points.length ? `<path d="M${X(0)} ${H}${points.map((r, k) => `L${X(k)} ${Y(r.chance)}`).join('')}L${X(points.length - 1)} ${H}Z" fill="var(--p0)" opacity=".06"/><path d="M${points.map((r, k) => `${X(k)} ${Y(r.chance)}`).join('L')}" fill="none" stroke="var(--p0)" stroke-width="1.500" stroke-linejoin="round" stroke-linecap="round"/>` : ''}
      ${on >= 0 ? `<path d="M${X(on)} 0V${H}" stroke="var(--soft)"/>` : ''}<path id="cross" stroke="var(--ink)" d=""/>
      ${points.map((r, k) => (SLIP.includes(r.grade) ? `<circle cx="${X(k)}" cy="${Y(r.chance)}" r="4" fill="var(--${INK[r.grade]})" stroke="var(--page)" stroke-width="2"/>` : '')).join('')}</svg>
      ${live() ? '' : `<div class="row" style="margin-top:10px"><button class="btn" data-act="resume">Back to the game</button><button class="btn" data-act="branch">Play from here</button></div>`}
      ${
        slips.length && app.states[end()].winner >= 0
          ? `<ul class="slips" aria-label="Your mistakes">${[...slips]
              .sort((a, b) => b.loss - a.loss)
              .slice(0, 5)
              .map(
                (r) =>
                  `<li><button data-jump="${r.i}">${dot(r.grade)}<span>${gname(r.grade)} on move ${r.i + 1}</span><span class="soft">${r.lossTurns ? '−' + turns(r.lossTurns) : '−' + Math.round(r.loss * 100) + '%'}</span></button></li>`,
              )
              .join('')}</ul>`
          : ''
      }`,
    );
    trail.X = X;
    trail.last = last;
  }
  function render() {
    goals();
    board();
    overlay();
    panels();
  }

  // ---------- input ----------
  const acts = {
    help: () => $('#help').showModal(),
    back: takeBack,
    again: fresh,
    new() {
      const f = $('#newgame form');
      f.players.value = app.P;
      f.first.value = app.first ? 1 : 0;
      f.side.checked = app.side;
      $('#newgame').showModal();
    },
    best() {
      const t = hinting();
      if (t) play(t.lines[0].move);
    },
    line: watchLine,
    hint() {
      app.hint++;
      panels();
      overlay();
    },
    reveal() {
      app.showBest = !app.showBest;
      board();
      panels();
      overlay();
    },
    on() {
      app.hold = false;
      app.showBest = false;
      go();
    },
    prev: () => jump(app.cur - 1),
    next: () => jump(app.cur + 1),
    resume: () => jump(end()),
    branch: () => jump(app.cur, true),
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act],[data-move],[data-jump],[data-c]');
    if (!b || b.disabled) return;
    if (b.dataset.act) {
      if (b.dataset.act !== 'reveal') app.showBest = false;
      acts[b.dataset.act]();
    } else if (b.dataset.move) {
      if (now().turn === 0) play(+b.dataset.move);
    } else if (b.dataset.jump) {
      app.auto = false;
      jump(+b.dataset.jump);
    } else tap(+b.dataset.c);
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'mode') {
      app.mode = t.value;
      app.hint = 0;
      if (app.hold) {
        app.hold = false;
        go();
      } else {
        panels();
        overlay();
        save();
      }
    } else if (t.dataset.set === 'threats') {
      app.threats = t.checked;
      overlay();
      save();
    } else if (t.dataset.set === 'auto') {
      app.auto = t.checked;
      app.hold = false;
      if (!live()) jump(app.cur, true);
      else go();
    } else if (t.name === 'ms') {
      app.ms = +t.value;
      save();
      if (now().turn === 0 && now().winner < 0 && !app.hold) {
        thoughts.delete(now());
        coach.reset();
        go();
      } else panels();
    } else if (t.dataset.set === 'manual') {
      app.manual = [false, t.checked, t.checked];
      rival.reset();
      rivals();
      go();
    }
  });
  document.addEventListener('input', (e) => {
    const q = e.target.dataset.level;
    if (!q) return;
    app.levels[q] = +e.target.value;
    e.target.style.setProperty('--v', (app.levels[q] / (C.LEVELS.length - 1)) * 100 + '%');
    $('#lv' + q).textContent = C.LEVELS[app.levels[q]].name;
    save();
    if (now().turn === +q && live() && !app.hold && rival.jobs.size) {
      rival.reset();
      go();
    } // it was mid-think: start over at the new level
  });
  const peek = (e) => {
    const b = e.target.closest && e.target.closest('[data-move],[data-c]'),
      h = !b ? null : b.dataset.move ? {move: +b.dataset.move} : {cell: +b.dataset.c};
    if (JSON.stringify(h) !== JSON.stringify(app.hover)) {
      app.hover = h;
      overlay();
    }
  };
  document.addEventListener('pointerover', peek);
  document.addEventListener('focusin', peek);
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const onCtl = e.target.closest('button,input,select'),
      hit = e.target.closest('.hit');
    if (hit && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      const c = +hit.dataset.c;
      tap(c);
      return;
    }
    if (e.key === ' ' && !onCtl) {
      e.preventDefault();
      acts.best();
    } else if (e.key === 'ArrowLeft' && !(onCtl && onCtl.matches('input'))) jump(app.cur - 1);
    else if (e.key === 'ArrowRight' && !(onCtl && onCtl.matches('input'))) jump(app.cur + 1);
    else if (e.key === 'u') takeBack();
    else if (e.key === 'h' && hinting() && app.mode === 'test' && app.hint < 2) acts.hint();
    else if (e.key === 'Escape' && app.sel >= 0) {
      app.sel = -1;
      overlay();
    }
  });
  const near = (e) => {
    const g = e.target.closest && e.target.closest('#graph');
    if (!g || !points.length) return null;
    const r = g.getBoundingClientRect(),
      k = Math.max(
        0,
        Math.min(points.length - 1, Math.round((((e.clientX - r.left) / r.width) * 288 - 4) / (280 / trail.last))),
      );
    return {g, r, k, p: points[k]};
  };
  document.addEventListener('pointermove', (e) => {
    const n = near(e),
      tip = $('#tip');
    if (!n) {
      tip.hidden = true;
      const c = $('#cross');
      c && c.setAttribute('d', '');
      return;
    }
    const x = trail.X(n.k);
    $('#cross').setAttribute('d', `M${x} 0V64`);
    tip.hidden = false;
    tip.textContent = `Move ${n.p.i + 1}: ${pct(n.p.chance)}${n.p.grade ? ', ' + gname(n.p.grade).toLowerCase() : ''}`;
    tip.style.left = Math.min(innerWidth - 90, n.r.left + (x / 288) * n.r.width) + 'px';
    tip.style.top = n.r.top + 'px';
  });
  $('#trail').addEventListener('click', (e) => {
    const n = near(e);
    if (n) {
      app.auto = false;
      jump(n.p.i);
    }
  });
  $('#newgame').addEventListener('close', () => {
    if ($('#newgame').returnValue !== 'start') return;
    const f = $('#newgame form');
    app.P = +f.players.value;
    app.first = +f.first.value;
    app.side = f.side.checked;
    app.auto = false;
    G.setSideStops(app.side);
    rivals();
    fresh();
  });

  // After a mouse click, let go of the control so Space and the arrow keys go back to the game. Tab users keep their place.
  document.addEventListener(
    'pointerdown',
    () => {
      app.pressed = true;
    },
    true,
  );
  for (const k of ['pointerup', 'pointercancel'])
    document.addEventListener(
      k,
      () =>
        setTimeout(() => {
          app.pressed = false;
          if (app.stale) {
            app.stale = false;
            panels();
            overlay();
          }
        }, 0),
      true,
    );
  let mouse = false;
  const release = () =>
    setTimeout(() => {
      const a = document.activeElement;
      if (mouse && a && a !== document.body && a.tagName !== 'SELECT' && !document.querySelector('dialog[open]'))
        a.blur();
    }, 0);
  document.addEventListener(
    'pointerdown',
    () => {
      mouse = true;
    },
    true,
  );
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Tab') mouse = false;
    },
    true,
  );
  document.addEventListener('click', release);
  document.addEventListener('change', release);
  document.querySelectorAll('dialog').forEach((d) => d.addEventListener('close', release));

  // ---------- start ----------
  scaffold();
  coach = new Engine();
  rival = new Engine();
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(SAVE));
  } catch {
    /* start clean */
  }
  if (saved) for (const k of keep) if (saved[k] !== undefined) app[k] = saved[k];
  app.levels = app.levels.map((l) => Math.min(l, C.LEVELS.length - 1));
  G.setSideStops(app.side);
  rivals();
  let states = [G.initial(app.P, app.first)],
    recs = [];
  if (saved)
    try {
      for (const r of saved.recs) {
        const s = states[states.length - 1];
        if (r.m >= 0 && !G.legalMoves(s).includes(r.m)) throw 0;
        states.push(r.m < 0 ? G.pass(s) : G.play(s, r.m));
        recs.push(r);
      }
    } catch {
      states = [G.initial(app.P, app.first)];
      recs = [];
    }
  begin(states, recs);
  window.pigeon = {app, thoughts, G, C}; // handy in the console, used by the browser test
})();
