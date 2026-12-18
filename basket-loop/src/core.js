// Basket Loop: the rules. Pure state, no DOM and no three.js, so the page and the level bots run the same game.
//
// The board: S shelf columns stand inside a belt loop. Each column is a stack of goods, front first. Baskets wait
// in 4 lanes below the board; tapping a lane sends its front basket onto the belt (at most `cap` on the belt). A
// riding basket that crosses a column's centre on the belt's front stretch takes that column's front good while it
// is the basket's product, and keeps taking as the stack slides forward (3 make it full; a full basket leaves). A
// basket that finds nothing keeps riding and holds its belt place. FILL restocks when a column is empty. The level
// is lost when the belt is full, no riding basket matches an open column's front, and FILL can't be pressed.

export const KINDS = ['cola', 'juice', 'chips', 'milk', 'cup', 'water', 'choco', 'donut'];
export const PER_BASKET = 3;
export const SLOTS = 9;          // fixed places on the belt; `cap` (7, or 9 with the booster) says how many may be used
export const LANES = 2;

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- geometry (world units, y up, +z toward camera)
export function geometry(S, C) {
  const PX = S >= 5 ? 1.16 : 1.32, PZ = S >= 5 ? 1.0 : 1.06, r = 1.0, BW = 1.34;
  const vs = 2.7, vf = 6.2;                     // belt speed on the front stretch / elsewhere (units per second)
  const W = S * PX / 2;
  const trayFront = 0, trayBack = -(C * PZ + 0.32);
  const zF = trayFront + 0.14 + BW / 2;
  const zB = trayBack - 0.14 - BW / 2;
  const A = W + 0.2 + BW / 2;
  const B = (zF - zB) / 2;
  const colX = i => -W + PX * (i + 0.5);
  const slotZ = j => trayFront - 0.18 - PZ * (j + 0.5);
  const fl = 2 * (A - r), sl = zF - zB - 2 * r, ca = Math.PI * r / 2;
  const segs = [
    { kind: 'line', len: fl, x0: -A + r, z0: zF, dx: 1, dz: 0 },
    { kind: 'arc', len: ca, cx: A - r, cz: zF - r, a0: Math.PI / 2 },
    { kind: 'line', len: sl, x0: A, z0: zF - r, dx: 0, dz: -1 },
    { kind: 'arc', len: ca, cx: A - r, cz: zB + r, a0: 0 },
    { kind: 'line', len: fl, x0: A - r, z0: zB, dx: -1, dz: 0 },
    { kind: 'arc', len: ca, cx: -A + r, cz: zB + r, a0: -Math.PI / 2 },
    { kind: 'line', len: sl, x0: -A, z0: zB + r, dx: 0, dz: 1 },
    { kind: 'arc', len: ca, cx: -A + r, cz: zF - r, a0: Math.PI },
  ];
  let L = 0; for (const g of segs) { g.s0 = L; L += g.len; }
  const speedAt = s => {
    const g = segAt(s);
    const u = (s - g.s0) / g.len;
    if (g === segs[0]) return vs;
    if (g === segs[1]) return vs + (vf - vs) * u;
    if (g === segs[7]) return vf + (vs - vf) * u;
    return vf;
  };
  function segAt(s) {
    s = ((s % L) + L) % L;
    for (let i = segs.length - 1; i >= 0; i--) if (s >= segs[i].s0) return segs[i];
    return segs[0];
  }
  function point(s) {
    s = ((s % L) + L) % L;
    const g = segAt(s), d = s - g.s0;
    if (g.kind === 'line') return { x: g.x0 + g.dx * d, z: g.z0 + g.dz * d, hx: g.dx, hz: g.dz };
    const a = g.a0 - d / r;
    return { x: g.cx + r * Math.cos(a), z: g.cz + r * Math.sin(a), hx: Math.sin(a), hz: -Math.cos(a) };
  }
  // belt time: tau(s) = integral of ds / v(s); baskets ride evenly in tau
  const N = 3000, tauTab = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    const s0 = (i - 1) * L / N, s1 = i * L / N;
    tauTab[i] = tauTab[i - 1] + (s1 - s0) / speedAt((s0 + s1) / 2);
  }
  const P = tauTab[N];
  function sOfTau(t) {
    t = ((t % P) + P) % P;
    let lo = 0, hi = N;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tauTab[m] <= t) lo = m; else hi = m; }
    const f = (t - tauTab[lo]) / (tauTab[hi] - tauTab[lo] || 1);
    return (lo + f) * L / N;
  }
  function tauOfS(s) {
    s = ((s % L) + L) % L;
    const i = Math.min(N - 1, Math.floor(s / L * N));
    const f = s / L * N - i;
    return tauTab[i] + f * (tauTab[i + 1] - tauTab[i]);
  }
  const colS = [];
  for (let i = 0; i < S; i++) colS.push(colX(i) - (-A + r));
  const entryS = L - 1.25;
  return { S, C, PX, PZ, r, BW, W, A, B, zF, zB, trayFront, trayBack, colX, slotZ, segs, L, P, point, sOfTau, tauOfS,
    colS, entryS, entryTau: tauOfS(entryS), vs, vf };
}

