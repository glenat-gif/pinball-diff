/* Out the back: the pinball table behind Pinball This Week.
   A fan layout: two orbits, two ramps and a centre scoop behind three drop
   targets, with three top lanes and three pop bumpers under the arch.
   The physics is written for this table only: a ball, line and arc walls,
   and two flippers that carry the ball through their stroke, so where the
   ball sits on the flipper decides where the shot goes. */
(function (root) {
  "use strict";

  var W = 400, H = 720, CX = 187, CY = 186, RO = 173, RI = 147, BR = 8.5;
  var G = 860, STEP = 1 / 600, VMAX = 1750;
  var TAU = Math.PI * 2;

  var SHOTS = [
    { key: "orbitL", name: "NEW VENUE", base: 4000, hue: "#58d68d", ax: 33.5, ay: 374 },
    { key: "rampL", name: "LANDED", base: 6000, hue: "#4cc3ff", ax: 98, ay: 326 },
    { key: "scoop", name: "SWAP", base: 8000, hue: "#c79bff", ax: 187, ay: 293 },
    { key: "rampR", name: "GONE", base: 6000, hue: "#ff6b5a", ax: 276, ay: 326 },
    { key: "orbitR", name: "FIXED", base: 4000, hue: "#ffc94a", ax: 340.5, ay: 374 }
  ];
  var LANES = [143, 187, 231], LANE_Y = 72;
  var BUMPERS = [[163, 166], [211, 166], [187, 124]], BUMP_R = 13;
  var SL = [[75, 544], [75, 596], [110, 606]];      // left slingshot: top, bottom, inner corner

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ---------- the table ---------- */

  function build() {
    var walls = [];
    function seg(x1, y1, x2, y2, o) { var w = { t: 0, x1: x1, y1: y1, x2: x2, y2: y2, e: 0.38 }; if (o) for (var k in o) w[k] = o[k]; walls.push(w); return w; }
    function arc(cx, cy, r, a0, a1, o) { var w = { t: 1, cx: cx, cy: cy, r: r, a0: a0, da: a1 - a0, e: 0.38 }; if (o) for (var k in o) w[k] = o[k]; walls.push(w); return w; }
    function post(x, y, r, o) { var w = { t: 2, cx: x, cy: y, r: r, e: 0.5 }; if (o) for (var k in o) w[k] = o[k]; walls.push(w); return w; }
    function both(fn) { fn(function (x) { return x; }, 1); fn(function (x) { return 374 - x; }, -1); }

    // the outside: left wall, the arch, and the wall between the field and the shooter lane
    seg(14, CY, 14, 760, { e: 0.16 });
    seg(360, CY, 360, 760, { e: 0.16 });
    arc(CX, CY, RO, -Math.PI, -Math.PI / 2, { e: 0.16 });           // left half of the arch
    arc(CX, CY, RO, -Math.PI / 2, -0.349, { gate: 1, e: 0.16 });            // right half: a one-way gate for the launch
    arc(CX, CY, RO, -0.349, 0, { e: 0.16 });
    // shooter lane: outer wall, then a spiral that eases the launch onto the arch
    seg(386, CY, 386, 760);
    var px = 386, py = CY, N = 44;
    for (var i = 1; i <= N; i++) {
      var th = (Math.PI / 2) * i / N, r = 199 - 26 * i / N;
      var qx = CX + r * Math.cos(th), qy = CY - r * Math.sin(th);
      seg(px, py, qx, qy, { e: 0.2 }); px = qx; py = qy;
    }
    var plunger = seg(360, 700, 386, 700, { e: 0.1, plunger: 1 });

    both(function (m, s) {
      // lower wall bows inward so a ball coming down the orbit is fed to the inlane
      if (s > 0) arc(609, 316, 595, Math.PI - 0.297, Math.PI, { e: 0.16 }); else arc(-235, 316, 595, 0, 0.297, { e: 0.16 });
      // inlane and outlane
      post(m(40), 522, 3.5, { e: 0.3 });
      seg(m(40), 522, m(40), 760);
      seg(m(40), 612, m(121), 633, { e: 0.15 });
      // slingshot
      seg(m(SL[0][0]), SL[0][1], m(SL[1][0]), SL[1][1], { e: 0.25 });
      seg(m(SL[1][0]), SL[1][1], m(SL[2][0]), SL[2][1]);
      seg(m(SL[0][0]), SL[0][1], m(SL[2][0]), SL[2][1], { sling: s > 0 ? 0 : 1, e: 0.3 });
      post(m(SL[0][0]), SL[0][1], 3.5, { e: 0.2 }); post(m(SL[1][0]), SL[1][1], 3); post(m(SL[2][0]), SL[2][1], 3.5);
      // orbit inner guide, flaring at the mouth, and the island up to the top lanes
      seg(m(40), CY, m(40), 290, { e: 0.16 });
      seg(m(40), 290, m(60), 346, { e: 0.16 });
      seg(m(60), 346, m(76), 306);
      post(m(60), 346, 4);
      if (s > 0) arc(CX, CY, RI, -Math.PI, -Math.PI + 1.105, { e: 0.16 }); else arc(CX, CY, RI, -1.105, 0, { e: 0.16 });
      post(m(121), 55, 3.5);
      // ramp mouth and the wall between ramp and bumpers
      seg(m(76), 306, m(82), 272); seg(m(82), 272, m(82), 240);
      seg(m(82), 240, m(114), 240);
      seg(m(121), 55, m(114), 240); seg(m(114), 240, m(114), 272); seg(m(114), 272, m(120), 306);
      post(m(76), 306, 3.5); post(m(120), 306, 3.5);
      // centre cup
      seg(m(160), 264, m(160), 228); seg(m(160), 228, 187, 214);
      post(m(160), 266, 4);
    });
    // top lane dividers
    [165, 209].forEach(function (x) { seg(x, 54, x, 90); post(x, 54, 3); post(x, 90, 3); });
    // pop bumpers
    BUMPERS.forEach(function (b, i) { post(b[0], b[1], BUMP_R, { bumper: i, e: 0.6 }); });
    // drop targets across the cup
    var drops = [];
    [[162.5, 178.5], [179.5, 194.5], [195.5, 211.5]].forEach(function (d, i) {
      drops.push(seg(d[0], 264, d[1], 264, { drop: i, e: 0.45, off: false }));
    });
    return { walls: walls, drops: drops, plunger: plunger };
  }

  // A ramp climbs its mouth, turns outward, rides a wire out past the cabinet and drops home to its
  // own inlane. The left wire is a helix, one and three-quarter turns, opening as it goes. The right
  // is a figure-eight: two rings with the wire crossing itself between them. r sets the size: the page
  // gives it more when there is room beside the table.
  function rampPath(side, r) {
    var m = side ? function (x) { return 374 - x; } : function (x) { return x; };
    var p = [[m(98), 262], [m(98), 258]], i, a;
    function sweep(cx, cy, rad, a0, a1, grow) {
      var n = Math.max(4, Math.ceil(Math.abs(a1 - a0) / 0.09));
      for (var q = 0; q <= n; q++) { var t = a0 + (a1 - a0) * q / n, rr = rad + (grow || 0) * q / n; p.push([m(cx + rr * Math.cos(t)), cy + rr * Math.sin(t)]); }
    }
    for (i = 1; i <= 8; i++) { a = -Math.PI / 2 * i / 8; p.push([m(80 + 18 * Math.cos(a)), 258 + 18 * Math.sin(a)]); }
    var plastic = p.length - 1, cy = 240 - r, PI = Math.PI;
    if (!side) sweep(54 - r - 24.5, cy, r, PI / 2, 4 * PI, 24.5);
    else {
      var d = 2.6 * r, ax = 54 - r, bx = ax - d, beta = Math.asin(2 * r / d);
      sweep(ax, cy, r, PI / 2, PI / 2 + beta);                    // near ring, as far as the crossing
      sweep(bx, cy, r, beta - PI / 2, -1.5 * PI - beta);          // over the cross, round the far ring the other way
      sweep(ax, cy, r, 1.5 * PI - beta, 2 * PI);                  // back over the cross and round to the drop
    }
    p.push([m(54), 505]);
    var len = [0];
    for (i = 1; i < p.length; i++) len.push(len[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    var total = len[len.length - 1];
    return { p: p, len: len, total: total, plastic: plastic, speed: clamp(total / 1.55, 430, 780) };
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
    this.walls = t.walls; this.drops = t.drops; this.plunger = t.plunger;
    this.ramps = [rampPath(0, 12), rampPath(1, 20)];
    this.flippers = [
      { px: 123, py: 642, len: 52, rest: 0.52, up: -0.5, a: 0.52, w: 0, sign: -1, on: false },
      { px: 251, py: 642, len: 52, rest: Math.PI - 0.52, up: Math.PI + 0.5, a: Math.PI - 0.52, w: 0, sign: 1, on: false }
    ];
    this.balls = [];
    this.events = [];
    this.time = 0; this.acc = 0;
    this.phase = "attract";          // attract | play | bonus | over
    this.score = 0; this.ball = 0;
    this.reset();
  }

  Sim.prototype.reset = function () {
    this.score = 0; this.ball = 0;
    this.got = [false, false, false, false, false];
    this.mode = "normal";             // normal | ready | multi
    this.jackpot = 20000;
    this.lanes = [false, false, false];
    this.bonusX = 1;
    this.pins = 0;
    this.madeBall = 0; this.popsBall = 0;
    this.combo = 0; this.lastShot = -1; this.lastShotAt = -99;
    this.boost = [-99, -99];          // ramp boost lit until, by ramp side
    this.skill = -1;
    this.charge = 0; this.charging = false;
    this.scoop = null; this.queue = 0; this.queueAt = 0; this.saveUntil = 0;
    this.bonusAt = 0;
    this.flash = { bump: [0, 0, 0], sling: [0, 0], shot: [0, 0, 0, 0, 0], lane: [0, 0, 0] };
    this.balls.length = 0;
    for (var i = 0; i < 3; i++) this.drops[i].off = false;
  };

  Sim.prototype.setRamps = function (left, right) {
    var next = [rampPath(0, left), rampPath(1, right)], i, b;
    for (i = 0; i < this.balls.length; i++) { b = this.balls[i]; if (b.st === 1) b.d *= next[b.side].total / this.ramps[b.side].total; }
    this.ramps = next;
  };

  Sim.prototype.emit = function (type, o) { o = o || {}; o.type = type; this.events.push(o); };
  Sim.prototype.add = function (pts, x, y) { this.score += pts; if (x != null) this.emit("points", { pts: pts, x: x, y: y }); };

  Sim.prototype.start = function () {
    this.reset(); this.phase = "play"; this.ball = 1;
    this.emit("start"); this.serve(false);
  };

  Sim.prototype.serve = function (auto) {
    this.balls.push({ x: 373, y: 691, vx: 0, vy: 0, lane: true, st: 0, d: 0, still: 0, auto: auto ? 0.5 : 0, age: 0 });
    if (!auto) { this.skill = Math.floor(this.rnd() * 3); this.switches = 0; this.emit("serve", { ball: this.ball }); }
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
      // the plunger springs back: nothing in the lane is left underneath it
      for (var i = 0; i < this.balls.length; i++) { var q = this.balls[i]; if (q.lane && q.y > 691) { q.y = 691; if (q !== b && q.vy > 0) q.vy = 0; } }
    }
  };

  Sim.prototype.flip = function (side, on) {
    var f = this.flippers[side];
    if (f.on === on) return;
    f.on = on;
    if (this.phase !== "play") return;
    if (on) {
      this.emit("flip", { side: side });
      // lane change: the lit top lanes move with the flippers
      var l = this.lanes;
      if (side === 0) l.push(l.shift()); else l.unshift(l.pop());
    }
  };

  Sim.prototype.update = function (dt) {
    this.acc += Math.min(dt, 0.05);
    while (this.acc >= STEP) { this.acc -= STEP; this.tick(STEP); }
  };

  Sim.prototype.tick = function (h) {
    var i, j, b, f;
    this.time += h;
    // flippers accelerate into the stroke: the ball is carried, not batted
    for (i = 0; i < 2; i++) {
      f = this.flippers[i];
      var live = f.on && this.phase === "play";
      var target = live ? f.up : f.rest, dir = live ? f.sign : -f.sign;
      if ((target - f.a) * dir > 1e-4) {
        var top = live ? 28 : 15;
        f.w += dir * (live ? 2600 : 900) * h;
        if (f.w * dir > top) f.w = dir * top;
        f.a += f.w * h;
        if ((target - f.a) * dir <= 0) { f.a = target; f.w = 0; }
      } else { f.a = target; f.w = 0; }
    }
    if (this.charging) this.charge = Math.min(1, this.charge + h / 0.85);
    this.plunger.y1 = this.plunger.y2 = 700 + this.charge * 16;
    var fl = this.flash;
    for (i = 0; i < 3; i++) { fl.bump[i] -= h; fl.lane[i] -= h; }
    for (i = 0; i < 2; i++) fl.sling[i] -= h;
    for (i = 0; i < 5; i++) fl.shot[i] -= h;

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
      // a ball that has stopped somewhere it should not gets a nudge
      if (sp < 6 && !b.lane && !(this.flippers[0].on || this.flippers[1].on)) {
        b.still += h;
        if (b.still > 2.5) {
          if (b.y > 600) { b.vx = b.x < CX ? 70 : -70; b.vy = -40; } else { b.vx = (this.rnd() - 0.5) * 240; b.vy = -260; }
          b.still = 0; this.emit("nudge");
        }
      } else b.still = 0;
    }
    // ball against ball
    for (i = 0; i < this.balls.length; i++) for (j = i + 1; j < this.balls.length; j++) {
      var p = this.balls[i], q = this.balls[j];
      if (p.st || q.st) continue;
      var dx = q.x - p.x, dy = q.y - p.y, d2 = dx * dx + dy * dy;
      if (d2 < 4 * BR * BR && d2 > 0) {
        var d = Math.sqrt(d2), nx = dx / d, ny = dy / d, o = (2 * BR - d) / 2;
        p.x -= nx * o; p.y -= ny * o; q.x += nx * o; q.y += ny * o;
        var rv = (q.vx - p.vx) * nx + (q.vy - p.vy) * ny;
        if (rv < 0) { var k = -0.95 * rv; p.vx -= k * nx; p.vy -= k * ny; q.vx += k * nx; q.vy += k * ny; }
      }
    }
    this.timers();
  };

  Sim.prototype.collide = function (b) {
    var walls = this.walls, i, w, cx, cy, n = walls.length;
    for (i = 0; i < n; i++) {
      w = walls[i];
      if (w.off) continue;
      if (w.gate && b.lane) continue;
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
      if (vn >= 0) continue;
      var e = vn > -75 ? 0 : w.e, jn = -(1 + e) * vn;
      b.vx += jn * nx; b.vy += jn * ny;
      var tx = -ny, ty = nx, vt = b.vx * tx + b.vy * ty, fr = Math.min(Math.abs(vt), 0.02 * jn);
      if (vt > 0) fr = -fr;
      b.vx += fr * tx; b.vy += fr * ty;
      if (w.bumper != null && vn < -40) {
        b.vx += nx * 400; b.vy += ny * 400;
        this.flash.bump[w.bumper] = 0.16; this.popsBall++; this.hit();
        this.add(500); this.emit("bumper", { i: w.bumper });
      } else if (w.sling != null && vn < -110) {
        var along = ((cx - w.x1) * (w.x2 - w.x1) + (cy - w.y1) * (w.y2 - w.y1)) / ((w.x2 - w.x1) * (w.x2 - w.x1) + (w.y2 - w.y1) * (w.y2 - w.y1));
        if (along > 0.12 && along < 0.9) {
          b.vx += nx * 430; b.vy += ny * 430 - 90;
          this.flash.sling[w.sling] = 0.14; this.hit();
          this.add(110); this.emit("sling", { i: w.sling });
        }
      } else if (w.drop != null && vn < -60) this.dropHit(w);
      else if (vn < -260) this.emit("knock", { v: -vn });
    }
    for (i = 0; i < 2; i++) this.hitFlipper(b, this.flippers[i]);
  };

  Sim.prototype.hitFlipper = function (b, f) {
    var c = Math.cos(f.a), s = Math.sin(f.a);
    var t = ((b.x - f.px) * c + (b.y - f.py) * s) / f.len;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    var qx = f.px + c * f.len * t, qy = f.py + s * f.len * t, rad = 8.5 - 4 * t;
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
    // orbits score on the way up
    if (oy > 262 && y <= 262 && b.vy < -260) {
      if (x < 40) this.shot(0, b); else if (x > 334 && x < 360) this.shot(4, b);
    }
    // ramps: a ball that climbs the mouth is carried round and dropped at its own inlane
    if (y < 262 && y > 236) {
      if (x > 82 && x < 114) this.enterRamp(b, 0); else if (x > 260 && x < 292) this.enterRamp(b, 1);
    }
    // the cup
    if (y < 256 && y > 218 && x > 163 && x < 211 && !this.scoop) this.enterScoop(b);
    // top lanes
    if ((oy - LANE_Y) * (y - LANE_Y) <= 0 && oy !== y && y < 100) {
      for (i = 0; i < 3; i++) if (Math.abs(x - LANES[i]) < 20) this.lane(i, b);
    }
    // inlanes and outlanes
    if (oy < 590 && y >= 590) {
      if (x > 40 && x < 75) this.inlane(0, b); else if (x > 299 && x < 334) this.inlane(1, b);
      else if (x < 40) this.outlane(0, b); else if (x > 334 && x < 360) this.outlane(1, b);
    }
  };

  Sim.prototype.hit = function () { this.switches = (this.switches || 0) + 1; };

  Sim.prototype.lane = function (i, b) {
    var first = !this.switches; this.hit();
    this.flash.lane[i] = 0.3;
    if (first && this.skill === i) { this.add(15000, LANES[i], 110); this.emit("skill"); this.skill = -1; }
    this.skill = -1;
    if (this.lanes[i]) { this.add(500); this.emit("lane", { i: i, done: false }); return; }
    this.lanes[i] = true; this.add(1500);
    if (this.lanes[0] && this.lanes[1] && this.lanes[2]) {
      this.lanes = [false, false, false];
      if (this.bonusX < 6) this.bonusX++;
      this.add(5000, 187, 110); this.emit("lanes", { x: this.bonusX });
    } else this.emit("lane", { i: i, done: true });
  };

  Sim.prototype.inlane = function (side, b) {
    this.hit(); this.add(1000);
    this.boost[1 - side] = this.time + 5;      // the left inlane feeds the left flipper, which shoots the right ramp
    this.emit("inlane", { side: side });
  };
  Sim.prototype.outlane = function (side, b) { this.hit(); this.add(3000, side ? 347 : 27, 600); this.emit("outlane", { side: side }); };

  Sim.prototype.dropHit = function (w) {
    w.off = true; this.hit(); this.add(1500); this.emit("drop", { i: w.drop });
    if (this.drops[0].off && this.drops[1].off && this.drops[2].off) { this.add(4000, 187, 300); this.emit("bank"); }
  };

  Sim.prototype.enterRamp = function (b, side) {
    b.st = 1; b.side = side; b.d = 0; b.sp = clamp(Math.hypot(b.vx, b.vy) * 0.7, 300, 700);
    this.shot(side ? 3 : 1, b);
  };
  Sim.prototype.onRamp = function (b, h) {
    var path = this.ramps[b.side];
    b.sp += (path.speed - b.sp) * 2.6 * h;
    b.d += b.sp * h;
    var p = along(path, b.d);
    b.x = p[0]; b.y = p[1];
    if (b.d >= path.total) { b.st = 0; b.vx = 0; b.vy = 230; b.still = 0; this.emit("rampout", { side: b.side }); }
  };

  Sim.prototype.enterScoop = function (b) {
    b.st = 2; b.x = 187; b.y = 240; b.vx = b.vy = 0;
    this.hit();
    var hold = 1.0;
    if (this.mode === "ready") {
      this.mode = "multi"; this.jackpot = 20000; hold = 1.9; this.saveUntil = this.time + 15;
      this.add(25000, 187, 300); this.queue = 1; this.queueAt = this.time + 0.3;
      this.emit("multiball");
    } else this.shot(2, b);
    this.scoop = { b: b, at: this.time + hold };
  };

  Sim.prototype.shot = function (i, b) {
    var s = SHOTS[i], pts, x = s.ax, y = s.ay - 26;
    this.hit(); this.flash.shot[i] = 0.5; this.madeBall++;
    if (this.mode === "multi") {
      pts = this.jackpot; this.jackpot = Math.min(60000, this.jackpot + 5000);
      this.add(pts, x, y); this.emit("jackpot", { i: i, pts: pts });
    } else {
      this.combo = (this.time - this.lastShotAt < 5 && this.lastShot !== i) ? Math.min(5, this.combo + 1) : 1;
      pts = s.base * this.combo;
      var boosted = (i === 1 || i === 3) && this.time < this.boost[i === 1 ? 0 : 1];
      if (boosted) pts *= 2;
      var fresh = !this.got[i];
      if (fresh) { this.got[i] = true; pts += 5000; }
      this.add(pts, x, y);
      this.emit("shot", { i: i, name: s.name, fresh: fresh, combo: this.combo, boosted: boosted });
      if (fresh && this.got.every(Boolean)) {
        this.mode = "ready"; this.emit("ready");
        for (var d = 0; d < 3; d++) this.drops[d].off = true;
      }
    }
    this.lastShot = i; this.lastShotAt = this.time;
    this.pins++;
    if (this.pins >= 8) { this.pins = 0; this.add(40000, 187, 420); this.emit("tour"); }
    else this.emit("pin", { n: this.pins });
  };

  Sim.prototype.timers = function () {
    var i, sc = this.scoop;
    if (sc && this.time >= sc.at) {
      var b = sc.b; b.st = 0; b.x = 187; b.y = 274; b.vx = -60 - this.rnd() * 6; b.vy = 262; b.still = 0;
      this.scoop = null; this.emit("eject");
    }
    if (this.queue && this.time >= this.queueAt && !this.waiting()) { this.queue--; this.serve(true); this.queueAt = this.time + 1.5; }
  };
  // stand the drop targets back up, once nothing is in the way
  Sim.prototype.raise = function () {
    for (var i = 0; i < this.balls.length; i++) { var b = this.balls[i]; if (!b.st && b.y > 226 && b.y < 290 && b.x > 148 && b.x < 226) return false; }
    var any = false;
    for (i = 0; i < 3; i++) { if (this.drops[i].off) any = true; this.drops[i].off = false; }
    if (any) this.emit("raise");
    return true;
  };

  Sim.prototype.inPlay = function () { return this.balls.length + this.queue; };

  Sim.prototype.lost = function (b) {
    if (this.mode === "multi" && this.time < this.saveUntil) {
      this.queue++; this.queueAt = Math.max(this.queueAt, this.time + 0.5); this.emit("saved");
      return;
    }
    this.emit("drain", { x: b.x });
    var left = this.inPlay();
    if (this.mode === "multi" && left <= 1) {
      this.mode = "normal"; this.got = [false, false, false, false, false];
      this.emit("multiend");
    }
    if (left > 0) return;
    // end of ball
    var base = this.madeBall * 2000 + this.popsBall * 150 + this.pins * 1000;
    var bonus = base * this.bonusX;
    this.emit("bonus", { base: base, x: this.bonusX, total: bonus });
    this.score += bonus;
    this.phase = "bonus"; this.bonusAt = this.time + 2.4;
    this.charging = false; this.charge = 0;
  };

  Sim.prototype.afterBonus = function () {
    this.madeBall = 0; this.popsBall = 0; this.bonusX = 1; this.lanes = [false, false, false];
    this.combo = 0; this.raise();
    if (this.ball >= 3) { this.phase = "over"; this.overAt = this.time; this.emit("over", { score: this.score }); return; }
    this.ball++; this.phase = "play"; this.serve(false);
  };

  var api = { Sim: Sim, SHOTS: SHOTS, LANES: LANES, LANE_Y: LANE_Y, BUMPERS: BUMPERS, BUMP_R: BUMP_R, SL: SL, BR: BR, W: W, H: H, CX: CX, CY: CY, RO: RO, RI: RI, along: along };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.PTWTable = api;
})(typeof window !== "undefined" ? window : globalThis);
