(function () {
  "use strict";

  var R = {
    shop: [474,325,447,283,444,285,443,285,442,285,441,285,440,285,439,285,438,286,434,288,433,285,431,282,401,302,401,301,396,303,378,277,378,275,375,274,372,271,370,267,369,267,365,266,364,266,364,265,363,264,361,265,333,211,330,205,307,155,303,149,259,59,256,52,220,-21,213,-27,197,-53,195,-52,194,-54,194,-55,193,-56,192,-56,191,-57,189,-57,188,-56,186,-59,185,-59,183,-59,159,-52,127,-43,120,-41,80,-31,71,-28,64,-26,36,-19,22,-15,17,-13,-13,-2],
    cafe: [-13,-2,17,-13,22,-15,36,-19,64,-26,71,-28,80,-31,120,-41,127,-43,159,-52,183,-59,185,-59,186,-59,192,-61,195,-62,197,-62,208,-66,221,-69,231,-72,241,-75,250,-79,276,-88,381,-126,389,-129,395,-131,394,-133,424,-143],
    work: [424,-143,394,-133,395,-131,389,-129,381,-126,276,-88,250,-79,241,-75,231,-72,210,-79,206,-80,204,-81,199,-82,187,-85,178,-88,167,-91,163,-92,138,-100,55,-123,35,-129,29,-130,12,-135,-33,-148,-64,-157,-85,-163,-96,-166,-110,-171,-127,-176,-128,-176,-141,-180,-155,-183,-174,-188,-182,-190,-188,-192,-203,-196,-224,-201,-229,-203,-254,-210,-280,-218,-291,-221,-316,-228,-343,-236,-353,-239,-382,-248,-393,-251,-460,-270,-464,-271,-471,-273,-474,-274,-478,-274,-492,-260,-495,-256,-499,-251,-504,-247,-512,-237,-514,-235,-518,-230,-528,-225,-537,-232,-561,-252],
    flight: [0,0,139,-205,290,-415,453,-628,629,-844,822,-1063,1033,-1284,1264,-1504,1516,-1723,1793,-1936,2095,-2141,2425,-2333,2782,-2507,3165,-2657,3571,-2776,3997,-2859,4434,-2902,4875,-2902,5312,-2859,5737,-2775,6144,-2656,6527,-2507,6884,-2333,7213,-2141,7516,-1936,7792,-1722,8045,-1503,8275,-1283,8486,-1062,8679,-843,8856,-627,9018,-414,9169,-205,9308,1,9437,202,9558,399,9671,591,9778,780,9878,965,9973,1146,10062,1324]
  };

  var NS = "http://www.w3.org/2000/svg";
  var root = document.documentElement;
  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function sat(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function span(t, a, b) { return sat((t - a) / (b - a)); }
  function ease(v) { return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2; }
  function out3(v) { return 1 - Math.pow(1 - v, 3); }
  function pairs(a) { var p = []; for (var i = 0; i < a.length; i += 2) p.push([a[i], a[i + 1]]); return p; }

  function Path(pts) {
    this.pts = pts;
    this.cum = [0];
    for (var i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.len = this.cum[this.cum.length - 1];
  }
  Path.prototype.at = function (d) {
    var p = this.pts, c = this.cum, n = c.length;
    if (d <= 0) return p[0];
    if (d >= this.len) return p[n - 1];
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (c[m] < d) lo = m; else hi = m; }
    var k = (d - c[lo]) / ((c[hi] - c[lo]) || 1);
    return [p[lo][0] + (p[hi][0] - p[lo][0]) * k, p[lo][1] + (p[hi][1] - p[lo][1]) * k];
  };
  Path.prototype.upto = function (d) {
    var p = this.pts, c = this.cum, out = [p[0]];
    for (var i = 1; i < p.length && c[i] < d; i++) out.push(p[i]);
    if (d > 0) out.push(this.at(d));
    return out;
  };

  var shop = new Path(pairs(R.shop)), cafe = new Path(pairs(R.cafe)), work = new Path(pairs(R.work)), flight = new Path(pairs(R.flight));
  var P = {
    home: shop.pts[0],
    shop: shop.pts[shop.pts.length - 1],
    cafe: cafe.pts[cafe.pts.length - 1],
    work: work.pts[work.pts.length - 1],
    paris: flight.pts[0],
    tokyo: flight.pts[flight.pts.length - 1]
  };
  var RING = 300;
  var enter = shop.len;
  for (var e = 0; e <= shop.len; e += 2) {
    var q = shop.at(e);
    if (Math.hypot(q[0] - P.shop[0], q[1] - P.shop[1]) <= RING) { enter = e; break; }
  }
  var arcTop = flight.pts.reduce(function (m, p) { return Math.min(m, p[1]); }, 0);

  var T = {
    parcel: { mail: [0.5, 2.6], shop: 2.8, ring: [2.9, 3.9], set: [3.7, 6.2], walk: [6.4, 10.4], end: 14 },
    nearby: { ask: 0.5, ping: [1.6, 2.5], route: [2.4, 3.2], reply: 3.1, walk: [4.6, 7.4], end: 10 },
    work: { walk: [0.4, 3.4], dwell: [3.5, 6.0], reply: 6.1, end: 11 },
    travel: { fly: [0.6, 3.8], land: 3.8, reply: 4.2, end: 10 },
    hero: { ping: [0.3, 1.3], end: 3 }
  };
  T.parcel.fire = T.parcel.walk[0] + (T.parcel.walk[1] - T.parcel.walk[0]) * enter / shop.len;
  T.parcel.dry = [T.parcel.fire + 2.8, T.parcel.fire + 3.6];

  var SCENES = {
    hero: {
      box: [P.home[0] - 330, P.home[1] - 220, P.home[0] + 330, P.home[1] + 200],
      layers: ["minor", "mid", "major"],
      still: 3,
      marks: [],
      bubbles: {},
      draw: function (S, t) {
        S.you(P.home, 1, true);
        S.ripple(0, P.home, span(t, T.hero.ping[0], T.hero.ping[1]), 170);
      }
    },
    parcel: {
      box: [P.shop[0] - RING - 20, P.shop[1] - RING - 20, P.home[0] + 40, P.home[1] + 40],
      layers: ["minor", "mid", "major"],
      still: T.parcel.fire + 1.4,
      marks: [{ k: "shop", at: P.shop, label: "Parcel shop", side: "l" }],
      bubbles: { mail: T.parcel.mail, set: T.parcel.set, fire: [T.parcel.fire + 0.1, 99] },
      draw: function (S, t) {
        var c = T.parcel, d = span(t, c.walk[0], c.walk[1]) * shop.len;
        S.mark("shop", span(t, c.shop, c.shop + 0.3));
        var dry = 1 - span(t, c.dry[0], c.dry[1]);
        var flash = t >= c.fire ? 1 - span(t, c.fire, c.fire + 0.7) : 0;
        S.ring(P.shop, RING, ease(span(t, c.ring[0], c.ring[1])), dry, flash);
        S.trail(shop.upto(d), t >= c.walk[0] ? 1 : 0);
        S.you(shop.at(d), 1, false);
      }
    },
    nearby: {
      box: [P.shop[0] - 150, P.cafe[1] - 120, P.cafe[0] + 120, P.shop[1] + 170],
      layers: ["minor", "mid", "major"],
      still: 4.2,
      marks: [{ k: "cafe", at: P.cafe, label: "Café Charbon" }],
      bubbles: { ask: [T.nearby.ask, 99], reply: [T.nearby.reply, 99] },
      draw: function (S, t) {
        var c = T.nearby, d = span(t, c.walk[0], c.walk[1]) * cafe.len;
        S.mark("cafe", span(t, c.route[0], c.route[0] + 0.3));
        S.route(cafe.upto(ease(span(t, c.route[0], c.route[1])) * cafe.len), t >= c.route[0] ? 1 : 0);
        S.ripple(0, d > 0 ? cafe.at(d) : P.shop, span(t, c.ping[0], c.ping[1]), 150);
        S.you(cafe.at(d), 1, false);
      }
    },
    work: {
      box: [P.work[0] - 140, P.work[1] - 150, P.cafe[0] + 90, P.cafe[1] + 120],
      layers: ["minor", "mid", "major"],
      still: 7,
      marks: [{ k: "work", at: P.work, label: "Work" }],
      bubbles: { reply: [T.work.reply, 99] },
      draw: function (S, t) {
        var c = T.work, d = ease(span(t, c.walk[0], c.walk[1])) * work.len;
        S.mark("work", 1);
        S.bloom(P.work, 95 * out3(span(t, c.dwell[0], c.dwell[1])), t >= c.dwell[0] ? 1 : 0);
        S.trail(work.upto(d), t >= c.walk[0] ? 1 : 0);
        var p = work.at(d);
        S.you(p, 1, false);
        S.clock(p, t >= c.dwell[0] && t < c.reply + 1.4, Math.max(1, Math.round(10 * span(t, c.dwell[0], c.dwell[1]))));
      }
    },
    travel: {
      box: [P.paris[0] - 900, arcTop - 500, P.tokyo[0] + 700, P.tokyo[1] + 900],
      layers: ["world"],
      still: 6,
      marks: [{ k: "paris", at: P.paris, label: "Paris" }, { k: "tokyo", at: P.tokyo, label: "Tokyo", side: "l" }],
      bubbles: { reply: [T.travel.reply, 99] },
      draw: function (S, t) {
        var c = T.travel, d = ease(span(t, c.fly[0], c.fly[1])) * flight.len;
        S.mark("paris", 1);
        S.mark("tokyo", span(t, c.land, c.land + 0.3));
        S.trail(flight.upto(d), t >= c.fly[0] ? 1 : 0);
        S.ripple(0, P.tokyo, span(t, c.land, c.land + 1), 1400);
        S.bloom(P.tokyo, 520 * out3(span(t, c.land, c.land + 1.2)), t >= c.land ? 1 : 0);
        S.you(flight.at(d), 1, false);
      }
    }
  };

  function el(tag, cls, parent, svg) {
    var n = svg ? document.createElementNS(NS, tag) : document.createElement(tag);
    if (cls) n.setAttribute("class", cls);
    if (parent) parent.appendChild(n);
    return n;
  }
  function pts(list) {
    var s = "";
    for (var i = 0; i < list.length; i++) s += (i ? " " : "") + list[i][0].toFixed(1) + "," + list[i][1].toFixed(1);
    return s;
  }
  function arc(c, r, p) {
    if (p <= 0) return "";
    if (p >= 0.999) return "M" + (c[0] - r) + " " + c[1] + "a" + r + " " + r + " 0 1 0 " + 2 * r + " 0a" + r + " " + r + " 0 1 0 " + -2 * r + " 0";
    var a0 = -Math.PI / 2, a1 = a0 + p * 2 * Math.PI;
    var x0 = c[0] + r * Math.cos(a0), y0 = c[1] + r * Math.sin(a0), x1 = c[0] + r * Math.cos(a1), y1 = c[1] + r * Math.sin(a1);
    return "M" + x0.toFixed(1) + " " + y0.toFixed(1) + "A" + r + " " + r + " 0 " + (p > 0.5 ? 1 : 0) + " 1 " + x1.toFixed(1) + " " + y1.toFixed(1);
  }

  function Demo(fig) {
    var self = this;
    this.fig = fig;
    this.name = fig.getAttribute("data-scene");
    this.sc = SCENES[this.name];
    this.stage = fig.querySelector(".stage");
    this.svg = fig.querySelector(".map");
    this.head = fig.querySelector(".head");
    this.fx = el("g", "fx", this.svg, true);
    this.layer = el("div", "pins", this.stage);
    this.cache = {};
    this.parts = {
      bloom: el("circle", "bloom", this.fx, true),
      ringFill: el("circle", "ring-fill", this.fx, true),
      ring: el("path", "ring", this.fx, true),
      route: el("polyline", "route", this.fx, true),
      trail: el("polyline", "trail", this.fx, true),
      ripple: el("circle", "ripple", this.fx, true)
    };
    this.marks = {};
    this.sc.marks.forEach(function (m) {
      var pin = el("span", "pin-mark", self.layer);
      var tag = el("span", "tag", pin);
      tag.textContent = m.label;
      self.marks[m.k] = { el: pin, tag: tag, side: m.side, at: m.at, on: -1 };
    });
    this.youEl = el("span", "me", this.layer);
    if (this.name === "hero") {
      var yt = el("span", "tag dark", this.youEl);
      yt.textContent = "You";
    }
    this.clockEl = el("span", "tag dark clock", this.layer);
    this.bubbles = [];
    Array.prototype.forEach.call(fig.querySelectorAll(".say[data-k]"), function (b) {
      var w = self.sc.bubbles[b.getAttribute("data-k")];
      self.bubbles.push({ el: b, win: w, kind: b.classList.contains("you") ? "you" : b.classList.contains("mail") ? "mail" : "dot", st: "" });
    });
    this.t = 0;
    this.playing = false;
    this.visible = false;
    this.last = 0;
    this.layout();
  }

  Demo.prototype.layout = function () {
    var W = this.stage.clientWidth, H = this.stage.clientHeight;
    if (!W || !H) return;
    var b = this.sc.box, bw = b[2] - b[0], bh = b[3] - b[1];
    var top = this.head ? Math.min(H * 0.42, W < 420 ? 156 : 168) : H * 0.07, bottom = H * 0.07, side = W * 0.07;
    var aw = W - 2 * side, ah = H - top - bottom;
    var s = Math.min(aw / bw, ah / bh);
    var cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    var vx = cx - (W / 2) / s, vy = cy - (top + ah / 2) / s;
    this.k = { s: s, x: vx, y: vy, W: W, H: H, top: top };
    this.svg.setAttribute("viewBox", vx.toFixed(2) + " " + vy.toFixed(2) + " " + (W / s).toFixed(2) + " " + (H / s).toFixed(2));
    this.svg.setAttribute("preserveAspectRatio", "none");
    for (var k in this.marks) {
      var m = this.marks[k], q = this.place(m.el, m.at);
      m.tag.classList.toggle("l", m.side === "l" || q[0] + 13 + m.tag.offsetWidth > W - 8);
    }
    this.render(this.t, true);
  };

  Demo.prototype.xy = function (p) {
    var k = this.k;
    return [(p[0] - k.x) * k.s, (p[1] - k.y) * k.s];
  };
  Demo.prototype.place = function (node, p) {
    var q = this.xy(p);
    node.style.transform = "translate3d(" + q[0].toFixed(1) + "px," + q[1].toFixed(1) + "px,0)";
    return q;
  };

  Demo.prototype.api = function () {
    var self = this, parts = this.parts, used = {};
    return {
      used: used,
      you: function (p, a) {
        used.you = true;
        self.youAt = self.place(self.youEl, p);
        self.youEl.style.opacity = a;
      },
      mark: function (k, a) {
        var m = self.marks[k];
        var on = a > 0.5;
        if (on !== m.on) { m.on = on; m.el.classList.toggle("on", on); }
      },
      ring: function (c, r, sweep, alpha, flash) {
        used.ring = true;
        parts.ring.setAttribute("d", arc(c, r, sweep));
        parts.ring.style.opacity = alpha;
        parts.ring.style.strokeWidth = (2 + 2.5 * flash).toFixed(2);
        parts.ringFill.setAttribute("cx", c[0]);
        parts.ringFill.setAttribute("cy", c[1]);
        parts.ringFill.setAttribute("r", r);
        parts.ringFill.style.opacity = (sweep >= 0.999 ? 1 : 0) * alpha * (0.55 + 0.45 * flash);
      },
      trail: function (list, a) {
        used.trail = true;
        parts.trail.setAttribute("points", list.length > 1 ? pts(list) : "");
        parts.trail.style.opacity = a;
      },
      route: function (list, a) {
        used.route = true;
        parts.route.setAttribute("points", list.length > 1 ? pts(list) : "");
        parts.route.style.opacity = a;
      },
      ripple: function (i, c, p, r) {
        used.ripple = true;
        parts.ripple.setAttribute("cx", c[0]);
        parts.ripple.setAttribute("cy", c[1]);
        parts.ripple.setAttribute("r", Math.max(0.01, r * out3(p)).toFixed(1));
        parts.ripple.style.opacity = p > 0 && p < 1 ? (1 - p) * 0.9 : 0;
      },
      bloom: function (c, r, a) {
        used.bloom = true;
        parts.bloom.setAttribute("cx", c[0]);
        parts.bloom.setAttribute("cy", c[1]);
        parts.bloom.setAttribute("r", Math.max(0.01, r).toFixed(1));
        parts.bloom.style.opacity = a;
      },
      clock: function (p, on, n) {
        used.clock = true;
        if (on) {
          var q = self.xy(p);
          self.clockEl.style.transform = "translate3d(" + q[0].toFixed(1) + "px," + (q[1] + 16).toFixed(1) + "px,0) translateX(-50%)";
          self.clockEl.textContent = n + " min";
        }
        self.clockEl.classList.toggle("on", on);
      }
    };
  };

  Demo.prototype.render = function (t, force) {
    var self = this;
    this.t = t;
    if (!this.k) return;
    var S = this.api();
    this.sc.draw(S, t);
    var parts = this.parts;
    if (!S.used.ring) { parts.ring.style.opacity = 0; parts.ringFill.style.opacity = 0; }
    if (!S.used.trail) parts.trail.style.opacity = 0;
    if (!S.used.route) parts.route.style.opacity = 0;
    if (!S.used.ripple) parts.ripple.style.opacity = 0;
    if (!S.used.bloom) parts.bloom.style.opacity = 0;
    if (!S.used.clock) this.clockEl.classList.remove("on");
    if (this.still) return;
    var dotTop = null;
    this.bubbles.forEach(function (b) {
      var st = t < b.win[0] ? "" : t < b.win[1] ? "on" : b.kind === "mail" ? "gone" : "";
      if (st !== b.st || force) {
        var was = b.st;
        b.st = st;
        b.el.classList.toggle("on", st === "on");
        b.el.classList.toggle("gone", st === "gone");
        if (!force && ((st === "on" && b.kind === "dot") || (st === "gone" && was === "on"))) self.speak();
      }
      if (st === "on" && b.kind !== "you") dotTop = b.el;
    });
    var sr = null;
    function hits(x, y, w, h) {
      for (var k in self.marks) {
        var m = self.marks[k];
        if (m.on !== true) continue;
        var r = m.tag.getBoundingClientRect(), rx = r.left - sr.left, ry = r.top - sr.top;
        if (x < rx + r.width && x + w > rx && y < ry + r.height && y + h > ry) return true;
      }
      return false;
    }
    this.bubbles.forEach(function (b) {
      if (b.kind !== "you" || !self.youAt || b.st !== "on") return;
      if (!sr) sr = self.stage.getBoundingClientRect();
      var w = b.el.offsetWidth, h = b.el.offsetHeight, k = self.k, M = 10;
      var x = Math.min(Math.max(self.youAt[0] - w / 2, M), k.W - M - w);
      var y = self.youAt[1] - 18 - h, down = false;
      var limit = dotTop ? dotTop.offsetTop + dotTop.offsetHeight + 8 : k.top * 0.45;
      if (y < limit || hits(x, y, w, h)) { y = self.youAt[1] + 18; down = true; }
      b.el.classList.toggle("down", down);
      b.el.style.setProperty("--tx", Math.round(Math.min(Math.max(self.youAt[0] - x, 16), w - 16)) + "px");
      b.el.style.transform = "translate3d(" + Math.round(x) + "px," + Math.round(y) + "px,0)";
    });
  };

  Demo.prototype.speak = function () {
    var h = this.head;
    if (!h) return;
    h.classList.remove("speak");
    void h.offsetWidth;
    h.classList.add("speak");
  };

  Demo.prototype.setStill = function (on) {
    this.still = on;
    this.fig.classList.toggle("still", on);
    this.bubbles.forEach(function (b) {
      b.el.classList.remove("on", "gone", "down");
      b.el.style.transform = "";
      b.st = "";
    });
    if (on) {
      this.stop();
      this.render(this.sc.still, true);
    } else {
      this.t = 0;
      this.render(0, true);
      if (this.visible) this.play();
    }
  };

  Demo.prototype.play = function () {
    if (this.playing || this.still) return;
    this.playing = true;
    this.last = 0;
    var self = this;
    function frame(now) {
      if (!self.playing) return;
      var dt = self.last ? Math.min(0.1, (now - self.last) / 1000) : 0;
      self.last = now;
      var t = self.t + dt, end = T[self.name].end;
      if (t > end) {
        if (self.name === "hero") { self.render(end); self.playing = false; return; }
        t = 0;
        self.render(0, true);
      }
      self.render(t);
      self.raf = requestAnimationFrame(frame);
    }
    this.raf = requestAnimationFrame(frame);
  };
  Demo.prototype.stop = function () {
    this.playing = false;
    if (this.raf) cancelAnimationFrame(this.raf);
  };
  Demo.prototype.replay = function () {
    this.stop();
    this.t = 0;
    this.render(0, true);
    this.play();
  };

  var demos = Array.prototype.map.call(document.querySelectorAll(".demo[data-scene]"), function (f) { return new Demo(f); });
  if (!demos.length) return;
  root.classList.add("demo-live");

  demos.forEach(function (d) {
    d.setStill(motion.matches);
    var btn = d.fig.querySelector(".replay");
    if (btn) btn.addEventListener("click", function () { d.replay(); });
  });

  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        var d = demos.filter(function (x) { return x.fig === en.target; })[0];
        if (!d) return;
        d.visible = en.isIntersecting;
        if (d.visible && !document.hidden) d.play();
        else d.stop();
      });
    }, { threshold: 0.35 });
    demos.forEach(function (d) { io.observe(d.fig); });
  } else {
    demos.forEach(function (d) { d.visible = true; d.play(); });
  }

  var resizeRaf = 0;
  window.addEventListener("resize", function () {
    if (resizeRaf) return;
    resizeRaf = requestAnimationFrame(function () {
      resizeRaf = 0;
      demos.forEach(function (d) { d.layout(); });
    });
  });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { demos.forEach(function (d) { d.layout(); }); });

  document.addEventListener("visibilitychange", function () {
    demos.forEach(function (d) {
      if (document.hidden) d.stop();
      else if (d.visible) d.play();
    });
  });

  function onMotion() { demos.forEach(function (d) { d.setStill(motion.matches); }); }
  if (motion.addEventListener) motion.addEventListener("change", onMotion);
  else if (motion.addListener) motion.addListener(onMotion);
})();

(function () {
  "use strict";
  var cue = document.querySelector(".cue"), target = document.getElementById("examples");
  if (!cue || !target) return;
  cue.hidden = false;
  var on = false, timer = 0;
  function show(v) {
    if (v === on) return;
    on = v;
    cue.classList.toggle("on", v);
  }
  function check() {
    show(window.scrollY < 40 && target.getBoundingClientRect().top > window.innerHeight * 0.35);
  }
  function arm(ms) {
    clearTimeout(timer);
    timer = setTimeout(check, ms);
  }
  arm(300);
  window.addEventListener("scroll", function () {
    if (window.scrollY >= 40) { clearTimeout(timer); show(false); }
    else arm(400);
  }, { passive: true });
  window.addEventListener("resize", function () { arm(300); });
  cue.addEventListener("click", function () {
    show(false);
    target.scrollIntoView({ block: "start" });
  });
})();