// ---------------------------------------------------------------- the game
export class Game {
  // lv: { S, C, cols: [[{k, h}]] front first, pool: [k], batch, lanes: [[k]] front first, locks: {col: clears} }
  constructor(lv, opts = {}) {
    this.lv = lv;
    this.S = lv.S; this.C = lv.C;
    this.geo = geometry(lv.S, lv.C);
    this.nid = 1;
    this.cols = lv.cols.map((arr, i) => ({ i, items: arr.map(o => ({ id: this.nid++, k: o.k, h: !!o.h })),
      lock: (lv.locks && lv.locks[i]) || 0 }));
    this.pool = lv.pool.slice();
    this.batch = lv.batch || 0;
    this.lanes = lv.lanes.map(l => l.map(k => ({ id: this.nid++, k })));
    this.belt = [];             // riding baskets: { id, k, need, got, slot }
    this.pending = [];          // sent, waiting for a free belt place to pass the entry
    this.cap = opts.cap || 7;
    this.clears = 0;
    this.bt = 0;                // belt clock
    this.t = 0;
    this.over = null;
    this.events = [];
    this.uses = Object.assign({ shuffle: 0, magnet: 0, extra: 0 }, opts.uses || {});
    this.rng = mulberry32(opts.seed || 7);
    this.stats = { sends: 0, fills: 0, takes: 0 };
    for (const c of this.cols) this.revealFront(c, true);
  }
  emit(e) { this.events.push(e); }
  drain() { const e = this.events; this.events = []; return e; }
  isOpen(c) { return this.clears >= c.lock; }
  beltCount() { return this.belt.length + this.pending.length; }
  canSend(lane) { return !this.over && this.lanes[lane] && this.lanes[lane].length > 0 && this.beltCount() < this.cap; }
  basketsLeft() { return this.lanes.reduce((n, l) => n + l.length, 0) + this.beltCount(); }
  goodsLeft() { return this.cols.reduce((n, c) => n + c.items.length, 0) + this.pool.length; }
  slotTau(slot) { return (this.bt + slot * this.geo.P / SLOTS) % this.geo.P; }

  send(lane) {
    if (!this.canSend(lane)) return null;
    const b = this.lanes[lane].shift();
    b.need = PER_BASKET; b.got = 0; b.slot = -1; b.lane = lane;
    this.pending.push(b);
    this.stats.sends++;
    this.emit({ type: 'send', b, lane });
    return b;
  }

  canFill() {
    return !this.over && this.pool.length > 0 && this.cols.some(c => this.isOpen(c) && c.items.length === 0);
  }
  fillsLeft() { return this.batch ? Math.ceil(this.pool.length / this.batch) : 0; }
  fill() {
    if (!this.canFill()) return false;
    const open = this.cols.filter(c => this.isOpen(c) && c.items.length < this.C);
    const free = open.reduce((n, c) => n + this.C - c.items.length, 0);
    let n = Math.min(this.batch, this.pool.length, free);
    open.sort((a, b) => a.items.length - b.items.length || a.i - b.i);
    const placed = [];
    while (n > 0) {
      let any = false;
      for (const c of open) {
        if (n <= 0) break;
        if (c.items.length >= this.C) continue;
        const it = { id: this.nid++, k: this.pool.shift(), h: false };
        c.items.push(it);
        placed.push({ col: c.i, item: it, slot: c.items.length - 1 });
        n--; any = true;
      }
      if (!any) break;
    }
    this.stats.fills++;
    this.emit({ type: 'fill', placed });
    return true;
  }

  revealFront(c, quiet) {
    const f = c.items[0];
    if (f && f.h) { f.h = false; if (!quiet) this.emit({ type: 'reveal', col: c.i, item: f }); }
  }

  // a riding basket crosses column c's centre
  pass(b, c) {
    if (!this.isOpen(c) || b.need <= 0) return;
    let order = 0;
    while (b.need > 0 && c.items.length && c.items[0].k === b.k) {
      const it = c.items.shift();
      b.need--; b.got++;
      this.stats.takes++;
      this.emit({ type: 'take', b, col: c.i, item: it, order: order++ });
      this.revealFront(c);
    }
    if (b.need === 0) this.complete(b);
  }
  complete(b) {
    b.done = true;
    this.clears++;
    this.emit({ type: 'full', b });
    for (const c of this.cols) if (c.lock > 0 && c.lock === this.clears) this.emit({ type: 'open', col: c.i });
  }

