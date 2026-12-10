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
    1: { dur: 10.2, pts: [[0, 1.97], [1.95, 2.02], [3.15, 2.16], [4.5, 2.28], [7.8, 2.6], [10.2, 2.66]] },
    2: { dur: 10.6, pts: [[0, 1.04], [1.4, 1.16], [2.0, 1.22], [4.2, 1.32], [8.0, 1.6], [10.6, 1.68]] },
    3: { dur: 9.6, pts: [[0, 3.0], [2.7, 3.2], [4.5, 3.44], [5.25, 3.52], [9.6, 3.66]] },
    4: { dur: 10.8, pts: [[0, 6.0], [1.8, 6.06], [2.8, 6.18], [5.8, 6.4], [7.2, 6.54], [10.8, 6.66]] },
    5: { dur: 11.1, pts: [[0, 4.0], [2.4, 4.3], [4.05, 4.41], [5.55, 4.45], [8.1, 4.62], [11.1, 4.68]] }
  };

  function evalPlay(tab, s) {
    var cfg = PLAY[tab];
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

  var stageEl = document.getElementById("examples");
  var rest = document.getElementById("rest");
  var panels = all(".reel-panel");
  var tabs = all(".reel-tab");
  var prevBtn = document.querySelector(".reel-prev");
  var nextBtn = document.querySelector(".reel-next");
  var pauseBtn = document.querySelector(".reel-pause");
  var stills = all("#stills img");
  var tagEls = {};
  all("[data-tag]").forEach(function (el) { tagEls[el.getAttribute("data-tag")] = el; });
  var clockNum = tagEls.clock.querySelector("span");
  var pill = document.querySelector(".dotpill");
  var word = document.querySelector("h1 .pick-name");
  var gh = document.querySelector(".gh");
  var fxRoot = document.getElementById("talkfx");
  var hero = document.querySelector(".hero");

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
  function addBubble(kind, src, from, to, tab) {
    var outer = document.createElement("div");
    outer.className = "fx " + kind + (kind === "you" ? " up" : "");
    var inner = document.createElement("div");
    inner.className = "fx-b";
    fill(inner, src);
    outer.appendChild(inner);
    fxRoot.appendChild(outer);
    var b = { kind: kind, el: outer, inner: inner, from: from, to: to, tab: tab, on: false, st: "", w: 0, h: 0, x: 0, y: 0, mode: "up", tx: -1 };
    bubbles.push(b);
    return b;
  }

  var TAB_BASE = { 1: 2, 2: 1, 3: 3, 4: 6, 5: 4 };
  panels.forEach(function (c, i) {
    var tab = i + 1;
    var base = TAB_BASE[tab];
    var says = all(".say", c);
    says.forEach(function (el, k) {
      var kind = el.classList.contains("you") ? "you" : "dot";
      var key = el.getAttribute("data-said");
      var to = base + 0.84;
      for (var j = k + 1; j < says.length; j++) {
        if (says[j].classList.contains("dot")) {
          var next = TL.said[says[j].getAttribute("data-said")];
          to = kind === "dot" ? next - 0.06 : base === 6 ? TL.leaveWalk[0] + 0.04 : base === 2 ? TL.walk2[0] + 0.04 : Math.min(to, next + 0.36);
          break;
        }
      }
      addBubble(kind, el, key ? TL.said[key] : base - 0.04, to, tab);
    });
  });

  var geo = null, tagW = {};
  function measure() {
    tagW = {};
    var y = window.scrollY || window.pageYOffset || 0;
    var vw = window.innerWidth;
    var tall = tallQuery.matches;
    var sr = stageEl.getBoundingClientRect();
    geo = {
      vh: window.innerHeight,
      vw: vw,
      tall: tall,
      stageTop: sr.top + y,
      stageH: sr.height,
      rest: rest.getBoundingClientRect().top + y,
      col: tall ? 0 : Math.min(vw * 0.44, 620)
    };
    var g = gh.getBoundingClientRect();
    var wr = word.getBoundingClientRect();
    var ic = parseFloat(window.getComputedStyle(pill).getPropertyValue("--ic")) || 56;
    geo.ic = ic;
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
    dock(0.016);
  }

  var zone = 0;
  var active = 1;
  var paused = false;
  var play = { elapsed: 0, lastNow: 0 };

  function detectZone() {
    if (!geo) return 0;
    var y = window.scrollY || window.pageYOffset || 0;
    if (y < geo.stageTop - geo.vh * 0.28) return 0;
    if (y + geo.vh * 0.45 >= geo.rest) return 2;
    return 1;
  }

  function clearBubbles() {
    bubbles.forEach(function (b) {
      if (b.on || b.st) {
        b.on = false;
        b.st = "";
        b.el.classList.remove("on", "gone");
      }
    });
  }

  function updateTabs() {
    tabs.forEach(function (t, idx) {
      var n = idx + 1;
      var on = n === active;
      t.classList.toggle("on", on);
      t.setAttribute("aria-selected", on ? "true" : "false");
      if (!on) t.style.setProperty("--p", "0");
    });
    panels.forEach(function (p, idx) {
      p.classList.toggle("on", idx + 1 === active);
    });
    if (pauseBtn) {
      pauseBtn.setAttribute("aria-pressed", paused ? "true" : "false");
      pauseBtn.setAttribute("aria-label", paused ? "Play" : "Pause");
      pauseBtn.classList.toggle("paused", paused);
    }
  }

  function selectTab(n, restart) {
    var count = tabs.length;
    active = ((n - 1 + count) % count) + 1;
    if (restart !== false) {
      play.elapsed = reduced ? PLAY[active].dur : 0;
      play.lastNow = performance.now();
      clearBubbles();
    }
    updateTabs();
    if (zone === 1 && api) api.setTarget(evalPlay(active, play.elapsed), false);
    if (!api) setStill(zone === 1 ? TAB_BASE[active] : zone === 2 ? 5 : 0);
  }

  function syncZone() {
    var next = detectZone();
    if (next === zone) return;
    var prev = zone;
    zone = next;
    if (zone === 1) {
      play.lastNow = performance.now();
      if (prev === 0) {
        play.elapsed = reduced ? PLAY[active].dur : 0;
        clearBubbles();
      }
      if (api) api.setTarget(evalPlay(active, play.elapsed), false);
    } else {
      clearBubbles();
      if (api) api.setTarget(zone === 0 ? 0 : 5.2, false);
    }
    updateTabs();
  }

  var heroReady = false, dockAt = "", lastT = 0;
  var agent = { x: 0, y: 0, k: 0, top: 0, bottom: 0, align: 0.5 };
  var smoothPos = { ready: false, x: 0, y: 0, align: 0.5 };

  function anchor(tab) {
    var d = geo.dock;
    var pw = Math.max(geo.ic, d.f1 * pillLoose / 100);
    var headH = geo.ic + 5 + d.f1 * pillRatio / 2;
    if (geo.tall) {
      if (tab === 1) return { x: geo.vw - 24 - pw / 2, y: 92 + headH, align: 1 };
      if (tab === 2) return { x: 24 + pw / 2, y: 98 + headH, align: 0 };
      if (tab === 3) return { x: geo.vw * 0.52, y: 96 + headH, align: 0.5 };
      if (tab === 4) return { x: geo.vw - 24 - pw / 2, y: 108 + headH, align: 1 };
      return { x: Math.min(geo.vw - 24 - pw / 2, geo.vw * 0.7), y: 94 + headH, align: 0.75 };
    }
    if (tab === 1) return { x: Math.max(geo.col + 85, geo.vw * 0.53), y: Math.max(100, geo.vh * 0.14) + headH, align: 0.25 };
    if (tab === 2) return { x: Math.max(geo.col + 80, geo.vw * 0.52), y: Math.min(geo.vh - 195, Math.max(250, geo.vh * 0.58)) + headH, align: 0.3 };
    if (tab === 3) return { x: Math.min(geo.vw - 180, Math.max(geo.col + 230, geo.vw * 0.72)), y: Math.max(92, geo.vh * 0.13) + headH, align: 0.55 };
    if (tab === 4) return { x: Math.max(geo.col + 90, geo.vw * 0.56), y: Math.min(geo.vh - 195, Math.max(250, geo.vh * 0.56)) + headH, align: 0.35 };
    return { x: Math.max(geo.col + 100, geo.vw * 0.6), y: Math.max(100, geo.vh * 0.18) + headH, align: 0.5 };
  }

  function dock(dt) {
    if (!geo || !pill || !word) return;
    var y = window.scrollY || window.pageYOffset || 0;
    var u = reduced ? 1 : heroReady ? sat(y / Math.max(1, geo.stageTop)) : 0;
    if (!reduced && y < 1) u = 0;
    var show = reduced || u > 0;
    root.classList.toggle("docking", show && !reduced);
    pill.classList.toggle("on", show);
    if (!show) {
      smoothPos.ready = false;
      hero.style.removeProperty("--cut");
      dockAt = "";
      return;
    }
    var d = geo.dock;
    var A = anchor(active, lastT);
    var e = ease(sat(u / 0.46));
    var fs = reduced ? d.f1 : d.f0 + (d.f1 - d.f0) * ease(sat(u / 0.52));
    var h = fs * pillRatio;
    var tx, ty, tAlign;
    if (u < 0.995 && !reduced) {
      var s = ease(u), inv = 1 - s;
      var p0x = d.x0, p0y = d.y0 - y;
      var p1x = d.x1, p1y = d.y1;
      tx = inv * inv * p0x + 2 * inv * s * p1x + s * s * A.x;
      ty = inv * inv * p0y + 2 * inv * s * p1y + s * s * A.y;
      tAlign = 0.5 + (A.align - 0.5) * s;
      smoothPos.ready = true;
      smoothPos.x = tx;
      smoothPos.y = ty;
      smoothPos.align = tAlign;
    } else {
      tx = A.x;
      ty = A.y;
      tAlign = A.align;
      if (!smoothPos.ready || reduced) {
        smoothPos.ready = true;
        smoothPos.x = tx;
        smoothPos.y = ty;
        smoothPos.align = tAlign;
      } else {
        var damp = 1 - Math.exp(-(dt || 0.016) * 7.5);
        smoothPos.x += (tx - smoothPos.x) * damp;
        smoothPos.y += (ty - smoothPos.y) * damp;
        smoothPos.align += (tAlign - smoothPos.align) * damp;
        if (Math.abs(tx - smoothPos.x) < 0.25) smoothPos.x = tx;
        if (Math.abs(ty - smoothPos.y) < 0.25) smoothPos.y = ty;
        if (Math.abs(tAlign - smoothPos.align) < 0.002) smoothPos.align = tAlign;
      }
    }
    var cx = smoothPos.x, yc = smoothPos.y;
    var key = [Math.round(u * 1000), reduced, Math.round(cx * 2), Math.round(yc * 2), Math.round(smoothPos.align * 100)].join("|");
    if (key === dockAt) return;
    dockAt = key;
    hero.style.setProperty("--cut", Math.round(d.bottom + 6 + y - geo.heroTop) + "px");
    agent.x = cx;
    agent.y = yc;
    agent.k = ease(sat((u - 0.4) / 0.6));
    agent.align = smoothPos.align;
    agent.top = yc - h / 2 - 5 - geo.ic / 2;
    agent.bottom = yc + h / 2;
    pill.classList.toggle("afloat", u > 0.55);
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

  var WINDOWS = {
    shop: [[TL.ring[0], 1.85], [2.96, 3.25]],
    cafe: [[TL.route[0] + 0.06, 2.85], [1.02, 1.45]],
    work: [[2.96, 3.85], [5.95, 6.85]],
    paris: [[3.88, 4.26]],
    tokyo: [[4.1, 4.35]],
    haneda: [[4.36, 4.54]],
    hotel: [[TL.train[1] - 0.02, 4.8]]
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
      if (zone === 1) {
        for (var k = 0; k < WINDOWS[name].length; k++) {
          var w = WINDOWS[name][k];
          if (t >= w[0] && t < w[1]) on = true;
        }
      }
      var p = name === "clock" ? info.at.you : info.at[name];
      if (name === "clock" && on) clockNum.textContent = String(Math.max(1, Math.round(10 * span(t, TL.dwell))));
      place(name, on, p, name === "clock" ? "below" : "side");
    }
    place("you", info.found > 0.6 && zone === 0, info.at.you, "side");
  }

  function speak() {
    if (!pill || reduced) return;
    pill.classList.remove("speak");
    void pill.offsetWidth;
    pill.classList.add("speak");
  }

  function follow(b, vw) {
    if (b.kind === "you" || zone !== 1 || b.tab !== active) return;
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
    b.el.style.transform = "translate3d(" + Math.round(left) + "px," + Math.round(top) + "px,0)";
  }

  function setBubbles(info) {
    if (!geo) return;
    var t = info.t, you = info.at.you, vw = window.innerWidth, vh = window.innerHeight;
    var dotOn = null;
    bubbles.forEach(function (b) { follow(b, vw); });
    bubbles.forEach(function (b) {
      if (zone !== 1 || b.tab !== active) {
        if (b.on || b.st) {
          b.on = false;
          b.st = "";
          b.el.classList.remove("on", "gone");
        }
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
      if (b.kind !== "you" || zone !== 1 || b.tab !== active || !b.on) return;
      var M = 12;
      var minX = geo.tall ? M : Math.max(M, geo.col - 20);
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

  var stillOn = -1;
  function setStill(k) {
    if (k === stillOn) return;
    stillOn = k;
    stills.forEach(function (img, i) { img.classList.toggle("on", i === k); });
  }
  function loadStills() {
    var v = (tallQuery.matches ? "tall" : "wide") + (darkQuery.matches ? "-dark" : "");
    stills.forEach(function (img) {
      var src = "assets/media/ink-" + img.getAttribute("data-k") + "-" + v + ".jpg";
      if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    });
  }

  var api = null, fallbackRaf = 0;

  function fallbackFrame() {
    fallbackRaf = 0;
    syncZone();
    setRest();
    setStill(zone === 1 ? TAB_BASE[active] : zone === 2 ? 5 : 0);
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
    clearBubbles();
    loadStills();
    stillOn = -1;
    scheduleFallback();
  }

  var frameNow = 0;
  function onFrame(info) {
    var now = performance.now();
    var dt = frameNow ? Math.min(0.05, (now - frameNow) / 1000) : 0.016;
    frameNow = now;
    if (zone === 1) {
      var cfg = PLAY[active];
      if (!paused && !reduced) {
        var pdt = play.lastNow ? Math.min(0.05, (now - play.lastNow) / 1000) : 0.016;
        play.elapsed += pdt;
        if (play.elapsed >= cfg.dur) {
          selectTab(active + 1, true);
          cfg = PLAY[active];
        }
        api.setTarget(evalPlay(active, play.elapsed), false);
        var tab = tabs[active - 1];
        if (tab) tab.style.setProperty("--p", sat(play.elapsed / cfg.dur).toFixed(4));
      }
      play.lastNow = now;
    }
    lastT = info.t;
    setRest();
    setTags(info);
    dock(dt);
    setBubbles(info);
  }

  tabs.forEach(function (tab, idx) {
    tab.addEventListener("click", function () {
      selectTab(idx + 1, true);
    });
    tab.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown" || e.key === "ArrowRight") {
        e.preventDefault();
        var next = (idx + 1) % tabs.length;
        selectTab(next + 1, true);
        tabs[next].focus();
      } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
        e.preventDefault();
        var prev = (idx + tabs.length - 1) % tabs.length;
        selectTab(prev + 1, true);
        tabs[prev].focus();
      }
    });
  });
  if (prevBtn) prevBtn.addEventListener("click", function () { selectTab(active - 1, true); });
  if (nextBtn) nextBtn.addEventListener("click", function () { selectTab(active + 1, true); });
  if (pauseBtn) {
    pauseBtn.addEventListener("click", function () {
      paused = !paused;
      play.lastNow = performance.now();
      updateTabs();
    });
  }

  measurePill();
  measure();
  updateTabs();
  try {
    api = Ink.create(document.getElementById("ink"), { reduced: reduced, onFrame: onFrame, onLost: toFallback });
  } catch (e) {
    api = null;
  }

  if (api) {
    root.classList.add("live");
    measure();
    syncZone();
    api.start();
  } else {
    toFallback();
  }

  setTimeout(function () {
    heroReady = true;
    measure();
  }, reduced ? 0 : 1250);

  var cue = document.querySelector(".cue"), cueTimer = 0, cueOn = false;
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
      showCue(!!geo && y < geo.stageTop - 40);
    }, delay);
  }
  var scrollAnim = 0;
  function smoothTo(target) {
    if (scrollAnim) { cancelAnimationFrame(scrollAnim); scrollAnim = 0; }
    if (reduced) { window.scrollTo(0, Math.round(target)); return; }
    var start = window.scrollY || window.pageYOffset || 0;
    var delta = Math.round(target) - start;
    if (Math.abs(delta) < 1) return;
    var t0 = performance.now(), dur = 820;
    function step(now) {
      var p = sat((now - t0) / dur);
      var k = ease(p);
      window.scrollTo(0, Math.round(start + delta * k));
      if (p < 1) scrollAnim = requestAnimationFrame(step);
      else scrollAnim = 0;
    }
    scrollAnim = requestAnimationFrame(step);
  }
  if (cue) {
    cue.addEventListener("click", function () {
      if (!geo) return;
      if (!heroReady) { heroReady = true; measure(); }
      if (api) api.setTarget(evalPlay(active, 0), false);
      showCue(false);
      smoothTo(geo.stageTop);
    });
    armCue(reduced ? 0 : 150);
  }

  var wheelLock = 0, jumping = 0;
  function updateSnapLock() {
    if (!geo) return;
    var y = window.scrollY || window.pageYOffset || 0;
    root.classList.toggle("snap-lock", performance.now() >= jumping && y < geo.stageTop - 16);
  }
  window.addEventListener("wheel", function (e) {
    if (!geo || e.ctrlKey) return;
    var now = performance.now();
    if (now < jumping) return;
    if (now < wheelLock) { e.preventDefault(); return; }
    var y = window.scrollY || window.pageYOffset || 0;
    var dir = e.deltaY > 0 ? 1 : e.deltaY < 0 ? -1 : 0;
    if (!dir) return;
    var snapDown = dir > 0 && y < geo.stageTop - 16;
    var snapUp = dir < 0 && y > 4 && y <= geo.stageTop + 32;
    if (!snapDown && !snapUp) return;
    e.preventDefault();
    if (Math.abs(e.deltaY) < 4) return;
    if (!heroReady && snapDown) { heroReady = true; measure(); }
    if (api) api.setTarget(snapDown ? evalPlay(active, 0) : 0, false);
    wheelLock = now + 900;
    showCue(false);
    smoothTo(snapDown ? geo.stageTop : 0);
  }, { passive: false });
  all('a[href^="#"]').forEach(function (a) {
    a.addEventListener("click", function () {
      jumping = performance.now() + 900;
      root.classList.remove("snap-lock");
      showCue(false);
    });
  });

  function onScroll() {
    if (!heroReady && (window.scrollY || window.pageYOffset || 0) > 1) {
      heroReady = true;
      measure();
    }
    updateSnapLock();
    if (cue) {
      showCue(false);
      armCue(reduced ? 200 : 400);
    }
    syncZone();
    setRest();
    if (api) {
      dock(0.016);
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
    dock(0.016);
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
      frameNow = performance.now();
      play.lastNow = frameNow;
      api.start();
    }
  });

  all(".more, .guide-btn").forEach(function (btn) {
    var target = document.getElementById(btn.getAttribute("aria-controls"));
    if (!target) return;
    var label = btn.firstChild;
    var openText = btn.getAttribute("data-open-label") || "Show less";
    var closedText = btn.getAttribute("data-closed-label") || "Learn more";
    btn.addEventListener("click", function () {
      var open = btn.getAttribute("aria-expanded") !== "true";
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      target.classList.toggle("open", open);
      label.textContent = open ? openText : closedText;
      setTimeout(measure, 650);
    });
  });

  all(".faq details").forEach(function (d) {
    d.addEventListener("toggle", function () { setTimeout(measure, 50); });
  });
})();
