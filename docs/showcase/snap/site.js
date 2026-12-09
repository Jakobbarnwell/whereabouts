(function () {
  "use strict";

  var root = document.documentElement;
  var Ink = window.WAInk;
  if (!Ink) return;
  var TL = Ink.timeline;

  function all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function sat(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function span(t, r) { return sat((t - r[0]) / (r[1] - r[0])); }
  function ease(v) { return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2; }

  var PLAY = {
    1: { dur: 8.4, pts: [[0, 1.14], [0.6, 1.18], [2.6, 1.28], [4.9, 1.44], [5.8, 1.54], [8.4, 1.66]] },
    2: { dur: 6.8, pts: [[0, 1.97], [1.3, 2.02], [2.1, 2.16], [3.0, 2.28], [5.2, 2.6], [6.8, 2.66]] },
    3: { dur: 7.2, pts: [[0, 3.0], [1.8, 3.2], [3.8, 3.44], [4.3, 3.52], [7.2, 3.66]] },
    4: { dur: 8.2, pts: [[0, 4.0], [2.4, 4.3], [3.5, 4.41], [4.5, 4.45], [6.2, 4.62], [8.2, 4.68]] }
  };

  function evalPlay(ch, s) {
    var cfg = PLAY[ch];
    if (!cfg) return 0;
    var pts = cfg.pts;
    if (s <= pts[0][0]) return pts[0][1];
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      if (s <= b[0]) {
        var k = (s - a[0]) / Math.max(0.001, b[0] - a[0]);
        return a[1] + (b[1] - a[1]) * k;
      }
    }
    return pts[pts.length - 1][1];
  }

  var chapters = all(".ch");
  var primeEl = document.querySelector(".prime");
  var rest = document.getElementById("rest");
  var saids = all("[data-said]");
  var stills = all("#stills img");
  var tagEls = {};
  all("[data-tag]").forEach(function (el) { tagEls[el.getAttribute("data-tag")] = el; });
  var clockNum = tagEls.clock.querySelector("span");
  var pill = document.querySelector(".dotpill");
  var word = document.querySelector("h1 .pick-name");
  var gh = document.querySelector(".gh");
  var fxRoot = document.getElementById("talkfx");
  var hero = document.querySelector(".hero");
  var rail = document.querySelector(".rail");
  var railDots = all(".rail-dot");
  var replayBtn = document.querySelector(".replay-btn");

  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var tallQuery = window.matchMedia("(max-width: 759px), (max-aspect-ratio: 9/10)");
  var darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  var reduced = motion.matches;

  function fill(into, el) {
    Array.prototype.forEach.call(el.childNodes, function (n) {
      if (n.nodeName !== "B") into.appendChild(n.cloneNode(true));
    });
  }

  var bubbles = [];
  function addBubble(kind, src, from, to, ch) {
    var outer = document.createElement("div");
    outer.className = "fx " + kind + (kind === "you" ? " up" : "");
    var inner = document.createElement("div");
    inner.className = "fx-b";
    fill(inner, src);
    outer.appendChild(inner);
    fxRoot.appendChild(outer);
    var b = { kind: kind, el: outer, inner: inner, from: from, to: to, ch: ch, on: false, st: "", w: 0, h: 0, x: 0, y: 0, mode: "up", tx: -1 };
    bubbles.push(b);
    return b;
  }
  chapters.forEach(function (c, i) {
    var n = i + 1;
    var says = all(".say", c);
    says.forEach(function (el, k) {
      var kind = el.classList.contains("you") ? "you" : el.classList.contains("mail") ? "mail" : "dot";
      var key = el.getAttribute("data-said");
      if (kind === "mail") {
        addBubble(kind, el, TL.mail[0], TL.mail[1], n);
        return;
      }
      var to = n + 0.84;
      for (var j = k + 1; j < says.length; j++) {
        if (says[j].classList.contains("dot")) {
          var next = TL.said[says[j].getAttribute("data-said")];
          to = kind === "dot" ? next - 0.055 : Math.min(to, next + 0.36);
          break;
        }
      }
      addBubble(kind, el, key ? TL.said[key] : n - 0.04, to, n);
    });
  });

  var geo = null, tagW = {};
  function measure() {
    tagW = {};
    var y = window.scrollY || window.pageYOffset || 0;
    var vw = window.innerWidth;
    var tall = tallQuery.matches;
    var pr = primeEl.getBoundingClientRect();
    geo = {
      vh: window.innerHeight,
      vw: vw,
      tall: tall,
      primeTop: pr.top + y,
      primeH: pr.height,
      ch: chapters.map(function (c) {
        var r = c.getBoundingClientRect();
        return { top: r.top + y, h: r.height };
      }),
      rest: rest.getBoundingClientRect().top + y,
      col: tall ? 0 : Math.min(vw * 0.44, 620)
    };
    var g = gh.getBoundingClientRect();
    var wr = word.getBoundingClientRect();
    var ic = parseFloat(window.getComputedStyle(pill).getPropertyValue("--ic")) || 56;
    geo.ic = ic;
    geo.heads = chapters.map(function (c) { return c.querySelector(".talk") ? c.querySelector("h2") : null; });
    var f1 = tall ? 16 : 18;
    geo.dock = {
      f0: parseFloat(window.getComputedStyle(word).fontSize) || 60,
      f1: f1,
      x0: wr.left + wr.width / 2,
      y0: wr.top + y + wr.height / 2,
      x1: vw / 2,
      y1: g.top + ic + 5 + f1 * pillRatio / 2,
      bottom: g.top + ic + 5 + f1 * pillRatio
    };
    geo.heroTop = hero.getBoundingClientRect().top + y;
    bubbles.forEach(function (b) {
      b.w = b.inner.offsetWidth;
      b.h = b.inner.offsetHeight;
      b.at = "";
    });
    dockAt = "";
    dock();
  }

  var stage = 0;
  var play = { ch: 0, elapsed: 0, done: false, lastNow: 0 };

  function detectStage() {
    if (!geo) return 0;
    var y = window.scrollY || window.pageYOffset || 0;
    var mid = y + geo.vh * 0.45;
    if (mid < geo.primeTop) return 0;
    if (mid < geo.ch[0].top) return 0.5;
    if (mid >= geo.rest) return 5;
    for (var i = 0; i < geo.ch.length; i++) {
      var c = geo.ch[i];
      if (mid < c.top + c.h) return i + 1;
    }
    return 5;
  }

  function resetChapterBubbles(ch) {
    bubbles.forEach(function (b) {
      if (b.ch !== ch) {
        if (b.on || b.st) {
          b.on = false;
          b.st = "";
          b.el.classList.remove("on", "gone");
        }
        return;
      }
      b.on = false;
      b.st = "";
      b.el.classList.remove("on", "gone");
    });
  }

  function startChapter(n) {
    play.ch = n;
    play.elapsed = reduced ? PLAY[n].dur : 0;
    play.done = reduced;
    play.lastNow = performance.now();
    resetChapterBubbles(n);
    if (api) api.setTarget(evalPlay(n, play.elapsed), false);
    updateRail();
  }

  function updateRail() {
    var inCh = stage >= 1 && stage <= 4;
    if (rail) rail.classList.toggle("on", inCh);
    railDots.forEach(function (btn, idx) {
      var n = idx + 1;
      var active = stage === n;
      btn.classList.toggle("on", active);
      btn.setAttribute("aria-current", active ? "step" : "false");
      if (!active) btn.style.setProperty("--p", stage > n ? "1" : "0");
    });
    if (replayBtn) replayBtn.classList.toggle("on", inCh && play.done && !reduced);
  }

  function syncStage() {
    var next = detectStage();
    if (next === stage) return;
    stage = next;
    if (stage >= 1 && stage <= 4) {
      startChapter(stage);
    } else {
      play.ch = 0;
      play.done = false;
      resetChapterBubbles(0);
      if (api) api.setTarget(stage === 0 ? 0 : stage === 0.5 ? 0.62 : 5.2, false);
      updateRail();
    }
  }

  var heroReady = false, docked = 0, dockAt = "", lastT = 0;
  var agent = { x: 0, y: 0, k: 0, top: 0, bottom: 0, align: 0.5 };
  var spBlend = { k: 0, n: 0 };

  function anchor(n, t) {
    var r = geo.heads[n - 1].getBoundingClientRect(), d = geo.dock;
    var pw = Math.max(geo.ic, d.f1 * pillLoose / 100);
    var headH = geo.ic + 5 + d.f1 * pillRatio / 2;
    if (n === 1) {
      var a1 = geo.tall
        ? { x: 24 + pw / 2, y: 108 + headH, align: 0 }
        : { x: r.left + pw / 2, y: r.bottom + 20 + headH, align: 0 };
      var a2 = geo.tall
        ? { x: geo.vw - 24 - pw / 2, y: 126 + headH, align: 1 }
        : { x: Math.max(geo.col + 24, geo.vw * 0.43), y: Math.min(geo.vh - 195, Math.max(250, geo.vh * 0.6)) + headH, align: 0.35 };
      var k2 = ease(sat((t - (TL.fire - 0.055)) / 0.06));
      return { x: a1.x + (a2.x - a1.x) * k2, y: a1.y + (a2.y - a1.y) * k2, align: a1.align + (a2.align - a1.align) * k2 };
    }
    if (geo.tall) {
      if (n === 2) return { x: geo.vw - 24 - pw / 2, y: 98 + headH, align: 1 };
      if (n === 3) return { x: geo.vw * 0.5, y: 126 + headH, align: 0.5 };
      return { x: Math.min(geo.vw - 24 - pw / 2, geo.vw * 0.7), y: 102 + headH, align: 0.75 };
    }
    if (n === 2) return { x: geo.vw - Math.max(150, geo.vw * 0.14), y: Math.min(geo.vh - 200, Math.max(240, geo.vh * 0.58)) + headH, align: 1 };
    if (n === 3) return { x: geo.vw - Math.max(150, geo.vw * 0.15), y: Math.max(115, geo.vh * 0.17) + headH, align: 1 };
    return { x: Math.max(geo.col + 90, geo.vw * 0.56), y: Math.max(100, geo.vh * 0.18) + headH, align: 0.5 };
  }

  function dock() {
    if (!geo || !pill || !word) return;
    var y = window.scrollY || window.pageYOffset || 0;
    var p = reduced ? 1 : heroReady ? sat(y / Math.max(160, geo.vh * 0.26)) : 0;
    if (!reduced && y < 1) p = 0;
    var e = ease(sat((p - 0.45) / 0.55));
    var inCh = stage >= 1 && stage <= 4;
    if (inCh) spBlend.n = stage;
    var targetK = inCh ? 1 : 0;
    spBlend.k += (targetK - spBlend.k) * (reduced ? 1 : 0.16);
    if (Math.abs(targetK - spBlend.k) < 0.002) spBlend.k = targetK;
    var A = spBlend.k > 0.001 && spBlend.n >= 1 && spBlend.n <= 4 ? anchor(spBlend.n, lastT) : null;
    var key = [Math.round(p * 1000), reduced, Math.round(y), Math.round(spBlend.k * 1000), spBlend.n, A ? Math.round(A.x) + "," + Math.round(A.y) : ""].join("|");
    if (key === dockAt) return;
    dockAt = key;
    docked = e;
    var d = geo.dock;
    var show = reduced || p > 0;
    root.classList.toggle("docking", show && !reduced);
    pill.classList.toggle("on", show);
    if (!show) {
      hero.style.removeProperty("--cut");
      return;
    }
    hero.style.setProperty("--cut", Math.round(d.bottom + 6 + y - geo.heroTop) + "px");
    var ey = ease(sat(p / 0.55)), ex = ease(sat((p - 0.3) / 0.7));
    var fs = reduced ? d.f1 : d.f0 + (d.f1 - d.f0) * ease(sat(p / 0.7));
    var yc = reduced ? d.y1 : (d.y0 - y) + (d.y1 - (d.y0 - y)) * ey;
    var cx = reduced ? d.x1 : d.x0 + (d.x1 - d.x0) * ex;
    var h = fs * pillRatio;
    if (A) {
      var kx = 1 - (1 - spBlend.k) * (1 - spBlend.k), ky = spBlend.k * spBlend.k;
      cx += (A.x - cx) * kx;
      yc += (A.y - yc) * ky;
    }
    agent.x = cx;
    agent.y = yc;
    agent.k = spBlend.k;
    agent.align = A ? A.align : 0.5;
    agent.top = yc - h / 2 - 5 - geo.ic / 2;
    agent.bottom = yc + h / 2;
    pill.classList.toggle("afloat", spBlend.k > 0.5);
    var w = fs * (pillTight + (pillLoose - pillTight) * e) / 100;
    pill.style.fontSize = fs.toFixed(2) + "px";
    pill.style.letterSpacing = (-0.04 * (1 - e)).toFixed(4) + "em";
    pill.style.setProperty("--e", e.toFixed(4));
    pill.style.transform = "translate3d(" + (cx - w / 2).toFixed(1) + "px," + (yc - h / 2).toFixed(1) + "px,0)";
  }

  var pillRatio = 1.2, pillTight = 380, pillLoose = 400;
  function measurePill() {
    if (!pill) return;
    var lb = pill.querySelector(".lb");
    pill.style.fontSize = "100px";
    pill.style.letterSpacing = "-0.04em";
    pillTight = lb.getBoundingClientRect().width || pillTight;
    pill.style.letterSpacing = "0em";
    pillLoose = lb.getBoundingClientRect().width || pillLoose;
    pillRatio = (lb.offsetHeight || 120) / 100;
    dockAt = "";
  }

  var lastRest = -1;
  function setRest() {
    if (!geo) return;
    var y = window.scrollY || window.pageYOffset || 0;
    var r = Math.round(sat((y + geo.vh * 0.65 - geo.rest) / (geo.vh * 0.35)) * 100) / 100;
    if (r !== lastRest) {
      lastRest = r;
      root.style.setProperty("--rest", r);
    }
  }

  function setSaid(t) {
    for (var i = 0; i < saids.length; i++) {
      var on = t >= TL.said[saids[i].getAttribute("data-said")];
      if (saids[i].classList.contains("on") !== on) saids[i].classList.toggle("on", on);
    }
  }

  var WINDOWS = {
    shop: [[TL.ring[0], 2.74]],
    cafe: [[TL.route[0] + 0.06, 2.9]],
    work: [[2.8, 4.0]],
    paris: [[3.88, 4.26]],
    tokyo: [[4.1, 4.35]],
    haneda: [[4.36, 4.54]],
    hotel: [[TL.train[1] - 0.02, 4.8]],
    clock: [[TL.dwell[0] + 0.005, TL.dwell[1] + 0.14]]
  };
  var tagState = {};
  function place(name, on, p, mode) {
    var el = tagEls[name];
    if (on !== tagState[name]) {
      tagState[name] = on;
      el.classList.toggle("on", on);
    }
    if (!on || !p) return;
    var tw = tagW[name] || (tagW[name] = el.offsetWidth), vw = window.innerWidth;
    var x = Math.round(p.x * 2) / 2, y = Math.round(p.y * 2) / 2;
    if (mode === "below") {
      x = Math.min(Math.max(x, 8 + tw / 2), vw - 8 - tw / 2);
      el.style.transform = "translate3d(" + x + "px," + (y + 20) + "px,0) translate(-50%,0)";
    } else if (x + 14 + tw > vw - 8 && x - 14 - tw > 8) {
      el.style.transform = "translate3d(" + (x - 14) + "px," + y + "px,0) translate(-100%,-50%)";
    } else {
      el.style.transform = "translate3d(" + (x + 14) + "px," + y + "px,0) translate(0,-50%)";
    }
  }

  function setTags(info) {
    var t = info.t;
    for (var name in WINDOWS) {
      var on = false;
      for (var k = 0; k < WINDOWS[name].length; k++) {
        var w = WINDOWS[name][k];
        if (t >= w[0] && t < w[1]) on = true;
      }
      var p = name === "clock" ? info.at.you : info.at[name];
      if (name === "clock" && on) clockNum.textContent = String(Math.max(1, Math.round(10 * span(t, TL.dwell))));
      place(name, on, p, name === "clock" ? "below" : "side");
    }
    place("you", info.found > 0.6 && stage === 0, info.at.you, "side");
  }

  function speak() {
    if (!pill || reduced) return;
    pill.classList.remove("speak");
    void pill.offsetWidth;
    pill.classList.add("speak");
  }

  function follow(b, t, vw) {
    if (b.kind === "you" || b.ch !== stage) return;
    var M = 12;
    var off = 30 + Math.max(0, b.w - 60) * agent.align;
    var left = agent.x - (b.w / 2 + (off - b.w / 2) * agent.k);
    left = Math.min(Math.max(left, M), vw - M - b.w);
    var top = agent.bottom + 14;
    var tx = Math.round(Math.min(Math.max(agent.x - left, 18), b.w - 18));
    b.rect = { x: left, y: top, w: b.w, h: b.h };
    var at = Math.round(left) + "," + Math.round(top) + "," + tx;
    if (at === b.at) return;
    b.at = at;
    b.inner.style.setProperty("--tx", tx + "px");
    b.inner.style.transformOrigin = tx + "px -10px";
    if (b.kind === "mail") b.inner.style.setProperty("--up", Math.round(top - 10 - agent.top) + "px");
    b.el.style.transform = "translate3d(" + Math.round(left) + "px," + Math.round(top) + "px,0)";
  }

  function setBubbles(info) {
    if (!geo) return;
    var t = info.t, you = info.at.you, vw = window.innerWidth, vh = window.innerHeight;
    var dotOn = null;
    bubbles.forEach(function (b) { follow(b, t, vw); });
    bubbles.forEach(function (b) {
      if (b.ch !== stage) {
        if (b.on || b.st) {
          b.on = false;
          b.st = "";
          b.el.classList.remove("on", "gone");
        }
        return;
      }
      if (b.kind === "mail") {
        var st = t < b.from ? "" : t < b.to ? "on" : "gone";
        if (st !== b.st) {
          var was = b.st;
          b.st = st;
          b.on = st === "on";
          b.el.classList.toggle("on", st === "on");
          b.el.classList.toggle("gone", st === "gone");
          if (st === "gone" && was === "on") speak();
        }
        if (b.on) dotOn = b.rect;
        return;
      }
      var on = t >= b.from && t < b.to;
      if (on !== b.on) {
        b.on = on;
        b.el.classList.toggle("on", on);
        if (on && b.kind === "dot") speak();
      }
      if (on && b.kind === "dot") dotOn = b.rect;
    });
    bubbles.forEach(function (b) {
      if (b.kind !== "you" || b.ch !== stage || !b.on) return;
      var M = 12;
      var minX = geo.tall ? M : Math.max(M, geo.col - 40);
      var left = Math.min(Math.max(you.x - b.w / 2, minX), vw - M - b.w);
      var top = you.y - 20 - b.h, mode = "up";
      var limit = (geo.dock.bottom || 60) + 10;
      var clash = dotOn && left < dotOn.x + dotOn.w + 8 && left + b.w > dotOn.x - 8 && top < dotOn.y + dotOn.h + 8 && top + b.h > dotOn.y - 8;
      if (top < limit || clash) {
        mode = "down";
        top = you.y + 20;
      }
      top = Math.min(Math.max(top, limit), vh - b.h - M);
      var tx = Math.round(Math.min(Math.max(you.x - left, 18), b.w - 18));
      if (mode !== b.mode) {
        b.mode = mode;
        b.el.classList.toggle("up", mode === "up");
        b.el.classList.toggle("down", mode === "down");
      }
      if (tx !== b.tx) {
        b.tx = tx;
        b.inner.style.setProperty("--tx", tx + "px");
        b.inner.style.transformOrigin = tx + "px " + (mode === "up" ? "calc(100% + 10px)" : "-10px");
      }
      b.el.style.transform = "translate3d(" + Math.round(left) + "px," + Math.round(top) + "px,0)";
    });
  }

  function stillIndex(s) {
    if (s < 1) return 0;
    if (s >= 5) return 5;
    return Math.min(4, Math.floor(s));
  }
  var stillOn = -1;
  function setStill(s) {
    var k = stillIndex(s);
    if (k === stillOn) return;
    stillOn = k;
    stills.forEach(function (img, i) { img.classList.toggle("on", i === k); });
  }
  function loadStills() {
    var v = (tallQuery.matches ? "tall" : "wide") + (darkQuery.matches ? "-dark" : "");
    stills.forEach(function (img) {
      var src = "../assets/media/ink-" + img.getAttribute("data-k") + "-" + v + ".jpg";
      if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    });
  }

  var api = null, fallbackRaf = 0;

  function fallbackFrame() {
    fallbackRaf = 0;
    syncStage();
    var t = stage >= 1 && stage <= 4 ? evalPlay(stage, PLAY[stage].dur) : stage === 5 ? 5.2 : 0;
    setSaid(t);
    setRest();
    setStill(stage);
  }
  function scheduleFallback() {
    if (!fallbackRaf) fallbackRaf = requestAnimationFrame(fallbackFrame);
  }

  function toFallback() {
    if (api) {
      api.stop();
      api = null;
    }
    root.classList.remove("live", "docking");
    root.classList.add("nogl");
    Object.keys(tagEls).forEach(function (k) { tagEls[k].classList.remove("on"); });
    bubbles.forEach(function (b) { b.on = false; b.st = ""; b.el.classList.remove("on", "gone"); });
    loadStills();
    stillOn = -1;
    scheduleFallback();
  }

  function onFrame(info) {
    var now = performance.now();
    if (stage >= 1 && stage <= 4 && play.ch === stage) {
      var cfg = PLAY[stage];
      if (!play.done && !reduced) {
        var dt = play.lastNow ? Math.min(0.05, (now - play.lastNow) / 1000) : 0.016;
        play.elapsed = Math.min(cfg.dur, play.elapsed + dt);
        api.setTarget(evalPlay(stage, play.elapsed), false);
        var dot = railDots[stage - 1];
        if (dot) dot.style.setProperty("--p", (play.elapsed / cfg.dur).toFixed(4));
        if (play.elapsed >= cfg.dur) {
          play.done = true;
          updateRail();
          armCue(150);
        }
      }
      play.lastNow = now;
    }
    lastT = info.t;
    setSaid(info.t);
    setRest();
    setTags(info);
    dock();
    setBubbles(info);
  }

  measurePill();
  measure();
  try {
    api = Ink.create(document.getElementById("ink"), { reduced: reduced, onFrame: onFrame, onLost: toFallback });
  } catch (e) {
    api = null;
  }

  if (api) {
    root.classList.add("live");
    measure();
    syncStage();
    api.start();
  } else {
    toFallback();
  }

  setTimeout(function () {
    heroReady = true;
    measure();
  }, reduced ? 0 : 1250);

  var cue = document.querySelector(".cue"), cueTimer = 0, cueOn = false;
  var cueAvoid = all(".hero-in, .card");
  function cueClear() {
    var r = cue.getBoundingClientRect(), avoid = cueAvoid.concat(all(".fx.on .fx-b"));
    for (var i = 0; i < avoid.length; i++) {
      var a = avoid[i].getBoundingClientRect();
      if (a.bottom > r.top - 6 && a.top < r.bottom + 6 && a.right > r.left - 6 && a.left < r.right + 6) return false;
    }
    return true;
  }
  function showCue(on) {
    if (!cue || on === cueOn) return;
    cueOn = on;
    cue.classList.toggle("on", on);
  }
  function armCue(delay) {
    if (!cue) return;
    clearTimeout(cueTimer);
    cueTimer = setTimeout(function () {
      var y = window.scrollY || window.pageYOffset || 0;
      showCue(!!geo && y < geo.rest - geo.vh * 0.4 && cueClear());
    }, delay);
  }
  function nextStop() {
    var y = window.scrollY || window.pageYOffset || 0, g = geo;
    var stops = [g.primeTop];
    g.ch.forEach(function (c) { stops.push(c.top); });
    stops.push(g.rest);
    for (var i = 0; i < stops.length; i++) if (stops[i] > y + 24) return stops[i];
    return null;
  }
  if (cue) {
    cue.addEventListener("click", function () {
      if (!geo) return;
      var s = nextStop();
      showCue(false);
      if (s !== null) window.scrollTo({ top: Math.round(s), behavior: reduced ? "auto" : "smooth" });
    });
    armCue(reduced ? 0 : 250);
  }

  railDots.forEach(function (btn, idx) {
    btn.addEventListener("click", function () {
      if (!geo) return;
      var n = idx + 1;
      if (stage === n) {
        startChapter(n);
      } else {
        window.scrollTo({ top: Math.round(geo.ch[idx].top), behavior: reduced ? "auto" : "smooth" });
      }
    });
  });
  if (replayBtn) {
    replayBtn.addEventListener("click", function () {
      if (stage >= 1 && stage <= 4) startChapter(stage);
    });
  }

  var wheelLock = 0, jumping = 0;
  function allStops() {
    if (!geo) return [0];
    var list = [0, geo.primeTop];
    geo.ch.forEach(function (c) { list.push(c.top); });
    list.push(geo.rest);
    return list;
  }
  function stepBy(dir) {
    var stops = allStops(), y = window.scrollY || window.pageYOffset || 0;
    var best = 0, dist = Infinity;
    for (var i = 0; i < stops.length; i++) {
      var d = Math.abs(stops[i] - y);
      if (d < dist) { dist = d; best = i; }
    }
    var next = Math.max(0, Math.min(stops.length - 1, best + dir));
    if (next === best && dir > 0 && best === stops.length - 1) return false;
    if (next === best && dir < 0 && best === 0) return false;
    if (!heroReady && next > 0) { heroReady = true; measure(); }
    wheelLock = performance.now() + 720;
    showCue(false);
    window.scrollTo({ top: Math.round(stops[next]), behavior: reduced ? "auto" : "smooth" });
    return true;
  }
  window.addEventListener("wheel", function (e) {
    if (!geo || e.ctrlKey) return;
    var now = performance.now();
    if (now < jumping) return;
    if (now < wheelLock) { e.preventDefault(); return; }
    var y = window.scrollY || window.pageYOffset || 0;
    var dir = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
    if (!dir) return;
    var inStory = y < geo.rest - 16 || (dir < 0 && y <= geo.rest + 32);
    if (!inStory) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) < 4) return;
    stepBy(dir);
  }, { passive: false });
  all('a[href^="#"]').forEach(function (a) {
    a.addEventListener("click", function () {
      jumping = performance.now() + 900;
      root.classList.remove("snap-lock");
    });
  });

  function updateSnapLock() {
    if (!geo) return;
    var y = window.scrollY || window.pageYOffset || 0;
    root.classList.toggle("snap-lock", performance.now() >= jumping && y < geo.rest - 40);
  }

  function onScroll() {
    if (!heroReady && (window.scrollY || window.pageYOffset || 0) > 1) {
      heroReady = true;
      measure();
    }
    updateSnapLock();
    if (cue) {
      showCue(false);
      armCue(reduced ? 200 : 450);
    }
    syncStage();
    setRest();
    if (api) {
      dock();
    } else {
      scheduleFallback();
    }
  }
  updateSnapLock();
  window.addEventListener("scroll", onScroll, { passive: true });

  var resizeRaf = 0, lastW = window.innerWidth, lastH = window.innerHeight;
  function onResize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      var w = window.innerWidth, h = window.innerHeight;
      measurePill();
      measure();
      if (api) {
        if (w !== lastW || Math.abs(h - lastH) > 140) api.resize();
      } else {
        loadStills();
        scheduleFallback();
      }
      lastW = w;
      lastH = h;
    });
  }
  window.addEventListener("resize", onResize);
  window.addEventListener("load", onResize);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(onResize);

  function onMotion() {
    reduced = motion.matches;
    if (api) api.setReduced(reduced);
    dockAt = "";
    dock();
  }
  function onScheme() {
    if (!api) loadStills();
  }
  if (darkQuery.addEventListener) darkQuery.addEventListener("change", onScheme);
  else if (darkQuery.addListener) darkQuery.addListener(onScheme);
  document.addEventListener("agentchange", onResize);
  if (motion.addEventListener) motion.addEventListener("change", onMotion);
  else if (motion.addListener) motion.addListener(onMotion);

  document.addEventListener("visibilitychange", function () {
    if (!api) return;
    if (document.hidden) api.stop();
    else {
      play.lastNow = performance.now();
      api.start();
    }
  });

  var more = document.querySelector(".more");
  var drawer = document.getElementById("flow");
  if (more && drawer) {
    var label = more.firstChild;
    more.addEventListener("click", function () {
      var open = more.getAttribute("aria-expanded") !== "true";
      more.setAttribute("aria-expanded", open ? "true" : "false");
      drawer.classList.toggle("open", open);
      label.textContent = open ? "Show less" : "Learn more";
      setTimeout(measure, 650);
    });
  }

  all(".faq details").forEach(function (d) {
    d.addEventListener("toggle", function () { setTimeout(measure, 50); });
  });
})();