  update(dt) {
    if (this.over) return;
    this.t += dt;
    const g = this.geo, P = g.P;
    const prevBt = this.bt;
    this.bt = (this.bt + dt) % P;
    // baskets ride; fire column crossings in order along the front stretch
    for (const b of this.belt) {
      const s0 = g.sOfTau(prevBt + b.slot * P / SLOTS), s1 = g.sOfTau(this.bt + b.slot * P / SLOTS);
      for (let i = 0; i < this.S; i++) {
        const cs = g.colS[i];
        const crossed = s1 >= s0 ? (s0 < cs && cs <= s1) : (cs > s0 || cs <= s1);
        if (crossed) this.pass(b, this.cols[i]);
      }
    }
    this.belt = this.belt.filter(b => !b.done);
    // a free belt place passing the entry takes the next waiting basket
    if (this.pending.length) {
      const used = new Set(this.belt.map(b => b.slot));
      for (let k = 0; k < SLOTS && this.pending.length; k++) {
        if (used.has(k)) continue;
        const t0 = (prevBt + k * P / SLOTS) % P, t1 = (this.bt + k * P / SLOTS) % P, e = g.entryTau;
        const crossed = t1 >= t0 ? (t0 < e && e <= t1) : (e > t0 || e <= t1);
        if (!crossed) continue;
        const b = this.pending.shift();
        b.slot = k;
        this.belt.push(b);
        used.add(k);
        this.emit({ type: 'enter', b });
      }
    }
    this.checkEnd();
  }

  anyMatch() {
    const fronts = new Set();
    for (const c of this.cols) if (this.isOpen(c) && c.items.length) fronts.add(c.items[0].k);
    return this.belt.some(b => fronts.has(b.k)) || this.pending.some(b => fronts.has(b.k));
  }
  stuck() {
    if (this.anyMatch() || this.canFill()) return false;
    const lanesEmpty = this.lanes.every(l => l.length === 0);
    return this.beltCount() >= this.cap || (lanesEmpty && this.beltCount() > 0);
  }
  checkEnd() {
    if (this.over) return;
    if (this.basketsLeft() === 0) {
      this.over = this.goodsLeft() === 0 ? 'win' : 'lose';
      this.emit({ type: this.over });
      return;
    }
    if (this.pending.length === 0 && this.stuck()) { this.over = 'lose'; this.emit({ type: 'lose' }); }
  }

  // ------------------------------------------------------------ boosters
  shuffle() {
    if (this.over || this.uses.shuffle <= 0) return false;
    const open = this.cols.filter(c => this.isOpen(c));
    const all = []; for (const c of open) for (const it of c.items) all.push(it);
    if (all.length < 2) return false;
    const lens = open.map(c => c.items.length);
    const want = new Set(this.belt.map(b => b.k).concat(this.lanes.filter(l => l.length).map(l => l[0].k)));
    let best = null;
    for (let tries = 0; tries < 40; tries++) {
      const a = all.slice();
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      let p = 0, score = 0;
      const cols = lens.map(n => { const s = a.slice(p, p + n); p += n; return s; });
      for (const s of cols) if (s.length && want.has(s[0].k)) score++;
      if (!best || score > best.score) best = { cols, score };
      if (score >= Math.min(2, open.length)) break;
    }
    open.forEach((c, i) => { c.items = best.cols[i]; this.revealFront(c, true); });
    this.uses.shuffle--;
    this.emit({ type: 'shuffle' });
    return true;
  }
  magnet() {
    if (this.over || this.uses.magnet <= 0) return false;
    const riders = this.belt.filter(b => b.need > 0);
    if (!riders.length) return false;
    riders.sort((a, b) => a.need - b.need);
    const b = riders[0];
    const found = [];
    for (let depth = 0; depth < this.C && found.length < b.need; depth++)
      for (const c of this.cols) {
        if (!this.isOpen(c) || found.length >= b.need) continue;
        const it = c.items[depth];
        if (it && it.k === b.k) found.push({ c, it });
      }
    if (!found.length) return false;
    this.uses.magnet--;
    let order = 0;
    for (const { c, it } of found) {
      const idx = c.items.indexOf(it);
      c.items.splice(idx, 1);
      b.need--; b.got++;
      it.h = false;
      this.emit({ type: 'take', b, col: c.i, item: it, order: order++, magnet: true, from: idx });
    }
    for (const c of this.cols) this.revealFront(c);
    if (b.need === 0) { this.complete(b); this.belt = this.belt.filter(x => !x.done); }
    this.emit({ type: 'magnet', b });
    this.checkEnd();
    return true;
  }
  extra() {
    if (this.over || this.uses.extra <= 0) return false;
    this.uses.extra--;
    this.cap = Math.min(SLOTS, this.cap + 2);
    this.emit({ type: 'extra', cap: this.cap });
    return true;
  }
}

