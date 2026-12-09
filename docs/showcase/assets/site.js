(function () {
  "use strict";

  var root = document.documentElement;
  var Ink = window.WAInk;
  if (!Ink) return;
  var TL = Ink.timeline;

  var hero = document.querySelector(".hero");
  var chapters = Array.prototype.slice.call(document.querySelectorAll(".ch"));
  var rest = document.getElementById("rest");
  var pin = document.querySelector(".pin");
  var saids = Array.prototype.slice.call(document.querySelectorAll("[data-said]"));
  var stills = Array.prototype.slice.call(document.querySelectorAll("#stills img"));
  var tagEls = {};
  Array.prototype.forEach.call(document.querySelectorAll("[data-tag]"), function (el) { tagEls[el.getAttribute("data-tag")] = el; });
  var clockNum = tagEls.clock.querySelector("span");

  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var tallQuery = window.matchMedia("(max-width: 759px), (max-aspect-ratio: 9/10)");
  var reduced = motion.matches;

  function sat(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function span(t, r) { return sat((t - r[0]) / (r[1] - r[0])); }

  var geo = null;
  function measure() {
    tagW = {};
    var y = window.scrollY || window.pageYOffset || 0;
    geo = {
      vh: window.innerHeight,
      pin: pin.offsetHeight || window.innerHeight,
      ch: chapters.map(function (c) {
        var r = c.getBoundingClientRect();
        return { top: r.top + y, h: r.height };
      }),
      rest: rest.getBoundingClientRect().top + y
    };
  }

  function storyT() {
    var y = window.scrollY || window.pageYOffset || 0, g = geo;
    if (!g) return 0;
    if (y < g.ch[0].top) return sat(y / Math.max(1, g.ch[0].top));
    for (var i = 0; i < g.ch.length; i++) {
      var c = g.ch[i];
      var pinEnd = c.top + c.h - g.pin;
      var next = i + 1 < g.ch.length ? g.ch[i + 1].top : g.rest;
      if (y < pinEnd) return i + 1 + TL.pin * (y - c.top) / Math.max(1, pinEnd - c.top);
      if (y < next) return i + 1 + TL.pin + (1 - TL.pin) * (y - pinEnd) / Math.max(1, next - pinEnd);
    }
    return 5 + Math.min(0.2, (y - g.rest) / g.vh * 0.2);
  }

  var lastRest = -1;
  function setRest(t) {
    var r = Math.round(sat((t - 4.72) / 0.26) * 100) / 100;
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
    home: [[-1, 1.1]],
    shop: [[0.62, 2.74]],
    cafe: [[TL.route[0] + 0.06, 2.9]],
    work: [[2.8, 4.0]],
    paris: [[3.88, 4.3]],
    tokyo: [[4.12, 4.4]],
    haneda: [[4.42, 4.6]],
    hotel: [[TL.train[1] - 0.02, 4.8]],
    clock: [[TL.dwell[0] + 0.005, TL.dwell[1] + 0.06]]
  };
  var tagState = {};
  var tagW = {};
  function place(name, on, p, mode) {
    var el = tagEls[name];
    if (on !== tagState[name]) {
      tagState[name] = on;
      el.classList.toggle("on", on);
    }
    if (!on || !p) return;
    var tw = tagW[name] || (tagW[name] = el.offsetWidth), vw = window.innerWidth;
    var x = Math.round(p.x * 2) / 2, y = Math.round(p.y * 2) / 2;
    if (mode === "above") {
      x = Math.min(Math.max(x, 8 + tw / 2), vw - 8 - tw / 2);
      el.style.transform = "translate3d(" + x + "px," + (y - 22) + "px,0) translate(-50%,-100%)";
    } else if (x + 14 + tw > vw - 8 && x - 14 - tw > 8) {
      el.style.transform = "translate3d(" + (x - 14) + "px," + y + "px,0) translate(-100%,-50%)";
    } else {
      el.style.transform = "translate3d(" + (x + 14) + "px," + y + "px,0) translate(0,-50%)";
    }
  }

  var note = { until: 0, at: null };
  function setTags(info) {
    var t = info.t;
    for (var name in WINDOWS) {
      var on = false;
      for (var k = 0; k < WINDOWS[name].length; k++) {
        var w = WINDOWS[name][k];
        if (t >= w[0] && t < w[1]) on = true;
      }
      if (name === "home" && t < 0.05 && performance.now() - started < 1400 && !reduced) on = false;
      var p = name === "clock" ? info.at.you : info.at[name];
      if (name === "clock" && on) clockNum.textContent = String(Math.max(1, Math.round(10 * span(t, TL.dwell))));
      place(name, on, p, name === "clock" ? "above" : "side");
    }
    var noteOn = note.at && performance.now() < note.until && t < 0.9;
    place("note", !!noteOn, noteOn ? api.project(note.at) : null, "above");
  }

  function stillIndex(t) {
    if (t < 0.75) return 0;
    if (t >= 4.75) return 5;
    return Math.floor(t + 0.25);
  }
  var stillOn = -1;
  function setStill(t) {
    var k = stillIndex(t);
    if (k === stillOn) return;
    stillOn = k;
    stills.forEach(function (img, i) { img.classList.toggle("on", i === k); });
  }
  function loadStills() {
    var v = tallQuery.matches ? "tall" : "wide";
    stills.forEach(function (img) {
      var src = "assets/media/ink-" + img.getAttribute("data-k") + "-" + v + ".jpg";
      if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    });
  }

  var api = null, started = performance.now(), fallbackRaf = 0;

  function fallbackFrame() {
    fallbackRaf = 0;
    var t = Ink.snap(storyT());
    setSaid(t);
    setRest(t);
    setStill(t);
  }
  function scheduleFallback() {
    if (!fallbackRaf) fallbackRaf = requestAnimationFrame(fallbackFrame);
  }

  function toFallback() {
    if (api) {
      api.stop();
      api = null;
    }
    root.classList.remove("live");
    root.classList.add("nogl");
    Object.keys(tagEls).forEach(function (k) { tagEls[k].classList.remove("on"); });
    loadStills();
    stillOn = -1;
    scheduleFallback();
  }

  var hold = { timer: 0, x: 0, y: 0, active: false, at: null, noted: false };

  function onFrame(info) {
    setSaid(info.t);
    setRest(info.t);
    setTags(info);
    if (hold.active) {
      if (info.t > 0.62) endHold();
      else if (!hold.noted && api.holdTick() >= 1) {
        hold.noted = true;
        note.at = hold.at;
        note.until = performance.now() + 2600;
      }
    }
  }

  measure();
  try {
    api = Ink.create(document.getElementById("ink"), { reduced: reduced, onFrame: onFrame, onLost: toFallback });
  } catch (e) {
    api = null;
  }

  if (api) {
    root.classList.add("live");
    api.setTarget(storyT(), true);
    api.start();
  } else {
    toFallback();
  }

  function onScroll() {
    if (api) api.setTarget(storyT());
    else scheduleFallback();
  }
  window.addEventListener("scroll", onScroll, { passive: true });

  var resizeRaf = 0, lastW = window.innerWidth, lastH = window.innerHeight;
  function onResize() {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      var w = window.innerWidth, h = window.innerHeight;
      measure();
      if (api) {
        if (w !== lastW || Math.abs(h - lastH) > 140) api.resize();
        api.setTarget(storyT(), true);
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
  }
  if (motion.addEventListener) motion.addEventListener("change", onMotion);
  else if (motion.addListener) motion.addListener(onMotion);

  document.addEventListener("visibilitychange", function () {
    if (!api) return;
    if (document.hidden) api.stop();
    else api.start();
  });

  var BLOCK = "a, button, input, summary, details, h1, h2, h3, p, li, .mark, .hint, .gh, .say";
  function holdable(e) {
    if (!api) return false;
    if (api.info().t > 0.5) return false;
    var el = e.target;
    if (el && el.closest && el.closest(BLOCK)) return false;
    return true;
  }
  function startHold() {
    hold.timer = 0;
    if (!api || hold.active) return;
    hold.at = api.holdStart(hold.x, hold.y);
    hold.active = true;
    hold.noted = false;
  }
  function endHold() {
    if (hold.timer) {
      clearTimeout(hold.timer);
      hold.timer = 0;
    }
    if (!hold.active) return;
    hold.active = false;
    if (api) api.holdEnd();
  }

  document.addEventListener("pointermove", function (e) {
    if (e.pointerType === "mouse") {
      if (hold.active && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) < 6) return;
      endHold();
      hold.x = e.clientX;
      hold.y = e.clientY;
      if (holdable(e)) hold.timer = setTimeout(startHold, 650);
    } else if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) {
      endHold();
    }
  }, { passive: true });

  document.addEventListener("pointerdown", function (e) {
    if (e.pointerType === "mouse") {
      endHold();
      return;
    }
    endHold();
    hold.x = e.clientX;
    hold.y = e.clientY;
    if (holdable(e)) hold.timer = setTimeout(startHold, 320);
  }, { passive: true });

  ["pointerup", "pointercancel"].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (e.pointerType !== "mouse") endHold();
    }, { passive: true });
  });
  document.addEventListener("mouseleave", endHold);
  window.addEventListener("blur", endHold);
  document.addEventListener("contextmenu", function (e) {
    if (hold.active) e.preventDefault();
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

  Array.prototype.forEach.call(document.querySelectorAll(".faq details"), function (d) {
    d.addEventListener("toggle", function () { setTimeout(measure, 50); });
  });
})();
