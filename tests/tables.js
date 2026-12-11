// Checks on the pinball tables' own engines, run with node (tests/test_tables.py calls this).
// They play the tables headless: every shot must stay makeable, the rules must flow, and a
// robot must be able to play whole games without a ball escaping the table or coming to rest.
"use strict";
const path = require("path");
const assert = require("assert");
const L = require(path.join(__dirname, "..", "static", "lap.js"));
const ball = (x, y, vx, vy) => ({ x, y, vx, vy, lane: false, st: 0, d: 0, still: 0, auto: 0, age: 0, deck: false });
const fresh = seed => { const s = new L.Sim({ seed: seed || 5 }); s.start(); s.balls.length = 0; s.events.length = 0; s.saveArmed = false; s.skill = false; return s; };
const run = (s, secs, each) => { const dt = 1 / 240; let t = 0; while (t < secs) { t += dt; if (each && each(t) === false) break; s.update(dt); } };
const names = s => s.events.map(e => e.type === "shot" ? "shot:" + L.SHOTS[e.i].key : e.type);

// 1. From a ball rolling out of an inlane, some flip timing makes each shot that flipper is meant to make.
function sweep(side) {
  const made = new Set();
  for (let d = 0.8; d <= 1.08; d += 0.005) {
    const s = fresh(); s.balls.push(ball(side ? 318 : 56, 560, 0, 150));
    let fl = 0;
    run(s, 3.2, t => { if (!fl && t >= d) { s.flip(side, true); fl = 1; } else if (fl === 1 && t >= d + 0.2) { s.flip(side, false); fl = 2; } return s.balls.length > 0; });
    for (const e of s.events) { if (e.type === "shot") made.add(L.SHOTS[e.i].key); if (e.type === "door") made.add("crate"); if (e.type === "stop") made.add("scoop"); }
  }
  return made;
}
const fromLeft = sweep(0), fromRight = sweep(1);
for (const k of ["crate", "scoop", "rampR", "orbitR"]) assert(fromLeft.has(k), "left flipper cannot make " + k + " (made: " + [...fromLeft] + ")");
for (const k of ["crate", "spin", "rampL", "orbitL"]) assert(fromRight.has(k), "right flipper cannot make " + k + " (made: " + [...fromRight] + ")");

// 2. The plunge is turned back by the gate, staged above the upper flipper, and the overpass has a usable window.
{
  let hits = 0, tried = 0;
  for (let d = 0.06; d <= 0.24; d += 0.01) {
    const s = new L.Sim({ seed: 5 }); s.start(); s.charge = 0.7; s.charging = true; s.press(false);
    let rel = null, fl = 0, t = 0;
    while (t < 8 && s.balls.length) {
      t += 1 / 240;
      if (rel != null && !fl && t >= rel + d) { s.flip(0, true); fl = 1; } else if (fl === 1 && t >= rel + d + 0.25) { s.flip(0, false); fl = 2; }
      s.update(1 / 240);
      if (rel == null && s.events.some(e => e.type === "release")) rel = t;
      if (rel != null && t > rel + 2) break;
    }
    assert(rel != null, "a plunged ball never reached the upper flipper");
    tried++; if (s.events.some(e => e.type === "skill" && e.big)) hits++;
  }
  assert(hits >= 5, "the overpass window off the upper flipper is too small: " + hits + " of " + tried);
}

// 3. The crate: three hits open it, two balls lock, the third starts Unboxing Multiball with a ball saver.
{
  const s = fresh();
  for (let i = 0; i < 3; i++) s.sw("door", 0);
  assert(s.door.off, "three hits should open the crate");
  for (let n = 1; n <= 2; n++) {
    s.balls.push(ball(187, 250, 0, -100)); run(s, 0.2);
    assert.strictEqual(s.locks, n, "ball " + n + " should lock");
    assert(s.waiting(), "a locked ball should bring a new one to the plunger");
    s.balls.length = 0; s.sw("door", 0); s.sw("door", 0); assert(s.door.off, "two more hits reopen the crate");
  }
  s.balls.push(ball(187, 250, 0, -100)); run(s, 0.2);
  assert(s.mb.unbox, "the third ball should start Unboxing Multiball");
  run(s, 5);
  assert.strictEqual(s.locks, 0); assert(s.time < s.saveUntil, "multiball should start with a ball saver");
  assert(names(s).filter(n => n === "eject").length >= 3, "three balls should come out of the crate");
}