// ---------------------------------------------------------------- players (used to tune levels and to film)
// What a player can see: every good that is not under a mystery box, and the lane fronts.
function collectible(g, k, needOverride) {
  // goods of kind k one basket would take passing every open column once (chains stop at a hidden good)
  let n = 0, need = needOverride == null ? PER_BASKET : needOverride;
  for (const c of g.cols) {
    if (!g.isOpen(c)) continue;
    let d = 0;
    while (need > 0 && d < c.items.length && !c.items[d].h && c.items[d].k === k) { n++; need--; d++; }
  }
  return n;
}
function visibleCount(g, k) {
  let n = 0;
  for (const c of g.cols) c.items.forEach((it, d) => { if (!it.h && it.k === k) n += 1 / (1 + d); });
  return n;
}

// A careful player: sends the lane front that will fill most, waits while riders still have goods to take,
// presses FILL when a column empties and nothing good is left to send.
export function carefulMove(g) {
  if (g.over || g.pending.length) return null;
  const riderNeed = {};
  for (const b of g.belt) riderNeed[b.k] = (riderNeed[b.k] || 0) + b.need;
  const fronts = new Set(); for (const c of g.cols) if (g.isOpen(c) && c.items.length) fronts.add(c.items[0].k);
  const ridersWillTake = g.belt.some(b => fronts.has(b.k));
  let best = null;
  for (let l = 0; l < g.lanes.length; l++) {
    if (!g.canSend(l)) continue;
    const k = g.lanes[l][0].k;
    const avail = collectible(g, k, PER_BASKET + (riderNeed[k] || 0)) - (riderNeed[k] || 0);
    const next = g.lanes[l][1];
    const score = Math.max(0, avail) * 10 + (next ? visibleCount(g, next.k) : 0);
    if (!best || score > best.score) best = { l, score, avail };
  }
  if (best && best.avail >= 1) return { send: best.l };
  if (ridersWillTake) return null;
  if (g.canFill()) return { fill: true };
  if (best && g.beltCount() < g.cap - 1) {
    // nothing collects now: send the front whose goods are nearest the front of the shelves
    let pick = null;
    for (let l = 0; l < g.lanes.length; l++) {
      if (!g.canSend(l)) continue;
      const v = visibleCount(g, g.lanes[l][0].k);
      if (!pick || v > pick.v) pick = { l, v };
    }
    return pick ? { send: pick.l } : null;
  }
  if (best && g.beltCount() < g.cap) return { send: best.l };
  return null;
}

// A casual player: mostly sends a basket whose good is at some column's front, sometimes any basket.
export function casualMove(g, rng) {
  if (g.over) return null;
  const fronts = new Set(); for (const c of g.cols) if (g.isOpen(c) && c.items.length) fronts.add(c.items[0].k);
  const ok = [], any = [];
  for (let l = 0; l < g.lanes.length; l++) if (g.canSend(l)) { any.push(l); if (fronts.has(g.lanes[l][0].k)) ok.push(l); }
  if (g.canFill() && (!ok.length || rng() < 0.5)) return { fill: true };
  if (ok.length && rng() < 0.8) return { send: ok[Math.floor(rng() * ok.length)] };
  if (any.length && rng() < 0.35) return { send: any[Math.floor(rng() * any.length)] };
  return null;
}

// Run a whole level headless. Returns { result, time, sends }.
export function simulate(lv, player, seed = 1, maxT = 600, opts = {}) {
  const g = new Game(lv, { seed, cap: opts.cap });
  const rng = mulberry32(seed * 7919 + 13);
  const dt = 1 / 30;
  let think = 0;
  const gap = player === 'careful' ? 0.35 : 0.55;
  while (!g.over && g.t < maxT) {
    think -= dt;
    if (think <= 0) {
      const m = player === 'careful' ? carefulMove(g) : casualMove(g, rng);
      if (m && m.send != null) g.send(m.send);
      else if (m && m.fill) g.fill();
      think = gap * (player === 'careful' ? 1 : (0.6 + rng() * 0.9));
    }
    g.update(dt);
    g.drain();
  }
  return { result: g.over || 'timeout', time: g.t, sends: g.stats.sends, fills: g.stats.fills };
}
