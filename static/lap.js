/* The Big Lap: a lap of Australia on Highway One, as a pinball table.

   Three flippers. From the bottom pair: two orbits, two ramps, a spinner lane, a crate to bash
   open, and a roadhouse scoop that starts the next stop on the lap. The right orbit and the plunge
   are turned back by a one-way gate at the top and dropped onto the third flipper on the upper deck,
   which shoots the overpass ramp or the bullseye under it.

   Rules: drive (score kilometres) to light the roadhouse; each roadhouse starts a job in the next
   state, eight in all, then the Big Lap itself. Bash the crate open and lock two balls for Unboxing
   Multiball. Ramps hitch trailers for Road Train Multiball.

   The physics is the same hand-written kind as the table out the back: a ball, line and arc walls,
   and flippers that carry the ball through their stroke. */
(function (root) {
  "use strict";

  var W = 400, H = 720, CX = 187, CY = 186, RO = 173, RI = 147, BR = 8.5;
  var G = 860, STEP = 1 / 600, VMAX = 1750, TAU = Math.PI * 2, PI = Math.PI;
  var SL = [[75, 544], [75, 596], [110, 606]];
  var BUMPERS = [[198, 188], [232, 178]], BUMP_R = 12;

  // The shots, left to right, then the two off the upper flipper. ax, ay: where its arrow sits.
  var SHOTS = [
    { key: "orbitL", name: "LAP", base: 30000, km: 300, ax: 33.5, ay: 374, rot: 0 },
    { key: "rampL", name: "COAST ROAD", base: 25000, km: 200, ax: 98, ay: 330, rot: 0 },
    { key: "spin", name: "BACK ROAD", base: 15000, km: 100, ax: 140, ay: 316, rot: 0 },
    { key: "crate", name: "THE CRATE", base: 20000, km: 50, ax: 187, ay: 293, rot: 0 },
    { key: "scoop", name: "ROADHOUSE", base: 20000, km: 50, ax: 236, ay: 316, rot: 0 },
    { key: "rampR", name: "ROUNDABOUT", base: 25000, km: 200, ax: 276, ay: 330, rot: 0 },
    { key: "orbitR", name: "UP TOP", base: 20000, km: 200, ax: 340.5, ay: 374, rot: 0 },
    { key: "side", name: "OVERPASS", base: 50000, km: 250, ax: 236, ay: 112, rot: PI / 2 },
    { key: "bull", name: "BULLSEYE", base: 40000, km: 100, ax: 238, ay: 153, rot: PI / 2 }
  ];
  var ROAD = [{ x: 64.8, y: 334, c: "R" }, { x: 71.6, y: 317, c: "O" }, { x: 302.4, y: 317, c: "A" }, { x: 309.2, y: 334, c: "D" }];
  var FUEL = [27, 57.5, 316.5, 347];

  // The lap, in driving order from Melbourne. Each stop is a job: what is lit, and what counts.
  // m is the mode's own scratch state; hit() returns how much progress a switch is worth.
  var STOPS = [
    { key: "vic", town: "MELBOURNE", job: "OPENING NIGHT", tip: "ANY FOUR DIFFERENT SHOTS", need: 4, hue: "#ff7a1a",
      lit: function (s, m) { return [0, 1, 2, 3, 5, 6].filter(function (i) { return !m[i]; }); },
      hit: function (s, m, k, i) { if (k === "shot" && [0, 1, 2, 3, 5, 6].indexOf(i) >= 0 && !m[i]) { m[i] = 1; return 1; } return 0; } },
    { key: "sa", town: "ADELAIDE", job: "NEEDS A TECH", tip: "FIX THREE R-O-A-D TARGETS", need: 3, hue: "#ff5a8a", targets: true,
      lit: function () { return []; },
      hit: function (s, m, k, i) { if (k === "road" && !m["t" + i]) { m["t" + i] = 1; return 1; } return 0; } },
    { key: "wa", town: "PERTH", job: "THE LONG HAUL", tip: "THREE ORBITS", need: 3, hue: "#ffc94a",
      lit: function () { return [0, 6]; },
      hit: function (s, m, k, i) { return k === "shot" && (i === 0 || i === 6) ? 1 : 0; } },
    { key: "nt", town: "DARWIN", job: "THE TOP END", tip: "WORK THE UPPER DECK", need: 20, hue: "#58d68d",
      lit: function () { return [6, 7, 8]; },
      hit: function (s, m, k, i) { return k === "pop" ? 1 : k === "shot" && i === 7 ? 10 : k === "shot" && i === 8 ? 6 : k === "shot" && i === 6 ? 2 : 0; } },
    { key: "qld", town: "BRISBANE", job: "THE SWAP", tip: "LEFT RAMP, RIGHT RAMP, AND AGAIN", need: 4, hue: "#c79bff",
      lit: function (s, m) { return [(m.n || 0) % 2 ? 5 : 1]; },
      hit: function (s, m, k, i) { if (k === "shot" && i === ((m.n || 0) % 2 ? 5 : 1)) { m.n = (m.n || 0) + 1; return 1; } return 0; } },
    { key: "nsw", town: "SYDNEY", job: "COMP NIGHT", tip: "HIT THE MOVING SHOT THREE TIMES", need: 3, hue: "#4cc3ff", rove: [0, 1, 2, 5, 6],
      lit: function (s, m) { return [this.rove[Math.floor((s.time - s.mode.at) / 5 + (m.n || 0) * 2) % this.rove.length]]; },
      hit: function (s, m, k, i) { if (k === "shot" && i === this.lit(s, m)[0]) { m.n = (m.n || 0) + 1; return 1; } return 0; } },
    { key: "act", town: "CANBERRA", job: "THE ROUNDABOUT", tip: "RIGHT RAMP OR OVERPASS, THREE TIMES", need: 3, hue: "#ff6b5a",
      lit: function () { return [5, 7]; },
      hit: function (s, m, k, i) { return k === "shot" && i === 5 ? 1 : k === "shot" && i === 7 ? 2 : 0; } },
    { key: "tas", town: "HOBART", job: "THE LAST LEG", tip: "TWO ORBITS, THEN THE ROADHOUSE", need: 3, hue: "#7fe7d9",
      lit: function (s, m) { return (m.n || 0) < 2 ? [0, 6] : [4]; },
      hit: function (s, m, k, i) { if (k !== "shot") return 0; if ((m.n || 0) < 2 ? (i === 0 || i === 6) : i === 4) { m.n = (m.n || 0) + 1; return 1; } return 0; } }
  ];
  var LEG_KM = 600, MODE_SECS = 50, SAVE_SECS = 10;
  var UP_REST = 1.5, UP_END = 0.6, UP_TOP = 26;      // the upper flipper hangs nearly straight down and swings out across the deck

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- the table ---------- */

  function build() {
    var walls = [], named = {};
    function add(w, o) { if (o) for (var k in o) w[k] = o[k]; walls.push(w); return w; }
    function seg(x1, y1, x2, y2, o) { return add({ t: 0, x1: x1, y1: y1, x2: x2, y2: y2, e: 0.38 }, o); }
    function arc(cx, cy, r, a0, a1, o) { return add({ t: 1, cx: cx, cy: cy, r: r, a0: a0, da: a1 - a0, e: 0.38 }, o); }
    function post(x, y, r, o) { return add({ t: 2, cx: x, cy: y, r: r, e: 0.5 }, o); }
    function both(fn) { fn(function (x) { return x; }, 1); fn(function (x) { return 374 - x; }, -1); }

    // the shell: left wall, arch, shooter lane with its easing spiral, exactly as out the back
    seg(14, CY, 14, 760, { e: 0.16 });
    seg(360, CY, 360, 760, { e: 0.16 });
    arc(CX, CY, RO, -PI, -PI / 2, { e: 0.16 });
    arc(CX, CY, RO, -PI / 2, -0.349, { launch: 1, e: 0.16 });
    arc(CX, CY, RO, -0.349, 0, { e: 0.16 });
    seg(386, CY, 386, 760);
    var px = 386, py = CY, N = 44, i;
    for (i = 1; i <= N; i++) {
      var th = (PI / 2) * i / N, r = 199 - 26 * i / N, qx = CX + r * Math.cos(th), qy = CY - r * Math.sin(th);
      seg(px, py, qx, qy, { e: 0.2 }); px = qx; py = qy;
    }
    named.plunger = seg(360, 700, 386, 700, { e: 0.1, plunger: 1 });

    both(function (m, s) {
      if (s > 0) arc(609, 316, 595, PI - 0.297, PI, { e: 0.16 }); else arc(-235, 316, 595, 0, 0.297, { e: 0.16 });
      post(m(40), 522, 3.5, { e: 0.3 });
      seg(m(40), 522, m(40), 760);
      seg(m(40), 612, m(121), 633, { e: 0.15 });
      seg(m(SL[0][0]), SL[0][1], m(SL[1][0]), SL[1][1], { e: 0.25 });
      seg(m(SL[1][0]), SL[1][1], m(SL[2][0]), SL[2][1]);
      seg(m(SL[0][0]), SL[0][1], m(SL[2][0]), SL[2][1], { sling: s > 0 ? 0 : 1, e: 0.3 });
      post(m(SL[0][0]), SL[0][1], 3.5, { e: 0.2 }); post(m(SL[1][0]), SL[1][1], 3); post(m(SL[2][0]), SL[2][1], 3.5);
      // orbit inner guide and its flared mouth
      seg(m(40), CY, m(40), 290, { e: 0.16 });
      seg(m(40), 290, m(60), 346, { e: 0.16 });
      post(m(60), 346, 4);
      if (s > 0) arc(CX, CY, RI, -PI, -PI + 1.105, { e: 0.16 }); else arc(CX, CY, RI, -1.105, 0, { e: 0.16 });
      post(m(121), 55, 3.5);
      // the island's inner face carries two standup targets: R and O on the left, A and D on the right
      var a = s > 0 ? 0 : 3, b = s > 0 ? 1 : 2;
      seg(m(60), 346, m(61.5), 342.2);
      seg(m(61.5), 342.2, m(68), 326, { road: a, e: 0.5 });
      seg(m(68.5), 324.8, m(75), 308.5, { road: b, e: 0.5 });
      seg(m(75), 308.5, m(76), 306);
      // ramp mouth
      seg(m(76), 306, m(82), 272); seg(m(82), 272, m(82), 240);
      seg(m(82), 240, m(114), 240);
      seg(m(114), 240, m(114), 272); seg(m(114), 272, m(120), 306);
      post(m(76), 306, 3.5); post(m(120), 306, 3.5);
      post(m(160), 266, 4);
    });
    // the upper deck's walls
    seg(121, 55, 114, 240);
    seg(253, 55, 254.3, 90);                                    // right wall, down to the overpass mouth
    seg(255.8, 134, 260, 240);
    seg(256.1, 139, 257, 165, { bull: 1, e: 0.5 });             // the bullseye, on the wall under the mouth
    seg(254.3, 90, 292, 90); seg(255.8, 134, 292, 134); seg(292, 90, 292, 134);        // overpass pocket
    post(254.3, 90, 3); post(255.8, 134, 3);
    // one-way gate at the top left: a ball coming round from the right is stopped and dropped onto the deck
    seg(121, 55, 106, 33.5, { oneway: 1, e: 0.05 });
    // a short guide that rolls the ball from the wall onto the upper flipper
    seg(119.2, 108, 126.2, 141, { e: 0.1 });
    // and a chute rail opposite, so whatever the gate drops is funnelled onto that flipper
    seg(157, 58, 143.5, 114, { e: 0.1 }); post(157, 58, 3, { e: 0.2 }); post(143.5, 114, 2.5, { e: 0.2 });
    // the crate, and the deck floor sloping down to the spinner lane; under its right end, the roadhouse
    seg(160, 264, 160, 232); seg(160, 232, 214, 217, { e: 0.2 }); seg(214, 217, 259, 205, { e: 0.2 });
    seg(214, 217, 214, 264);
    named.door = seg(162.5, 264, 211.5, 264, { door: 1, e: 0.5, off: false });
    BUMPERS.forEach(function (b, i) { post(b[0], b[1], BUMP_R, { bumper: i, e: 0.6 }); });
    return { walls: walls, named: named };
  }

  /* The ramp wires. Each leaves the cabinet as far as the page has room for (out, in table units
     beyond the cabinet edge) and drops home to an inlane.
       0  left ramp: the coast road, a winding run down the outside of the cabinet, to the left inlane
       1  right ramp: onto the roundabout, a lap and three-quarters, to the right inlane
       2  the overpass, off the upper flipper: across the top, once round the roundabout, to the right inlane */
  function wires(outL, outR) {
    function mk(p, plastic) {
      var len = [0], i;
      for (i = 1; i < p.length; i++) len.push(len[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
      var total = len[len.length - 1];
      return { p: p, len: len, total: total, plastic: plastic, speed: clamp(total / 1.5, 430, 820) };
    }
    function sweep(p, m, cx, cy, rad, a0, a1) {
      var n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.09));
      for (var q = 0; q <= n; q++) { var t = a0 + (a1 - a0) * q / n; p.push([m(cx + rad * Math.cos(t)), cy + rad * Math.sin(t)]); }
    }
    var id = function (x) { return x; }, mir = function (x) { return 374 - x; }, i, s;
    // 0: coast road
    var p = [[98, 262], [98, 258]];
    sweep(p, id, 80, 258, 18, 0, -PI / 2);
    var plastic = p.length - 1, xo = -outL + 6, amp = Math.min(46, (54 - xo) * 0.55);
    p.push([xo + 18, 240]);
    sweep(p, id, xo + 18, 258, 18, -PI / 2, -PI);
    for (i = 1; i <= 48; i++) { s = i / 48; p.push([xo + amp * (1 - Math.cos(TAU * 2 * s)) / 2, 258 + 172 * s]); }
    for (i = 1; i <= 16; i++) { s = i / 16; p.push([xo + (54 - xo) * (1 - Math.cos(PI * s)) / 2, 430 + 60 * s]); }
    p.push([54, 505]);
    var road = mk(p, plastic);
    // 1 and 2: the roundabout, drawn in left-hand coordinates and mirrored
    var R = clamp((80 + outR) / 2, 30, 78), ccx = 54 - R, ccy = 240 - R;
    p = [[mir(98), 262], [mir(98), 258]];
    sweep(p, mir, 80, 258, 18, 0, -PI / 2);
    plastic = p.length - 1;
    sweep(p, mir, ccx, ccy, R, PI / 2, 4 * PI);
    p.push([mir(54), 505]);
    var round = mk(p, plastic);
    p = [[262, 112], [270, 112]];
    var over = 1;
    p.push([mir(54 + 20), 112]);
    sweep(p, mir, 54 + 20, 132, 20, -PI / 2, -PI);
    sweep(p, mir, ccx, ccy, R, 0, TAU);
    p.push([mir(54), 505]);
    var pass = mk(p, over);
    return [road, round, pass];
  }
  function along(path, d) {
    var p = path.p, len = path.len, i = 1;
    while (i < len.length - 1 && len[i] < d) i++;
    var t = clamp((d - len[i - 1]) / (len[i] - len[i - 1]), 0, 1);
    return [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t];
  }

  /* ---------- the game ---------- */

  function Sim(opts) {
    opts = opts || {};
    var seed = opts.seed || 1;
    this.rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    var t = build();
    this.walls = t.walls; this.plunger = t.named.plunger; this.door = t.named.door;
    this.ramps = wires(12, 12);
    this.flippers = [
      { px: 123, py: 642, len: 52, rest: 0.52, up: -0.5, a: 0.52, w: 0, sign: -1, on: false, side: 0, rb: 8.5, rt: 4.5, top: 28 },
      { px: 251, py: 642, len: 52, rest: PI - 0.52, up: PI + 0.5, a: PI - 0.52, w: 0, sign: 1, on: false, side: 1, rb: 8.5, rt: 4.5, top: 28 },
      { px: 131, py: 150, len: 38, rest: UP_REST, up: UP_END, a: UP_REST, w: 0, sign: -1, on: false, side: 0, rb: 7, rt: 4, top: UP_TOP, upper: true }
    ];
    this.balls = []; this.events = [];
    this.time = 0; this.acc = 0; this.phase = "attract";
    this.reset();
  }

  Sim.prototype.reset = function () {
    this.score = 0; this.ball = 0; this.extra = 0; this.extraGiven = false;
    this.km = 0; this.kmNext = 0;                 // the roadhouse is lit from the start: Melbourne is where you set off
    this.stop = 0; this.done = [0, 0, 0, 0, 0, 0, 0, 0];      // 0 not yet, 1 visited, 2 job finished
    this.mode = null; this.lapDue = false;
    this.locks = 0; this.doorHits = 0; this.trailers = 0;
    this.mb = { unbox: false, train: false, lap: false };
    this.jackpot = 150000; this.jackLit = [];
    this.lapAt = 0; this.lapLaps = 0;
    this.road = [false, false, false, false]; this.fuel = [false, false, false, false];
    this.bonusX = 1; this.spare = false; this.x2Until = -1;
    this.combo = 0; this.lastShot = -1; this.lastShotAt = -99; this.loops = 0; this.loopAt = -99;
    this.pops = 0; this.mystery = false; this.spins = 0;
    this.skill = false; this.skillUntil = -1; this.saveUntil = -1; this.saveArmed = false; this.extraLit = false; this.boostUntil = -1;
    this.charge = 0; this.charging = false;
    this.held = null; this.staged = null; this.queue = 0; this.queueAt = 0; this.crateOut = 0; this.crateAt = 0;
    this.bonusAt = 0; this.overAt = 0;
    this.flash = { bump: [0, 0], sling: [0, 0], shot: [0, 0, 0, 0, 0, 0, 0, 0, 0], road: [0, 0, 0, 0], fuel: [0, 0, 0, 0], door: 0, bull: 0, spin: 0, gate: 0 };
    this.spinA = 0; this.spinV = 0;
    this.balls.length = 0; this.door.off = false;
  };

  Sim.prototype.setRamps = function (outL, outR) {
    var next = wires(outL, outR), i, b;
    for (i = 0; i < this.balls.length; i++) { b = this.balls[i]; if (b.st === 1) b.d *= next[b.path].total / this.ramps[b.path].total; }
    this.ramps = next;
  };
  Sim.prototype.emit = function (type, o) { o = o || {}; o.type = type; this.events.push(o); };
  Sim.prototype.x = function () { return this.time < this.x2Until ? 2 : 1; };
  Sim.prototype.add = function (pts, x, y) { pts = Math.round(pts * this.x()); this.score += pts; if (x != null) this.emit("points", { pts: pts, x: x, y: y }); return pts; };
  Sim.prototype.drive = function (km) { this.km += km; if (!this.mode && !this.lapDue && this.kmNext > 0 && this.km >= this.kmNext) { this.kmNext = 0; this.emit("roadhouse", { town: STOPS[this.stop].town }); } };
  Sim.prototype.roadhouseLit = function () { return !this.mode && !this.mb.lap && (this.lapDue || this.kmNext === 0); };

  Sim.prototype.start = function () { this.reset(); this.phase = "play"; this.ball = 1; this.emit("start"); this.serve(false); };

  Sim.prototype.serve = function (auto) {
    this.balls.push({ x: 373, y: 691, vx: 0, vy: 0, lane: true, st: 0, d: 0, still: 0, auto: auto ? 0.5 : 0, age: 0, deck: false });
    if (!auto) { this.skill = true; this.saveArmed = true; this.emit("serve", { ball: this.ball }); }
  };
  Sim.prototype.waiting = function () {
    for (var i = 0; i < this.balls.length; i++) { var b = this.balls[i]; if (b.lane && !b.auto && b.y > 660 && Math.abs(b.vy) < 150) return b; }
    return null;
  };
  Sim.prototype.press = function (on) {
    if (this.phase === "attract" || this.phase === "over") { if (on) { if (this.phase === "over" && this.time < this.overAt + 1.2) return; this.start(); } return; }
    if (on) { if (this.waiting()) this.charging = true; }
    else if (this.charging) {
      this.charging = false;
      var b = this.waiting();
      if (b) { b.vy = -(1090 + 440 * clamp(this.charge, 0, 1)); this.emit("launch", { power: this.charge }); }
      this.charge = 0;
      for (var i = 0; i < this.balls.length; i++) { var q = this.balls[i]; if (q.lane && q.y > 691) { q.y = 691; if (q !== b && q.vy > 0) q.vy = 0; } }
    }
  };
  Sim.prototype.flip = function (side, on) {
    var any = false, i, f;
    for (i = 0; i < this.flippers.length; i++) { f = this.flippers[i]; if (f.side === side && f.on !== on) { f.on = on; any = true; } }
    if (!any || this.phase !== "play" || !on) return;
    this.emit("flip", { side: side });
    var l = this.fuel;                     // lane change
    if (side === 0) l.push(l.shift()); else l.unshift(l.pop());
  };

  Sim.prototype.update = function (dt) {
    this.acc += Math.min(dt, 0.05);
    while (this.acc >= STEP) { this.acc -= STEP; this.tick(STEP); }
  };

  Sim.prototype.tick = function (h) {
    var i, j, b, f, k, fl = this.flash;
    this.time += h;
    for (i = 0; i < this.flippers.length; i++) {
      f = this.flippers[i];
      var live = f.on && this.phase === "play", target = live ? f.up : f.rest, dir = live ? f.sign : -f.sign;
      if ((target - f.a) * dir > 1e-4) {
        f.w += dir * (live ? 2600 : 900) * h;
        var top = live ? f.top : 15;
        if (f.w * dir > top) f.w = dir * top;
        f.a += f.w * h;
        if ((target - f.a) * dir <= 0) { f.a = target; f.w = 0; }
      } else { f.a = target; f.w = 0; }
    }
    if (this.charging) this.charge = Math.min(1, this.charge + h / 0.85);
    this.plunger.y1 = this.plunger.y2 = 700 + this.charge * 16;
    for (k in fl) { if (fl[k].length) { for (i = 0; i < fl[k].length; i++) fl[k][i] -= h; } else fl[k] -= h; }
    this.spinA += this.spinV * h; this.spinV *= 1 - 1.6 * h;

    if (this.phase === "bonus") { if (this.time >= this.bonusAt) this.afterBonus(); return; }
    if (this.phase !== "play") return;

    for (i = this.balls.length - 1; i >= 0; i--) {
      b = this.balls[i];
      b.age += h;
      if (b.st === 1) { this.onRamp(b, h); continue; }
      if (b.st === 2) continue;
      if (b.auto) { b.auto -= h; if (b.auto <= 0) { b.auto = 0; b.vy = -1500; this.emit("launch", { power: 1, auto: true }); } }
      var oy = b.y;
      b.vy += G * h;
      var sp = Math.hypot(b.vx, b.vy);
      if (sp > VMAX) { b.vx *= VMAX / sp; b.vy *= VMAX / sp; }
      b.vx *= 1 - 0.1 * h; b.vy *= 1 - 0.1 * h;
      b.x += b.vx * h; b.y += b.vy * h;
      this.collide(b); this.collide(b);
      this.sensors(b, oy);
      if (b.y > 742) { this.balls.splice(i, 1); this.lost(b); continue; }
      if (sp < 6 && !b.lane && !(this.flippers[0].on || this.flippers[1].on)) {
        b.still += h;
        if (b.still > 2.5) {
          if (b.y > 600) { b.vx = b.x < CX ? 70 : -70; b.vy = -40; } else { b.vx = (this.rnd() - 0.5) * 240; b.vy = -260; }
          b.still = 0; this.emit("nudge", { x: b.x, y: b.y });
        }
      } else b.still = 0;
    }
    for (i = 0; i < this.balls.length; i++) for (j = i + 1; j < this.balls.length; j++) {
      var p = this.balls[i], q = this.balls[j];
      if (p.st || q.st) continue;
      var dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy;
      if (d2 < 4 * BR * BR && d2 > 0) {
        var d = Math.sqrt(d2), nx = dx / d, ny = dy / d, o = (2 * BR - d) / 2;
        p.x -= nx * o; p.y -= ny * o; q.x += nx * o; q.y += ny * o;
        var rv = (q.vx - p.vx) * nx + (q.vy - p.vy) * ny;
        if (rv < 0) { var kk = -0.95 * rv; p.vx -= kk * nx; p.vy -= kk * ny; q.vx += kk * nx; q.vy += kk * ny; }
      }
    }
    this.timers();
  };

  Sim.prototype.collide = function (b) {
    var walls = this.walls, i, w, cx, cy, n = walls.length;
    for (i = 0; i < n; i++) {
      w = walls[i];
      if (w.off) continue;
      if (w.launch && b.lane) continue;
      if (w.oneway && b.vx > 0) continue;
      var rad = 0;
      if (w.t === 0) {
        var ex = w.x2 - w.x1, ey = w.y2 - w.y1;
        var t = ((b.x - w.x1) * ex + (b.y - w.y1) * ey) / (ex * ex + ey * ey);
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        cx = w.x1 + ex * t; cy = w.y1 + ey * t;
      } else if (w.t === 1) {
        var ddx = b.x - w.cx, ddy = b.y - w.cy, dist = Math.hypot(ddx, ddy);
        if (Math.abs(dist - w.r) > BR) continue;
        var a = Math.atan2(ddy, ddx) - w.a0;
        a -= Math.floor(a / TAU) * TAU;
        if (a > w.da) a = (a - w.da < TAU - a) ? w.da : 0;
        cx = w.cx + w.r * Math.cos(w.a0 + a); cy = w.cy + w.r * Math.sin(w.a0 + a);
      } else { cx = w.cx; cy = w.cy; rad = w.r; }
      var hx = b.x - cx, hy = b.y - cy, d2 = hx * hx + hy * hy, rr = BR + rad;
      if (d2 >= rr * rr) continue;
      var d = Math.sqrt(d2) || 1e-6, nx = hx / d, ny = hy / d;
      b.x += nx * (rr - d); b.y += ny * (rr - d);
      var vn = b.vx * nx + b.vy * ny;
      if (w.bumper != null) {
        // a pop fires whenever a ball is on it and it has had a moment to reset, so nothing can rest against one
        if (vn < 8 && this.flash.bump[w.bumper] < 0.08) {
          if (vn < 0) { b.vx -= 1.6 * vn * nx; b.vy -= 1.6 * vn * ny; }
          b.vx += nx * 390; b.vy += ny * 390;
          this.flash.bump[w.bumper] = 0.16; this.sw("pop", w.bumper);
        } else if (vn < 0) { b.vx -= vn * nx; b.vy -= vn * ny; }
        continue;
      }
      if (vn >= 0) continue;
      var e = vn > -75 ? 0 : w.e, jn = -(1 + e) * vn;
      b.vx += jn * nx; b.vy += jn * ny;
      var tx = -ny, ty = nx, vt = b.vx * tx + b.vy * ty, fr = Math.min(Math.abs(vt), 0.02 * jn);
      if (vt > 0) fr = -fr;
      b.vx += fr * tx; b.vy += fr * ty;
      if (w.sling != null) {
        if (vn < -110) {
          var al = ((cx - w.x1) * (w.x2 - w.x1) + (cy - w.y1) * (w.y2 - w.y1)) / ((w.x2 - w.x1) * (w.x2 - w.x1) + (w.y2 - w.y1) * (w.y2 - w.y1));
          if (al > 0.12 && al < 0.9) { b.vx += nx * 430; b.vy += ny * 430 - 90; this.flash.sling[w.sling] = 0.14; this.sw("sling", w.sling); }
        }
      } else if (w.road != null) { if (vn < -70) this.sw("road", w.road); }
      else if (w.bull) { if (vn < -70) this.sw("bull", 0); }
      else if (w.door) { if (vn < -70) this.sw("door", 0); }
      else if (w.oneway) { this.flash.gate = 0.25; if (vn < -200) this.emit("gate"); }
      else if (vn < -260) this.emit("knock", { v: -vn });
    }
    for (i = 0; i < this.flippers.length; i++) this.hitFlipper(b, this.flippers[i]);
  };

  Sim.prototype.hitFlipper = function (b, f) {
    var c = Math.cos(f.a), s = Math.sin(f.a);
    var t = ((b.x - f.px) * c + (b.y - f.py) * s) / f.len;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    var qx = f.px + c * f.len * t, qy = f.py + s * f.len * t, rad = f.rb - (f.rb - f.rt) * t;
    var hx = b.x - qx, hy = b.y - qy, d2 = hx * hx + hy * hy, rr = BR + rad;
    if (d2 >= rr * rr) return;
    var d = Math.sqrt(d2) || 1e-6, nx = hx / d, ny = hy / d;
    b.x += nx * (rr - d); b.y += ny * (rr - d);
    var rx = b.x - nx * BR - f.px, ry = b.y - ny * BR - f.py;
    var sx = -f.w * ry, sy = f.w * rx;
    var vn = (b.vx - sx) * nx + (b.vy - sy) * ny;
    if (vn >= 0) return;
    var e = vn > -90 ? 0 : (f.w ? 0.1 : 0.34), jn = -(1 + e) * vn;
    b.vx += jn * nx; b.vy += jn * ny;
    var tx = -ny, ty = nx, vt = (b.vx - sx) * tx + (b.vy - sy) * ty, fr = Math.min(Math.abs(vt), (f.w ? 0.16 : 0.015) * jn);
    if (vt > 0) fr = -fr;
    b.vx += fr * tx; b.vy += fr * ty;
  };

  Sim.prototype.sensors = function (b, oy) {
    var x = b.x, y = b.y, i;
    if (b.lane) {
      if (x < 350 && (y > CY || Math.hypot(x - CX, y - CY) < RO - BR - 3)) b.lane = false;
      return;
    }
    // on the upper deck?
    var deck = y < 232 && y > 50 && x > 114 && x < 262;
    if (deck && !b.deck) { b.deck = true; b.deckAt = this.time; }
    else if (!deck && b.deck) b.deck = false;
    // orbits, on the way up
    if (oy > 262 && y <= 262 && b.vy < -260) {
      if (x < 40) this.shot(0, b); else if (x > 334 && x < 360) this.shot(6, b);
    }
    // ramps
    if (y < 262 && y > 236) {
      if (x > 82 && x < 114) this.enterRamp(b, 0, 1); else if (x > 260 && x < 292) this.enterRamp(b, 1, 5);
    }
    if (x > 259 && x < 292 && y > 91 && y < 133) this.enterRamp(b, 2, 7);
    // the spinner
    if ((oy - 276) * (y - 276) <= 0 && oy !== y && x > 116 && x < 162) {
      var n = clamp(Math.round(Math.abs(b.vy) / 95), 1, 12);
      this.spinV = (b.vy < 0 ? -1 : 1) * Math.min(60, Math.abs(b.vy) / 14);
      this.spins += n; this.flash.spin = 0.2 + n * 0.08;
      this.add(1200 * n); this.drive(10 * n); this.sw("spin", n);
      if (b.vy < -260) this.shot(2, b);
    }
    // the chute's up-post: hold the ball a beat above the upper flipper, then let it go gently
    if (!this.staged && y > 116 && y < 134 && x > 121 && x < 143 && b.vy > 0 && this.time - (b.stagedAt || -9) > 1.5) {
      b.st = 2; b.x = 133; b.y = 127; b.vx = b.vy = 0; b.stagedAt = this.time;
      this.staged = { b: b, at: this.time + 0.45 }; this.emit("staged");
    }
    // inside the crate, once the door is open
    if (this.door.off && y < 256 && y > 222 && x > 163 && x < 211 && !this.held) this.enterCrate(b);
    // the roadhouse
    if (y < 252 && y > 208 && x > 217 && x < 257 && !this.held) this.enterScoop(b);
    // fuel lanes
    if (oy < 590 && y >= 590) {
      if (x < 40) this.lane(0, b); else if (x < 75) this.lane(1, b); else if (x > 334 && x < 360) this.lane(3, b); else if (x > 299) this.lane(2, b);
    }
  };

  /* ---------- rules ---------- */

  // every scoring switch comes through here
  Sim.prototype.sw = function (kind, i) {
    this.touch();
    if (kind === "pop") {
      this.pops++; this.add(1500); this.drive(5); this.emit("bumper", { i: i });
      if (this.pops % 25 === 0 && !this.mystery) { this.mystery = true; this.emit("mysterylit"); }
    } else if (kind === "sling") { this.add(170); this.emit("sling", { i: i }); }
    else if (kind === "road") {
      this.flash.road[i] = 0.4; this.add(3000); this.drive(40);
      if (!this.road[i]) {
        this.road[i] = true;
        if (this.road.every(Boolean)) {
          this.road = [false, false, false, false]; this.x2Until = this.time + 25; this.spare = true;
          this.add(25000, 187, 430); this.emit("roaddone");
        } else this.emit("road", { i: i, fresh: true });
      } else this.emit("road", { i: i, fresh: false });
    } else if (kind === "bull") { this.flash.bull = 0.4; this.shot(8, null); return; }
    else if (kind === "door") { this.doorHit(); }
    else if (kind === "spin") this.emit("spin", { n: i });
    this.progress(kind, i);
  };

  // first switch of a ball starts the ball saver; the skill shot ends once play has moved on
  Sim.prototype.touch = function () {
    if (this.saveArmed) { this.saveArmed = false; this.saveUntil = Math.max(this.saveUntil, this.time + SAVE_SECS); this.skillUntil = this.time + 7; }
  };

  Sim.prototype.progress = function (kind, i) {
    var md = this.mode; if (!md) return;
    var got = md.stop.hit(this, md.m, kind, i);
    if (!got) return;
    md.p = Math.min(md.stop.need, md.p + got);
    this.add(12000 * (kind === "pop" ? 0.25 : 1));
    this.emit("job", { p: md.p, need: md.stop.need });
    if (md.p >= md.stop.need) this.endMode(true);
  };

  Sim.prototype.lit = function (i) {          // what a shot's arrow is showing: the most valuable thing on it
    if (this.mb.lap) return i === this.lapAt ? "lap" : null;
    if ((this.mb.unbox || this.mb.train) && this.jackLit.indexOf(i) >= 0) return "jackpot";
    if (this.mode && this.mode.stop.lit(this, this.mode.m).indexOf(i) >= 0) return "job";
    if (i === 4 && this.roadhouseLit()) return this.lapDue ? "lap" : "stop";
    if (i === 4 && this.extraLit) return "extra";
    if (i === 3 && !this.mb.unbox) return this.door.off ? "lock" : null;
    if (i === 1 && this.trailers >= 5 && !this.mb.train) return "train";
    if (i === 4 && this.mystery) return "mystery";
    return null;
  };

  Sim.prototype.shot = function (i, b) {
    var s = SHOTS[i], t = this.time, what = this.lit(i), pts;
    this.touch(); this.flash.shot[i] = 0.5;
    this.combo = (t - this.lastShotAt < 4.5 && this.lastShot !== i) ? Math.min(5, this.combo + 1) : 1;
    if (i === 7) { this.loops = t - this.loopAt < 25 ? Math.min(6, this.loops + 1) : 1; this.loopAt = t; }
    var run = t < this.boostUntil ? 2 : 1; this.boostUntil = -1;
    pts = s.base * this.combo * run * (i === 7 ? this.loops : 1);
    this.lastShot = i; this.lastShotAt = t;
    this.drive(s.km);
    if (i === 1 || i === 5 || i === 7) { if (!this.mb.train) { this.trailers++; if (this.trailers === 5) this.emit("trainlit"); } }
    // the skill shot: plunge, then the overpass or the loop straight off the upper flipper
    if (this.skill && (i === 7 || i === 8) && t < this.skillUntil) { this.skill = false; pts += i === 7 ? 150000 : 60000; this.saveUntil = Math.max(this.saveUntil, t + 8); this.emit("skill", { big: i === 7 }); }
    if (what === "lap") { this.lapShot(i, b); return; }
    if (what === "jackpot") {
      this.jackLit.splice(this.jackLit.indexOf(i), 1);
      var j = this.jackpot * this.combo; this.jackpot += 25000;
      this.add(j, s.ax, s.ay - 26); this.emit("jackpot", { i: i, pts: j * this.x(), left: this.jackLit.length });
      if (!this.jackLit.length) { this.jackLit = [0, 1, 2, 5, 6, 7]; this.add(this.jackpot * 2, 187, 300); this.emit("super"); }
      this.progress("shot", i);
      return;
    }
    if (what === "train" && i === 1) { this.add(pts, s.ax, s.ay - 26); this.startTrain(b); this.progress("shot", i); return; }
    this.add(pts, s.ax, s.ay - 26);
    this.emit("shot", { i: i, name: s.name, combo: this.combo, loops: i === 7 ? this.loops : 0, job: what === "job", run: run > 1 });
    this.progress("shot", i);
  };

  Sim.prototype.lane = function (i, b) {
    this.touch(); this.flash.fuel[i] = 0.3;
    var out = i === 0 || i === 3;
    this.add(out ? 5000 : 2000);
    if (!this.fuel[i]) {
      this.fuel[i] = true;
      if (this.fuel.every(Boolean)) { this.fuel = [false, false, false, false]; if (this.bonusX < 6) this.bonusX++; this.add(10000, 187, 560); this.emit("fueldone", { x: this.bonusX }); }
    }
    if (out) this.emit("outlane", { side: i ? 1 : 0, spare: i === 0 && this.spare });
    else { this.boostUntil = this.time + 4; this.emit("inlane", { side: i === 1 ? 0 : 1 }); }
  };

  /* the crate: three hits to open, lock two, the third starts Unboxing Multiball */
  Sim.prototype.doorHit = function () {
    this.flash.door = 0.3; this.drive(SHOTS[3].km);
    if (this.mb.unbox || this.mb.lap) { this.add(8000); this.emit("door", { left: 0, mb: true }); return; }
    this.doorHits++;
    var need = this.locks ? 2 : 3;
    this.add(SHOTS[3].base, 187, 280);
    this.flash.shot[3] = 0.4; this.progress("shot", 3);
    if (this.doorHits >= need) { this.doorHits = 0; this.door.off = true; this.emit("open"); }
    else this.emit("door", { left: need - this.doorHits });
  };
  Sim.prototype.enterCrate = function (b) {
    this.touch();
    b.vx = b.vy = 0; b.x = 187; b.y = 244;
    this.door.off = false;
    if (this.locks < 2) {
      // lock it: the ball stays in the crate and a new one comes to the plunger
      this.balls.splice(this.balls.indexOf(b), 1);
      this.locks++; this.add(50000, 187, 290); this.emit("lock", { n: this.locks });
      if (!this.inPlay()) this.serve(false);
      return;
    }
    // the third ball in: everything comes out
    b.st = 2; this.held = { b: b, at: this.time + 1.6, crate: true };
    this.mb.unbox = true; this.jackLit = [0, 1, 2, 5, 6, 7]; this.jackpot = 150000;
    this.crateOut = this.locks; this.locks = 0; this.crateAt = this.time + 2.2;
    this.saveUntil = this.time + 16;
    this.add(100000, 187, 290); this.emit("unboxing");
  };

  Sim.prototype.startTrain = function (b) {
    this.mb.train = true; this.trailers = 0;
    if (!this.jackLit.length) this.jackLit = [1, 5, 7, 0, 6];
    this.queue++; this.queueAt = this.time + 0.4; this.saveUntil = Math.max(this.saveUntil, this.time + 14);
    this.emit("roadtrain");
  };

  /* the roadhouse */
  Sim.prototype.enterScoop = function (b) {
    this.touch();
    b.st = 2; b.x = 236; b.y = 232; b.vx = b.vy = 0;
    var hold = 1.0;
    this.flash.shot[4] = 0.5;
    var jobShot = this.mode && this.mode.stop.lit(this, this.mode.m).indexOf(4) >= 0;
    if (this.mb.lap) { if (this.lapAt === 4) this.lapShot(4, b); else this.add(5000); }
    else if (jobShot) { this.add(SHOTS[4].base, 236, 290); this.progress("shot", 4); }
    else if (this.lapDue && !this.mode) { hold = 2.6; this.startLap(); }
    else if (this.roadhouseLit()) { hold = 2.2; this.startMode(); }
    else if (this.extraLit) { this.extraLit = false; this.extra++; this.add(25000, 236, 290); this.emit("extra"); hold = 1.6; }
    else if (this.mystery) { this.mystery = false; hold = 1.6; this.mysteryAward(); }
    else { this.add(SHOTS[4].base, 236, 290); this.drive(SHOTS[4].km); this.emit("shot", { i: 4, name: SHOTS[4].name, combo: 1, loops: 0, job: false }); }
    this.held = { b: b, at: this.time + hold };
  };
  Sim.prototype.mysteryAward = function () {
    var r = Math.floor(this.rnd() * 5), what;
    if (r === 0) { this.add(75000, 236, 290); what = "75,000"; }
    else if (r === 1) { if (this.bonusX < 6) this.bonusX++; what = "BONUS X" + this.bonusX; }
    else if (r === 2) { this.x2Until = this.time + 25; what = "DOUBLE SCORING"; }
    else if (r === 3) { this.saveUntil = this.time + 20; what = "BALL SAVER"; }
    else { this.drive(400); what = "400 KM"; }
    this.emit("mystery", { what: what });
  };

  Sim.prototype.startMode = function () {
    var st = STOPS[this.stop];
    this.mode = { stop: st, i: this.stop, m: {}, p: 0, at: this.time, until: this.time + MODE_SECS };
    this.done[this.stop] = Math.max(1, this.done[this.stop]);
    this.kmNext = -1;
    this.add(30000, 236, 290);
    this.emit("stop", { i: this.stop, town: st.town, job: st.job, tip: st.tip });
  };
  Sim.prototype.endMode = function (won) {
    var md = this.mode; if (!md) return;
    this.mode = null;
    var n = this.done.filter(function (d) { return d === 2; }).length;
    if (won) { this.done[md.i] = 2; this.add(100000 + 25000 * n, 187, 420); this.drive(200); }
    this.emit(won ? "jobdone" : "jobover", { i: md.i, town: md.stop.town, job: md.stop.job, p: md.p, need: md.stop.need });
    // on to the next stop; after Hobart, the lap itself
    this.stop = (md.i + 1) % STOPS.length;
    if (this.done.every(Boolean)) { this.lapDue = true; this.emit("lapready"); }
    else this.kmNext = this.km + LEG_KM;
    if (won && !this.extraGiven && this.done.filter(function (d) { return d === 2; }).length >= 2) { this.extraGiven = true; this.extraLit = true; this.emit("extralit"); }
  };

  /* The Big Lap: four balls, and the shots light one at a time, clockwise round the table. */
  var LAP_ORDER = [0, 1, 2, 4, 5, 6, 7, 8];
  Sim.prototype.startLap = function () {
    this.lapDue = false; this.mb.lap = true; this.lapAt = LAP_ORDER[0]; this.lapN = 0; this.lapLaps = 0;
    this.queue += Math.max(0, 4 - this.balls.length - this.queue); this.queueAt = this.time + 0.6;
    this.saveUntil = this.time + 25;
    this.add(250000, 187, 420); this.emit("biglap");
  };
  Sim.prototype.lapShot = function (i, b) {
    var pts = 100000 * (1 + this.lapLaps);
    this.lapN++;
    if (this.lapN >= LAP_ORDER.length) { this.lapN = 0; this.lapLaps++; pts += 1000000; this.emit("lapdone", { n: this.lapLaps }); }
    this.lapAt = LAP_ORDER[this.lapN];
    this.add(pts, SHOTS[i].ax, SHOTS[i].ay - 26); this.emit("lapshot", { i: i, pts: pts * this.x(), n: this.lapN });
  };

  Sim.prototype.enterRamp = function (b, path, shot) {
    b.st = 1; b.path = path; b.d = 0; b.deck = false; b.sp = clamp(Math.hypot(b.vx, b.vy) * 0.7, 300, 720);
    this.shot(shot, b);
  };
  Sim.prototype.onRamp = function (b, h) {
    var path = this.ramps[b.path];
    b.sp += (path.speed - b.sp) * 2.6 * h;
    b.d += b.sp * h;
    var p = along(path, b.d);
    b.x = p[0]; b.y = p[1];
    if (b.d >= path.total) { b.st = 0; b.vx = 0; b.vy = 230; b.still = 0; this.emit("rampout", { path: b.path }); }
  };

  Sim.prototype.timers = function () {
    var h = this.held, b, t = this.time, sg = this.staged;
    if (sg && t >= sg.at) { b = sg.b; b.st = 0; b.still = 0; b.x = 147; b.y = 140; b.vx = 0; b.vy = 40; this.staged = null; this.emit("release"); }
    if (h && t >= h.at) {
      b = h.b; b.st = 0; b.still = 0; b.deck = false;
      if (h.crate) { b.x = 187; b.y = 274; b.vx = -70; b.vy = 250; }
      else { b.x = 236; b.y = 274; b.vx = -10 - this.rnd() * 8; b.vy = 262; }
      this.held = null; this.emit("eject", { crate: !!h.crate });
    }
    if (this.crateOut && t >= this.crateAt) {
      this.crateOut--; this.crateAt = t + 0.75;
      this.balls.push({ x: 187, y: 274, vx: (this.crateOut % 2 ? 60 : -45), vy: 250, lane: false, st: 0, d: 0, still: 0, auto: 0, age: 0, deck: false });
      this.emit("eject", { crate: true });
    }
    if (this.queue && t >= this.queueAt && !this.waiting()) { this.queue--; this.serve(true); this.queueAt = t + 1.3; }
    if (this.mode && t >= this.mode.until) this.endMode(false);
  };

  Sim.prototype.inPlay = function () { return this.balls.length + this.queue + this.crateOut; };

  Sim.prototype.lost = function (b) {
    var t = this.time, left = this.inPlay();
    var outL = b.x < 60;
    if (t < this.saveUntil || (outL && this.spare)) {
      if (t >= this.saveUntil) this.spare = false;
      this.queue++; this.queueAt = Math.max(this.queueAt, t + 0.5); this.emit("saved", { spare: t >= this.saveUntil });
      return;
    }
    this.emit("drain", { x: b.x });
    if (left <= 1 && (this.mb.unbox || this.mb.train || this.mb.lap)) {
      var was = this.mb.lap ? "lap" : this.mb.unbox ? "unbox" : "train";
      if (this.mb.lap) { this.done = [0, 0, 0, 0, 0, 0, 0, 0]; this.stop = 0; this.kmNext = 0; }
      this.mb = { unbox: false, train: false, lap: false }; this.jackLit = [];
      this.emit("multiend", { was: was });
    }
    if (left > 0) return;
    // the ball is over
    if (this.mode) this.mode.until += 0;      // a job carries on into the next ball
    var base = this.km * 25 + this.done.filter(function (d) { return d === 2; }).length * 20000 + this.done.filter(Boolean).length * 5000;
    var bonus = base * this.bonusX;
    this.emit("bonus", { km: this.km, base: base, x: this.bonusX, total: bonus });
    this.score += bonus;
    this.phase = "bonus"; this.bonusAt = t + 2.6;
    this.charging = false; this.charge = 0; this.pausedMode = this.mode ? this.mode.until - t : 0;
  };

  Sim.prototype.afterBonus = function () {
    this.bonusX = 1; this.fuel = [false, false, false, false]; this.combo = 0; this.loops = 0; this.x2Until = -1;
    if (this.mode) this.mode.until = this.time + Math.max(12, this.pausedMode);
    if (this.extra > 0) { this.extra--; this.phase = "play"; this.emit("shootagain"); this.serve(false); return; }
    if (this.ball >= 3) { this.phase = "over"; this.overAt = this.time; this.emit("over", { score: this.score }); return; }
    this.ball++; this.phase = "play"; this.serve(false);
  };

  var api = { Sim: Sim, SHOTS: SHOTS, STOPS: STOPS, ROAD: ROAD, FUEL: FUEL, BUMPERS: BUMPERS, BUMP_R: BUMP_R, SL: SL, BR: BR, W: W, H: H, CX: CX, CY: CY, RO: RO, RI: RI, LEG_KM: LEG_KM, along: along };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PTWLap = api;
})(typeof window !== "undefined" ? window : globalThis);
