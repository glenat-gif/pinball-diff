/* The Big Lap: drawing, lights, sound and controls for the table in lap.js. */
(function () {
  "use strict";
  var T = window.PTWLap, host = document.getElementById("pin");
  if (!T || !host) return;
  var W = T.W, H = T.H, CX = T.CX, CY = T.CY, RO = T.RO, RI = T.RI, BR = T.BR, SHOTS = T.SHOTS, STOPS = T.STOPS, ROAD = T.ROAD, FUEL = T.FUEL, BUMPERS = T.BUMPERS, BUMP_R = T.BUMP_R, SL = T.SL;
  var PLASMA = "#ff7a1a", CREAM = "#f6efe2", GOLD = "#ffd35a", TAU = Math.PI * 2, PI = Math.PI;
  // what a lit arrow's colour means, the same everywhere on the table
  var MEAN = { jackpot: "#ff4d4d", lap: "#ffd35a", lock: "#58d68d", train: "#4cc3ff", mystery: "#c79bff", extra: "#ff7a1a", stop: "#ffffff" };

  host.innerHTML =
    '<div class="pin-box"><div class="pin-row"><span class="pin-ball"></span><b class="pin-score">0</b><span class="pin-best"></span></div>' +
    '<div class="pin-msg" aria-live="polite"></div>' +
    '<div class="lap-strip"><span class="lap-job"></span><span class="lap-odo"></span></div><div class="lap-bar"><i></i></div></div>' +
    '<div class="pin-zone"><div class="pin-back"></div><canvas class="pin-table" aria-label="A pinball table"></canvas></div>' +
    '<p class="pin-foot"><button type="button" class="pin-snd"></button></p>';
  var $ = function (c) { return host.querySelector(c); };
  var box = $(".pin-box"), elBall = $(".pin-ball"), elScore = $(".pin-score"), elBest = $(".pin-best"), elMsg = $(".pin-msg");
  var elJob = $(".lap-job"), elOdo = $(".lap-odo"), elBar = $(".lap-bar i");
  var zone = $(".pin-zone"), back = $(".pin-back"), cv = $(".pin-table"), sndBtn = $(".pin-snd"), ctx = cv.getContext("2d");
  var base = document.createElement("canvas"), top = document.createElement("canvas"), ballSprite = document.createElement("canvas");

  var sim = new T.Sim({ seed: (Date.now() & 0xffff) + 1 });
  var best = 0, muted = false, touch = false, pointer = false;
  try { best = +localStorage.getItem("ptw-lap-best") || 0; muted = localStorage.getItem("ptw-table-mute") === "1"; } catch (e) {}
  var wing = 20, k = 1, now = 0, popups = [], shown = -1, msg = { text: "", until: 0, prio: 0 };
  var show = { kind: "", at: 0, until: 0, hue: "#ffffff" }, gi = 1, outFlash = [0, 0], crateShake = 0, callout = null;
  var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function fmt(n) { return Math.round(n).toLocaleString("en-AU"); }
  function rgba(hex, a) { var n = parseInt(hex.slice(1), 16); return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")"; }
  function mir(x) { return 374 - x; }
  function id(x) { return x; }

  /* ---------- sound ---------- */
  var AC = null, master = null, noiseBuf = null, lastKnock = 0, lastSpin = 0;
  function audio() {
    if (muted) return null;
    if (!AC) {
      var A = window.AudioContext || window.webkitAudioContext; if (!A) return null;
      AC = new A(); master = AC.createGain(); master.gain.value = 0.42; master.connect(AC.destination);
      noiseBuf = AC.createBuffer(1, AC.sampleRate * 0.4, AC.sampleRate);
      var d = noiseBuf.getChannelData(0); for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (AC.state === "suspended") AC.resume();
    return AC;
  }
  function tone(type, f0, f1, dur, vol, delay) {
    var a = audio(); if (!a) return;
    var t = a.currentTime + (delay || 0), o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.03);
  }
  function hiss(dur, vol, freq, delay) {
    var a = audio(); if (!a) return;
    var t = a.currentTime + (delay || 0), s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = noiseBuf; f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 0.9;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.02);
  }
  function notes(type, list, gap, dur, vol) { list.forEach(function (f, i) { if (f) tone(type, f, 0, dur, vol, i * gap); }); }
  // a ball on a ramp wire: the same soft steel-on-steel roll as the table out the back
  var wire = null;
  function wireSound(on, speed) {
    if (!on && !wire) return;
    var a = on ? audio() : (muted ? null : AC);
    if (!a) { if (wire && AC) wire.out.gain.setTargetAtTime(0, AC.currentTime, 0.02); return; }
    if (!wire) {
      var buf = a.createBuffer(1, a.sampleRate * 2, a.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      var src = a.createBufferSource(); src.buffer = buf; src.loop = true;
      var out = a.createGain(); out.gain.value = 0;
      var am = a.createGain(); am.gain.value = 0.8;
      var lfo = a.createOscillator(), depth = a.createGain(); lfo.type = "sine"; lfo.frequency.value = 40; depth.gain.value = 0.17;
      lfo.connect(depth); depth.connect(am.gain);
      var bands = [[3300, 9, 0.5], [4900, 11, 0.7], [7200, 9, 0.5]].map(function (f) {
        var bp = a.createBiquadFilter(), g = a.createGain(); bp.type = "bandpass"; bp.frequency.value = f[0]; bp.Q.value = f[1]; g.gain.value = f[2];
        src.connect(bp); bp.connect(g); g.connect(am); return { bp: bp, f: f[0] };
      });
      am.connect(out); out.connect(master); src.start(); lfo.start();
      wire = { out: out, bands: bands, lfo: lfo };
    }
    var t = a.currentTime, pitch = 0.78 + 0.4 * Math.min(1, speed / 800);
    wire.out.gain.setTargetAtTime(on ? 0.2 : 0, t, on ? 0.25 : 0.35);
    if (on) { wire.bands.forEach(function (b) { b.bp.frequency.setTargetAtTime(b.f * pitch, t, 0.05); }); wire.lfo.frequency.setTargetAtTime(30 + 40 * Math.min(1, speed / 800), t, 0.05); }
  }
  var SND = {
    flip: function () { hiss(0.035, 0.3, 1500); tone("square", 130, 55, 0.05, 0.1); },
    launch: function () { tone("sawtooth", 80, 300, 0.2, 0.16); hiss(0.12, 0.2, 700); },
    bumper: function () { tone("triangle", 560, 170, 0.1, 0.3); hiss(0.04, 0.2, 2600); },
    sling: function () { tone("square", 340, 150, 0.07, 0.13); hiss(0.03, 0.18, 2000); },
    knock: function (e) { if (now - lastKnock < 0.07) return; lastKnock = now; hiss(0.025, Math.min(0.14, e.v / 7000), 800); },
    spin: function (e) { if (now - lastSpin < 0.05) return; lastSpin = now; for (var i = 0; i < Math.min(8, e.n); i++) { tone("square", 1500 - i * 60, 0, 0.018, 0.07, i * 0.045 * (1 + i * 0.12)); } },
    gate: function () { tone("square", 240, 120, 0.05, 0.12); hiss(0.03, 0.16, 1800); },
    staged: function () { tone("sine", 1568, 0, 0.12, 0.16); },
    release: function () { tone("square", 880, 0, 0.03, 0.1); tone("square", 880, 0, 0.03, 0.1, 0.07); },      // two ticks: the flip is about now
    road: function (e) { tone("triangle", e.fresh ? 880 : 660, 0, 0.09, 0.18); hiss(0.03, 0.14, 1400); },
    roaddone: function () { notes("triangle", [660, 880, 1108, 1320, 1760], 0.07, 0.16, 0.2); },
    door: function () { tone("square", 150, 70, 0.1, 0.3); hiss(0.07, 0.3, 500); },
    open: function () { tone("sawtooth", 110, 240, 0.35, 0.14); notes("triangle", [523, 784], 0.12, 0.2, 0.18); },
    lock: function () { notes("triangle", [392, 523, 659, 784], 0.09, 0.2, 0.2); tone("square", 90, 45, 0.2, 0.22); },
    unboxing: function () { notes("square", [392, 523, 659, 784, 1047, 784, 1047, 1319, 1568], 0.1, 0.2, 0.15); },
    roadtrain: function () { tone("sawtooth", 139, 0, 0.7, 0.12); tone("sawtooth", 165, 0, 0.7, 0.12); tone("sawtooth", 139, 0, 0.4, 0.12, 0.85); tone("sawtooth", 165, 0, 0.4, 0.12, 0.85); },
    trainlit: function () { notes("triangle", [660, 990, 1320], 0.08, 0.16, 0.18); },
    jackpot: function () { notes("square", [784, 988, 1175, 1568, 1976], 0.06, 0.14, 0.16); },
    super: function () { notes("square", [523, 659, 784, 1047, 1319, 1568, 2093, 2637], 0.07, 0.2, 0.16); },
    shot: function (e) { notes("triangle", e.job ? [660, 880, 1320] : [660, 990], 0.08, 0.16, 0.22); },
    stop: function () { tone("sawtooth", 147, 0, 0.5, 0.13); tone("sawtooth", 185, 0, 0.5, 0.13); notes("triangle", [587, 740, 880, 1175], 0.11, 0.22, 0.18); },
    job: function () { tone("triangle", 1175, 0, 0.1, 0.16); },
    jobdone: function () { notes("triangle", [587, 740, 880, 1175, 1480, 1760], 0.09, 0.22, 0.2); },
    jobover: function () { tone("sine", 500, 240, 0.45, 0.16); },
    roadhouse: function () { notes("sine", [880, 1175, 1480], 0.1, 0.18, 0.18); },
    lapready: function () { notes("square", [523, 659, 784, 1047, 1319], 0.09, 0.16, 0.14); },
    biglap: function () { notes("square", [262, 330, 392, 523, 659, 784, 1047, 1319, 1568, 2093], 0.09, 0.24, 0.15); },
    lapshot: function () { notes("triangle", [880, 1320, 1760], 0.06, 0.14, 0.2); },
    lapdone: function () { notes("square", [523, 784, 1047, 1568, 2093, 1568, 2093, 3136], 0.08, 0.22, 0.16); },
    skill: function () { notes("triangle", [1047, 1319, 1568, 2093], 0.07, 0.14, 0.2); },
    extralit: function () { notes("sine", [784, 1047], 0.1, 0.18, 0.16); },
    extra: function () { notes("square", [523, 659, 784, 1047, 1568], 0.1, 0.22, 0.16); },
    mysterylit: function () { tone("sine", 1320, 1760, 0.2, 0.12); },
    mystery: function () { notes("triangle", [988, 784, 988, 1175, 1568], 0.07, 0.14, 0.18); },
    inlane: function () { tone("sine", 990, 0, 0.07, 0.14); },
    outlane: function () { tone("sawtooth", 320, 80, 0.4, 0.16); },
    fueldone: function () { notes("triangle", [880, 1108, 1320, 1760], 0.07, 0.14, 0.2); },
    saved: function () { notes("triangle", [784, 1047, 1319], 0.07, 0.14, 0.2); },
    eject: function () { tone("square", 110, 50, 0.09, 0.26); hiss(0.05, 0.2, 500); },
    rampout: function () { tone("triangle", 2100, 900, 0.07, 0.16); hiss(0.05, 0.22, 3200); },
    drain: function () { tone("sine", 420, 60, 0.8, 0.28); },
    multiend: function () { tone("sine", 600, 200, 0.4, 0.14); },
    bonus: function () { notes("square", [660, 660, 660, 880], 0.14, 0.1, 0.1); },
    shootagain: function () { notes("triangle", [784, 988, 1175], 0.09, 0.16, 0.2); },
    over: function () { notes("triangle", [392, 330, 262, 196], 0.26, 0.4, 0.22); },
    start: function () { tone("sawtooth", 98, 196, 0.5, 0.12); notes("triangle", [523, 784, 1047], 0.09, 0.16, 0.2, 0.2); }
  };

  /* ---------- the display ---------- */
  function say(text, secs, prio) {
    prio = prio || 1;
    if (now < msg.until && prio < msg.prio) return;
    msg = { text: text, until: now + (secs || 2.2), prio: prio };
  }
  function big(text, sub, hue, secs) { callout = { text: text, sub: sub || "", hue: hue || PLASMA, at: now, until: now + (secs || 2.2) }; }
  function lights(kind, secs, hue) { show = { kind: kind, at: now, until: now + secs, hue: hue || "#ffffff" }; }
  function nextTown() { return STOPS[sim.stop].town; }
  function status() {
    if (sim.phase === "attract") return touch ? "TAP THE TABLE TO START" : "PRESS SPACE OR TAP TO START";
    if (sim.phase === "over") return "GAME OVER · " + (touch ? "TAP TO PLAY AGAIN" : "SPACE TO PLAY AGAIN");
    if (sim.waiting()) return pointer ? "HOLD TO PULL BACK · LET GO TO LAUNCH" : "HOLD SPACE · LET GO TO LAUNCH";
    if (sim.mb.lap) return "THE BIG LAP · FOLLOW THE GOLD ARROW";
    if (sim.mb.unbox || sim.mb.train) return "MULTIBALL · RED ARROWS ARE JACKPOTS";
    if (sim.mode) return sim.mode.stop.tip;
    if (sim.lapDue) return "THE BIG LAP IS READY · ROADHOUSE";
    if (sim.roadhouseLit()) return "ROADHOUSE OPEN · NEXT STOP " + nextTown();
    return "DRIVE " + fmt(Math.max(0, sim.kmNext - sim.km)) + " KM TO " + nextTown();
  }
  function paintDisplay() {
    if (sim.score !== shown) { shown = sim.score; elScore.textContent = fmt(shown); }
    var b = sim.phase === "attract" ? "3 BALLS" : sim.phase === "over" ? "GAME OVER" : "BALL " + sim.ball + " OF 3";
    if (elBall.textContent !== b) elBall.textContent = b;
    var bs = "BEST " + fmt(Math.max(best, 0));
    if (elBest.textContent !== bs) elBest.textContent = bs;
    var m = now < msg.until ? msg.text : status();
    if (elMsg.textContent !== m) elMsg.textContent = m;
    var md = sim.mode, job, frac = 0, visited = sim.done.filter(Boolean).length;
    if (sim.phase !== "play" && sim.phase !== "bonus") job = "A LAP OF AUSTRALIA";
    else if (md) { job = md.stop.town + " · " + md.stop.job + " " + md.p + "/" + md.stop.need; frac = Math.max(0, (md.until - sim.time) / 50); }
    else if (sim.mb.lap) { job = "THE BIG LAP · LAP " + (sim.lapLaps + 1); frac = sim.lapN / 8; }
    else { job = "STOP " + Math.min(8, visited + 1) + " OF 8 · " + nextTown(); frac = sim.kmNext > 0 ? 1 - Math.max(0, sim.kmNext - sim.km) / T.LEG_KM : 1; }
    if (elJob.textContent !== job) elJob.textContent = job;
    var odo = fmt(sim.km) + " KM" + (sim.bonusX > 1 ? " · X" + sim.bonusX : "") + (sim.time < sim.x2Until ? " · 2X" : "");
    if (elOdo.textContent !== odo) elOdo.textContent = odo;
    elBar.style.width = (Math.max(0, Math.min(1, frac)) * 100).toFixed(1) + "%";
  }

  function onEvent(e) {
    var s = SND[e.type]; if (s) s(e);
    switch (e.type) {
      case "start": lights("sweep", 1.2); break;
      case "serve": if (e.ball > 1) say("BALL " + e.ball, 1.6, 1); break;
      case "staged": say("UPPER FLIPPER · SHOOT THE OVERPASS", 1.8, 1); break;
      case "shot": say(e.name + (e.run ? " · RUN-UP X2" : "") + (e.loops > 1 ? " X" + e.loops : "") + (e.combo > 1 ? " · COMBO X" + e.combo : ""), 1.8, 2); break;
      case "skill": say(e.big ? "SUPER SKILL SHOT 150,000" : "SKILL SHOT 60,000", 2.4, 4); lights("sparkle", 1.2, GOLD); break;
      case "road": if (e.fresh) say("R-O-A-D · " + sim.road.filter(Boolean).length + " OF 4", 1.6, 1); break;
      case "roaddone": say("DOUBLE SCORING · SPARE TYRE ON", 3, 4); big("2X", "EVERYTHING DOUBLE FOR 25 SECONDS", GOLD); lights("sparkle", 1.5, GOLD); break;
      case "door": if (!e.mb) { say("THE CRATE · " + e.left + " TO OPEN", 1.6, 2); } crateShake = 0.3; break;
      case "open": say("THE CRATE IS OPEN · LOCK A BALL", 2.6, 3); crateShake = 0.4; lights("sweep", 0.9, MEAN.lock); break;
      case "lock": say("BALL " + e.n + " LOCKED", 2.4, 4); big("LOCKED", e.n === 2 ? "ONE MORE FOR UNBOXING" : "BALL " + e.n + " IN THE CRATE", MEAN.lock); break;
      case "unboxing": say("UNBOXING MULTIBALL", 4, 6); big("UNBOXING", "MULTIBALL", MEAN.jackpot, 3); lights("strobe", 2.4, MEAN.jackpot); crateShake = 1.6; break;
      case "trainlit": say("ROAD TRAIN IS READY · LEFT RAMP", 2.6, 3); break;
      case "roadtrain": say("ROAD TRAIN MULTIBALL", 3.5, 6); big("ROAD TRAIN", "MULTIBALL", MEAN.train, 2.6); lights("strobe", 1.8, MEAN.train); break;
      case "jackpot": say("JACKPOT " + fmt(e.pts), 2.2, 4); lights("sparkle", 0.8, MEAN.jackpot); break;
      case "super": say("SUPER JACKPOT", 3, 5); big("SUPER", "JACKPOT", GOLD); lights("strobe", 1.6, GOLD); break;
      case "roadhouse": say("ROADHOUSE OPEN · " + e.town, 2.6, 2); lights("sweep", 0.8); break;
      case "stop": say(e.town + " · " + e.job, 3.2, 5); big(e.town, e.job, STOPS[e.i].hue, 2.6); lights("sweep", 1.4, STOPS[e.i].hue); break;
      case "jobdone": say(e.job + " · DONE", 3, 5); big("JOB DONE", e.town, GOLD); lights("sparkle", 1.6, GOLD); break;
      case "jobover": say(e.town + " · OUT OF TIME", 2.4, 3); break;
      case "lapready": say("THE BIG LAP IS READY", 4, 5); lights("sweep", 1.6, GOLD); break;
      case "biglap": say("THE BIG LAP", 4, 7); big("THE BIG LAP", "FOUR BALLS · FOLLOW THE GOLD ARROW", GOLD, 3.2); lights("strobe", 2.6, GOLD); break;
      case "lapshot": say("LAP SHOT " + fmt(e.pts), 1.6, 3); break;
      case "lapdone": say("LAP " + e.n + " COMPLETE · 1,000,000", 3, 6); big("LAP " + e.n, "ONE MILLION", GOLD); lights("strobe", 1.6, GOLD); break;
      case "extralit": say("EXTRA BALL AT THE ROADHOUSE", 3, 4); break;
      case "extra": say("EXTRA BALL", 3, 6); big("EXTRA BALL", "", PLASMA); lights("sparkle", 1.4, PLASMA); break;
      case "mysterylit": say("MYSTERY AT THE ROADHOUSE", 2, 1); break;
      case "mystery": say("MYSTERY · " + e.what, 2.6, 4); break;
      case "fueldone": say("F-U-E-L · BONUS X" + e.x, 2.2, 2); break;
      case "saved": say(e.spare ? "SPARE TYRE · BALL SAVED" : "BALL SAVED", 2, 5); break;
      case "outlane": if (!e.spare) say(e.side ? "OUT OF FUEL" : "FLAT TYRE", 1.6, 2); outFlash[e.side] = 0.9; break;
      case "drain": gi = 0.35; break;
      case "multiend": say(e.was === "lap" ? "LAP OVER · BACK TO MELBOURNE" : "MULTIBALL OVER", 2.6, 4); break;
      case "bonus": say(fmt(e.km) + " KM" + (e.x > 1 ? " X" + e.x : "") + " · BONUS " + fmt(e.total), 2.6, 8); break;
      case "shootagain": say("SHOOT AGAIN", 2.4, 6); break;
      case "points": popups.push({ x: e.x, y: e.y, text: fmt(e.pts), at: now }); break;
      case "over":
        if (e.score > best) { best = e.score; try { localStorage.setItem("ptw-lap-best", best); } catch (x) {} say("NEW BEST " + fmt(best), 5, 9); }
        host.classList.remove("live");
        break;
    }
  }

  /* ---------- static art ---------- */
  var AUS = [[142.5, -10.7], [143.5, -14], [145.3, -15], [146, -18.5], [148.5, -20.3], [150.8, -23], [153, -25.5], [153.6, -28.5], [152.5, -32.5], [151.2, -34], [150, -37.2], [148, -37.9], [146.3, -39], [144.7, -38.3], [143.5, -38.8], [140.5, -38], [139.5, -35.8], [138, -35.6], [138.2, -33], [136.5, -35], [135.5, -34.7], [134, -32.8], [131, -31.5], [128, -32], [124, -33], [120, -33.9], [117.9, -35.1], [115, -34.3], [115.7, -31.9], [114, -27.5], [113.5, -24.5], [114.2, -21.8], [117, -20.6], [121, -19.5], [122.3, -17], [124.5, -16.2], [126.5, -14], [128.5, -14.8], [129.6, -14.9], [130.8, -12.4], [132.5, -11.3], [135.5, -12], [136.8, -12.3], [135.8, -14.8], [137.5, -16], [139.5, -17.5], [141, -16], [141.6, -13]];
  var TAS = [[144.7, -40.7], [148.2, -40.8], [148.3, -42.2], [147, -43.6], [145.8, -43.2], [145.2, -42]];
  // the eight stops, in lap order, with where their names sit
  var TOWNS = [[144.6, -37.7, "MEL", -10, 7], [138.6, -34.6, "ADL", -11, -4], [116.2, -31.9, "PER", -12, 1], [130.9, -12.9, "DRW", 0, -8], [152.6, -27.5, "BNE", 12, -1], [151.1, -33.2, "SYD", 12, 0], [148.9, -36.2, "CBR", 12, 3], [147.2, -42.6, "HBA", 12, 2]];
  function geo(p) { return [104 + (p[0] - 113.5) * 4.1, 362 + (-10.7 - p[1]) * 4.5]; }
  var ROADWAY = AUS.map(function (p) { return geo([133.5 + (p[0] - 133.5) * 0.9, -25.5 + (p[1] + 25.5) * 0.88]); });

  function fieldPath(g) {
    g.beginPath(); g.moveTo(14, H); g.lineTo(14, CY); g.arc(CX, CY, RO, PI, 1.5 * PI);
    for (var i = 44; i >= 0; i--) { var th = (PI / 2) * i / 44, r = 199 - 26 * i / 44; g.lineTo(CX + r * Math.cos(th), CY - r * Math.sin(th)); }
    g.lineTo(386, H); g.closePath();
  }
  function poly(g, pts) { g.beginPath(); pts.forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }); g.closePath(); }
  function islandL(g) {
    g.beginPath(); g.moveTo(40, 290); g.lineTo(40, CY); g.arc(CX, CY, RI, PI, PI + 1.105);
    g.lineTo(114, 240); g.lineTo(82, 240); g.lineTo(82, 272); g.lineTo(76, 306); g.lineTo(60, 346); g.closePath();
  }
  function islandR(g) {
    g.beginPath(); g.moveTo(334, 290); g.lineTo(334, CY); g.arc(CX, CY, RI, 0, -1.105, true);
    g.lineTo(254.3, 90); g.lineTo(292, 90); g.lineTo(292, 134); g.lineTo(255.8, 134); g.lineTo(260, 240);
    g.lineTo(292, 240); g.lineTo(292, 272); g.lineTo(298, 306); g.lineTo(314, 346); g.closePath();
  }
  function arrowPath(g, x, y, rot, w) {
    w = w || 9;
    g.save(); g.translate(x, y); if (rot) g.rotate(rot);
    g.beginPath(); g.moveTo(0, -12); g.lineTo(w, 8); g.lineTo(0, 3.5); g.lineTo(-w, 8); g.closePath(); g.restore();
  }
  function LX(i) { return ROAD[i].x + (i < 2 ? -9.5 : 9.5); }      // a R-O-A-D lamp sits on the island, just behind its target
  function arrowW(s) { return s.key.indexOf("orbit") === 0 ? 7.5 : s.key === "bull" ? 7 : 9; }
  function label(g, text, x, y, size, col, rot, font, align) {
    g.save(); g.translate(x, y); if (rot) g.rotate(rot);
    g.font = (font || '700 ' + size + 'px "Barlow Condensed", "Arial Narrow", sans-serif');
    g.textAlign = align || "center"; g.textBaseline = "middle"; g.fillStyle = col; g.fillText(text, 0, 0); g.restore();
  }
  function doto(size) { return '900 ' + size + 'px "Doto", monospace'; }
  // printed plastic: a dark panel with a coloured edge and a faint hatch
  function plastic(g, draw, tint, a, b) {
    g.save(); draw(g);
    var gr = g.createLinearGradient(0, 40, 0, 350); gr.addColorStop(0, a || "#123a44"); gr.addColorStop(1, b || "#0b2530");
    g.fillStyle = gr; g.fill(); g.clip();
    g.strokeStyle = "rgba(255,255,255,0.04)"; g.lineWidth = 3;
    for (var d = -400; d < 800; d += 11) { g.beginPath(); g.moveTo(d, 0); g.lineTo(d + 400, 400); g.stroke(); }
    draw(g); g.strokeStyle = rgba(tint || PLASMA, 0.85); g.lineWidth = 5; g.stroke();
    g.restore();
  }
  // a yellow diamond road sign, the kind every Australian highway is lined with
  function sign(g, x, y, r, glyph) {
    g.save(); g.translate(x, y); g.rotate(PI / 4);
    g.fillStyle = "#16110a"; g.fillRect(-r - 1.2, -r - 1.2, 2 * r + 2.4, 2 * r + 2.4);
    g.fillStyle = "#ffcf33"; g.fillRect(-r, -r, 2 * r, 2 * r);
    g.strokeStyle = "#16110a"; g.lineWidth = 0.9; g.strokeRect(-r + 1.6, -r + 1.6, 2 * r - 3.2, 2 * r - 3.2);
    g.restore();
    g.save(); g.translate(x, y); g.strokeStyle = "#16110a"; g.fillStyle = "#16110a"; g.lineWidth = 1.6; g.lineCap = "round"; g.lineJoin = "round";
    if (glyph === "bend") { g.beginPath(); g.moveTo(-2.5, 5); g.quadraticCurveTo(-2.5, -2, 3.5, -3); g.stroke(); g.beginPath(); g.moveTo(1.2, -5.6); g.lineTo(4.6, -3.1); g.lineTo(1.6, -0.4); g.closePath(); g.fill(); }
    else if (glyph === "bend2") { g.beginPath(); g.moveTo(2.5, 5); g.quadraticCurveTo(2.5, -2, -3.5, -3); g.stroke(); g.beginPath(); g.moveTo(-1.2, -5.6); g.lineTo(-4.6, -3.1); g.lineTo(-1.6, -0.4); g.closePath(); g.fill(); }
    g.restore();
  }

  function drawBase(g) {
    var i;
    g.fillStyle = "#07151a"; g.fillRect(0, 0, W, H);
    g.save(); fieldPath(g);
    // sea
    var gr = g.createRadialGradient(187, 430, 40, 187, 430, 480);
    gr.addColorStop(0, "#1c6d79"); gr.addColorStop(0.45, "#11505f"); gr.addColorStop(1, "#08252f");
    g.fillStyle = gr; g.fill(); g.clip();
    // dusk over the top end: bands of colour behind the upper deck
    var sky = g.createLinearGradient(0, 20, 0, 270);
    sky.addColorStop(0, "#2a1a4a"); sky.addColorStop(0.35, "#7a2a55"); sky.addColorStop(0.62, "#d8552e"); sky.addColorStop(0.82, "#f09a3a"); sky.addColorStop(1, "rgba(240,154,58,0)");
    g.save(); g.beginPath(); g.rect(0, 0, W, 58); g.rect(113, 58, 148, 215); g.clip();
    g.fillStyle = sky; g.fillRect(0, 0, W, 275);
    g.beginPath(); g.arc(187, 214, 46, PI, TAU); g.fillStyle = "rgba(255,226,150,0.9)"; g.fill();      // the sun going down behind the crate
    for (i = 0; i < 5; i++) { g.fillStyle = "rgba(122,42,85,0.55)"; g.fillRect(100, 176 + i * 8.5, 180, 2.2 + i * 0.5); }
    g.restore();
    // swell lines on the water
    g.strokeStyle = "rgba(190,240,240,0.07)"; g.lineWidth = 1;
    for (var y = 300; y < H; y += 13) { g.beginPath(); for (var x = 10; x <= 390; x += 6) { var yy = y + Math.sin(x * 0.07 + y * 0.31) * 2.2; if (x === 10) g.moveTo(x, yy); else g.lineTo(x, yy); } g.stroke(); }
    // the continent: red centre, greener at the coast
    g.save(); g.shadowColor = "rgba(0,0,0,0.5)"; g.shadowBlur = 10; g.shadowOffsetY = 3;
    [AUS, TAS].forEach(function (shape) {
      poly(g, shape.map(geo));
      var c = geo([134, -25.5]), lg = g.createRadialGradient(c[0], c[1], 6, c[0], c[1], 92);
      lg.addColorStop(0, "#c2502a"); lg.addColorStop(0.55, "#b5642e"); lg.addColorStop(0.85, "#8d7a3a"); lg.addColorStop(1, "#4f7a48");
      g.fillStyle = lg; g.fill();
    });
    g.restore();
    [AUS, TAS].forEach(function (shape) { poly(g, shape.map(geo)); g.strokeStyle = "rgba(255,236,190,0.75)"; g.lineWidth = 1.2; g.lineJoin = "round"; g.stroke(); });
    // Highway One, and the ferry to Tasmania
    poly(g, ROADWAY); g.lineJoin = "round"; g.strokeStyle = "rgba(20,16,22,0.9)"; g.lineWidth = 4.2; g.stroke();
    g.strokeStyle = "#ffcf33"; g.lineWidth = 0.8; g.setLineDash([3.2, 2.6]); g.stroke(); g.setLineDash([]);
    var mel = geo(TOWNS[0]), hba = geo(TOWNS[7]);
    g.beginPath(); g.moveTo(mel[0], mel[1] + 4); g.lineTo(hba[0], hba[1] - 3); g.strokeStyle = "rgba(255,255,255,0.7)"; g.lineWidth = 1; g.setLineDash([1.5, 2.5]); g.stroke(); g.setLineDash([]);
    label(g, "HIGHWAY 1", 187, 437, 13, "rgba(255,240,205,0.5)", -0.06, doto(13));
    // lane floors
    var lg2 = g.createLinearGradient(360, 0, 386, 0); lg2.addColorStop(0, "rgba(0,0,0,0.5)"); lg2.addColorStop(0.5, "rgba(0,0,0,0.2)"); lg2.addColorStop(1, "rgba(0,0,0,0.5)");
    g.fillStyle = lg2; g.fillRect(360, CY, 26, H);
    g.strokeStyle = "rgba(255,207,51,0.25)"; g.lineWidth = 1; g.setLineDash([5, 7]);
    g.beginPath(); g.arc(CX, CY, 160, PI, TAU); g.moveTo(27, CY); g.lineTo(27, 330); g.moveTo(347, CY); g.lineTo(347, 330); g.stroke(); g.setLineDash([]);
    // spinner lane and roadhouse apron
    g.fillStyle = "rgba(0,0,0,0.28)"; g.fillRect(116, 240, 44, 66); poly(g, [[214, 218], [259, 206], [260, 272], [254, 306], [214, 306]]); g.fill();
    // outlanes
    [[27, "FLAT TYRE"], [347, "OUT OF FUEL"]].forEach(function (o) {
      var og = g.createLinearGradient(0, 520, 0, H); og.addColorStop(0, "rgba(192,37,79,0)"); og.addColorStop(0.55, "rgba(192,37,79,0.45)"); og.addColorStop(0.9, "rgba(10,4,12,0.95)");
      g.fillStyle = og; g.fillRect(o[0] - 13, 520, 26, H - 520);
      label(g, o[1], o[0], 618, 10, rgba(CREAM, 0.9), PI / 2);
      g.beginPath(); g.moveTo(o[0] - 5, 664); g.lineTo(o[0], 672); g.lineTo(o[0] + 5, 664); g.strokeStyle = rgba(CREAM, 0.7); g.lineWidth = 1.4; g.stroke();
    });
    g.restore();

    // plastics
    plastic(g, islandL, PLASMA); plastic(g, islandR, PLASMA);
    // a Highway 1 shield on the left island, the table's name down the right
    g.save(); g.translate(80, 150); g.rotate(-0.22);
    g.beginPath(); g.moveTo(-15, -17); g.lineTo(15, -17); g.lineTo(15, 2); g.quadraticCurveTo(15, 17, 0, 21); g.quadraticCurveTo(-15, 17, -15, 2); g.closePath();
    g.fillStyle = "#f6efe2"; g.fill(); g.strokeStyle = "#16110a"; g.lineWidth = 1.6; g.stroke();
    g.fillStyle = "#16110a"; g.fillRect(-15, -17, 30, 8.5); label(g, "NATIONAL", 0, -12.6, 5.2, "#f6efe2"); label(g, "1", 0, 6, 23, "#16110a");
    g.restore();
    label(g, "THE BIG LAP", 300, 184, 17, rgba(CREAM, 0.92), 1.42);
    // the crate: planks, stencils, corner brackets (its door is drawn live)
    poly(g, [[160, 264], [160, 232], [214, 217], [214, 264]]);
    var cg = g.createLinearGradient(160, 217, 214, 264); cg.addColorStop(0, "#b98445"); cg.addColorStop(1, "#8b5a2b"); g.fillStyle = cg; g.fill();
    g.save(); g.clip(); g.strokeStyle = "rgba(60,32,10,0.55)"; g.lineWidth = 1;
    for (i = 0; i < 5; i++) { g.beginPath(); g.moveTo(160, 226 + i * 9.5); g.lineTo(214, 221 + i * 9.5); g.stroke(); }
    g.restore();
    // the roadhouse: a hole in the floor under a little awning
    var hg = g.createRadialGradient(236, 232, 1, 236, 234, 14); hg.addColorStop(0, "#000"); hg.addColorStop(0.75, "#061015"); hg.addColorStop(1, "#28505a");
    g.beginPath(); g.arc(236, 234, 13, 0, TAU); g.fillStyle = hg; g.fill(); g.strokeStyle = "rgba(200,215,225,0.7)"; g.lineWidth = 1.2; g.stroke();
    // slings: orange plastic with a road sign each
    [0, 1].forEach(function (s) {
      var m = s ? mir : id;
      poly(g, SL.map(function (p) { return [m(p[0]), p[1]]; }));
      var sg = g.createLinearGradient(m(SL[0][0]), SL[0][1], m(SL[2][0] - 5), SL[2][1] - 6); sg.addColorStop(0, "#ff9440"); sg.addColorStop(1, "#c24a00");
      g.fillStyle = sg; g.fill();
      sign(g, m(86), 584, 7.5, s ? "bend2" : "bend");
    });

    // rails
    var rails = new Path2D(), gate = new Path2D(), rubber = new Path2D(), oneway = new Path2D();
    sim.walls.forEach(function (w) {
      if (w.door || w.plunger || w.t === 2 || w.road != null || w.bull) return;
      var p = w.launch ? gate : w.oneway ? oneway : w.sling != null ? rubber : rails;
      if (w.t === 0) { p.moveTo(w.x1, w.y1); p.lineTo(w.x2, Math.min(w.y2, 730)); }
      else { p.moveTo(w.cx + w.r * Math.cos(w.a0), w.cy + w.r * Math.sin(w.a0)); p.arc(w.cx, w.cy, w.r, w.a0, w.a0 + w.da); }
    });
    g.lineCap = "round"; g.lineJoin = "round";
    g.save(); g.translate(1.4, 2.4); g.strokeStyle = "rgba(0,0,0,0.5)"; g.lineWidth = 5; g.stroke(rails); g.restore();
    g.strokeStyle = "#69727d"; g.lineWidth = 4.4; g.stroke(rails);
    g.strokeStyle = "#b9c3cd"; g.lineWidth = 2.6; g.stroke(rails);
    g.save(); g.translate(-0.5, -0.5); g.strokeStyle = "rgba(255,255,255,0.85)"; g.lineWidth = 0.9; g.stroke(rails); g.restore();
    g.strokeStyle = "rgba(190,200,212,0.75)"; g.lineWidth = 1.5; g.stroke(gate);
    g.save(); g.translate(1, 2); g.strokeStyle = "rgba(0,0,0,0.45)"; g.lineWidth = 4; g.stroke(rubber); g.restore();
    g.strokeStyle = "#efe6d3"; g.lineWidth = 3.2; g.stroke(rubber);
    sim.walls.forEach(function (w) {
      if (w.t !== 2 || w.bumper != null) return;
      g.beginPath(); g.arc(w.cx + 0.8, w.cy + 1.6, w.r + 0.6, 0, TAU); g.fillStyle = "rgba(0,0,0,0.45)"; g.fill();
      g.beginPath(); g.arc(w.cx, w.cy, w.r + 0.4, 0, TAU); g.fillStyle = "#efe6d3"; g.fill();
      g.beginPath(); g.arc(w.cx, w.cy, w.r * 0.5, 0, TAU); g.fillStyle = "#7d8792"; g.fill();
      g.beginPath(); g.arc(w.cx - 0.6, w.cy - 0.6, w.r * 0.22, 0, TAU); g.fillStyle = "#fff"; g.fill();
    });

    // inserts, unlit: every lamp has a dim window so the table reads even with the lights off
    SHOTS.forEach(function (s) {
      arrowPath(g, s.ax, s.ay, s.rot, arrowW(s)); g.fillStyle = "rgba(255,255,255,0.1)"; g.fill(); g.strokeStyle = "rgba(255,255,255,0.4)"; g.lineWidth = 1; g.stroke();
      var orb = s.key.indexOf("orbit") === 0;
      if (s.key === "side") label(g, s.name, 218, 97, 8.5, rgba(CREAM, 0.9));
      else if (s.key !== "bull") label(g, s.name, s.key === "orbitL" ? 84 : s.key === "orbitR" ? 294 : s.ax, orb ? s.ay + 2 : s.ay + 19, s.name.length > 9 ? 8.2 : 9, rgba(CREAM, 0.88));
    });
    ROAD.forEach(function (r, i) { var x = LX(i), y = r.y - 7; g.beginPath(); g.arc(x, y, 5.2, 0, TAU); g.fillStyle = "rgba(255,90,138,0.14)"; g.fill(); g.strokeStyle = "rgba(255,90,138,0.55)"; g.lineWidth = 0.9; g.stroke(); });
    FUEL.forEach(function (x) { g.beginPath(); g.arc(x, 568, 6.4, 0, TAU); g.fillStyle = "rgba(127,231,217,0.12)"; g.fill(); g.strokeStyle = "rgba(127,231,217,0.5)"; g.lineWidth = 0.9; g.stroke(); });
    for (i = 0; i < 5; i++) { g.beginPath(); g.arc(151 + i * 18, 600, 7, 0, TAU); g.fillStyle = "rgba(246,239,226,0.07)"; g.fill(); g.strokeStyle = "rgba(246,239,226,0.35)"; g.lineWidth = 0.8; g.stroke(); }
    for (i = 0; i < 5; i++) { g.beginPath(); g.arc(82 + i * 8, 360, 2.8, 0, TAU); g.fillStyle = "rgba(76,195,255,0.15)"; g.fill(); g.strokeStyle = "rgba(76,195,255,0.55)"; g.lineWidth = 0.7; g.stroke(); }
    [[171, 285], [203, 285]].forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], 4.6, 0, TAU); g.fillStyle = "rgba(88,214,141,0.13)"; g.fill(); g.strokeStyle = "rgba(88,214,141,0.55)"; g.lineWidth = 0.8; g.stroke(); });
    [[226, 349, "?"], [246, 349, "EB"]].forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], 5.6, 0, TAU); g.fillStyle = "rgba(255,255,255,0.07)"; g.fill(); g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 0.8; g.stroke(); });
    // a bullseye roundel on the island behind its target, and the odometer's window in the sea
    [[9, "#f6efe2"], [6.4, "#e0342a"], [3.8, "#f6efe2"], [1.6, "#e0342a"]].forEach(function (c) { g.beginPath(); g.arc(274, 152, c[0], 0, TAU); g.fillStyle = c[1]; g.fill(); });
    g.beginPath(); g.arc(274, 152, 9, 0, TAU); g.strokeStyle = "#16110a"; g.lineWidth = 1; g.stroke();
    g.fillStyle = "#0a1216"; g.strokeStyle = "rgba(255,240,205,0.7)"; g.lineWidth = 1; g.beginPath(); if (g.roundRect) g.roundRect(66, 494, 62, 22, 3); else g.rect(66, 494, 62, 22); g.fill(); g.stroke();
    label(g, "ODOMETER", 97, 488, 6.5, "rgba(255,244,220,0.8)"); label(g, "KM", 97, 522, 6.5, "rgba(255,244,220,0.8)");
    g.beginPath(); g.arc(187, 634, 8.5, 0, TAU); g.fillStyle = "rgba(255,122,26,0.1)"; g.fill(); g.strokeStyle = "rgba(255,122,26,0.5)"; g.lineWidth = 0.9; g.stroke();
    g.beginPath(); g.arc(27, 548, 7, 0, TAU); g.fillStyle = "rgba(255,211,90,0.1)"; g.fill(); g.strokeStyle = "rgba(255,211,90,0.5)"; g.lineWidth = 0.9; g.stroke();
    TOWNS.forEach(function (t) { var q = geo(t); g.beginPath(); g.arc(q[0], q[1], 4.4, 0, TAU); g.fillStyle = "#101820"; g.fill(); g.strokeStyle = "rgba(255,240,205,0.85)"; g.lineWidth = 1; g.stroke(); label(g, t[2], q[0] + t[3], q[1] + t[4], 7, "rgba(255,244,220,0.92)"); });
  }

  // one ramp: plastic from its mouth, narrowing through a funnel into the two rails of the wire
  function drawRamp(g, path, hue, mouth, half, funnelTo) {
    var pts = path.p, WIRE = 4.2, FUN = 8, i, c = [[mouth[0], mouth[1], half]];
    for (i = 0; i <= path.plastic; i++) c.push([pts[i][0], pts[i][1], half]);
    var from = c.length - 1, last = pts[path.plastic];
    for (i = 1; i <= FUN; i++) { var u = i / FUN, e = u * u * (3 - 2 * u); c.push([last[0] + (funnelTo[0] - last[0]) * u, last[1] + (funnelTo[1] - last[1]) * u, half - (half - WIRE) * e]); }
    var funnel = c.length - 1;
    for (i = path.plastic + 1; i < pts.length; i++) c.push([pts[i][0], pts[i][1], WIRE]);
    var L = [], R = [];
    for (i = 0; i < c.length; i++) {
      var p0 = c[Math.max(0, i - 1)], p1 = c[Math.min(c.length - 1, i + 1)], tx = p1[0] - p0[0], ty = p1[1] - p0[1], tl = Math.hypot(tx, ty) || 1;
      L.push([c[i][0] - ty / tl * c[i][2], c[i][1] + tx / tl * c[i][2]]); R.push([c[i][0] + ty / tl * c[i][2], c[i][1] - tx / tl * c[i][2]]);
    }
    var shell = new Path2D(), edges = new Path2D(), shine = new Path2D();
    for (i = 0; i <= funnel; i++) { if (i) { shell.lineTo(L[i][0], L[i][1]); edges.lineTo(L[i][0], L[i][1]); shine.lineTo(c[i][0], c[i][1]); } else { shell.moveTo(L[i][0], L[i][1]); edges.moveTo(L[i][0], L[i][1]); shine.moveTo(c[i][0], c[i][1]); } }
    for (i = funnel; i >= 0; i--) shell.lineTo(R[i][0], R[i][1]);
    shell.closePath();
    for (i = 0; i <= funnel; i++) { if (i) edges.lineTo(R[i][0], R[i][1]); else edges.moveTo(R[i][0], R[i][1]); }
    g.save(); g.translate(2, 4); g.fillStyle = "rgba(0,0,0,0.3)"; g.fill(shell); g.restore();
    g.globalCompositeOperation = "destination-out"; g.fillStyle = "#000"; g.fill(shell);
    g.globalCompositeOperation = "source-over"; g.fillStyle = rgba(hue, 0.3); g.fill(shell);
    g.lineCap = "butt"; g.strokeStyle = "rgba(255,255,255,0.13)"; g.lineWidth = half * 0.32; g.stroke(shine);
    g.lineCap = "round"; g.strokeStyle = rgba(hue, 0.95); g.lineWidth = 2; g.stroke(edges);
    var a = new Path2D(), b = new Path2D(), ties = new Path2D(), run = 0, next = 0;
    for (i = from; i < c.length; i++) {
      if (i > from) { a.lineTo(L[i][0], L[i][1]); b.lineTo(R[i][0], R[i][1]); run += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); }
      else { a.moveTo(L[i][0], L[i][1]); b.moveTo(R[i][0], R[i][1]); }
      if (i >= funnel && run >= next) { ties.moveTo(c[i][0] + (L[i][0] - c[i][0]) * 1.25, c[i][1] + (L[i][1] - c[i][1]) * 1.25); ties.lineTo(c[i][0] + (R[i][0] - c[i][0]) * 1.25, c[i][1] + (R[i][1] - c[i][1]) * 1.25); next = run + 62; }
    }
    var end = c[c.length - 1], stop = new Path2D();
    stop.moveTo(end[0] - WIRE, end[1]); stop.quadraticCurveTo(end[0] - WIRE, end[1] + 5, end[0] - WIRE - 4.5, end[1] + 7);
    stop.moveTo(end[0] + WIRE, end[1]); stop.quadraticCurveTo(end[0] + WIRE, end[1] + 5, end[0] + WIRE + 4.5, end[1] + 7);
    stop.moveTo(end[0] - WIRE * 1.25, end[1] - 10); stop.lineTo(end[0] + WIRE * 1.25, end[1] - 10);
    [a, b, stop].forEach(function (w) { g.save(); g.translate(3, 7); g.strokeStyle = "rgba(20,10,30,0.13)"; g.lineWidth = 2; g.stroke(w); g.restore(); });
    [a, b, ties, stop].forEach(function (w) { g.strokeStyle = "rgba(34,38,48,0.85)"; g.lineWidth = w === ties ? 1.8 : 2.2; g.stroke(w); });
    [a, b, ties, stop].forEach(function (w) { g.strokeStyle = "#eef2f5"; g.lineWidth = w === ties ? 0.7 : 1; g.stroke(w); });
  }

  function drawTop(g) {
    g.lineCap = "round"; g.lineJoin = "round";
    drawRamp(g, sim.ramps[2], "#ffd35a", [254, 112], 20, [296, 112]);
    drawRamp(g, sim.ramps[0], "#4cc3ff", [98, 304], 15.5, [54, 240]);
    drawRamp(g, sim.ramps[1], "#ff6b5a", [276, 304], 15.5, [320, 240]);
    // the roundabout's own sign, in the middle of the ring, when there is room to read it
    var ring = sim.ramps[1].p, mx = 0, my = 0, n = 0, i;
    for (i = sim.ramps[1].plastic + 1; i < ring.length - 1; i++) { mx += ring[i][0]; my += ring[i][1]; n++; }
    mx /= n; my /= n;
    var rad = Math.hypot(ring[sim.ramps[1].plastic + 1][0] - mx, ring[sim.ramps[1].plastic + 1][1] - my);
    if (rad > 44 && mx > W + 22) {
      g.beginPath(); g.arc(mx, my, 15, 0, TAU); g.fillStyle = "#1f5fbf"; g.fill(); g.strokeStyle = "#fff"; g.lineWidth = 1.6; g.stroke();
      g.strokeStyle = "#fff"; g.lineWidth = 2.2;
      for (i = 0; i < 3; i++) { var a0 = i * TAU / 3 + 0.3; g.beginPath(); g.arc(mx, my, 8, a0, a0 + 1.3); g.stroke(); var ax = mx + 8 * Math.cos(a0 + 1.3), ay = my + 8 * Math.sin(a0 + 1.3); g.beginPath(); g.arc(ax, ay, 2.1, 0, TAU); g.fillStyle = "#fff"; g.fill(); }
    }
    // apron
    var ap = [[40, 613.5], [120, 634.5], [123, 654], [152, 694], [187, 704], [222, 694], [251, 654], [254, 634.5], [334, 613.5], [334, H], [40, H]];
    g.save(); g.shadowColor = "rgba(0,0,0,0.6)"; g.shadowBlur = 10; g.shadowOffsetY = -2;
    poly(g, ap); var ag = g.createLinearGradient(0, 610, 0, H); ag.addColorStop(0, "#143540"); ag.addColorStop(1, "#061218"); g.fillStyle = ag; g.fill(); g.restore();
    g.beginPath(); ap.slice(0, 9).forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    g.strokeStyle = rgba(PLASMA, 0.8); g.lineWidth = 1.3; g.stroke();
    g.save(); g.shadowColor = rgba(PLASMA, 0.8); g.shadowBlur = 8;
    label(g, "THE BIG LAP", 88, 688, 11.5, PLASMA, 0, doto(11.5)); label(g, "HIGHWAY ONE", 286, 688, 11.5, PLASMA, 0, doto(11.5));
    g.restore();
    label(g, "PINBALL THIS WEEK", 88, 703, 6.5, rgba(CREAM, 0.6)); label(g, "A LAP OF AUSTRALIA", 286, 703, 6.5, rgba(CREAM, 0.6));
  }

  function makeBall() {
    var s = Math.ceil((BR * 2 + 4) * k); ballSprite.width = ballSprite.height = s;
    var g = ballSprite.getContext("2d"), c = s / 2, r = BR * k;
    var gr = g.createRadialGradient(c - r * 0.38, c - r * 0.42, r * 0.05, c, c, r);
    gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.25, "#e6eaef"); gr.addColorStop(0.6, "#9aa4b0"); gr.addColorStop(0.9, "#4a525d"); gr.addColorStop(1, "#2a3038");
    g.beginPath(); g.arc(c, c, r, 0, TAU); g.fillStyle = gr; g.fill();
    g.beginPath(); g.arc(c + r * 0.3, c + r * 0.38, r * 0.45, 0, TAU); g.fillStyle = "rgba(120,220,230,0.14)"; g.fill();
  }

  var glows = {};
  function glow(x, y, r, col, a) {
    if (a <= 0.01) return;
    var s = glows[col];
    if (!s) {
      s = glows[col] = document.createElement("canvas"); s.width = s.height = 64;
      var c = s.getContext("2d"), gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(0.3, rgba(col, 0.55)); gr.addColorStop(1, rgba(col, 0));
      c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
    }
    ctx.globalAlpha = Math.min(1, a); ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(s, x - r, y - r, r * 2, r * 2);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
  }

  /* ---------- lights ---------- */
  // A light show lays a moving pattern over every lamp for a moment. Returns extra brightness at a point, and its colour.
  function showAt(x, y) {
    if (now >= show.until || calm) return 0;
    var t = now - show.at, left = show.until - now, fade = Math.min(1, left / 0.3);
    if (show.kind === "sweep") { var front = H - t * 900 % (H + 200); return Math.max(0, 1 - Math.abs(y - front) / 70) * fade; }
    if (show.kind === "strobe") return (Math.floor(t * 14) % 2 ? 1 : 0) * fade;
    if (show.kind === "sparkle") { var h = Math.sin(x * 12.9898 + y * 78.233 + Math.floor(t * 12) * 37.7) * 43758.5; return (h - Math.floor(h) > 0.55 ? 1 : 0) * fade; }
    return 0;
  }
  // one round lamp
  function lamp(x, y, r, hue, a, text, size) {
    var extra = showAt(x, y), col = hue;
    if (extra > a) { a = extra; col = show.hue === "#ffffff" ? hue : show.hue; }
    a *= gi;
    if (a > 0.04) { glow(x, y, r * 2.4, col, 0.7 * a); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = rgba(col, 0.25 + 0.75 * a); ctx.fill(); }
    if (text) label(ctx, text, x, y + 0.5, size || r, a > 0.5 ? "#16110a" : "rgba(255,255,255,0.6)");
  }
  function blink(rate, phase) { return Math.floor(now * rate + (phase || 0)) % 2 ? 1 : 0.15; }
  function pulse(rate, phase) { return 0.3 + 0.5 * (0.5 + 0.5 * Math.sin(now * rate - (phase || 0))); }

  function drawLights() {
    var i, g = ctx, attract = sim.phase === "attract" || sim.phase === "over";
    // shot arrows: the colour says what the shot is worth right now
    for (i = 0; i < SHOTS.length; i++) {
      var s = SHOTS[i], what = attract ? null : sim.lit(i), hue = "#ffffff", a = 0;
      if (attract) { a = Math.floor(now * 6) % SHOTS.length === i ? 1 : 0; hue = STOPS[i % 8].hue; }
      else if (what === "job") { hue = sim.mode.stop.hue; a = blink(5, i); }
      else if (what) { hue = MEAN[what]; a = what === "jackpot" ? blink(8, i) : what === "lap" ? blink(10) : pulse(5, i); }
      if (sim.flash.shot[i] > 0) { a = blink(20); if (!what) hue = GOLD; }
      if (!attract && !what && sim.time < sim.boostUntil && sim.flash.shot[i] <= 0) { hue = "#ffffff"; a = Math.max(a, 0.35); }
      var extra = showAt(s.ax, s.ay); if (extra > a) { a = extra; if (show.hue !== "#ffffff") hue = show.hue; }
      a *= gi;
      if (a > 0.05) {
        glow(s.ax, s.ay, 22, hue, 0.55 * a);
        arrowPath(g, s.ax, s.ay, s.rot, arrowW(s)); g.fillStyle = rgba(hue, 0.25 + 0.75 * a); g.fill();
        g.strokeStyle = "rgba(8,14,20," + (0.75 * a) + ")"; g.lineWidth = 1; g.lineJoin = "round"; g.stroke();
      }
    }
    // R-O-A-D
    for (i = 0; i < 4; i++) {
      var r = ROAD[i], tech = sim.mode && sim.mode.stop.targets && !sim.mode.m["t" + i];
      lamp(LX(i), r.y - 7, 5.2, "#ff5a8a", attract ? (Math.floor(now * 4) % 4 === i ? 1 : 0) : sim.flash.road[i] > 0 ? 1 : tech ? blink(6, i) : sim.road[i] ? 1 : 0, r.c, 8);
    }
    // F-U-E-L, bonus X, the small lamps
    for (i = 0; i < 4; i++) lamp(FUEL[i], 568, 6.4, "#7fe7d9", attract ? (Math.floor(now * 4) % 4 === i ? 1 : 0) : sim.flash.fuel[i] > 0 ? 1 : sim.fuel[i] ? 1 : 0, "FUEL"[i], 8);
    for (i = 0; i < 5; i++) lamp(151 + i * 18, 600, 7, "#fff1d6", !attract && sim.bonusX >= i + 2 ? 1 : 0, (i + 2) + "X", 7.5);
    for (i = 0; i < 5; i++) lamp(82 + i * 8, 360, 2.8, MEAN.train, attract ? 0 : sim.mb.train ? blink(8, i) : i < sim.trailers ? 1 : 0);
    for (i = 0; i < 2; i++) lamp(i ? 203 : 171, 285, 4.6, MEAN.lock, attract ? 0 : i < sim.locks ? 1 : sim.door.off && i === sim.locks ? blink(6) : 0);
    lamp(226, 349, 5.6, MEAN.mystery, !attract && sim.mystery ? pulse(6) : 0, "?", 8);
    lamp(246, 349, 5.6, MEAN.extra, !attract && sim.extraLit ? blink(6) : 0, "EB", 5.8);
    // the odometer: five wheels of digits
    var km = ("00000" + Math.min(99999, Math.round(attract ? 0 : sim.km))).slice(-5);
    for (i = 0; i < 5; i++) { g.fillStyle = i === 4 ? "#f6efe2" : "#1b262c"; g.fillRect(69.5 + i * 11.4, 497, 10, 16); label(g, km[i], 74.5 + i * 11.4, 505.5, 12, i === 4 ? "#16110a" : "#f6efe2", 0, doto(12)); }
    lamp(187, 634, 8.5, PLASMA, attract ? 0 : sim.time < sim.saveUntil ? blink(sim.saveUntil - sim.time < 3 ? 10 : 4) : sim.extra > 0 ? 1 : 0, "AGAIN", 4.6);
    lamp(27, 548, 7, GOLD, !attract && sim.spare ? 1 : 0, "SPARE", 4.2);
    if (!attract && sim.time < sim.x2Until) { var left = sim.x2Until - sim.time; glow(187, 524, 30, GOLD, 0.5 * (left < 5 ? blink(8) : 1)); g.save(); g.shadowColor = GOLD; g.shadowBlur = 8; label(g, "2X", 187, 525, 20, GOLD, 0, doto(20)); g.restore(); }
    // the lap: each stop is dark until you have been there, amber once visited, bright once its job is done
    for (i = 0; i < 8; i++) {
      var q = geo(TOWNS[i]), d = sim.done[i], here = !attract && sim.mode && sim.mode.i === i, nxt = !attract && !sim.mode && sim.stop === i && !sim.lapDue;
      var ta = attract ? (Math.floor(now * 5) % 8 === i ? 1 : 0) : sim.mb.lap ? blink(6, i) : here ? blink(6) : d === 2 ? 1 : d === 1 ? 0.55 : nxt ? pulse(5) : 0;
      lamp(q[0], q[1], 4.4, here ? STOPS[i].hue : d === 2 ? GOLD : nxt ? "#ffffff" : STOPS[i].hue, ta);
    }
    for (i = 0; i < 2; i++) if (outFlash[i] > 0) glow(i ? 347 : 27, 610, 60, "#ff3d6e", Math.min(1, outFlash[i] * 1.6) * (Math.floor(now * 14) % 2 ? 1 : 0.5));
    if (sim.mb.unbox || sim.mb.train || sim.mb.lap) { g.save(); fieldPath(g); g.clip(); g.fillStyle = rgba(sim.mb.lap ? GOLD : sim.mb.unbox ? MEAN.jackpot : MEAN.train, calm ? 0.04 : 0.04 + 0.03 * Math.sin(now * 6)); g.fillRect(0, 0, W, H); g.restore(); }
  }

  /* ---------- the moving parts ---------- */
  function drawFixtures() {
    var g = ctx, i;
    // standup targets
    sim.walls.forEach(function (w) {
      if (w.road == null && !w.bull) return;
      var hit = w.bull ? sim.flash.shot[8] > 0.3 : sim.flash.road[w.road] > 0.2;
      g.lineCap = "butt"; g.beginPath(); g.moveTo(w.x1, w.y1); g.lineTo(w.x2, w.y2);
      g.strokeStyle = "rgba(0,0,0,0.5)"; g.lineWidth = 7; g.stroke();
      g.strokeStyle = hit ? "#ffffff" : w.bull ? "#ffd35a" : "#ff5a8a"; g.lineWidth = 5; g.stroke();
      g.strokeStyle = "rgba(255,255,255,0.75)"; g.lineWidth = 1.2; g.stroke(); g.lineCap = "round";
    });
    // the one-way gate, swinging when it turns a ball back
    var sw = Math.max(0, sim.flash.gate) / 0.25;
    g.beginPath(); g.moveTo(106, 33.5); g.lineTo(121 + 7 * sw, 55 - 5 * sw); g.strokeStyle = "#dfe6ec"; g.lineWidth = 1.8; g.stroke();
    // the up-post above the upper flipper
    g.beginPath(); g.arc(141, 131, 3.4, 0, TAU); g.fillStyle = sim.staged ? "#ffd35a" : "#55606b"; g.fill(); if (sim.staged) glow(141, 131, 14, GOLD, 0.8);
    // the spinner
    var sc = Math.cos(sim.spinA * 3);
    g.save(); g.translate(140, 276);
    g.strokeStyle = "#9aa6b2"; g.lineWidth = 1.4; g.beginPath(); g.moveTo(-17, 0); g.lineTo(17, 0); g.stroke();
    g.fillStyle = sc > 0 ? "#ffcf33" : "#16110a"; g.strokeStyle = "#16110a"; g.lineWidth = 1;
    g.fillRect(-12, -8 * Math.abs(sc), 24, 16 * Math.abs(sc) + 1.2); g.strokeRect(-12, -8 * Math.abs(sc), 24, 16 * Math.abs(sc) + 1.2);
    if (sim.flash.spin > 0) glow(0, 0, 26, "#ffcf33", Math.min(1, sim.flash.spin * 2));
    g.restore();
    // the crate's door: stencilled, shaken by a hit, swung down flat once it is open
    var shake = crateShake > 0 && !calm ? Math.sin(now * 70) * 1.6 * Math.min(1, crateShake * 3) : 0;
    g.save(); g.translate(shake, 0);
    if (sim.door.off) {
      g.fillStyle = "#0a0806"; g.fillRect(163, 236, 48, 28);
      g.fillStyle = "rgba(139,90,43,0.9)"; g.fillRect(162.5, 264, 49, 5);
      glow(187, 252, 26, MEAN.lock, 0.3 + 0.2 * Math.sin(now * 8));
    } else {
      g.fillStyle = "rgba(0,0,0,0.4)"; g.fillRect(163.5, 262, 49, 7);
      var dg = g.createLinearGradient(0, 240, 0, 268); dg.addColorStop(0, "#d19a55"); dg.addColorStop(1, "#9c6630"); g.fillStyle = dg; g.fillRect(162.5, 240, 49, 26);
      g.strokeStyle = "rgba(60,32,10,0.7)"; g.lineWidth = 1; g.strokeRect(162.5, 240, 49, 26);
      g.beginPath(); g.moveTo(162.5, 240); g.lineTo(211.5, 266); g.moveTo(211.5, 240); g.lineTo(162.5, 266); g.strokeStyle = "rgba(60,32,10,0.35)"; g.stroke();
      label(g, "NEW IN BOX", 187, 249, 7.5, "rgba(40,18,4,0.9)"); label(g, "THIS WAY UP", 187, 258.5, 5.2, "rgba(40,18,4,0.7)");
      var need = sim.locks ? 2 : 3;      // hits still to go, as nails along the lid
      for (i = 0; i < need; i++) { g.beginPath(); g.arc(187 + (i - (need - 1) / 2) * 12, 243, 1.7, 0, TAU); g.fillStyle = i < sim.doorHits ? "#3a1c06" : "#f6efe2"; g.fill(); }
      if (sim.flash.door > 0) { g.fillStyle = "rgba(255,255,255," + Math.min(0.6, sim.flash.door * 2) + ")"; g.fillRect(162.5, 240, 49, 26); }
    }
    for (i = 0; i < sim.locks; i++) { var bx = 176 + i * 22, by = 229; g.beginPath(); g.arc(bx, by, 6, 0, TAU); g.fillStyle = "#8f99a5"; g.fill(); g.beginPath(); g.arc(bx - 1.8, by - 2, 1.9, 0, TAU); g.fillStyle = "#fff"; g.fill(); }
    g.restore();
    // the roadhouse sign, lit when it is open
    var open = sim.phase === "play" && (sim.roadhouseLit() || sim.extraLit || sim.mystery);
    g.save(); g.fillStyle = "#101820"; g.strokeStyle = open ? GOLD : "rgba(255,211,90,0.4)"; g.lineWidth = 1;
    g.beginPath(); if (g.roundRect) g.roundRect(216, 254, 40, 10, 2); else g.rect(216, 254, 40, 10); g.fill(); g.stroke();
    if (open) { g.shadowColor = GOLD; g.shadowBlur = 6; }
    label(g, "ROADHOUSE", 236, 259.5, 6.4, open ? GOLD : "rgba(255,211,90,0.5)"); g.restore();
    if (sim.held && !sim.held.crate) { g.beginPath(); g.arc(236, 234, 7.2, 0, TAU); g.fillStyle = "#59616c"; g.fill(); g.beginPath(); g.arc(234, 232, 2.4, 0, TAU); g.fillStyle = "#cfd6dd"; g.fill(); }
    if (sim.held && sim.held.crate) { g.beginPath(); g.arc(187, 248, 6.5, 0, TAU); g.fillStyle = "#8f99a5"; g.fill(); }
    // pop bumpers, as roadside reflector posts seen from above
    for (i = 0; i < BUMPERS.length; i++) {
      var x = BUMPERS[i][0], y = BUMPERS[i][1], f = Math.max(0, sim.flash.bump[i]) / 0.16, r = BUMP_R + f * 1.6;
      g.beginPath(); g.arc(x + 2, y + 4, r + 2, 0, TAU); g.fillStyle = "rgba(0,0,0,0.45)"; g.fill();
      g.beginPath(); g.arc(x, y, r + 2, 0, TAU); g.fillStyle = "#efe6d3"; g.fill();
      var bg = g.createRadialGradient(x - 4, y - 5, 1, x, y, r); bg.addColorStop(0, f > 0 ? "#fff3e0" : "#ff8a78"); bg.addColorStop(0.6, "#e0342a"); bg.addColorStop(1, "#7a120c");
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = bg; g.fill();
      g.beginPath(); g.arc(x, y, 6.5, 0, TAU); g.fillStyle = f > 0 ? "#fff" : CREAM; g.fill();
      g.beginPath(); g.arc(x, y, 3.4, 0, TAU); g.fillStyle = f > 0 ? "#ffd2a6" : "#16110a"; g.fill();
      if (f > 0) glow(x, y, 32, "#ff5a4a", 0.8 * f);
    }
    // slingshots kick
    for (i = 0; i < 2; i++) {
      var sf = Math.max(0, sim.flash.sling[i]) / 0.14; if (sf <= 0) continue;
      var m = i ? mir : id, nx = i ? -1 : 1, mx = (SL[0][0] + SL[2][0]) / 2, my = (SL[0][1] + SL[2][1]) / 2;
      g.beginPath(); g.moveTo(m(SL[0][0]), SL[0][1]); g.quadraticCurveTo(m(mx) + nx * 16 * sf, my - 8 * sf, m(SL[2][0]), SL[2][1]);
      g.strokeStyle = "#fff"; g.lineWidth = 3.4; g.lineCap = "round"; g.stroke();
      glow(m(mx), my, 36, PLASMA, 0.7 * sf);
    }
    // plunger
    var py = 700 + sim.charge * 16;
    g.fillStyle = "#39414b"; g.fillRect(370.5, py + 5, 5, 30);
    g.strokeStyle = "#aab4be"; g.lineWidth = 1.2; g.beginPath();
    for (var yy = py + 8; yy < 722; yy += 3.2) { g.moveTo(366.5, yy); g.lineTo(379.5, yy + 1.6); }
    g.stroke();
    g.fillStyle = "#d9dfe5"; g.fillRect(365, py, 16, 5.5); g.fillStyle = PLASMA; g.fillRect(365, py + 5.5, 16, 2);
    if (sim.charging) { g.fillStyle = rgba(PLASMA, 0.9); g.fillRect(388.5, 700 - 150 * sim.charge, 3, 150 * sim.charge); }
  }

  function drawBall(b, lift) {
    var g = ctx, sc = lift ? 1.12 : 1, s = ballSprite.width / k * sc, sp = Math.hypot(b.vx, b.vy);
    if (!lift && sp > 500) {
      for (var j = 3; j >= 1; j--) { g.beginPath(); g.arc(b.x - b.vx * 0.006 * j, b.y - b.vy * 0.006 * j, BR * (1 - j * 0.12), 0, TAU); g.fillStyle = "rgba(220,236,240," + (0.11 - j * 0.025) + ")"; g.fill(); }
    }
    g.beginPath(); g.ellipse(b.x + (lift ? 4 : 2), b.y + (lift ? 8 : 3.5), BR * 0.95, BR * 0.85, 0, 0, TAU); g.fillStyle = "rgba(0,0,0,0.38)"; g.fill();
    g.drawImage(ballSprite, b.x - s / 2, b.y - s / 2, s, s);
  }

  function drawFlipper(f) {
    var g = ctx, c = Math.cos(f.a), s = Math.sin(f.a), ex = f.px + c * f.len, ey = f.py + s * f.len, rb = f.rb, rt = f.rt;
    function shape() {
      var nx = -s, ny = c;
      g.beginPath();
      g.moveTo(f.px + nx * rb, f.py + ny * rb); g.lineTo(ex + nx * rt, ey + ny * rt);
      g.arc(ex, ey, rt, f.a + PI / 2, f.a - PI / 2, true);
      g.lineTo(f.px - nx * rb, f.py - ny * rb);
      g.arc(f.px, f.py, rb, f.a - PI / 2, f.a + PI / 2, true);
      g.closePath();
    }
    g.save(); g.translate(2, 4); shape(); g.fillStyle = "rgba(0,0,0,0.42)"; g.fill(); g.restore();
    shape(); g.fillStyle = f.upper ? GOLD : PLASMA; g.fill();
    g.save(); g.translate(f.px, f.py); g.scale(0.76, 0.76); g.translate(-f.px, -f.py);
    g.translate((ex - f.px) * 0.11, (ey - f.py) * 0.11);
    shape(); var fg = g.createLinearGradient(f.px, f.py - 8, f.px, f.py + 10); fg.addColorStop(0, "#fffaf0"); fg.addColorStop(1, "#d9cfbd"); g.fillStyle = fg; g.fill(); g.restore();
    g.beginPath(); g.arc(f.px, f.py, rb * 0.36, 0, TAU); g.fillStyle = "#6c7681"; g.fill();
    g.beginPath(); g.arc(f.px - 0.7, f.py - 0.7, 1.1, 0, TAU); g.fillStyle = "#fff"; g.fill();
  }

  function overlay() {
    var g = ctx, i;
    for (i = popups.length - 1; i >= 0; i--) {
      var p = popups[i], a = (now - p.at) / 1.0;
      if (a >= 1) { popups.splice(i, 1); continue; }
      g.globalAlpha = a < 0.7 ? 1 : (1 - a) / 0.3;
      g.font = '700 15px "Barlow Condensed", "Arial Narrow", sans-serif'; g.textAlign = "center"; g.textBaseline = "middle";
      var x = Math.max(44, Math.min(336, p.x)), y = p.y - 30 * a;
      g.lineWidth = 3.5; g.strokeStyle = "rgba(6,14,20,0.9)"; g.strokeText(p.text, x, y); g.fillStyle = "#fff6e6"; g.fillText(p.text, x, y);
      g.globalAlpha = 1;
    }
    // a callout: the big moments get a banner across the middle of the table
    if (callout && now < callout.until) {
      var t = now - callout.at, left = callout.until - now, al = Math.min(1, t / 0.12, left / 0.3), w = 250, h = callout.sub ? 62 : 44, y0 = 452;
      g.save(); g.globalAlpha = al; g.translate(187, y0); if (!calm) { var z = 1 + 0.25 * Math.max(0, 1 - t / 0.16); g.scale(z, z); }
      g.fillStyle = "rgba(6,12,16,0.88)"; g.strokeStyle = callout.hue; g.lineWidth = 1.6;
      g.beginPath(); if (g.roundRect) g.roundRect(-w / 2, -h / 2, w, h, 9); else g.rect(-w / 2, -h / 2, w, h); g.fill(); g.stroke();
      g.shadowColor = callout.hue; g.shadowBlur = 12;
      var fs = Math.min(26, 420 / Math.max(8, callout.text.length));
      label(g, callout.text, 0, callout.sub ? -9 : 1, fs, callout.hue, 0, doto(fs));
      g.shadowBlur = 0; if (callout.sub) label(g, callout.sub, 0, 17, 11, CREAM);
      g.restore();
    }
    if (sim.phase === "attract" || sim.phase === "over") {
      var over = sim.phase === "over", ww = 236, hh = over ? 86 : 70, yy = 452;
      g.fillStyle = "rgba(6,12,16,0.88)"; g.strokeStyle = rgba(PLASMA, 0.9); g.lineWidth = 1.5;
      g.beginPath(); if (g.roundRect) g.roundRect(187 - ww / 2, yy - hh / 2, ww, hh, 10); else g.rect(187 - ww / 2, yy - hh / 2, ww, hh); g.fill(); g.stroke();
      g.save(); g.shadowColor = rgba(PLASMA, 0.9); g.shadowBlur = 10;
      if (over) { label(g, "GAME OVER", 187, yy - 24, 16, PLASMA, 0, doto(16)); label(g, fmt(sim.score), 187, yy + 1, 24, PLASMA, 0, doto(24)); }
      else { label(g, "THE BIG LAP", 187, yy - 15, 24, PLASMA, 0, doto(24)); }
      g.restore();
      if (!over) label(g, "A LAP OF AUSTRALIA ON HIGHWAY ONE", 187, yy + 6, 9.5, rgba(CREAM, 0.85));
      if (Math.floor(now * 2) % 2 || now < 1) label(g, touch ? (over ? "TAP TO PLAY AGAIN" : "TAP TO START") : (over ? "PRESS SPACE TO PLAY AGAIN" : "PRESS SPACE OR TAP TO START"), 187, yy + (over ? 28 : 23), 11, CREAM);
    }
  }

  function frame() {
    var g = ctx, i, b;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.drawImage(base, 0, 0);
    tf(g);
    if (gi < 0.99) { g.save(); fieldPath(g); g.clip(); g.fillStyle = "rgba(0,0,0," + (0.45 * (1 - gi)) + ")"; g.fillRect(0, 0, W, H); g.restore(); }
    drawLights(); drawFixtures();
    for (i = 0; i < sim.balls.length; i++) { b = sim.balls[i]; if (b.st === 0 || (b.st === 2 && sim.staged && sim.staged.b === b)) drawBall(b, false); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(top, 0, 0);
    tf(g);
    for (i = 0; i < sim.flippers.length; i++) drawFlipper(sim.flippers[i]);
    for (i = 0; i < sim.balls.length; i++) { b = sim.balls[i]; if (b.st === 1) drawBall(b, true); }
    overlay();
  }

  /* ---------- size ---------- */
  function tf(g) { g.setTransform(k, 0, 0, k, wing * k, 0); }
  function resize() {
    var vh = (window.visualViewport ? window.visualViewport.height : window.innerHeight);
    var zoneW = zone.clientWidth, availH = vh - box.offsetHeight - 14;
    var sc = Math.max(0.5, Math.min(zoneW / (W + 40), availH / H, 1.12));
    var nw = Math.max(20, Math.min(114, Math.floor((zoneW / sc - W) / 2)));
    var tw = Math.floor(W * sc), ch = Math.floor(H * sc), cw = Math.round((W + 2 * nw) * sc);
    cv.style.width = cw + "px"; cv.style.height = ch + "px"; box.style.width = tw + "px";
    back.style.width = tw + "px"; back.style.left = Math.round((zoneW - cw) / 2 + nw * sc) + "px";
    var dpr = Math.min(window.devicePixelRatio || 1, 3), nk = Math.min(sc * dpr, 2.6);
    if (Math.abs(nk - k) < 0.001 && nw === wing && cv.width) return;
    k = nk; wing = nw;
    [cv, base, top].forEach(function (c) { c.width = Math.round((W + 2 * wing) * k); c.height = Math.round(H * k); });
    sim.setRamps(wing - 8, wing - 8);
    repaint();
  }
  function repaint() {
    var g = base.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, base.width, base.height); tf(g);
    g.save(); g.beginPath(); if (g.roundRect) g.roundRect(0, 0, W, H, [0, 0, 15, 15]); else g.rect(0, 0, W, H); g.clip(); drawBase(g); g.restore();
    g = top.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, top.width, top.height); tf(g); drawTop(g);
    makeBall();
  }

  /* ---------- controls ---------- */
  var KEYS = { ArrowLeft: 0, KeyZ: 0, ShiftLeft: 0, KeyA: 0, ArrowRight: 1, Slash: 1, ShiftRight: 1, KeyL: 1, KeyM: 1, Space: 2, ArrowDown: 2, Enter: 2 };
  var down = {}, pointers = {};
  function begin() {
    if (sim.phase === "attract" || sim.phase === "over") {
      var was = sim.phase; sim.press(true);
      if (sim.phase === "play" && was !== "play") { host.classList.add("live"); if (touch) setTimeout(function () { host.scrollIntoView({ block: "start", behavior: "smooth" }); }, 30); }
      return true;
    }
    return false;
  }
  window.addEventListener("keydown", function (e) {
    var a = KEYS[e.code]; if (a == null || e.metaKey || e.ctrlKey || e.altKey) return;
    var tag = (e.target && e.target.tagName) || ""; if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag)) return;
    e.preventDefault(); if (down[e.code]) return; down[e.code] = true; touch = false; pointer = false; audio();
    if (begin()) return;
    if (a === 2) sim.press(true); else sim.flip(a, true);
  });
  window.addEventListener("keyup", function (e) {
    var a = KEYS[e.code]; if (a == null || !down[e.code]) return; down[e.code] = false;
    if (a === 2) sim.press(false); else { var still = false; for (var c in down) if (down[c] && KEYS[c] === a) still = true; if (!still) sim.flip(a, false); }
  });
  zone.addEventListener("pointerdown", function (e) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    touch = e.pointerType !== "mouse"; pointer = true; audio();
    if (sim.phase === "attract" || sim.phase === "over") return;
    var r = cv.getBoundingClientRect(), side = e.clientX < r.left + r.width * ((wing + CX) / (W + 2 * wing)) ? 0 : 1;
    pointers[e.pointerId] = side; e.preventDefault();
    try { zone.setPointerCapture(e.pointerId); } catch (x) {}
    if (sim.waiting()) sim.press(true);
    sim.flip(side, true);
  });
  function lift(e) {
    var side = pointers[e.pointerId]; if (side == null) return; delete pointers[e.pointerId];
    var still = false, any = false; for (var pid in pointers) { any = true; if (pointers[pid] === side) still = true; }
    if (!still) sim.flip(side, false);
    if (!any) sim.press(false);
  }
  zone.addEventListener("pointerup", lift); zone.addEventListener("pointercancel", lift);
  zone.addEventListener("click", function () { audio(); begin(); });
  zone.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  window.addEventListener("blur", function () { sim.flip(0, false); sim.flip(1, false); sim.press(false); down = {}; pointers = {}; });
  function paintSnd() { sndBtn.textContent = muted ? "Sound is off" : "Sound is on"; sndBtn.setAttribute("aria-pressed", String(!muted)); }
  sndBtn.addEventListener("click", function () { muted = !muted; if (muted) wireSound(false, 0); try { localStorage.setItem("ptw-table-mute", muted ? "1" : "0"); } catch (e) {} paintSnd(); if (!muted) { audio(); SND.inlane(); } });
  paintSnd();

  /* ---------- go ---------- */
  var last = 0;
  function loop(ts) {
    var dt = last ? Math.min(0.05, (ts - last) / 1000) : 0; last = ts; now += dt;
    sim.update(dt);
    outFlash[0] -= dt; outFlash[1] -= dt; if (crateShake > 0) crateShake -= dt;
    gi += (1 - gi) * Math.min(1, dt * 2.2);
    var riding = 0, fastest = 0;
    for (var j = 0; j < sim.balls.length; j++) { var rb = sim.balls[j]; if (rb.st === 1 && rb.d > sim.ramps[rb.path].len[sim.ramps[rb.path].plastic]) { riding++; fastest = Math.max(fastest, rb.sp); } }
    wireSound(riding > 0 && sim.phase === "play", fastest);
    var ev = sim.events; for (var i = 0; i < ev.length; i++) onEvent(ev[i]); ev.length = 0;
    paintDisplay(); frame();
    requestAnimationFrame(loop);
  }
  resize();
  window.addEventListener("resize", resize);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", resize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () {
    Promise.all([document.fonts.load('700 12px "Barlow Condensed"'), document.fonts.load('900 14px "Doto"')]).then(repaint, repaint);
  });
  window.PTWGame = { sim: sim, repaint: repaint, tap: function () { return AC ? { ctx: AC, master: master } : null; } };
  requestAnimationFrame(loop);
})();
