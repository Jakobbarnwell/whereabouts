(function () {
  "use strict";

  var D = window.WA_INK;

  var LAT0 = 48.8644948, LON0 = 2.3720185, AX = 6378137, C0 = Math.cos(LAT0 * Math.PI / 180);
  function merc(lat) { return Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)); }
  function proj(lon, lat) { return [AX * C0 * (lon - LON0) * Math.PI / 180, AX * C0 * (merc(lat) - merc(LAT0))]; }

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sat(v) { return clamp(v, 0, 1); }
  function smooth(a, b, v) { var t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); }
  function ease(t) { t = sat(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function span(t, r) { return sat((t - r[0]) / (r[1] - r[0])); }
  function window01(t, a, b, f) { return sat((t - a) / f) * sat((b - t) / f); }

  function decode(arr, unit, ox, oy) {
    var lines = [], i = 0;
    while (i < arr.length) {
      var n = arr[i++], x = 0, y = 0, pts = [];
      for (var k = 0; k < n; k++) {
        x += arr[i++];
        y += arr[i++];
        pts.push([x * unit - ox, y * unit - oy]);
      }
      if (pts.length > 1) lines.push(pts);
    }
    return lines;
  }

  function offset(l, d) {
    var out = [], n = l.length;
    for (var i = 0; i < n; i++) {
      var a = l[Math.max(0, i - 1)], b = l[Math.min(n - 1, i + 1)];
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.sqrt(dx * dx + dy * dy) || 1;
      out.push([l[i][0] + d * dy / L, l[i][1] - d * dx / L]);
    }
    return out;
  }

  function flat(a) {
    var p = [];
    for (var i = 0; i < a.length; i += 2) p.push([a[i] / 10, a[i + 1] / 10]);
    return p;
  }

  function Path(pts) {
    this.pts = pts;
    this.cum = [0];
    for (var i = 1; i < pts.length; i++) {
      this.cum.push(this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    this.len = this.cum[this.cum.length - 1];
  }
  Path.prototype.at = function (d) {
    var pts = this.pts, cum = this.cum, n = cum.length;
    if (d <= 0) return pts[0].slice();
    if (d >= this.len) return pts[n - 1].slice();
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (cum[mid] < d) lo = mid; else hi = mid;
    }
    var f = (d - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
  };
  Path.prototype.enter = function (c, r) {
    for (var d = 0; d <= this.len; d += 1) {
      var p = this.at(d);
      if (Math.hypot(p[0] - c[0], p[1] - c[1]) < r) return d;
    }
    return this.len;
  };
  Path.prototype.exit = function (c, r) {
    for (var d = 0; d <= this.len; d += 1) {
      var p = this.at(d);
      if (Math.hypot(p[0] - c[0], p[1] - c[1]) >= r) return d;
    }
    return this.len;
  };
  Path.prototype.rel = function (o) {
    return this.pts.map(function (p) { return [p[0] - o[0], p[1] - o[1]]; });
  };

  function greatCircle(a, b, n) {
    var r = Math.PI / 180;
    function v(lon, lat) { return [Math.cos(lat * r) * Math.cos(lon * r), Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r)]; }
    var p = v(a[0], a[1]), q = v(b[0], b[1]);
    var w = Math.acos(clamp(p[0] * q[0] + p[1] * q[1] + p[2] * q[2], -1, 1)), s = Math.sin(w), out = [];
    for (var i = 0; i <= n; i++) {
      var t = i / n, k0 = Math.sin((1 - t) * w) / s, k1 = Math.sin(t * w) / s;
      var x = k0 * p[0] + k1 * q[0], y = k0 * p[1] + k1 * q[1], z = k0 * p[2] + k1 * q[2];
      out.push(proj(Math.atan2(y, x) / r, Math.asin(clamp(z, -1, 1)) / r));
    }
    return out;
  }

  function catmull(pts, steps) {
    var out = [];
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (var s = 0; s < steps; s++) {
        var t = s / steps, t2 = t * t, t3 = t2 * t, o = [];
        for (var k = 0; k < 2; k++) {
          o.push(0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3));
        }
        out.push(o);
      }
    }
    out.push(pts[pts.length - 1].slice());
    return out;
  }

  function zoomPath(a, b) {
    var rho = Math.SQRT2, rho2 = 2, rho4 = 4;
    var dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
    if (Math.sqrt(d2) < 1e-6 * Math.max(a.w, b.w) + 1e-9) {
      var S0 = Math.log(b.w / a.w);
      return function (t) { return { x: a.x + t * dx, y: a.y + t * dy, w: a.w * Math.exp(t * S0) }; };
    }
    var d1 = Math.sqrt(d2);
    var b0 = (b.w * b.w - a.w * a.w + rho4 * d2) / (2 * a.w * rho2 * d1);
    var b1 = (b.w * b.w - a.w * a.w - rho4 * d2) / (2 * b.w * rho2 * d1);
    var r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
    var S = (r1 - r0) / rho, ch = Math.cosh(r0), sh = Math.sinh(r0);
    return function (t) {
      if (t >= 1) return { x: b.x, y: b.y, w: b.w };
      var s = t * S;
      var u = a.w / (rho2 * d1) * (ch * Math.tanh(rho * s + r0) - sh);
      return { x: a.x + u * dx, y: a.y + u * dy, w: a.w * ch / Math.cosh(rho * s + r0) };
    };
  }

  var shopPath = new Path(flat(D.routes.shop));
  var cafePath = new Path(flat(D.routes.cafe));
  var workPath = new Path(flat(D.routes.work));
  var leaveRaw = new Path(workPath.pts.slice().reverse());
  var leavePts = [];
  for (var li = 0; li <= 40; li++) leavePts.push(leaveRaw.at(Math.min(460, leaveRaw.len) * li / 40));
  var leavePath = new Path(leavePts);
  var HANEDA = D.haneda.slice(), SHIBUYA = D.shibuya.slice();
  var TC = D.tc.slice();
  var HOTEL = [SHIBUYA[0] - 360, SHIBUYA[1] - 240];
  var flightPts = greatCircle([LON0, LAT0], [139.7798, 35.5494], 180);
  flightPts[flightPts.length - 1] = HANEDA.slice();
  var flightPath = new Path(flightPts);
  var shin = proj(139.7387, 35.6285);
  var trainPath = new Path(catmull([HANEDA, [HANEDA[0] - 2600, HANEDA[1] + 4300], shin, [SHIBUYA[0] + 700, SHIBUYA[1] - 500], SHIBUYA, HOTEL], 14));

  var P = {
    home: shopPath.pts[0].slice(),
    shop: shopPath.pts[shopPath.pts.length - 1].slice(),
    cafe: cafePath.pts[cafePath.pts.length - 1].slice(),
    work: workPath.pts[workPath.pts.length - 1].slice(),
    paris: [0, 0],
    haneda: HANEDA,
    tokyo: [HANEDA[0] - 2000, HANEDA[1] + 6000],
    hotel: HOTEL
  };
  var RING = 300;
  var LEAVE_RING = 200;

  var TL = {
    pin: 0.7,
    mail: [1.0, 1.14],
    ring: [1.14, 1.24],
    walk1: [1.28, 1.54],
    ask: 2.0,
    route: [2.02, 2.16],
    cafe: 2.14,
    walk2: [2.28, 2.6],
    walk3: [3.0, 3.2],
    dwell: [3.21, 3.44],
    fly: [4.02, 4.3],
    land: [4.36, 4.41],
    train: [4.43, 4.55],
    hotel: [4.53, 4.62],
    leaveRing: [6.08, 6.18],
    leaveWalk: [6.22, 6.54],
    end: 5.2
  };
  TL.fire = TL.walk1[0] + (TL.walk1[1] - TL.walk1[0]) * shopPath.enter(P.shop, RING) / shopPath.len;
  TL.dry = [TL.fire + 0.14, TL.fire + 0.28];
  TL.leaveFire = TL.leaveWalk[0] + (TL.leaveWalk[1] - TL.leaveWalk[0]) * leavePath.exit(P.work, LEAVE_RING) / leavePath.len;
  TL.leaveDry = [TL.leaveFire + 0.12, TL.leaveFire + 0.24];
  TL.said = { mail: TL.mail[0], set: 1.16, fire: TL.fire + 0.015, cafe: TL.cafe, dwell: TL.dwell[1], land: TL.land[0] + 0.02, leave: TL.leaveFire + 0.015 };

  function snap(t) {
    if (t < 0.75) return 0;
    if (t >= 4.75) return TL.end;
    return Math.floor(t + 0.25) + 0.69;
  }

  var CAMS = [
    [0, { x: 420, y: -250, w: 2100 }],
    [0.62, { x: 420, y: -250, w: 2100 }],
    [0.98, { x: 87, y: -12, w: 1150 }],
    [1.72, { x: 87, y: -12, w: 1150 }],
    [1.98, { x: 206, y: 73, w: 720 }],
    [2.72, { x: 206, y: 73, w: 720 }],
    [2.98, { x: -69, y: 173, w: 1300 }],
    [3.7, { x: -69, y: 173, w: 1300 }],
    [4.0, { x: 4.6e6, y: 0.75e6, w: 12.6e6 }],
    [4.3, { x: 5.4e6, y: 0.45e6, w: 12e6 }],
    [4.41, { x: HANEDA[0] - 2800, y: HANEDA[1] + 4600, w: 19000 }],
    [4.5, { x: HANEDA[0] - 2800, y: HANEDA[1] + 4600, w: 19000 }],
    [4.62, { x: HOTEL[0] + 250, y: HOTEL[1] + 150, w: 1500 }],
    [4.74, { x: HOTEL[0] + 250, y: HOTEL[1] + 150, w: 1500 }],
    [5.0, { x: 5.0e6, y: 0.55e6, w: 13.6e6 }],
    [5.7, { x: 5.0e6, y: 0.55e6, w: 13.6e6 }],
    [6.0, { x: -350, y: 205, w: 1120 }],
    [99, { x: -350, y: 205, w: 1120 }]
  ];
  var camFns = [];
  for (var ci = 0; ci < CAMS.length - 1; ci++) camFns.push(zoomPath(CAMS[ci][1], CAMS[ci + 1][1]));

  function camAt(t) {
    if (t <= CAMS[0][0]) return CAMS[0][1];
    for (var i = 0; i < CAMS.length - 1; i++) {
      var a = CAMS[i], b = CAMS[i + 1];
      if (t <= b[0]) return camFns[i](ease((t - a[0]) / (b[0] - a[0])));
    }
    return CAMS[CAMS.length - 1][1];
  }

  function youAt(t) {
    if (t < TL.walk1[0]) return P.home;
    if (t < TL.walk1[1]) return shopPath.at(span(t, TL.walk1) * shopPath.len);
    if (t < TL.walk2[0]) return P.shop;
    if (t < TL.walk2[1]) return cafePath.at(span(t, TL.walk2) * cafePath.len);
    if (t < TL.walk3[0]) return P.cafe;
    if (t < TL.walk3[1]) return workPath.at(span(t, TL.walk3) * workPath.len);
    if (t < TL.fly[0]) return P.work;
    if (t < TL.fly[1]) return flightPath.at(span(t, TL.fly) * flightPath.len);
    if (t < TL.train[0]) return P.haneda;
    if (t < TL.train[1]) return trainPath.at(span(t, TL.train) * trainPath.len);
    if (t < 5.8) return P.hotel;
    if (t < TL.leaveWalk[0]) return P.work;
    if (t < TL.leaveWalk[1]) return leavePath.at(span(t, TL.leaveWalk) * leavePath.len);
    return leavePath.pts[leavePath.pts.length - 1];
  }

  var HP = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n";

  var NOISE = [
    "float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }",
    "float vn(vec2 p) {",
    "  vec2 i = floor(p), f = fract(p);",
    "  vec2 u = f * f * (3.0 - 2.0 * f);",
    "  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y);",
    "}",
    "float fbm(vec2 p) {",
    "  float v = 0.0, a = 0.5;",
    "  for (int i = 0; i < 4; i++) { v += a * vn(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p + vec2(17.1, 9.2); a *= 0.5; }",
    "  return v;",
    "}"
  ].join("\n");

  var VS_FULL = [
    "attribute vec2 a_p;",
    "varying vec2 vUv;",
    "void main() { vUv = a_p * 0.5 + 0.5; gl_Position = vec4(a_p, 0.0, 1.0); }"
  ].join("\n");

  var FS_PAPER = HP + [
    "varying vec2 vUv;",
    "uniform vec3 uPaper;",
    "uniform float uDpr;",
    "uniform float uDark;",
    NOISE,
    "void main() {",
    "  vec2 p = gl_FragCoord.xy / uDpr;",
    "  float fib = vn(vec2(p.x * 0.8, p.y * 0.08)) * 0.5 + vn(vec2(p.x * 0.06, p.y * 0.7)) * 0.5;",
    "  float grain = h21(floor(gl_FragCoord.xy));",
    "  float cloud = vn(p * 0.0035) * 0.6 + vn(p * 0.01) * 0.4;",
    "  vec3 c = uPaper * (0.988 + 0.018 * fib + 0.01 * grain - 0.02 * cloud) + uDark * (0.007 * fib + 0.006 * grain - 0.004 * cloud);",
    "  vec2 q = vUv - 0.5;",
    "  c *= 1.0 - 0.07 * dot(q, q);",
    "  gl_FragColor = vec4(c, 1.0);",
    "}"
  ].join("\n");

  var VS_LINE = [
    "attribute vec2 a_a;",
    "attribute vec2 a_b;",
    "attribute vec3 a_se;",
    "uniform vec2 uOff;",
    "uniform float uScale;",
    "uniform vec2 uRes;",
    "uniform vec2 uShift;",
    "uniform float uWidth;",
    "uniform vec2 uRevC;",
    "uniform vec2 uRev;",
    "uniform vec2 uEdge;",
    "varying float vT;",
    "varying float vSide;",
    "varying float vHalf;",
    "varying float vFade;",
    "void main() {",
    "  vec2 pa = (a_a + uOff) * uScale;",
    "  vec2 pb = (a_b + uOff) * uScale;",
    "  vec2 d = pb - pa;",
    "  float l = length(d);",
    "  d = l > 0.0001 ? d / l : vec2(1.0, 0.0);",
    "  vec2 n = vec2(-d.y, d.x);",
    "  float hw = max(uWidth, 1.0) * 0.5;",
    "  float h = hw + 1.0;",
    "  vec2 p = mix(pa, pb, a_se.y) + n * a_se.x * h + d * (a_se.y * 2.0 - 1.0) * hw;",
    "  vec2 wp = mix(a_a, a_b, a_se.y);",
    "  float dr = length(wp + uOff - uRevC);",
    "  vFade = (1.0 - smoothstep(uRev.x - uRev.y, uRev.x, dr)) * (1.0 - smoothstep(uEdge.x, uEdge.y, length(wp)));",
    "  vT = a_se.z;",
    "  vSide = a_se.x * h;",
    "  vHalf = hw;",
    "  gl_Position = vec4((p + uShift) / (uRes * 0.5), 0.0, 1.0);",
    "}"
  ].join("\n");

  var FS_LINE = HP + [
    "uniform vec3 uColor;",
    "uniform float uAlpha;",
    "uniform float uThin;",
    "uniform float uProg;",
    "uniform float uDash;",
    "varying float vT;",
    "varying float vSide;",
    "varying float vHalf;",
    "varying float vFade;",
    "void main() {",
    "  float a = clamp(vHalf + 0.5 - abs(vSide), 0.0, 1.0) * uThin * uAlpha * vFade;",
    "  if (uProg >= 0.0) a *= step(vT, uProg);",
    "  if (uDash > 0.0) a *= step(0.45, fract(vT / uDash));",
    "  if (a < 0.004) discard;",
    "  gl_FragColor = vec4(uColor, a);",
    "}"
  ].join("\n");

  var VS_MARK = [
    "attribute vec2 a_p;",
    "uniform vec2 uC;",
    "uniform float uR;",
    "uniform vec2 uRes;",
    "uniform vec2 uShift;",
    "varying vec2 vP;",
    "void main() {",
    "  vP = a_p * 1.5;",
    "  gl_Position = vec4((uC + vP * uR + uShift) / (uRes * 0.5), 0.0, 1.0);",
    "}"
  ].join("\n");

  var FS_MARK = HP + [
    "uniform float uSeed;",
    "uniform float uGrow;",
    "uniform float uDens;",
    "uniform float uMode;",
    "uniform float uBand;",
    "uniform float uSweep;",
    "uniform vec2 uCol;",
    "varying vec2 vP;",
    NOISE,
    "void main() {",
    "  float r = length(vP);",
    "  float n = fbm(vP * 1.3 + uSeed * vec2(7.1, 3.3)) - 0.5;",
    "  float n2 = fbm(vP * 3.4 + uSeed * 11.0) - 0.5;",
    "  float d = 0.0;",
    "  if (uMode < 0.5) {",
    "    float R = max(uGrow, 0.001);",
    "    float e = r + (n * 0.34 + n2 * 0.06) * (0.4 + 0.6 * R);",
    "    float inside = 1.0 - smoothstep(R - 0.045, R + 0.015, e);",
    "    float rim = smoothstep(R * 0.6, R, e);",
    "    float body = 0.3 + 0.42 * fbm(vP * 1.7 + uSeed * 5.0);",
    "    d = inside * (body + 0.95 * rim * rim * rim);",
    "  } else {",
    "    float e = r + n * 0.05 + n2 * 0.025;",
    "    float b = uBand * 0.5;",
    "    float off = abs(e - 1.0);",
    "    float inside = 1.0 - smoothstep(b - 0.012, b + 0.006, off);",
    "    float rim = smoothstep(b * 0.15, b, off);",
    "    float ang = fract(atan(vP.x, vP.y) / 6.2831853 + 1.0);",
    "    float sw = 1.0 - smoothstep(uSweep - 0.015, uSweep, ang);",
    "    d = inside * (0.45 + 0.7 * rim) * sw * (0.8 + 0.4 * fbm(vP * 7.0 + uSeed));",
    "  }",
    "  gl_FragColor = vec4(uCol * d * uDens, 0.0, 1.0);",
    "}"
  ].join("\n");

  var FS_COMP = HP + [
    "varying vec2 vUv;",
    "uniform sampler2D uPig;",
    "uniform vec3 uAbsA;",
    "uniform vec3 uAbsB;",
    "uniform vec2 uPan;",
    "uniform float uDpr;",
    "uniform vec3 uGlow;",
    "uniform float uDark;",
    NOISE,
    "void main() {",
    "  vec4 p = texture2D(uPig, vUv);",
    "  vec2 g = (gl_FragCoord.xy + uPan) / uDpr;",
    "  float gran = 0.9 + 0.2 * vn(g * 0.3);",
    "  float fl = 0.84 + 0.32 * vn(g * 0.03);",
    "  vec3 k = (uAbsA * p.r + uAbsB * p.g) * gran * fl;",
    "  vec3 a = exp(-k);",
    "  gl_FragColor = vec4(mix(a, (1.0 - a) * uGlow, uDark), 1.0);",
    "}"
  ].join("\n");

  var VS_POINT = [
    "attribute vec2 a_p;",
    "uniform float uScale;",
    "uniform vec2 uRes;",
    "uniform vec2 uShift;",
    "uniform float uSize;",
    "varying float vSize;",
    "void main() {",
    "  gl_Position = vec4((a_p * uScale + uShift) / (uRes * 0.5), 0.0, 1.0);",
    "  gl_PointSize = uSize;",
    "  vSize = uSize;",
    "}"
  ].join("\n");

  var FS_POINT = [
    "precision mediump float;",
    "uniform vec3 uColor;",
    "uniform vec3 uRing;",
    "uniform float uBorder;",
    "uniform float uHollow;",
    "uniform float uAlpha;",
    "varying float vSize;",
    "void main() {",
    "  vec2 c = gl_PointCoord * 2.0 - 1.0;",
    "  float r = length(c);",
    "  float aa = 2.0 / vSize;",
    "  float a = 1.0 - smoothstep(1.0 - aa, 1.0, r);",
    "  float edge = smoothstep(uBorder - aa, uBorder, r);",
    "  a *= mix(1.0, edge, uHollow);",
    "  gl_FragColor = vec4(mix(uColor, uRing, edge), a * uAlpha);",
    "}"
  ].join("\n");

  function hex(h) {
    var n = parseInt(h.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function mix3(a, b, k) { return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }

  var THEMES = {
    light: { paper: "#f8f7f4", ink: "#141413", water: "#5d5c57", crowd: "#8b8a85", halo: "#ffffff", absA: [1.3, 1.3, 1.24], absB: [0.86, 0.86, 0.84], glow: [0, 0, 0], dark: 0, lines: 1 },
    dark: { paper: "#0e0e10", ink: "#f4f4f5", water: "#a6a6ad", crowd: "#76767e", halo: "#0e0e10", absA: [1.05, 1.05, 1.05], absB: [0.8, 0.8, 0.8], glow: [0.84, 0.84, 0.88], dark: 1, lines: 0.8 }
  };
  var PAPER, INK, WATER, CROWD, HALO, ABS_A, ABS_B, GLOW, DARK, LINES;
  function setTheme(dark) {
    var th = dark ? THEMES.dark : THEMES.light;
    PAPER = hex(th.paper);
    INK = hex(th.ink);
    WATER = hex(th.water);
    CROWD = hex(th.crowd);
    HALO = hex(th.halo);
    ABS_A = th.absA;
    ABS_B = th.absB;
    GLOW = th.glow;
    DARK = th.dark;
    LINES = th.lines;
  }
  var darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
  setTheme(darkQuery.matches);

  function lineGeometry(lines) {
    var count = 0, l, i;
    for (l = 0; l < lines.length; l++) count += Math.max(0, lines[l].length - 1);
    var out = new Float32Array(count * 6 * 7), o = 0;
    var quad = [-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1];
    for (l = 0; l < lines.length; l++) {
      var pts = lines[l], t = 0;
      for (i = 0; i < pts.length - 1; i++) {
        var a = pts[i], b = pts[i + 1];
        var len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (var q = 0; q < 6; q++) {
          var side = quad[q * 2], end = quad[q * 2 + 1];
          out[o++] = a[0]; out[o++] = a[1]; out[o++] = b[0]; out[o++] = b[1];
          out[o++] = side; out[o++] = end; out[o++] = t + len * end;
        }
        t += len;
      }
    }
    return { data: out, count: count * 6 };
  }

  function Renderer(canvas) {
    var opts = { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: "default" };
    var gl = null;
    try {
      gl = canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts);
    } catch (e) {
      gl = null;
    }
    if (!gl) throw new Error("no-webgl");
    this.gl = gl;
    this.canvas = canvas;
    this.p = {
      paper: this.compile(VS_FULL, FS_PAPER),
      line: this.compile(VS_LINE, FS_LINE),
      mark: this.compile(VS_MARK, FS_MARK),
      comp: this.compile(VS_FULL, FS_COMP),
      point: this.compile(VS_POINT, FS_POINT)
    };
    this.full = this.buffer(new Float32Array([-1, -1, 3, -1, -1, 3]));
    this.quad = this.buffer(new Float32Array([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]));
    this.ptData = new Float32Array(2);
    this.pt = this.buffer(this.ptData, gl.DYNAMIC_DRAW);
    var range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    this.maxPoint = range && range[1] ? range[1] : 64;
    this.layers = {};
    this.fbo = null;
    this.dpr = 1;
  }

  Renderer.prototype.compile = function (vs, fs) {
    var gl = this.gl;
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) || "shader");
      return s;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) || "link");
    var info = { p: p, a: {}, u: {} };
    var na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (var i = 0; i < na; i++) { var an = gl.getActiveAttrib(p, i).name; info.a[an] = gl.getAttribLocation(p, an); }
    var nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var j = 0; j < nu; j++) { var un = gl.getActiveUniform(p, j).name; info.u[un] = gl.getUniformLocation(p, un); }
    return info;
  };

  Renderer.prototype.buffer = function (data, usage) {
    var gl = this.gl, b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
    return b;
  };

  Renderer.prototype.addLayer = function (name, lines, origin) {
    var g = lineGeometry(lines);
    this.layers[name] = { buf: this.buffer(g.data), count: g.count, origin: origin || [0, 0] };
  };

  Renderer.prototype.resize = function (w, h, dpr) {
    var gl = this.gl;
    var bw = Math.max(2, Math.round(w * dpr)), bh = Math.max(2, Math.round(h * dpr));
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
    this.dpr = dpr;
    var fw = Math.max(2, Math.round(bw / 2)), fh = Math.max(2, Math.round(bh / 2));
    if (this.fbo && this.fbo.w === fw && this.fbo.h === fh) return;
    if (this.fbo) {
      gl.deleteTexture(this.fbo.tex);
      gl.deleteFramebuffer(this.fbo.fb);
    }
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    var fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.fbo = { tex: tex, fb: fb, w: fw, h: fh };
  };

  Renderer.prototype.attribs = function (pr, list, stride) {
    var gl = this.gl;
    for (var i = 0; i < 4; i++) gl.disableVertexAttribArray(i);
    var off = 0;
    for (var k = 0; k < list.length; k++) {
      var loc = pr.a[list[k][0]];
      if (loc !== undefined && loc >= 0) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, list[k][1], gl.FLOAT, false, stride * 4, off * 4);
      }
      off += list[k][1];
    }
  };

  Renderer.prototype.drawLine = function (cam, o) {
    var L = this.layers[o.name];
    if (!L || o.alpha <= 0.004) return;
    if (o.prog !== undefined && o.prog <= 0) return;
    var gl = this.gl, pr = this.p.line, u = pr.u, k = this.dpr;
    gl.bindBuffer(gl.ARRAY_BUFFER, L.buf);
    this.attribs(pr, [["a_a", 2], ["a_b", 2], ["a_se", 3]], 7);
    gl.uniform2f(u.uOff, L.origin[0] - cam.x, L.origin[1] - cam.y);
    gl.uniform1f(u.uScale, cam.s * k);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform2f(u.uShift, cam.fx * k, cam.fy * k);
    var w = o.width * k;
    gl.uniform1f(u.uWidth, w);
    gl.uniform1f(u.uThin, Math.min(1, w));
    gl.uniform3fv(u.uColor, o.color);
    gl.uniform1f(u.uAlpha, o.alpha);
    gl.uniform1f(u.uProg, o.prog === undefined ? -1 : o.prog);
    gl.uniform1f(u.uDash, o.dash || 0);
    if (o.rev) {
      gl.uniform2f(u.uRevC, o.rev.c[0] - cam.x, o.rev.c[1] - cam.y);
      gl.uniform2f(u.uRev, o.rev.r, o.rev.f);
    } else {
      gl.uniform2f(u.uRevC, 0, 0);
      gl.uniform2f(u.uRev, 1e9, 1);
    }
    gl.uniform2f(u.uEdge, o.edge ? o.edge[0] : 1e9, o.edge ? o.edge[1] : 2e9);
    gl.drawArrays(gl.TRIANGLES, 0, L.count);
  };

  Renderer.prototype.drawMark = function (cam, m, k, res) {
    var rpx = Math.max(m.r * cam.s, m.min || 0);
    if (rpx < 0.4 || m.dens <= 0.003) return;
    var gl = this.gl, u = this.p.mark.u;
    gl.uniform2f(u.uC, (m.x - cam.x) * cam.s * k, (m.y - cam.y) * cam.s * k);
    gl.uniform1f(u.uR, rpx * k);
    gl.uniform2f(u.uRes, res[0], res[1]);
    gl.uniform2f(u.uShift, cam.fx * k, cam.fy * k);
    gl.uniform1f(u.uSeed, m.seed || 0);
    gl.uniform1f(u.uGrow, m.grow === undefined ? 1 : m.grow);
    gl.uniform1f(u.uDens, m.dens);
    gl.uniform1f(u.uMode, m.ring ? 1 : 0);
    gl.uniform1f(u.uBand, m.band || 0.1);
    gl.uniform1f(u.uSweep, m.sweep === undefined ? 1.1 : m.sweep);
    gl.uniform2f(u.uCol, m.col[0], m.col[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };

  Renderer.prototype.drawPoint = function (cam, o) {
    if (o.alpha <= 0.004) return;
    var gl = this.gl, pr = this.p.point, u = pr.u, k = this.dpr;
    this.ptData[0] = o.p[0] - cam.x;
    this.ptData[1] = o.p[1] - cam.y;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pt);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.ptData);
    this.attribs(pr, [["a_p", 2]], 2);
    gl.uniform1f(u.uScale, cam.s * k);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform2f(u.uShift, cam.fx * k, cam.fy * k);
    var size = Math.min(this.maxPoint, o.size * k);
    gl.uniform1f(u.uSize, size);
    gl.uniform3fv(u.uColor, o.color);
    gl.uniform3fv(u.uRing, o.ring || o.color);
    gl.uniform1f(u.uBorder, o.border === undefined ? 2 : o.border);
    gl.uniform1f(u.uHollow, o.hollow ? 1 : 0);
    gl.uniform1f(u.uAlpha, o.alpha);
    gl.drawArrays(gl.POINTS, 0, 1);
  };

  Renderer.prototype.draw = function (sc) {
    var gl = this.gl;
    if (gl.isContextLost()) return;
    var cam = sc.cam, i, k = this.dpr, cw = this.canvas.width, ch = this.canvas.height;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo.fb);
    gl.viewport(0, 0, this.fbo.w, this.fbo.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    var pm = this.p.mark;
    gl.useProgram(pm.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    this.attribs(pm, [["a_p", 2]], 2);
    var kh = k * this.fbo.w / cw;
    for (i = 0; i < sc.marks.length; i++) this.drawMark(cam, sc.marks[i], kh, [this.fbo.w, this.fbo.h]);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    gl.disable(gl.BLEND);
    var pp = this.p.paper;
    gl.useProgram(pp.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.full);
    this.attribs(pp, [["a_p", 2]], 2);
    gl.uniform3fv(pp.u.uPaper, PAPER);
    gl.uniform1f(pp.u.uDpr, k);
    gl.uniform1f(pp.u.uDark, DARK);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.p.line.p);
    for (i = 0; i < sc.lines.length; i++) this.drawLine(cam, sc.lines[i]);

    if (DARK) gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
    else gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    var pc = this.p.comp;
    gl.useProgram(pc.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.full);
    this.attribs(pc, [["a_p", 2]], 2);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.tex);
    gl.uniform1i(pc.u.uPig, 0);
    gl.uniform3fv(pc.u.uAbsA, ABS_A);
    gl.uniform3fv(pc.u.uAbsB, ABS_B);
    gl.uniform3fv(pc.u.uGlow, GLOW);
    gl.uniform1f(pc.u.uDark, DARK);
    var sk = cam.s * k;
    gl.uniform2f(pc.u.uPan, -((cam.x * sk) % 8192), -((cam.y * sk) % 8192));
    gl.uniform1f(pc.u.uDpr, k);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.p.point.p);
    for (i = 0; i < sc.points.length; i++) this.drawPoint(cam, sc.points[i]);
  };

  function vis(v, w) {
    var a = v[0] < 0 ? 1 : smooth(v[0], v[1], w);
    var b = v[2] < 0 ? 1 : 1 - smooth(v[2], v[3], w);
    return a * b;
  }

  var BASE = [
    { name: "seine", src: function () { return decode(D.seine, 1, 0, 0); }, width: 1.7, ink: 0.42, water: true, vis: [-1, 0, 160e3, 420e3] },
    { name: "city", src: function () { return decode(D.city, 1, 0, 0); }, width: 1, ink: 0.36, vis: [4500, 11000, 160e3, 420e3] },
    { name: "p3", src: function () { return decode(D.paris[3], 1, 0, 0); }, width: 0.75, ink: 0.3, vis: [-1, 0, 3600, 7500], edge: [2350, 2900], rev: true },
    { name: "p2", src: function () { return decode(D.paris[2], 1, 0, 0); }, width: 1.05, ink: 0.42, vis: [-1, 0, 9e3, 24e3], edge: [3100, 3800], rev: true },
    { name: "p1", src: function () { return decode(D.paris[1], 1, 0, 0); }, width: 1.25, ink: 0.48, vis: [-1, 0, 12e3, 32e3], edge: [3100, 3800], rev: true },
    { name: "p0", src: function () { return decode(D.paris[0], 1, 0, 0); }, width: 1.5, ink: 0.55, vis: [-1, 0, 14e3, 40e3], edge: [3100, 3800], rev: true },
    { name: "world", src: function () { return decode(D.world, 1000, 0, 0); }, width: 0.9, ink: 0.5, vis: [180e3, 600e3, -1, 0] },
    { name: "bay", src: function () { return decode(D.bay, 10, HANEDA[0], HANEDA[1]); }, origin: HANEDA, width: 1.1, ink: 0.48, water: true, vis: [45e3, 110e3, 220e3, 600e3] },
    { name: "tkw2", src: function () { return decode(D.tk[2], 2, 0, 0).map(function (l) { return offset(l, 230); }); }, origin: TC, width: 0.7, ink: 0.16, water: true, vis: [-1, 0, 40e3, 110e3], edge: [10500, 13500] },
    { name: "tkw1", src: function () { return decode(D.tk[2], 2, 0, 0).map(function (l) { return offset(l, 110); }); }, origin: TC, width: 0.8, ink: 0.26, water: true, vis: [-1, 0, 40e3, 110e3], edge: [11000, 14000] },
    { name: "tkc", src: function () { return decode(D.tk[2], 2, 0, 0); }, origin: TC, width: 1.25, ink: 0.55, water: true, vis: [-1, 0, 60e3, 160e3], edge: [11500, 14500] },
    { name: "tkr", src: function () { return decode(D.tk[3], 2, 0, 0); }, origin: TC, width: 1.2, ink: 0.4, water: true, vis: [-1, 0, 60e3, 160e3], edge: [8500, 11300] },
    { name: "tk1", src: function () { return decode(D.tk[1], 2, 0, 0); }, origin: TC, width: 0.8, ink: 0.3, vis: [4500, 8500, 40e3, 110e3], edge: [8000, 11300] },
    { name: "tk0", src: function () { return decode(D.tk[0], 2, 0, 0); }, origin: TC, width: 1.15, ink: 0.42, vis: [4500, 8500, 60e3, 160e3], edge: [8500, 11300] },
    { name: "t3", src: function () { return decode(D.tokyo[3], 1, 0, 0); }, origin: SHIBUYA, width: 0.75, ink: 0.3, vis: [-1, 0, 3600, 7500], edge: [650, 1150] },
    { name: "t2", src: function () { return decode(D.tokyo[2], 1, 0, 0); }, origin: SHIBUYA, width: 1.05, ink: 0.42, vis: [-1, 0, 4500, 11e3], edge: [750, 1220] },
    { name: "t1", src: function () { return decode(D.tokyo[1], 1, 0, 0); }, origin: SHIBUYA, width: 1.25, ink: 0.48, vis: [-1, 0, 5e3, 14e3], edge: [800, 1240] },
    { name: "t0", src: function () { return decode(D.tokyo[0], 1, 0, 0); }, origin: SHIBUYA, width: 1.5, ink: 0.55, vis: [-1, 0, 7e3, 20e3], edge: [850, 1245] }
  ];

  function create(canvas, opts) {
    opts = opts || {};
    var R = new Renderer(canvas);
    var src = {};
    BASE.forEach(function (b) {
      src[b.name] = b.src();
      R.addLayer(b.name, src[b.name], b.origin);
    });
    var seed = 20261;
    function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
    function crowd(lines, o, c, rad, n) {
      var pool = [], total = 0;
      lines.forEach(function (l) {
        var m = l[l.length >> 1];
        if (Math.hypot(m[0] + o[0] - c[0], m[1] + o[1] - c[1]) > rad) return;
        var path = new Path(l.map(function (q) { return [q[0] + o[0], q[1] + o[1]]; }));
        if (path.len < 60) return;
        pool.push(path);
        total += path.len;
      });
      var out = [];
      for (var i = 0; i < n && pool.length; i++) {
        var r = rnd() * total, j = 0;
        while (j < pool.length - 1 && r > pool[j].len) { r -= pool[j].len; j++; }
        var still = rnd() < 0.2;
        out.push({ path: pool[j], d: rnd() * pool[j].len, v: still ? 0 : (rnd() < 0.5 ? -1 : 1) * (9 + rnd() * 11), a: 0.75 + rnd() * 0.25 });
      }
      return out;
    }
    var crowdParis = crowd(src.p3.concat(src.p2), [0, 0], [260, -140], 2000, 170);
    var crowdTokyo = crowd(src.t3.concat(src.t2), SHIBUYA, HOTEL, 1050, 80);
    function walker(q, c) {
      if (!q.v) return q.path.at(q.d);
      var L = q.path.len, m = ((q.d + q.v * c) % (2 * L) + 2 * L) % (2 * L);
      return q.path.at(m < L ? m : 2 * L - m);
    }
    R.addLayer("shop", [shopPath.pts]);
    R.addLayer("cafe", [cafePath.pts]);
    R.addLayer("work", [workPath.pts]);
    R.addLayer("leave", [leavePath.pts]);
    R.addLayer("flight", [flightPath.pts]);
    R.addLayer("train", [trainPath.rel(HANEDA)], HANEDA);

    var S = {
      target: 0, t: 0, clock: 0, last: 0, born: 0,
      reduced: !!opts.reduced, running: false, raf: 0, dirty: true,
      W: 1, H: 1, k: 1, fx: 0, fy: 0, wide: true,
      seed: 4242
    };
    var trailCol, routeCol;
    function paint() {
      BASE.forEach(function (b) { b.col = mix3(PAPER, b.water ? WATER : INK, b.ink * LINES); });
      trailCol = mix3(PAPER, INK, 0.75 * LINES);
      routeCol = mix3(PAPER, INK, 0.9);
    }
    paint();
    function onScheme() {
      setTheme(darkQuery.matches);
      paint();
      S.dirty = true;
    }
    if (darkQuery.addEventListener) darkQuery.addEventListener("change", onScheme);
    else if (darkQuery.addListener) darkQuery.addListener(onScheme);
    var current = null;

    function layout() {
      var W = canvas.clientWidth || window.innerWidth, H = canvas.clientHeight || window.innerHeight;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      S.W = W; S.H = H;
      S.wide = W >= 760 && W / H > 0.9;
      if (S.wide) {
        var text = Math.min(W * 0.44, 620);
        S.k = Math.min(W - text, H * 1.05);
        S.fx = text / 2;
        S.fy = 0;
      } else {
        var freeH = H * 0.54;
        S.k = Math.min(W, freeH * 1.15);
        S.fx = 0;
        S.fy = (H - freeH) / 2;
      }
      R.resize(W, H, dpr);
      S.dirty = true;
    }

    var fly = null;
    function camera(t) {
      var c = camAt(t);
      if (fly) {
        var fp = sat((S.clock - fly.t0) / fly.dur);
        if (fp >= 1) fly = null;
        else c = fly.fn(ease(fp));
      }
      var x = c.x, w = c.w;
      if (!S.reduced && t < 1 && !fly) {
        var iz = 1 - ease(sat((S.clock - S.born - 1.1) / 2.6));
        w *= 1 + 0.32 * iz * (1 - sat(t / 0.62));
      }
      if (!S.wide) {
        var g = smooth(1.5e6, 8e6, w);
        x += (5.05e6 - x) * g;
        w *= 1 + 0.3 * g;
      }
      return { x: x, y: c.y, w: w, s: S.k / w, fx: S.fx, fy: S.fy };
    }

    function project(cam, p) {
      return { x: S.W / 2 + cam.fx + (p[0] - cam.x) * cam.s, y: S.H / 2 - cam.fy - (p[1] - cam.y) * cam.s };
    }

    function scene(t) {
      var cam = camera(t), w = cam.w, live = !S.reduced, age = S.clock - S.born;
      var lines = [], marks = [], points = [];
      var rev = { c: P.home, r: live ? 200 + 5600 * ease(sat((age - 0.15) / 2.6)) : 1e9, f: 900 };

      BASE.forEach(function (b) {
        var a = vis(b.vis, w);
        if (a <= 0.004) return;
        lines.push({ name: b.name, color: b.col, alpha: a, width: b.width, edge: b.edge, rev: b.rev ? rev : null });
      });

      var paris = 1 - smooth(25e3, 80e3, w);
      var inShop = t >= 0.9 && t < 1.9 ? 1 : 0;
      var inCafe = t >= 1.9 && t < 2.9 ? 1 : 0;
      var inWork = t >= 2.9 && t < 3.9 ? 1 : 0;
      var inLeave = t >= 5.9 ? 1 : 0;
      lines.push({ name: "shop", color: trailCol, alpha: 0.85 * paris * inShop, width: 1.5, prog: span(t, TL.walk1) * shopPath.len, dash: 7 });
      lines.push({ name: "cafe", color: routeCol, alpha: 0.9 * paris * inCafe, width: 2.2, prog: span(t, TL.route) * cafePath.len, dash: 9 });
      lines.push({ name: "work", color: trailCol, alpha: 0.85 * paris * inWork, width: 1.5, prog: span(t, TL.walk3) * workPath.len, dash: 7 });
      lines.push({ name: "leave", color: trailCol, alpha: 0.85 * paris * inLeave, width: 1.5, prog: span(t, TL.leaveWalk) * leavePath.len, dash: 7 });
      lines.push({ name: "flight", color: routeCol, alpha: 0.9 * (0.3 + 0.7 * smooth(20e3, 300e3, w)) * (1 - inLeave), width: 1.6, prog: span(t, TL.fly) * flightPath.len, dash: 9 / cam.s });
      lines.push({ name: "train", color: trailCol, alpha: 0.85 * (1 - smooth(60e3, 200e3, w)) * (1 - inLeave), width: 1.5, prog: span(t, TL.train) * trainPath.len, dash: Math.max(7, 6 / cam.s) });

      var found = live ? ease(sat((age - 1.7) / 0.7)) : 1;
      marks.push({ x: P.home[0], y: P.home[1], r: 70, min: 5, grow: live ? ease(sat((age - 2.4) / 2.6)) : 1, dens: 0.6, col: [1, 0], seed: 0.13 });
      if (t >= TL.ring[0] && t < 1.9) {
        var dryK = span(t, TL.dry);
        var flash = t >= TL.fire ? 1 - span(t, [TL.fire, TL.fire + 0.1]) : 0;
        var dens = (0.5 + 0.5 * flash) * (1 - ease(dryK));
        if (dens > 0.003) {
          marks.push({ x: P.shop[0], y: P.shop[1], r: RING * (1 + 0.05 * dryK), ring: true, band: 0.045 + 0.05 * dryK, sweep: span(t, TL.ring) * 1.03, dens: dens, col: [1, 0], seed: 0.42 });
        }
      }
      if (t >= TL.leaveRing[0]) {
        var lDryK = span(t, TL.leaveDry);
        var lFlash = t >= TL.leaveFire ? 1 - span(t, [TL.leaveFire, TL.leaveFire + 0.1]) : 0;
        var lDens = (0.5 + 0.5 * lFlash) * (1 - ease(lDryK));
        if (lDens > 0.003) {
          marks.push({ x: P.work[0], y: P.work[1], r: LEAVE_RING * (1 + 0.05 * lDryK), ring: true, band: 0.05 + 0.05 * lDryK, sweep: span(t, TL.leaveRing) * 1.03, dens: lDens, col: [1, 0], seed: 0.64 });
        }
      }
      if (t >= TL.dwell[0] && t < 4.5) marks.push({ x: P.work[0], y: P.work[1], r: 90, min: 6, grow: ease(span(t, TL.dwell)), dens: 0.62, col: [1, 0], seed: 0.37 });
      if (t >= TL.land[0] && t < 5.8) marks.push({ x: P.haneda[0], y: P.haneda[1], r: 2300, min: 8, grow: 1 - Math.pow(1 - span(t, TL.land), 3), dens: 0.55, col: [0, 1], seed: 0.71 });
      if (t >= TL.hotel[0] && t < 5.8) marks.push({ x: P.hotel[0], y: P.hotel[1], r: 110, min: 5, grow: ease(span(t, TL.hotel)), dens: 0.62, col: [1, 0], seed: 0.91 });

      function marker(p, a) {
        if (a > 0.004) points.push({ p: p, size: 13, color: INK, border: 0.62, hollow: true, alpha: a * 0.9 });
      }
      var near = 1 - smooth(8e3, 30e3, w);
      marker(P.shop, window01(t, TL.ring[0] - 0.02, 2.75, 0.04) * near);
      marker(P.cafe, window01(t, TL.route[0] + 0.06, 2.85, 0.05) * near);
      marker(P.work, Math.max(window01(t, 2.78, 4.1, 0.05), window01(t, 5.95, 7.0, 0.04)) * near);
      marker(P.hotel, window01(t, TL.train[0], 5.6, 0.05) * (1 - smooth(40e3, 120e3, w)));

      var you = youAt(t);
      if (live && t < TL.walk1[0] && age < 1.7) you = shopPath.at(30 * (1 - ease(sat(age / 1.7))));
      var youA = live ? sat((age - 0.2) / 0.8) : 1;
      var youVis = youA * (1 - smooth(4.86, 4.98, t) * (1 - smooth(5.85, 5.98, t)));
      var crowdK = 1 - smooth(3500, 6500, w);
      var cSize = S.wide ? 10.5 : 9.5;
      if (crowdK > 0.01) {
        var cc = live ? S.clock : 0, cA = crowdK * youA * (0.9 - 0.38 * found);
        var list = t < 4.3 || t > 5.8 ? crowdParis : t > 4.45 ? crowdTokyo : [];
        for (var ci = 0; ci < list.length; ci++) {
          points.push({ p: walker(list[ci], cc), size: cSize, color: CROWD, ring: HALO, border: 0.7, alpha: cA * list[ci].a });
        }
      }
      if (live && found > 0 && age < 3.4) {
        var fp = sat((age - 2.0) / 1.3);
        if (fp > 0 && fp < 1) points.push({ p: you, size: 16 + 120 * ease(fp), color: INK, border: 0.92, hollow: true, alpha: 0.55 * Math.pow(1 - fp, 1.4) * youVis });
      }
      if (live && youVis > 0.01 && age > 3.4) {
        var ph = ((S.clock + 1.2) % 3.6) / 3.6;
        points.push({ p: you, size: 15 + 62 * ease(ph), color: INK, border: 0.9, hollow: true, alpha: 0.38 * Math.pow(1 - ph, 1.6) * youVis });
      }
      [TL.ask, TL.dwell[1]].forEach(function (at) {
        var pk = t >= at ? span(t, [at, at + 0.09]) : 0;
        if (pk > 0 && pk < 1) points.push({ p: you, size: 16 + 110 * ease(pk), color: INK, border: 0.92, hollow: true, alpha: 0.6 * Math.pow(1 - pk, 1.3) * youVis });
      });
      var fk = t >= TL.fire && t < 2.9 ? span(t, [TL.fire, TL.fire + 0.08]) : 0;
      if (fk > 0 && fk < 1) points.push({ p: P.shop, size: 2 * RING * cam.s * (1 + 0.35 * fk), color: INK, border: 0.96, hollow: true, alpha: 0.5 * (1 - fk) });
      var lfk = t >= TL.leaveFire ? span(t, [TL.leaveFire, TL.leaveFire + 0.08]) : 0;
      if (lfk > 0 && lfk < 1) points.push({ p: P.work, size: 2 * LEAVE_RING * cam.s * (1 + 0.35 * lfk), color: INK, border: 0.96, hollow: true, alpha: 0.5 * (1 - lfk) });
      var lk = t >= TL.land[0] ? span(t, [TL.land[0], TL.land[0] + 0.07]) : 0;
      if (lk > 0 && lk < 1) points.push({ p: P.haneda, size: 20 + 170 * lk, color: INK, border: 0.93, hollow: true, alpha: 0.6 * (1 - lk) });
      points.push({ p: you, size: 21, color: INK, alpha: 0.14 * youVis * found });
      points.push({ p: you, size: cSize + (16 - cSize) * found, color: mix3(CROWD, INK, found), ring: HALO, border: 0.7 - 0.12 * found, alpha: youVis * (0.6 + 0.4 * found) });

      return { cam: cam, lines: lines, marks: marks, points: points, you: you, found: found };
    }

    function frame(now) {
      S.raf = 0;
      if (!S.running) return;
      var dt = S.last ? Math.min(0.05, (now - S.last) / 1000) : 0.016;
      S.last = now;
      S.clock += dt;
      var prev = S.t;
      if (S.reduced) {
        fly = null;
        S.t = snap(S.target);
      } else if (Math.abs(S.target - S.t) > 1.3) {
        var fromCam = current ? { x: current.cam.x, y: current.cam.y, w: current.cam.w } : camAt(S.t);
        S.t = S.target;
        var toCam = camAt(S.t);
        if (Math.hypot(toCam.x - fromCam.x, toCam.y - fromCam.y) > 20 || Math.abs(toCam.w - fromCam.w) > 20) {
          fly = { fn: zoomPath(fromCam, toCam), t0: S.clock, dur: 0.95 };
        }
      } else {
        S.t += (S.target - S.t) * (1 - Math.exp(-dt * 7.5));
        if (Math.abs(S.target - S.t) < 0.0004) S.t = S.target;
      }
      if (S.t !== prev || S.dirty || !S.reduced) {
        S.dirty = false;
        current = scene(S.t);
        R.draw(current);
        if (opts.onFrame) opts.onFrame(api.info());
      }
      S.raf = requestAnimationFrame(frame);
    }

    function stop() {
      S.running = false;
      if (S.raf) cancelAnimationFrame(S.raf);
      S.raf = 0;
    }

    canvas.addEventListener("webglcontextlost", function (e) {
      e.preventDefault();
      stop();
      if (opts.onLost) opts.onLost();
    });

    var api = {
      timeline: TL,
      start: function () {
        if (S.running) return;
        S.running = true;
        S.last = 0;
        S.raf = requestAnimationFrame(frame);
      },
      stop: stop,
      resize: layout,
      setTarget: function (t, instant) {
        S.target = t;
        if (instant) S.t = S.reduced ? snap(t) : t;
        S.dirty = true;
      },
      setReduced: function (r) {
        S.reduced = !!r;
        S.dirty = true;
      },
      info: function () {
        var cam = current ? current.cam : camera(S.t);
        var out = { t: S.t, w: cam.w, wide: S.wide, found: current ? current.found : 1, at: {} };
        for (var key in P) out.at[key] = project(cam, P[key]);
        out.at.you = project(cam, current ? current.you : youAt(S.t));
        return out;
      },
      project: function (p) { return project(current ? current.cam : camera(S.t), p); }
    };

    layout();
    current = scene(0);
    R.draw(current);
    return api;
  }

  window.WAInk = { timeline: TL, snap: snap, create: create };
})();
