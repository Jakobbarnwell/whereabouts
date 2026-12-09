(function () {
  "use strict";

  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var timeFmt = null;
  try {
    timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  } catch (e) {
    timeFmt = null;
  }

  function parisParts(now) {
    try {
      var p = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(now);
      var h = 0, m = 0;
      p.forEach(function (x) {
        if (x.type === "hour") h = parseInt(x.value, 10) % 24;
        if (x.type === "minute") m = parseInt(x.value, 10);
      });
      return { h: h, m: m };
    } catch (e) {
      return { h: now.getUTCHours() + 1, m: now.getUTCMinutes() };
    }
  }

  function tick() {
    var now = new Date();
    if (timeFmt) {
      var s = timeFmt.format(now).replace(",", "");
      $$("[data-paris-time]").forEach(function (el) { if (el.textContent !== s) el.textContent = s; });
    }
    var pp = parisParts(now);
    var hh = $("#clock .hh"), mm = $("#clock .mm");
    if (hh && mm) {
      hh.style.transform = "rotate(" + ((pp.h % 12) * 30 + pp.m * 0.5) + "deg)";
      mm.style.transform = "rotate(" + pp.m * 6 + "deg)";
    }
  }
  tick();
  setInterval(tick, 10000);

  var panel = $("#panel");
  var orb = $("#orb");
  var pin = $("#pin");
  var bubble = $("#bubble");
  var statusEl = $("#status");
  var nPings = $("#n-pings");
  var nSpoke = $("#n-spoke");
  var streetEl = panel ? $('[data-field="street"]', panel) : null;
  var hoodEl = panel ? $('[data-field="neighborhood"]', panel) : null;
  var mode = "normal";
  var lastStreet = "Rue du Général Blaise";
  var bubbleTimer = 0;

  function setStatus(text, walking) {
    if (!statusEl) return;
    statusEl.lastElementChild.textContent = text;
    statusEl.classList.toggle("walk", !!walking);
  }

  function blink(el) {
    if (!el || reduced) return;
    el.classList.remove("blink");
    void el.offsetWidth;
    el.classList.add("blink");
  }

  function renderFields() {
    if (!panel) return;
    panel.classList.toggle("is-paused", mode === "paused");
    if (mode === "city") {
      streetEl.textContent = "Hidden in City only";
      hoodEl.textContent = "Hidden in City only";
      streetEl.classList.add("hid");
      hoodEl.classList.add("hid");
      setStatus("Dot sees the city, not the street", false);
    } else {
      streetEl.textContent = lastStreet;
      hoodEl.textContent = "Paris 11e Arrondissement";
      streetEl.classList.remove("hid");
      hoodEl.classList.remove("hid");
    }
    if (mode === "paused") setStatus("Paused from your dashboard", false);
    if (pin) pin.classList.toggle("off", mode !== "normal");
  }

  var map = null;
  function onEvent(name, data) {
    if (name === "reset") {
      if (nPings) nPings.textContent = "0";
      if (nSpoke) nSpoke.textContent = "0";
      if (bubble) bubble.classList.remove("show", "done");
      if (mode === "normal") setStatus("Walking home", true);
      return;
    }
    if (name === "street") {
      lastStreet = data.name;
      if (mode === "normal") {
        streetEl.textContent = data.name;
        blink(streetEl);
      }
      return;
    }
    if (name === "ping") {
      if (nPings) nPings.textContent = String(data.count);
      return;
    }
    if (name === "nudge") {
      if (nSpoke) nSpoke.textContent = String(data.spoke);
      if (bubble) {
        bubble.classList.remove("done");
        bubble.classList.add("show");
      }
      return;
    }
    if (name === "unsub") {
      if (bubble) bubble.classList.add("done");
      clearTimeout(bubbleTimer);
      if (!reduced) bubbleTimer = setTimeout(function () { if (bubble) bubble.classList.remove("show"); }, 2600);
      return;
    }
    if (name === "arrive") {
      if (mode === "normal") setStatus("Arrived. Noted silently", false);
      return;
    }
  }

  function placePin(api) {
    if (!pin || !api.webgl) return;
    var p = api.project(0, 0, 0);
    if (!p) return;
    pin.style.transform = "translate3d(" + p.x.toFixed(1) + "px," + p.y.toFixed(1) + "px,0)";
  }

  function startMap() {
    var canvas = $("#map");
    if (!canvas || !orb || !window.WAMap) {
      if (orb) orb.classList.add("on");
      return;
    }
    map = window.WAMap.create({
      canvas: canvas,
      frame: orb,
      reduced: reduced,
      onEvent: onEvent,
      onFrame: placePin,
      onLost: function () { orb.classList.remove("gl"); }
    });
    if (!map) { orb.classList.add("on"); return; }
    if (map.webgl) orb.classList.add("gl");
    requestAnimationFrame(function () { orb.classList.add("on"); });
    map.start();
    var heroVisible = true;
    function sync() { map.setVisible(heroVisible && !document.hidden); }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        heroVisible = entries[0].isIntersecting;
        sync();
      }, { threshold: 0 }).observe(orb);
    }
    document.addEventListener("visibilitychange", sync);
    var rt = 0;
    window.addEventListener("resize", function () {
      clearTimeout(rt);
      rt = setTimeout(function () { map.layout(); }, 120);
    });
  }

  $$(".seg button[data-mode]").forEach(function (b) {
    b.addEventListener("click", function () {
      mode = b.getAttribute("data-mode");
      $$(".seg button[data-mode]").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      if (map) map.setMode(mode);
      if (!map || !map.webgl) {
        var still = $(".orb-fallback");
        if (still) still.src = "assets/media/hero-" + mode + ".jpg";
      }
      renderFields();
      if (mode === "normal") {
        var s = map && map.sim;
        if (s && s.arrived) setStatus("Arrived. Noted silently", false);
        else setStatus("Walking home", true);
      }
    });
  });

  var picks = $$(".what-list button");
  var metro = $("#metro");
  var whatVisible = false;
  function playMetro() {
    if (!metro) return;
    var on = $('#disc figure[data-k="quiet"]').classList.contains("on");
    if (on && whatVisible && !reduced) {
      if (metro.preload !== "auto") metro.preload = "auto";
      var pr = metro.play();
      if (pr && pr.catch) pr.catch(function () {});
    } else if (!metro.paused) {
      metro.pause();
    }
  }
  function pick(k) {
    picks.forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-k") === k ? "true" : "false"); });
    $$("#disc figure, .say > div, .what-fact > p").forEach(function (el) {
      el.classList.toggle("on", el.getAttribute("data-k") === k);
    });
    playMetro();
  }
  var hoverable = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  picks.forEach(function (b) {
    b.addEventListener("click", function () { pick(b.getAttribute("data-k")); });
    if (hoverable) b.addEventListener("pointerenter", function () { pick(b.getAttribute("data-k")); });
  });
  if ("IntersectionObserver" in window && metro) {
    new IntersectionObserver(function (e) {
      whatVisible = e[0].isIntersecting;
      playMetro();
    }, { threshold: 0.2 }).observe($("#disc"));
  }

  var grid = $("#grid24");
  if (grid) {
    var visits = { "08:40": "v", "09:10": "v", "12:30": "v", "13:20": "v", "18:30": "v", "19:10": "v", "18:05": "d", "18:55": "d" };
    var frag = document.createDocumentFragment();
    for (var h = 0; h < 24; h++) {
      var col = document.createElement("div");
      col.className = "hour";
      for (var m = 0; m < 60; m += 5) {
        var key = (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m;
        var dot = document.createElement("i");
        dot.className = "pt" + (visits[key] ? " " + visits[key] : "");
        dot.style.transitionDelay = reduced ? "0s" : ((h * 12 + m / 5) * 0.0045).toFixed(3) + "s";
        col.appendChild(dot);
      }
      frag.appendChild(col);
    }
    grid.appendChild(frag);
  }

  var stageInput = $("#stage");
  var stageNames = ["Deploy", "Pair your phone", "Connect ChatGPT", "Start Dot"];
  function setStage(n, fromInput) {
    n = Math.max(1, Math.min(4, n | 0));
    if (!fromInput && stageInput) stageInput.value = String(n);
    if (stageInput) stageInput.setAttribute("aria-valuetext", "Step " + n + " of 4: " + stageNames[n - 1]);
    $$("[data-stage]").forEach(function (el) { el.classList.toggle("on", el.getAttribute("data-stage") === String(n)); });
    $$(".stages button").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-go") === String(n)); });
    var fill = $("#track-fill");
    if (fill) fill.style.width = ((n - 1) / 3) * 100 + "%";
  }
  if (stageInput) {
    stageInput.addEventListener("input", function () { setStage(parseInt(stageInput.value, 10), true); });
    $$(".stages button").forEach(function (b) {
      b.addEventListener("click", function () { setStage(parseInt(b.getAttribute("data-go"), 10)); });
    });
    setStage(1);
  }

  var worker = $("#worker");
  function cleanWorker(v) {
    v = (v || "").trim();
    if (!v) return "";
    if (!/^https?:\/\//i.test(v)) v = "https://" + v;
    try {
      var u = new URL(v);
      if (!/\./.test(u.hostname)) return "";
      return "https://" + u.hostname;
    } catch (e) {
      return "";
    }
  }
  function applyWorker() {
    var base = cleanWorker(worker && worker.value) || "https://your-worker.workers.dev";
    $$(".w-mcp").forEach(function (el) { el.textContent = base + "/mcp"; });
    $$(".w-setup").forEach(function (el) { el.textContent = base + "/setup"; });
  }
  if (worker) {
    try {
      var saved = localStorage.getItem("wa-worker");
      if (saved) worker.value = saved;
    } catch (e) {}
    applyWorker();
    worker.addEventListener("input", function () {
      applyWorker();
      try {
        var c = cleanWorker(worker.value);
        if (c) localStorage.setItem("wa-worker", c); else localStorage.removeItem("wa-worker");
      } catch (e) {}
    });
  }

  function copyText(text, btn, label) {
    function done(ok) {
      if (!btn) return;
      btn.textContent = ok ? "Copied" : "Select and copy";
      setTimeout(function () { btn.textContent = label; }, 1800);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallbackCopy(text)); });
    } else {
      done(fallbackCopy(text));
    }
  }
  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  $$(".copy-btn").forEach(function (b) {
    b.addEventListener("click", function () {
      var src = $(b.getAttribute("data-copy"));
      if (src) copyText(src.textContent, b, "Copy");
    });
  });

  var prompts = [
    "Subscribe to location.visit on Whereabouts. Treat arrivals and departures as silent background context — update your notes and stay quiet unless something genuinely needs my attention (a new country, a delivery while I'm out, or a flight/appointment I'm running late for).",
    "Subscribe to location.visit with country_only: true on Whereabouts. Whenever I land in a new country, check my email and calendar and send my hotel address in local script, fastest airport route, and eSIM/roaming status.",
    "Subscribe to location.geofence on Whereabouts for 42 Rue Oberkampf, Paris (on: enter, radius_m: 300). Remind me to pick up my parcel with code 849201 when I walk nearby, then unsubscribe."
  ];
  var promptText = $("#prompt-text");
  var current = 0;
  $$(".prompt-tabs button").forEach(function (b) {
    b.addEventListener("click", function () {
      current = parseInt(b.getAttribute("data-p"), 10);
      $$(".prompt-tabs button").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      if (promptText) promptText.textContent = prompts[current];
    });
  });
  var copyPrompt = $("#copy-prompt");
  if (copyPrompt) copyPrompt.addEventListener("click", function () { copyText(prompts[current], copyPrompt, "Copy prompt"); });

  var mini = $("#mini");
  if (mini) {
    var mb = $("button", mini);
    mb.addEventListener("click", function () {
      var stopped = mini.classList.toggle("stopped");
      mb.textContent = stopped ? "Undo" : "Stop";
    });
  }

  var qr = $("#qr");
  if (qr && qr.getContext) {
    var ctx = qr.getContext("2d");
    var N = 29, seed = 20261209;
    function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, N, N);
    ctx.fillStyle = "#1c1c1c";
    function finder(x, y) {
      ctx.fillRect(x, y, 7, 7);
      ctx.clearRect(x + 1, y + 1, 5, 5);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x + 1, y + 1, 5, 5);
      ctx.fillStyle = "#1c1c1c";
      ctx.fillRect(x + 2, y + 2, 3, 3);
    }
    for (var y = 0; y < N; y++) {
      for (var x = 0; x < N; x++) {
        var inF = (x < 8 && y < 8) || (x > N - 9 && y < 8) || (x < 8 && y > N - 9);
        if (!inF && rnd() > 0.52) ctx.fillRect(x, y, 1, 1);
      }
    }
    finder(0, 0);
    finder(N - 7, 0);
    finder(0, N - 7);
  }

  var day = $("#day");
  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) {
          en.target.classList.add("in");
          io.unobserve(en.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    $$("[data-reveal]").forEach(function (el) { io.observe(el); });
    if (day) io.observe(day);
  } else {
    $$("[data-reveal]").forEach(function (el) { el.classList.add("in"); });
    if (day) day.classList.add("in");
  }

  renderFields();
  startMap();
})();