// 4. The roadhouse starts the first job, finishing it lights the map and sends you on to the next town.
{
  const s = fresh();
  assert(s.roadhouseLit(), "the roadhouse is open at the start");
  s.balls.push(ball(236, 240, 0, -50)); run(s, 0.3);
  assert(s.mode && s.mode.stop.key === "vic", "the roadhouse should start Melbourne's job");
  [0, 1, 5, 6].forEach(i => s.shot(i, null));
  assert(!s.mode && s.done[0] === 2, "four different shots finish Opening Night");
  assert.strictEqual(s.stop, 1); assert(!s.roadhouseLit(), "the next roadhouse has to be driven to");
  s.drive(L.LEG_KM + 1); assert(s.roadhouseLit(), "driving the leg lights the next roadhouse");
  // every job can be finished by the switches it asks for
  const feeds = { sa: s2 => [0, 1, 2].forEach(i => s2.sw("road", i)), wa: s2 => [0, 6, 0].forEach(i => s2.shot(i, null)), nt: s2 => { s2.shot(7, null); s2.shot(7, null); },
    qld: s2 => [1, 5, 1, 5].forEach(i => s2.shot(i, null)), nsw: s2 => { for (let n = 0; n < 3; n++) s2.shot(s2.mode.stop.lit(s2, s2.mode.m)[0], null); }, act: s2 => [5, 7].forEach(i => s2.shot(i, null)),
    tas: s2 => { s2.shot(0, null); s2.shot(6, null); s2.balls.push(ball(236, 240, 0, -50)); run(s2, 0.3); } };
  for (let i = 1; i < 8; i++) {
    const s2 = fresh(); s2.stop = i; s2.startMode();
    feeds[L.STOPS[i].key](s2);
    assert.strictEqual(s2.done[i], 2, L.STOPS[i].town + "'s job cannot be finished");
  }
  // all eight visited: the Big Lap is next, four balls
  const s3 = fresh(); s3.done = [2, 2, 2, 2, 2, 2, 2, 1]; s3.stop = 7; s3.startMode(); s3.endMode(false);
  assert(s3.lapDue, "after the eighth stop the Big Lap should be ready");
  s3.balls.push(ball(236, 240, 0, -50)); run(s3, 6);
  assert(s3.mb.lap, "the roadhouse should start the Big Lap"); assert(s3.inPlay() >= 3, "the Big Lap should put several balls in play");
}

// 5. A drain inside the ball saver gives the ball back; outside it, the ball ends and the bonus counts the kilometres.
{
  const s = fresh(); s.saveUntil = s.time + 5; s.balls.push(ball(187, 735, 0, 300)); run(s, 0.2);
  assert(names(s).includes("saved") && s.phase === "play", "a drain inside the ball saver should be saved");
  const s2 = fresh(); s2.km = 1000; s2.balls.push(ball(187, 735, 0, 300)); run(s2, 0.2);
  assert.strictEqual(s2.phase, "bonus"); const b = s2.events.find(e => e.type === "bonus"); assert(b && b.total === 25000, "bonus should be 25 points a kilometre");
}

// 6. Whole games by a robot: nothing escapes, nothing comes to rest, every game ends.
{
  const AIM = [[20.5, 28.5, 35.5, 47.5], [20.5, 28.5, 35.5, 47.5]];
  let totalStops = 0, totalShots = 0;
  for (let seed = 1; seed <= 3; seed++) {
    const s = new L.Sim({ seed }); let rnd = seed * 7919 + 13; const R = () => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd / 0x7fffffff; };
    s.press(true); s.press(false);
    let t = 0, hold = [0, 0], want = [null, null], pressed = false, chargeFor = 0, lastLaunch = -9, upAt = -1; const dt = 1 / 120;
    while (s.phase !== "over" && t < 1500) {
      t += dt;
      if (s.phase === "play") {
        if (s.waiting() && !pressed && t - lastLaunch > 0.6) { s.press(true); pressed = true; chargeFor = 0.3 + R() * 0.6; }
        else if (pressed) { chargeFor -= dt; if (chargeFor <= 0) { s.press(false); pressed = false; lastLaunch = t; } }
      }
      if (upAt > 0 && t >= upAt && hold[0] <= 0) { s.flip(0, true); hold[0] = 0.18; upAt = -1; }
      for (let k = 0; k < 2; k++) {
        const f = s.flippers[k];
        if (hold[k] > 0) { hold[k] -= dt; if (hold[k] <= 0) { s.flip(k, false); want[k] = null; } continue; }
        for (const b of s.balls) {
          if (b.st || b.lane) continue;
          const c = Math.cos(f.rest), sn = Math.sin(f.rest), r = (b.x - f.px) * c + (b.y - f.py) * sn, perp = (-(b.x - f.px) * sn + (b.y - f.py) * c) * (k ? -1 : 1);
          if (r < -6 || r > 56 || perp > 6 || perp < -60) continue;
          if (!want[k]) want[k] = AIM[k][Math.floor(R() * 4)] + (R() * 2 - 1) * 4;
          const vr = b.vx * c + b.vy * sn, close = (-b.vx * sn + b.vy * c) * (k ? -1 : 1);
          if ((-perp < 19.5 && r + vr * 0.012 >= want[k]) || (close > 200 && (-perp - 17) / close < 0.035)) { s.flip(k, true); hold[k] = 0.16; break; }
        }
      }
      s.update(dt);
      for (const b of s.balls) assert(b.st === 1 || (isFinite(b.x) && b.x > 4 && b.x < 396 && b.y > 2), "a ball left the table at " + b.x + "," + b.y + " (seed " + seed + ")");
      for (const e of s.events) { assert(e.type !== "nudge", "a ball came to rest at " + Math.round(e.x) + "," + Math.round(e.y) + " (seed " + seed + ")"); if (e.type === "stop") totalStops++; if (e.type === "shot") totalShots++; if (e.type === "release") upAt = t + 0.14; }
      s.events.length = 0;
    }
    assert.strictEqual(s.phase, "over", "a robot game did not finish (seed " + seed + ")");
  }
  assert(totalShots > 30 && totalStops >= 2, "the robot made too little happen: " + totalShots + " shots, " + totalStops + " stops");
}
console.log("tables ok");
