/* Out the back: drawing, sound and controls for the table in table.js. */
(function () {
  "use strict";
  var T = window.PTWTable, host = document.getElementById("pin");
  if (!T || !host) return;
  var W = T.W, H = T.H, CX = T.CX, CY = T.CY, RO = T.RO, RI = T.RI, BR = T.BR, SHOTS = T.SHOTS, LANES = T.LANES, BUMPERS = T.BUMPERS, BUMP_R = T.BUMP_R, SL = T.SL;
  var PLASMA = "#ff7a1a", CREAM = "#f6efe2", TAU = Math.PI * 2;

  host.innerHTML =
    '<div class="pin-box"><div class="pin-row"><span class="pin-ball"></span><b class="pin-score">0</b><span class="pin-best"></span></div>' +
    '<div class="pin-msg" aria-live="polite"></div></div>' +
    '<div class="pin-zone"><div class="pin-back"></div><canvas class="pin-table" aria-label="A pinball table"></canvas></div>' +
    '<p class="pin-foot"><button type="button" class="pin-snd"></button></p>';
  var $ = function (c) { return host.querySelector(c); };
  var box = $(".pin-box"), elBall = $(".pin-ball"), elScore = $(".pin-score"), elBest = $(".pin-best"), elMsg = $(".pin-msg");
  var zone = $(".pin-zone"), back = $(".pin-back"), cv = $(".pin-table"), sndBtn = $(".pin-snd"), ctx = cv.getContext("2d");
  var base = document.createElement("canvas"), top = document.createElement("canvas"), ballSprite = document.createElement("canvas");

  var sim = new T.Sim({ seed: (Date.now() & 0xffff) + 1 });
  var best = 0, muted = false, touch = false, pointer = false;
  try { best = +localStorage.getItem("ptw-table-best") || 0; muted = localStorage.getItem("ptw-table-mute") === "1"; } catch (e) {}
  var wing = 20, outFlash = [0, 0];      // wing: room each side of the cabinet, where the ramps hang out over the page
  var k = 1, now = 0, popups = [], flashAll = 0, shown = -1, msg = { text: "", until: 0, prio: 0 };
  var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function fmt(n) { return Math.round(n).toLocaleString("en-AU"); }
  function rgba(hex, a) { var n = parseInt(hex.slice(1), 16); return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + a + ")"; }
  function mir(x) { return 374 - x; }

  /* ---------- sound ---------- */
  var AC = null, master = null, noiseBuf = null, lastKnock = 0;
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
  // A ball on the wire: steel rolling on steel. Noise through three ringing filters, with a
  // rattle on top, running for as long as a ball is out on a ramp and pitched by its speed.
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
      var am = a.createGain(); am.gain.value = 0.46;
      var lfo = a.createOscillator(), depth = a.createGain(); lfo.type = "sawtooth"; lfo.frequency.value = 46; depth.gain.value = 0.44;
      lfo.connect(depth); depth.connect(am.gain);
      var lfo2 = a.createOscillator(), depth2 = a.createGain(); lfo2.type = "square"; lfo2.frequency.value = 17; depth2.gain.value = 0.2;   // an uneven second knock
      lfo2.connect(depth2); depth2.connect(am.gain); lfo2.start();
      var bands = [[2950, 18, 1], [4550, 24, 0.85], [6900, 16, 0.6]].map(function (f) {
        var bp = a.createBiquadFilter(), g = a.createGain(); bp.type = "bandpass"; bp.frequency.value = f[0]; bp.Q.value = f[1]; g.gain.value = f[2];
        src.connect(bp); bp.connect(g); g.connect(am); return { bp: bp, f: f[0] };
      });
      var air = a.createBiquadFilter(), airG = a.createGain(); air.type = "highpass"; air.frequency.value = 6500; airG.gain.value = 0.035;
      src.connect(air); air.connect(airG); airG.connect(am);
      am.connect(out); out.connect(master); src.start(); lfo.start();
      wire = { out: out, bands: bands, lfo: lfo, lfo2: lfo2 };
    }
    var t = a.currentTime, pitch = 0.78 + 0.4 * Math.min(1, speed / 780);
    wire.out.gain.setTargetAtTime(on ? 1.5 : 0, t, on ? 0.03 : 0.05);
    if (on) {
      wire.bands.forEach(function (b) { b.bp.frequency.setTargetAtTime(b.f * pitch, t, 0.05); });
      wire.lfo.frequency.setTargetAtTime(30 + 40 * Math.min(1, speed / 780), t, 0.05);
      wire.lfo2.frequency.setTargetAtTime(11 + 13 * Math.min(1, speed / 780), t, 0.05);
    }
  }
  function notes(type, list, gap, dur, vol) { list.forEach(function (f, i) { tone(type, f, 0, dur, vol, i * gap); }); }
  var SND = {
    flip: function () { hiss(0.035, 0.3, 1500); tone("square", 130, 55, 0.05, 0.1); },
    launch: function () { tone("sawtooth", 80, 300, 0.2, 0.16); hiss(0.12, 0.2, 700); },
    bumper: function () { tone("triangle", 560, 170, 0.1, 0.34); hiss(0.04, 0.2, 2600); },
    sling: function () { tone("square", 340, 150, 0.07, 0.13); hiss(0.03, 0.18, 2000); },
    knock: function (e) { if (now - lastKnock < 0.07) return; lastKnock = now; hiss(0.025, Math.min(0.14, e.v / 7000), 800); },
    drop: function () { tone("square", 720, 280, 0.09, 0.16); hiss(0.03, 0.15, 1200); },
    lane: function () { tone("sine", 1320, 0, 0.09, 0.2); },
    lanes: function () { notes("triangle", [880, 1108, 1320, 1760], 0.07, 0.14, 0.2); },
    inlane: function () { tone("sine", 990, 0, 0.07, 0.14); },
    outlane: function () { tone("sawtooth", 320, 80, 0.4, 0.16); },
    shot: function (e) { notes("triangle", e.fresh ? [660, 880, 1320] : [660, 990], 0.08, 0.16, 0.24); if (e.i === 1 || e.i === 3) tone("sine", 320, 1300, 0.45, 0.08); },
    ready: function () { notes("square", [523, 659, 784, 1047, 1319], 0.09, 0.16, 0.14); },
    multiball: function () { notes("square", [392, 523, 659, 784, 1047, 784, 1047, 1319, 1568], 0.1, 0.2, 0.15); },
    jackpot: function () { notes("square", [784, 988, 1175, 1568, 1976], 0.06, 0.14, 0.16); },
    skill: function () { notes("triangle", [1047, 1319, 1568, 2093], 0.07, 0.14, 0.2); },
    tour: function () { notes("triangle", [523, 659, 784, 1047, 1319, 1568, 2093], 0.08, 0.18, 0.2); },
    bank: function () { notes("square", [440, 660], 0.08, 0.12, 0.13); },
    eject: function () { tone("square", 110, 50, 0.09, 0.26); hiss(0.05, 0.2, 500); },
    drain: function () { tone("sine", 420, 60, 0.8, 0.28); },
    bonus: function () { notes("square", [660, 660, 660, 880], 0.14, 0.1, 0.1); },
    rampout: function () { tone("triangle", 2100, 900, 0.07, 0.16); hiss(0.05, 0.22, 3200); tone("square", 150, 70, 0.06, 0.1, 0.02); },
    saved: function () { notes("triangle", [784, 1047, 1319], 0.07, 0.14, 0.2); },
    over: function () { notes("triangle", [392, 330, 262, 196], 0.26, 0.4, 0.22); },
    start: function () { notes("triangle", [523, 784, 1047], 0.09, 0.16, 0.2); },
    multiend: function () { tone("sine", 600, 200, 0.4, 0.14); }
  };

  /* ---------- the display ---------- */
  function say(text, secs, prio) {
    prio = prio || 1;
    if (now < msg.until && prio < msg.prio) return;
    msg = { text: text, until: now + (secs || 2.2), prio: prio };
  }
  function status() {
    if (sim.phase === "attract") return touch ? "TAP THE TABLE TO START" : "PRESS SPACE OR TAP TO START";
    if (sim.phase === "over") return "GAME OVER · " + (touch ? "TAP TO PLAY AGAIN" : "SPACE TO PLAY AGAIN");
    if (sim.waiting()) return pointer ? "HOLD TO PULL BACK · LET GO TO LAUNCH" : "HOLD SPACE · LET GO TO LAUNCH";
    if (sim.mode === "multi") return "MULTIBALL · EVERY SHOT IS A JACKPOT";
    if (sim.mode === "ready") return "THURSDAY IS READY · SHOOT THE CENTRE";
    var n = sim.got.filter(Boolean).length;
    return "LIGHT ALL FIVE FOR THURSDAY · " + n + " OF 5";
  }
  function paintDisplay() {
    if (sim.score !== shown) { shown = sim.score; elScore.textContent = fmt(shown); }
    var b = sim.phase === "attract" ? "3 BALLS" : sim.phase === "over" ? "GAME OVER" : "BALL " + sim.ball + " OF 3";
    if (elBall.textContent !== b) elBall.textContent = b;
    var bs = "BEST " + fmt(Math.max(best, 0));
    if (elBest.textContent !== bs) elBest.textContent = bs;
    var m = now < msg.until ? msg.text : status();
    if (elMsg.textContent !== m) elMsg.textContent = m;
  }

  function onEvent(e) {
    var s = SND[e.type]; if (s) s(e);
    switch (e.type) {
      case "serve": if (e.ball > 1) say("BALL " + e.ball, 1.6, 1); break;
      case "shot": say(e.name + (e.boosted ? " · DOUBLE" : "") + (e.combo > 1 ? " · COMBO X" + e.combo : "") + (e.fresh ? " · " + sim.got.filter(Boolean).length + " OF 5" : ""), 2, 2); break;
      case "ready": say("THURSDAY IS READY · SHOOT THE CENTRE", 4, 3); flashAll = 0.5; break;
      case "multiball": say("THURSDAY MULTIBALL", 4, 4); flashAll = 1; break;
      case "jackpot": say("JACKPOT " + fmt(e.pts), 2.2, 3); flashAll = 0.5; break;
      case "multiend": say("BACK TO ONE BALL · START AGAIN", 2.6, 3); break;
      case "skill": say("SKILL SHOT 15,000", 2.4, 3); break;
      case "lanes": say("M·A·P · BONUS X" + e.x, 2.4, 2); break;
      case "tour": say("AROUND AUSTRALIA 40,000", 3, 3); flashAll = 0.6; break;
      case "bank": say("THE CENTRE IS OPEN", 2, 1); break;
      case "outlane": say(e.side ? "GONE TO JUNK MAIL" : "GONE TO SPAM", 1.8, 2); outFlash[e.side] = 0.9; break;
      case "saved": say("BALL SAVED", 1.8, 4); break;
      case "bonus": say("BONUS " + fmt(e.base) + (e.x > 1 ? " X" + e.x : "") + " = " + fmt(e.total), 2.4, 5); break;
      case "points": popups.push({ x: e.x, y: e.y, text: fmt(e.pts), at: now }); break;
      case "over":
        if (e.score > best) { best = e.score; try { localStorage.setItem("ptw-table-best", best); } catch (x) {} say("NEW BEST " + fmt(best), 5, 6); }
        host.classList.remove("live");
        break;
    }
  }

  /* ---------- static art ---------- */
  var AUS = [[142.5, -10.7], [143.5, -14], [145.3, -15], [146, -18.5], [148.5, -20.3], [150.8, -23], [153, -25.5], [153.6, -28.5], [152.5, -32.5], [151.2, -34], [150, -37.2], [148, -37.9], [146.3, -39], [144.7, -38.3], [143.5, -38.8], [140.5, -38], [139.5, -35.8], [138, -35.6], [138.2, -33], [136.5, -35], [135.5, -34.7], [134, -32.8], [131, -31.5], [128, -32], [124, -33], [120, -33.9], [117.9, -35.1], [115, -34.3], [115.7, -31.9], [114, -27.5], [113.5, -24.5], [114.2, -21.8], [117, -20.6], [121, -19.5], [122.3, -17], [124.5, -16.2], [126.5, -14], [128.5, -14.8], [129.6, -14.9], [130.8, -12.4], [132.5, -11.3], [135.5, -12], [136.8, -12.3], [135.8, -14.8], [137.5, -16], [139.5, -17.5], [141, -16], [141.6, -13]];
  var TAS = [[144.7, -40.7], [148.2, -40.8], [148.3, -42.2], [147, -43.6], [145.8, -43.2], [145.2, -42]];
  var PINS = [[115.9, -31.9], [130.8, -12.5], [153, -27.5], [151.2, -33.9], [148.4, -35.9], [145, -37.8], [147.3, -42.9], [138.6, -34.9]];
  function geo(p) { return [104 + (p[0] - 113.5) * 4.1, 356 + (-10.7 - p[1]) * 4.5]; }

  function fieldPath(g) {
    g.beginPath(); g.moveTo(14, H); g.lineTo(14, CY); g.arc(CX, CY, RO, Math.PI, 1.5 * Math.PI);
    for (var i = 44; i >= 0; i--) { var th = (Math.PI / 2) * i / 44, r = 199 - 26 * i / 44; g.lineTo(CX + r * Math.cos(th), CY - r * Math.sin(th)); }
    g.lineTo(386, H); g.closePath();
  }
  function islandPath(g) {
    g.beginPath(); g.moveTo(40, 290); g.lineTo(40, CY); g.arc(CX, CY, RI, Math.PI, Math.PI + 1.105);
    g.lineTo(114, 240); g.lineTo(82, 240); g.lineTo(82, 272); g.lineTo(76, 306); g.lineTo(60, 346); g.closePath();
  }
  function poly(g, pts) { g.beginPath(); pts.forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }); g.closePath(); }
  function arrowPath(g, s) {
    // the orbit arrows are slimmer: they sit in a narrow lane mouth, between the wall and the ramp wire
    var w = s.key.indexOf("orbit") === 0 ? 7.5 : 9;
    g.save(); g.translate(s.ax, s.ay);
    g.beginPath(); g.moveTo(0, -12); g.lineTo(w, 8); g.lineTo(0, 3.5); g.lineTo(-w, 8); g.closePath(); g.restore();
  }
  function envelopePath(g) { g.beginPath(); g.rect(176, 323, 22, 14); g.moveTo(176, 323); g.lineTo(187, 332); g.lineTo(198, 323); }
  function plastic(g, draw, tint) {
    g.save(); draw(g);
    var gr = g.createLinearGradient(0, 40, 0, 350); gr.addColorStop(0, "#2b2145"); gr.addColorStop(1, "#191229");
    g.fillStyle = gr; g.fill(); g.clip();
    g.strokeStyle = "rgba(255,255,255,0.035)"; g.lineWidth = 3;
    for (var d = -400; d < 800; d += 11) { g.beginPath(); g.moveTo(d, 0); g.lineTo(d + 400, 400); g.stroke(); }
    draw(g); g.strokeStyle = rgba(tint || PLASMA, 0.8); g.lineWidth = 5; g.stroke();
    g.restore();
  }
  function label(g, text, x, y, size, col, rot, font) {
    g.save(); g.translate(x, y); if (rot) g.rotate(rot);
    g.font = (font || '700 ' + size + 'px "Barlow Condensed", "Arial Narrow", sans-serif');
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = col; g.fillText(text, 0, 0); g.restore();
  }

  function drawBase(g) {
    var i, w;
    g.fillStyle = "#0b0810"; g.fillRect(0, 0, W, H);
    // playfield
    g.save(); fieldPath(g);
    var gr = g.createRadialGradient(187, 400, 30, 187, 400, 470);
    gr.addColorStop(0, "#3a2f6b"); gr.addColorStop(0.55, "#221a44"); gr.addColorStop(1, "#110c22");
    g.fillStyle = gr; g.fill(); g.clip();
    // the fan: a ray from the flippers to each shot
    SHOTS.forEach(function (s) {
      var ox = 187, oy = 628, dx = s.ax - ox, dy = s.ay - oy, len = Math.hypot(dx, dy), px = -dy / len, py = dx / len;
      // each ray brightens toward its shot, then fades out past the arrow instead of stopping square
      var orbit = s.key.indexOf("orbit") === 0, ext = orbit ? 22 : 40, hw = orbit ? 12 : 19;
      var ray = g.createLinearGradient(ox, oy, s.ax + dx / len * ext, s.ay + dy / len * ext), at = len / (len + ext);
      ray.addColorStop(0, rgba(s.hue, 0)); ray.addColorStop(0.55 * at, rgba(s.hue, 0.1)); ray.addColorStop(at, rgba(s.hue, 0.32)); ray.addColorStop(1, rgba(s.hue, 0));
      g.fillStyle = ray;
      poly(g, [[ox + px * 4, oy + py * 4], [s.ax + px * hw, s.ay + py * hw], [s.ax + dx / len * ext + px * hw, s.ay + dy / len * ext + py * hw], [s.ax + dx / len * ext - px * hw, s.ay + dy / len * ext - py * hw], [s.ax - px * hw, s.ay - py * hw], [ox - px * 4, oy - py * 4]]);
      g.fill();
    });
    // dots, a nod to the display out the front
    g.fillStyle = "rgba(255,255,255,0.05)";
    for (var y = 20; y < H; y += 9) for (var x = 18 + (y % 18 ? 4.5 : 0); x < 390; x += 9) g.fillRect(x, y, 1.2, 1.2);
    // Australia
    g.save();
    g.shadowColor = rgba(PLASMA, 0.7); g.shadowBlur = 12;
    [AUS, TAS].forEach(function (shape) {
      poly(g, shape.map(geo)); g.fillStyle = "rgba(255,122,26,0.13)"; g.fill();
      g.strokeStyle = rgba(PLASMA, 0.85); g.lineWidth = 1.4; g.lineJoin = "round"; g.stroke();
    });
    g.restore();
    // shooter lane floor
    var lg = g.createLinearGradient(360, 0, 386, 0); lg.addColorStop(0, "rgba(0,0,0,0.45)"); lg.addColorStop(0.5, "rgba(0,0,0,0.15)"); lg.addColorStop(1, "rgba(0,0,0,0.45)");
    g.fillStyle = lg; g.fillRect(360, CY, 26, H);
    // top lane and pop bumper floor
    var tg = g.createRadialGradient(187, 130, 10, 187, 130, 110); tg.addColorStop(0, "rgba(255,122,26,0.2)"); tg.addColorStop(1, "rgba(255,122,26,0)");
    g.fillStyle = tg; g.fillRect(100, 20, 180, 230);
    // lane guides painted on the field
    g.strokeStyle = "rgba(246,239,226,0.16)"; g.lineWidth = 1; g.setLineDash([3, 5]);
    g.beginPath(); g.arc(CX, CY, 160, Math.PI, TAU); g.moveTo(27, CY); g.lineTo(27, 330); g.moveTo(347, CY); g.lineTo(347, 330); g.stroke(); g.setLineDash([]);
    g.restore();

    // the outlanes: where mail goes to die
    [[27, "SPAM FOLDER"], [347, "JUNK MAIL"]].forEach(function (o) {
      var og = g.createLinearGradient(0, 520, 0, H); og.addColorStop(0, "rgba(192,37,79,0)"); og.addColorStop(0.55, "rgba(192,37,79,0.4)"); og.addColorStop(0.9, "rgba(10,4,12,0.95)");
      g.fillStyle = og; g.fillRect(o[0] - 13, 520, 26, H - 520);
      label(g, o[1], o[0], 606, 10, rgba(CREAM, 0.9), Math.PI / 2);
      g.beginPath(); g.moveTo(o[0] - 5, 652); g.lineTo(o[0], 660); g.lineTo(o[0] + 5, 652); g.strokeStyle = rgba(CREAM, 0.7); g.lineWidth = 1.4; g.stroke();
    });

    // plastics
    plastic(g, islandPath);
    g.save(); g.translate(374, 0); g.scale(-1, 1); plastic(g, islandPath); g.restore();
    label(g, "PINBALL", 80, 134, 19, rgba(CREAM, 0.9), -1.25);
    label(g, "THIS WEEK", 293, 130, 19, rgba(CREAM, 0.9), 1.25);
    plastic(g, function (g) { poly(g, [[160, 264], [160, 228], [187, 214], [214, 228], [214, 264]]); }, "#c79bff");
    [0, 1].forEach(function (s) {
      var m = s ? mir : function (x) { return x; };
      poly(g, SL.map(function (p) { return [m(p[0]), p[1]]; }));
      var sg = g.createLinearGradient(m(SL[0][0]), SL[0][1], m(SL[2][0] - 5), SL[2][1] - 6); sg.addColorStop(0, "#ff9440"); sg.addColorStop(1, "#c24a00");
      g.fillStyle = sg; g.fill();
      poly(g, [[m(SL[0][0] + 5), SL[0][1] + 17], [m(SL[1][0] + 5), SL[1][1] - 4], [m(SL[2][0] - 12), SL[2][1] - 8]]); g.fillStyle = "rgba(20,10,30,0.35)"; g.fill();
    });
    // the cup
    var hg = g.createRadialGradient(187, 240, 1, 187, 242, 14); hg.addColorStop(0, "#000"); hg.addColorStop(0.75, "#0a0612"); hg.addColorStop(1, "#3b2f5c");
    g.beginPath(); g.arc(187, 242, 13, 0, TAU); g.fillStyle = hg; g.fill();
    g.strokeStyle = "rgba(190,200,215,0.7)"; g.lineWidth = 1.2; g.stroke();

    // rails
    var rails = new Path2D(), gate = new Path2D(), rubber = new Path2D();
    sim.walls.forEach(function (w) {
      if (w.drop != null || w.plunger || w.t === 2) return;
      var p = w.gate ? gate : w.sling != null ? rubber : rails;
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
    // posts
    sim.walls.forEach(function (w) {
      if (w.t !== 2 || w.bumper != null) return;
      g.beginPath(); g.arc(w.cx + 0.8, w.cy + 1.6, w.r + 0.6, 0, TAU); g.fillStyle = "rgba(0,0,0,0.45)"; g.fill();
      g.beginPath(); g.arc(w.cx, w.cy, w.r + 0.4, 0, TAU); g.fillStyle = "#efe6d3"; g.fill();
      g.beginPath(); g.arc(w.cx, w.cy, w.r * 0.5, 0, TAU); g.fillStyle = "#7d8792"; g.fill();
      g.beginPath(); g.arc(w.cx - 0.6, w.cy - 0.6, w.r * 0.22, 0, TAU); g.fillStyle = "#fff"; g.fill();
    });

    // inserts, unlit
    SHOTS.forEach(function (s) {
      arrowPath(g, s); g.fillStyle = rgba(s.hue, 0.16); g.fill(); g.strokeStyle = rgba(s.hue, 0.55); g.lineWidth = 1; g.stroke();
      label(g, s.name, s.key === "orbitL" ? 91 : s.key === "orbitR" ? 291 : s.ax, s.key.indexOf("orbit") === 0 ? s.ay + 2 : s.ay + 19, 9.5, rgba(CREAM, 0.8));
    });
    envelopePath(g); g.fillStyle = "rgba(246,239,226,0.08)"; g.fill(); g.strokeStyle = "rgba(246,239,226,0.45)"; g.lineWidth = 1; g.stroke();
    for (i = 0; i < 3; i++) { g.beginPath(); g.arc(LANES[i], 72, 9, 0, TAU); g.fillStyle = "rgba(255,201,74,0.12)"; g.fill(); g.strokeStyle = "rgba(255,201,74,0.5)"; g.lineWidth = 1; g.stroke(); }
    for (i = 0; i < 5; i++) { g.beginPath(); g.arc(151 + i * 18, 594, 7, 0, TAU); g.fillStyle = "rgba(246,239,226,0.07)"; g.fill(); g.strokeStyle = "rgba(246,239,226,0.35)"; g.lineWidth = 0.8; g.stroke(); }
    PINS.forEach(function (p) { var q = geo(p); g.beginPath(); g.arc(q[0], q[1], 3.4, 0, TAU); g.fillStyle = "#150f24"; g.fill(); g.strokeStyle = rgba(PLASMA, 0.7); g.lineWidth = 1; g.stroke(); });
  }

  function drawTop(g) {
    g.lineCap = "round"; g.lineJoin = "round";
    [0, 1].forEach(function (side) {
      var path = sim.ramps[side], pts = path.p, m = side ? mir : function (x) { return x; }, hue = side ? SHOTS[3].hue : SHOTS[1].hue, i;
      // One centre line from the mouth to the inlane, with a half-width at each point: wide for the
      // plastic, narrowing through a funnel to the wire, so the ramp's edges run on as the two rails.
      var c = [[m(98), 304, 15.5]], WIRE = 4.2, FUN = 8;
      for (i = 0; i <= path.plastic; i++) c.push([pts[i][0], pts[i][1], 15.5]);
      var from = c.length - 1;
      for (i = 1; i <= FUN; i++) { var u = i / FUN, e = u * u * (3 - 2 * u); c.push([m(80 - 26 * u), 240, 15.5 - (15.5 - WIRE) * e]); }
      var funnel = c.length - 1;
      for (i = path.plastic + 1; i < pts.length; i++) c.push([pts[i][0], pts[i][1], WIRE]);
      var L = [], R = [];
      for (i = 0; i < c.length; i++) {
        var p0 = c[Math.max(0, i - 1)], p1 = c[Math.min(c.length - 1, i + 1)], tx = p1[0] - p0[0], ty = p1[1] - p0[1], tl = Math.hypot(tx, ty) || 1;
        L.push([c[i][0] - ty / tl * c[i][2], c[i][1] + tx / tl * c[i][2]]); R.push([c[i][0] + ty / tl * c[i][2], c[i][1] - tx / tl * c[i][2]]);
      }
      // the plastic, mouth to the end of the funnel
      var shell = new Path2D(), edges = new Path2D(), shine = new Path2D();
      for (i = 0; i <= funnel; i++) { if (i) { shell.lineTo(L[i][0], L[i][1]); edges.lineTo(L[i][0], L[i][1]); shine.lineTo(c[i][0], c[i][1]); } else { shell.moveTo(L[i][0], L[i][1]); edges.moveTo(L[i][0], L[i][1]); shine.moveTo(c[i][0], c[i][1]); } }
      for (i = funnel; i >= 0; i--) shell.lineTo(R[i][0], R[i][1]);
      shell.closePath();
      for (i = 0; i <= funnel; i++) { if (i) edges.lineTo(R[i][0], R[i][1]); else edges.moveTo(R[i][0], R[i][1]); }
      g.save(); g.translate(2, 4); g.fillStyle = "rgba(0,0,0,0.3)"; g.fill(shell); g.restore();
      g.globalCompositeOperation = "destination-out"; g.fillStyle = "#000"; g.fill(shell);
      g.globalCompositeOperation = "source-over"; g.fillStyle = rgba(hue, 0.3); g.fill(shell);
      g.lineCap = "butt"; g.strokeStyle = "rgba(255,255,255,0.13)"; g.lineWidth = 5; g.stroke(shine);
      g.lineCap = "round"; g.strokeStyle = rgba(hue, 0.95); g.lineWidth = 2; g.stroke(edges);
      // the wire: the rails pick up at the turn, close in through the funnel, and run round the helix and home
      var a = new Path2D(), b = new Path2D(), ties = new Path2D(), run = 0, next = 0;
      for (i = from; i < c.length; i++) {
        if (i > from) { a.lineTo(L[i][0], L[i][1]); b.lineTo(R[i][0], R[i][1]); run += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); }
        else { a.moveTo(L[i][0], L[i][1]); b.moveTo(R[i][0], R[i][1]); }
        if (i >= funnel && run >= next) {
          ties.moveTo(c[i][0] + (L[i][0] - c[i][0]) * 1.25, c[i][1] + (L[i][1] - c[i][1]) * 1.25); ties.lineTo(c[i][0] + (R[i][0] - c[i][0]) * 1.25, c[i][1] + (R[i][1] - c[i][1]) * 1.25);
          next = run + 62;
        }
      }
      var end = c[c.length - 1], stop = new Path2D();
      // the wire ends open: each rail kicks outward, with a last tie just above
      stop.moveTo(end[0] - WIRE, end[1]); stop.quadraticCurveTo(end[0] - WIRE, end[1] + 5, end[0] - WIRE - 4.5, end[1] + 7);
      stop.moveTo(end[0] + WIRE, end[1]); stop.quadraticCurveTo(end[0] + WIRE, end[1] + 5, end[0] + WIRE + 4.5, end[1] + 7);
      stop.moveTo(end[0] - WIRE * 1.25, end[1] - 10); stop.lineTo(end[0] + WIRE * 1.25, end[1] - 10);
      [a, b, stop].forEach(function (w) { g.save(); g.translate(3, 7); g.strokeStyle = "rgba(20,10,30,0.13)"; g.lineWidth = 2; g.stroke(w); g.restore(); });
      [a, b, ties, stop].forEach(function (w) { g.strokeStyle = "rgba(40,32,54,0.85)"; g.lineWidth = w === ties ? 1.8 : 2.2; g.stroke(w); });
      [a, b, ties, stop].forEach(function (w) { g.strokeStyle = "#eef2f5"; g.lineWidth = w === ties ? 0.7 : 1; g.stroke(w); });
    });
    // apron: the outlanes run past it, open to the bottom
    var ap = [[40, 613.5], [120, 634.5], [123, 654], [152, 694], [187, 704], [222, 694], [251, 654], [254, 634.5], [334, 613.5], [334, H], [40, H]];
    g.save(); g.shadowColor = "rgba(0,0,0,0.6)"; g.shadowBlur = 10; g.shadowOffsetY = -2;
    poly(g, ap); var ag = g.createLinearGradient(0, 610, 0, H); ag.addColorStop(0, "#231a36"); ag.addColorStop(1, "#0d0915"); g.fillStyle = ag; g.fill(); g.restore();
    g.beginPath(); ap.slice(0, 9).forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    g.strokeStyle = rgba(PLASMA, 0.75); g.lineWidth = 1.3; g.stroke();
    g.save(); g.shadowColor = rgba(PLASMA, 0.8); g.shadowBlur = 8;
    label(g, "PINBALL", 82, 690, 14, PLASMA, 0, '900 14px "Doto", monospace');
    label(g, "THIS WEEK", 292, 690, 14, PLASMA, 0, '900 14px "Doto", monospace');
    g.restore();
  }

  function makeBall() {
    var s = Math.ceil((BR * 2 + 4) * k); ballSprite.width = ballSprite.height = s;
    var g = ballSprite.getContext("2d"), c = s / 2, r = BR * k;
    var gr = g.createRadialGradient(c - r * 0.38, c - r * 0.42, r * 0.05, c, c, r);
    gr.addColorStop(0, "#ffffff"); gr.addColorStop(0.25, "#e6eaef"); gr.addColorStop(0.6, "#9aa4b0"); gr.addColorStop(0.9, "#4a525d"); gr.addColorStop(1, "#2a3038");
    g.beginPath(); g.arc(c, c, r, 0, TAU); g.fillStyle = gr; g.fill();
    g.beginPath(); g.arc(c + r * 0.3, c + r * 0.38, r * 0.45, 0, TAU); g.fillStyle = "rgba(255,160,90,0.14)"; g.fill();
  }

  var glows = {};
  function glow(x, y, r, col, a) {
    var s = glows[col];
    if (!s) {
      s = glows[col] = document.createElement("canvas"); s.width = s.height = 64;
      var c = s.getContext("2d"), gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(0.3, rgba(col, 0.55)); gr.addColorStop(1, rgba(col, 0));
      c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
    }
    ctx.globalAlpha = a; ctx.globalCompositeOperation = "lighter";
    ctx.drawImage(s, x - r, y - r, r * 2, r * 2);
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
  }

  /* ---------- each frame ---------- */
  function lights() {
    var i, g = ctx, t = now, attract = sim.phase === "attract" || sim.phase === "over";
    for (i = 0; i < 5; i++) {
      var s = SHOTS[i], a;
      if (attract) a = (Math.floor(t * 5) % 5 === i) ? 1 : 0;
      else if (sim.flash.shot[i] > 0) a = Math.floor(t * 20) % 2 ? 1 : 0.2;
      else if (sim.mode === "multi") a = (Math.floor(t * 7) + i) % 2 ? 1 : 0.15;
      else if (sim.got[i]) a = 1;
      else {
        var fast = (i === 1 && t < sim.boost[0] + 0 && sim.time < sim.boost[0]) || (i === 3 && sim.time < sim.boost[1]);
        a = 0.2 + 0.5 * (0.5 + 0.5 * Math.sin(t * (fast ? 16 : 4.2) - i * 0.9)); if (fast) a = Math.min(1, a + 0.3);
      }
      if (a > 0.05) {
        glow(s.ax, s.ay, i === 0 || i === 4 ? 17 : 22, s.hue, 0.5 * a);
        arrowPath(g, s); g.fillStyle = rgba(s.hue, 0.25 + 0.75 * a); g.fill();
        g.strokeStyle = "rgba(14,8,26," + (0.75 * a) + ")"; g.lineWidth = 1; g.lineJoin = "round"; g.stroke();
        if (a > 0.8) { g.save(); g.translate(s.ax, s.ay); g.scale(0.5, 0.5); g.translate(-s.ax, -s.ay); arrowPath(g, s); g.fillStyle = "rgba(255,255,255,0.75)"; g.fill(); g.restore(); }
      }
    }
    // the envelope: Thursday
    var env = sim.mode === "ready" ? (Math.floor(t * 8) % 2 ? 1 : 0.25) : sim.mode === "multi" ? 1 : attract ? 0.5 + 0.5 * Math.sin(t * 3) : 0;
    if (env > 0) {
      glow(187, 330, 24, "#fff1d6", 0.55 * env);
      envelopePath(g); g.fillStyle = rgba(CREAM, 0.3 + 0.6 * env); g.fill(); g.strokeStyle = rgba("#2a1a12", 0.8); g.lineWidth = 1; g.stroke();
    }
    // the cup rim
    if (sim.mode === "ready" || sim.scoop) { g.beginPath(); g.arc(187, 242, 13, 0, TAU); g.strokeStyle = rgba("#c79bff", 0.5 + 0.5 * Math.sin(t * 14)); g.lineWidth = 2.2; g.stroke(); glow(187, 242, 24, "#c79bff", 0.4); }
    // M A P
    for (i = 0; i < 3; i++) {
      var on = sim.lanes[i], sk = sim.skill === i && sim.waiting();
      var la = attract ? (Math.floor(t * 4) % 3 === i ? 1 : 0) : sim.flash.lane[i] > 0 ? 1 : on ? 1 : sk ? (Math.floor(t * 6) % 2 ? 1 : 0) : 0;
      if (la) { glow(LANES[i], 72, 20, "#ffc94a", 0.6); g.beginPath(); g.arc(LANES[i], 72, 9, 0, TAU); g.fillStyle = "#ffd97a"; g.fill(); }
      label(g, "MAP"[i], LANES[i], 72.5, 12, la ? "#3a2400" : "rgba(255,201,74,0.75)");
    }
    // bonus multiplier
    for (i = 0; i < 5; i++) {
      var lit = !attract && sim.bonusX >= i + 2, bx = 151 + i * 18;
      if (lit) { glow(bx, 594, 15, "#fff1d6", 0.5); g.beginPath(); g.arc(bx, 594, 7, 0, TAU); g.fillStyle = CREAM; g.fill(); }
      label(g, (i + 2) + "X", bx, 594.5, 7.5, lit ? "#2a1a12" : "rgba(246,239,226,0.5)");
    }
    // an outlane just taken
    for (i = 0; i < 2; i++) if (outFlash[i] > 0) { glow(i ? 347 : 27, 600, 60, "#ff3d6e", Math.min(1, outFlash[i] * 1.6) * (Math.floor(t * 14) % 2 ? 1 : 0.5)); }
    // pins on the map
    for (i = 0; i < PINS.length; i++) {
      var q = geo(PINS[i]), pl = attract ? Math.floor(t * 6) % 8 === i : i < sim.pins;
      if (pl) { glow(q[0], q[1], 12, PLASMA, 0.8); g.beginPath(); g.arc(q[0], q[1], 3.4, 0, TAU); g.fillStyle = "#ffd2a6"; g.fill(); }
    }
  }

  function fixtures() {
    var g = ctx, i;
    // drop targets
    for (i = 0; i < 3; i++) {
      var d = sim.drops[i];
      if (d.off) { g.fillStyle = "rgba(0,0,0,0.55)"; g.fillRect(d.x1, 262.5, d.x2 - d.x1, 3); continue; }
      g.fillStyle = "rgba(0,0,0,0.4)"; g.fillRect(d.x1 + 1, 261, d.x2 - d.x1, 9);
      g.fillStyle = CREAM; g.fillRect(d.x1, 258.5, d.x2 - d.x1, 8.5);
      g.fillStyle = "#c79bff"; g.fillRect(d.x1 + 2, 261, d.x2 - d.x1 - 4, 3.4);
    }
    // pop bumpers
    for (i = 0; i < 3; i++) {
      var x = BUMPERS[i][0], y = BUMPERS[i][1], f = Math.max(0, sim.flash.bump[i]) / 0.16, r = BUMP_R + f * 1.6;
      g.beginPath(); g.arc(x + 2, y + 4, r + 2, 0, TAU); g.fillStyle = "rgba(0,0,0,0.45)"; g.fill();
      g.beginPath(); g.arc(x, y, r + 2.2, 0, TAU); g.fillStyle = "#efe6d3"; g.fill();
      var bg = g.createRadialGradient(x - 4, y - 5, 1, x, y, r); bg.addColorStop(0, f > 0 ? "#fff3e0" : "#ffb070"); bg.addColorStop(0.6, PLASMA); bg.addColorStop(1, "#a83c00");
      g.beginPath(); g.arc(x, y, r, 0, TAU); g.fillStyle = bg; g.fill();
      g.beginPath(); g.arc(x, y, 7.5, 0, TAU); g.fillStyle = f > 0 ? "#fff" : CREAM; g.fill();
      g.beginPath(); g.arc(x, y, 4.2, 0, TAU); g.fillStyle = f > 0 ? "#ffd2a6" : "#1b1228"; g.fill();
      if (f > 0) glow(x, y, 34, PLASMA, 0.8 * f);
      else if (sim.phase === "attract" && Math.floor(now * 3) % 3 === i) glow(x, y, 26, PLASMA, 0.45);
    }
    // slingshots kick
    for (i = 0; i < 2; i++) {
      var sf = Math.max(0, sim.flash.sling[i]) / 0.14; if (sf <= 0) continue;
      var m = i ? mir : function (v) { return v; }, nx = i ? -1 : 1;
      var mx = (SL[0][0] + SL[2][0]) / 2, my = (SL[0][1] + SL[2][1]) / 2;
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
      for (var j = 3; j >= 1; j--) { g.beginPath(); g.arc(b.x - b.vx * 0.006 * j, b.y - b.vy * 0.006 * j, BR * (1 - j * 0.12), 0, TAU); g.fillStyle = "rgba(220,228,236," + (0.11 - j * 0.025) + ")"; g.fill(); }
    }
    g.beginPath(); g.ellipse(b.x + (lift ? 4 : 2), b.y + (lift ? 8 : 3.5), BR * 0.95, BR * 0.85, 0, 0, TAU); g.fillStyle = "rgba(0,0,0,0.38)"; g.fill();
    g.drawImage(ballSprite, b.x - s / 2, b.y - s / 2, s, s);
  }

  function drawFlipper(f) {
    var g = ctx, c = Math.cos(f.a), s = Math.sin(f.a), ex = f.px + c * f.len, ey = f.py + s * f.len;
    function shape() {
      var nx = -s, ny = c;
      g.beginPath();
      g.moveTo(f.px + nx * 8.5, f.py + ny * 8.5); g.lineTo(ex + nx * 4.5, ey + ny * 4.5);
      g.arc(ex, ey, 4.5, f.a + Math.PI / 2, f.a - Math.PI / 2, true);
      g.lineTo(f.px - nx * 8.5, f.py - ny * 8.5);
      g.arc(f.px, f.py, 8.5, f.a - Math.PI / 2, f.a + Math.PI / 2, true);
      g.closePath();
    }
    g.save(); g.translate(2, 4); shape(); g.fillStyle = "rgba(0,0,0,0.42)"; g.fill(); g.restore();
    shape(); g.fillStyle = PLASMA; g.fill();
    g.save(); g.translate(f.px, f.py); g.scale(0.76, 0.76); g.translate(-f.px, -f.py);
    g.translate((ex - f.px) * 0.11, (ey - f.py) * 0.11);
    shape(); var fg = g.createLinearGradient(f.px, f.py - 8, f.px, f.py + 10); fg.addColorStop(0, "#fffaf0"); fg.addColorStop(1, "#d9cfbd"); g.fillStyle = fg; g.fill(); g.restore();
    g.beginPath(); g.arc(f.px, f.py, 3, 0, TAU); g.fillStyle = "#6c7681"; g.fill();
    g.beginPath(); g.arc(f.px - 0.7, f.py - 0.7, 1.1, 0, TAU); g.fillStyle = "#fff"; g.fill();
  }

  function overlay() {
    var g = ctx, i;
    for (i = popups.length - 1; i >= 0; i--) {
      var p = popups[i], a = (now - p.at) / 1.0;
      if (a >= 1) { popups.splice(i, 1); continue; }
      g.globalAlpha = a < 0.7 ? 1 : (1 - a) / 0.3;
      g.font = '700 15px "Barlow Condensed", "Arial Narrow", sans-serif'; g.textAlign = "center"; g.textBaseline = "middle";
      var x = Math.max(40, Math.min(340, p.x)), y = p.y - 30 * a;
      g.lineWidth = 3.5; g.strokeStyle = "rgba(18,10,26,0.9)"; g.strokeText(p.text, x, y); g.fillStyle = "#fff6e6"; g.fillText(p.text, x, y);
      g.globalAlpha = 1;
    }
    if (flashAll > 0 && !calm) { g.save(); fieldPath(g); g.clip(); g.fillStyle = "rgba(255,230,200," + Math.min(0.32, flashAll * 0.32) + ")"; g.fillRect(0, 0, W, H); g.restore(); }
    if (sim.phase === "attract" || sim.phase === "over") {
      var over = sim.phase === "over", w = 220, h = over ? 82 : 58, y0 = 430;
      g.fillStyle = "rgba(13,6,4,0.86)"; g.strokeStyle = rgba(PLASMA, 0.9); g.lineWidth = 1.5;
      g.beginPath(); if (g.roundRect) g.roundRect(187 - w / 2, y0 - h / 2, w, h, 10); else g.rect(187 - w / 2, y0 - h / 2, w, h); g.fill(); g.stroke();
      g.save(); g.shadowColor = rgba(PLASMA, 0.9); g.shadowBlur = 10;
      if (over) {
        label(g, "GAME OVER", 187, y0 - 22, 16, PLASMA, 0, '900 16px "Doto", monospace');
        label(g, fmt(sim.score), 187, y0 + 2, 24, PLASMA, 0, '900 24px "Doto", monospace');
      } else label(g, "OUT THE BACK", 187, y0 - 9, 20, PLASMA, 0, '900 20px "Doto", monospace');
      g.restore();
      if (Math.floor(now * 2) % 2 || now < 1) label(g, touch ? (over ? "TAP TO PLAY AGAIN" : "TAP TO START") : (over ? "PRESS SPACE TO PLAY AGAIN" : "PRESS SPACE OR TAP TO START"), 187, y0 + (over ? 27 : 14), 11, CREAM);
    }
  }

  function frame() {
    var g = ctx, i, b;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.drawImage(base, 0, 0);
    tf(g);
    lights(); fixtures();
    for (i = 0; i < sim.balls.length; i++) { b = sim.balls[i]; if (b.st === 0) drawBall(b, false); }
    if (sim.scoop) { g.beginPath(); g.arc(187, 242, 7.2, 0, TAU); g.fillStyle = "#59616c"; g.fill(); g.beginPath(); g.arc(185, 240, 2.4, 0, TAU); g.fillStyle = "#cfd6dd"; g.fill(); }
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(top, 0, 0);
    tf(g);
    drawFlipper(sim.flippers[0]); drawFlipper(sim.flippers[1]);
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
    // the more room beside the cabinet, the further the ramps reach out over the page
    var out = wing - 8;
    sim.setRamps(Math.max(12, Math.min(59, (12 + out) / 2)), Math.max(18, Math.min(40, (80 + out) / 4.6)));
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
    var still = false, any = false; for (var id in pointers) { any = true; if (pointers[id] === side) still = true; }
    if (!still) sim.flip(side, false);
    if (!any) sim.press(false);
  }
  zone.addEventListener("pointerup", lift); zone.addEventListener("pointercancel", lift);
  zone.addEventListener("click", function () { audio(); begin(); });
  zone.addEventListener("contextmenu", function (e) { e.preventDefault(); });
  window.addEventListener("blur", function () { sim.flip(0, false); sim.flip(1, false); sim.press(false); down = {}; pointers = {}; });
  function paintSnd() { sndBtn.textContent = muted ? "Sound is off" : "Sound is on"; sndBtn.setAttribute("aria-pressed", String(!muted)); }
  sndBtn.addEventListener("click", function () { muted = !muted; if (muted) wireSound(false, 0); try { localStorage.setItem("ptw-table-mute", muted ? "1" : "0"); } catch (e) {} paintSnd(); if (!muted) { audio(); SND.lane(); } });
  paintSnd();

  /* ---------- go ---------- */
  var last = 0;
  function loop(ts) {
    var dt = last ? Math.min(0.05, (ts - last) / 1000) : 0; last = ts; now += dt;
    sim.update(dt);
    if (flashAll > 0) flashAll -= dt * 1.6;
    outFlash[0] -= dt; outFlash[1] -= dt;
    var riding = 0, fastest = 0;
    for (var j = 0; j < sim.balls.length; j++) { var rb = sim.balls[j]; if (rb.st === 1 && rb.d > sim.ramps[rb.side].len[sim.ramps[rb.side].plastic]) { riding++; fastest = Math.max(fastest, rb.sp); } }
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
