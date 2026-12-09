(function () {
  "use strict";

  var D = window.WA_MAP;

  var GEOFENCE = 300;
  var SPEED = 44;
  var PING_EVERY = 24;
  var HOLD = 4.5;
  var FADE = 1.2;
  var PARIS = [-1835, -622];
  var PARIS_R = 9300;

  function hex(h) {
    var n = parseInt(h.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  var COL = {
    ground: hex("#2c3620"),
    roof: hex("#e3e2da"),
    wall: hex("#55633f"),
    park: hex("#3a4a2b"),
    water: hex("#58707d"),
    blush: hex("#d6c4b8"),
    sage: hex("#b7c8be"),
    pale: hex("#e3e2da"),
    slate: hex("#a6b3bc")
  };

  function buildRoute() {
    var r = D.r, pts = [], cum = [0], i;
    for (i = 0; i < r.length; i += 2) pts.push([r[i] / 10, r[i + 1] / 10]);
    for (i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    var enter = 0;
    for (var d = 0; d <= cum[cum.length - 1]; d += 1) {
      var p = pointAt(pts, cum, d);
      if (Math.hypot(p.x, p.y) < GEOFENCE) { enter = d; break; }
    }
    return { pts: pts, cum: cum, len: cum[cum.length - 1], enter: enter };
  }

  function pointAt(pts, cum, d) {
    var n = cum.length;
    if (d <= 0) return { x: pts[0][0], y: pts[0][1], seg: 1 };
    if (d >= cum[n - 1]) return { x: pts[n - 1][0], y: pts[n - 1][1], seg: n - 1 };
    var i = 1;
    while (i < n - 1 && cum[i] < d) i++;
    var s = cum[i] - cum[i - 1];
    var f = s > 0 ? (d - cum[i - 1]) / s : 0;
    return {
      x: pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f,
      y: pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f,
      seg: i
    };
  }

  function Sim(route, emit) {
    this.route = route;
    this.emit = emit;
    this.mode = "normal";
    this.walkT = route.len / SPEED;
    this.reset();
  }

  Sim.prototype.reset = function () {
    this.t = 0;
    this.d = 0;
    this.pings = [];
    this.nextPing = 0;
    this.street = -1;
    this.nudged = false;
    this.unsubAt = -1;
    this.watching = true;
    this.arrived = false;
    this.settled = false;
    this.spoke = 0;
    this.ringFill = 0;
    this.ringAlpha = 1;
    this.fadeOut = 0;
    this.emit("reset", {});
  };

  Sim.prototype.streetName = function (seg) {
    var idx = D.rn[Math.max(1, Math.min(seg, D.rn.length - 1))];
    return D.n[idx] || D.n[0];
  };

  Sim.prototype.advance = function (dt) {
    this.t += dt;
    var total = this.walkT + HOLD + FADE;
    if (this.t >= total) { this.reset(); return; }
    this.d = Math.min(this.route.len, this.t * SPEED);
    this.fadeOut = this.t > this.walkT + HOLD ? (this.t - this.walkT - HOLD) / FADE : 0;
    var p = pointAt(this.route.pts, this.route.cum, this.d);
    this.x = p.x;
    this.y = p.y;
    if (p.seg !== this.street) {
      var prev = this.street === -1 ? null : this.streetName(this.street);
      this.street = p.seg;
      var name = this.streetName(p.seg);
      if (name !== prev) this.emit("street", { name: name });
    }
    while (this.d >= this.nextPing && this.nextPing <= this.route.len) {
      var q = pointAt(this.route.pts, this.route.cum, this.nextPing);
      this.pings.push([q.x, q.y, this.t]);
      this.nextPing += PING_EVERY;
      this.emit("ping", { count: this.pings.length });
    }
    if (!this.nudged && this.d >= this.route.enter) {
      this.nudged = true;
      if (this.mode === "normal" && this.watching) {
        this.spoke++;
        this.unsubAt = this.t + 3.2;
        this.emit("nudge", { spoke: this.spoke });
      } else {
        this.emit("nudge-skipped", { mode: this.mode });
      }
    }
    if (this.unsubAt > 0 && this.t >= this.unsubAt) {
      this.unsubAt = -1;
      this.watching = false;
      this.emit("unsub", {});
    }
    if (!this.arrived && this.d >= this.route.len) {
      this.arrived = true;
      this.emit("arrive", {});
    }
    if (!this.settled && this.t >= this.walkT + 1.6) {
      this.settled = true;
      this.emit("settled", {});
    }
    var inFill = this.nudged && this.watching && this.mode === "normal" ? 1 : 0;
    this.ringFill += (inFill - this.ringFill) * Math.min(1, dt * 5);
    var ringTarget = this.watching ? 1 : 0;
    this.ringAlpha += (ringTarget - this.ringAlpha) * Math.min(1, dt * 2.5);
  };

  Sim.prototype.jumpTo = function (d) {
    this.reset();
    var steps = Math.ceil(d / SPEED / (1 / 30));
    for (var i = 0; i < steps; i++) this.advance(1 / 30);
  };

  function earClip(xs, ys, n, out, base) {
    var idx = [];
    for (var i = 0; i < n; i++) idx.push(i);
    var guard = 0;
    while (idx.length > 3 && guard++ < n * 3) {
      var found = false;
      var m = idx.length;
      for (var k = 0; k < m; k++) {
        var a = idx[(k + m - 1) % m], b = idx[k], c = idx[(k + 1) % m];
        var ax = xs[a], ay = ys[a], bx = xs[b], by = ys[b], cx = xs[c], cy = ys[c];
        var cr = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (cr <= 1e-9) continue;
        var inside = false;
        for (var j = 0; j < m; j++) {
          var p = idx[j];
          if (p === a || p === b || p === c) continue;
          var px = xs[p], py = ys[p];
          var d1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
          var d2 = (cx - bx) * (py - by) - (cy - by) * (px - bx);
          var d3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
          if (d1 > 0 && d2 > 0 && d3 > 0) { inside = true; break; }
        }
        if (inside) continue;
        out.push(base + a, base + b, base + c);
        idx.splice(k, 1);
        found = true;
        break;
      }
      if (!found) break;
    }
    for (var f = 1; f + 1 < idx.length; f++) out.push(base + idx[0], base + idx[f], base + idx[f + 1]);
  }

  function decodePolys(arr, hasH) {
    var polys = [], i = 0;
    while (i < arr.length) {
      var n = arr[i++];
      var h = hasH ? arr[i++] : 0;
      var xs = new Float64Array(n), ys = new Float64Array(n), px = 0, py = 0;
      for (var k = 0; k < n; k++) {
        px += arr[i++];
        py += arr[i++];
        xs[k] = px / 10;
        ys[k] = py / 10;
      }
      polys.push({ n: n, h: h, xs: xs, ys: ys });
    }
    return polys;
  }

  function decodeLines(arr) {
    var lines = [], i = 0;
    while (i < arr.length) {
      var n = arr[i++], pts = [];
      for (var k = 0; k < n; k++) { pts.push([arr[i], arr[i + 1]]); i += 2; }
      lines.push(pts);
    }
    return lines;
  }

  function buildingGeometry() {
    var polys = decodePolys(D.b, true);
    var count = 0, p, i;
    for (i = 0; i < polys.length; i++) {
      p = polys[i];
      count += p.n * 6 + Math.max(0, p.n - 2) * 3;
    }
    var out = new Float32Array(count * 6);
    var o = 0;
    var lx = 0.72, ly = -0.46, ll = Math.hypot(lx, ly);
    lx /= ll; ly /= ll;
    var tri = [];
    function put(x, y, zf, shade, dist, h) {
      out[o++] = x; out[o++] = y; out[o++] = zf; out[o++] = shade; out[o++] = dist; out[o++] = h;
    }
    for (i = 0; i < polys.length; i++) {
      p = polys[i];
      var cx = 0, cy = 0, k;
      for (k = 0; k < p.n; k++) { cx += p.xs[k]; cy += p.ys[k]; }
      cx /= p.n; cy /= p.n;
      var dist = Math.hypot(cx, cy);
      var h = p.h;
      for (k = 0; k < p.n; k++) {
        var k2 = (k + 1) % p.n;
        var ax = p.xs[k], ay = p.ys[k], bx = p.xs[k2], by = p.ys[k2];
        var ex = bx - ax, ey = by - ay, el = Math.hypot(ex, ey) || 1;
        var nx = ey / el, ny = -ex / el;
        var s = 0.22 + 0.5 * (0.5 + 0.5 * (nx * lx + ny * ly));
        put(ax, ay, 0, s, dist, h);
        put(bx, by, 0, s, dist, h);
        put(bx, by, 1, s, dist, h);
        put(ax, ay, 0, s, dist, h);
        put(bx, by, 1, s, dist, h);
        put(ax, ay, 1, s, dist, h);
      }
      tri.length = 0;
      earClip(p.xs, p.ys, p.n, tri, 0);
      for (k = 0; k < tri.length; k++) put(p.xs[tri[k]], p.ys[tri[k]], 1, 1, dist, h);
    }
    return { data: out.subarray(0, o), count: o / 6 };
  }

  function flatGeometry(arr) {
    var polys = decodePolys(arr, false);
    var out = [], tri = [];
    for (var i = 0; i < polys.length; i++) {
      var p = polys[i];
      tri.length = 0;
      earClip(p.xs, p.ys, p.n, tri, 0);
      for (var k = 0; k < tri.length; k++) out.push(p.xs[tri[k]], p.ys[tri[k]]);
    }
    return { data: new Float32Array(out), count: out.length / 2 };
  }

  function discGeometry(seg) {
    var out = [];
    for (var i = 0; i < seg; i++) {
      var a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      out.push(0, 0, Math.cos(a0), Math.sin(a0), Math.cos(a1), Math.sin(a1));
    }
    return { data: new Float32Array(out), count: out.length / 2 };
  }

  function lineGeometry(lines, z, closed) {
    var out = [];
    for (var l = 0; l < lines.length; l++) {
      var pts = lines[l], t = 0;
      var segs = closed ? pts.length : pts.length - 1;
      for (var i = 0; i < segs; i++) {
        var a = pts[i], b = pts[(i + 1) % pts.length];
        var len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        var quad = [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]];
        for (var q = 0; q < 6; q++) {
          var side = quad[q][0], end = quad[q][1];
          out.push(a[0], a[1], z, b[0], b[1], z, side, end, t + len * end);
        }
        t += len;
      }
    }
    return { data: new Float32Array(out), count: out.length / 9 };
  }

  function circlePts(cx, cy, r, seg) {
    var pts = [];
    for (var i = 0; i < seg; i++) {
      var a = (i / seg) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return pts;
  }

  var VS_BUILD = [
    "attribute vec2 a_pos;",
    "attribute vec4 a_info;",
    "uniform mat4 uMVP;",
    "uniform float uGrow;",
    "uniform float uHeight;",
    "uniform vec2 uFocus;",
    "varying float vShade;",
    "varying float vFog;",
    "varying float vZ;",
    "uniform vec2 uFog;",
    "void main() {",
    "  float g = clamp((uGrow - a_info.z) / 260.0, 0.0, 1.0);",
    "  g = g * g * (3.0 - 2.0 * g);",
    "  float z = a_info.x * a_info.w * g * uHeight;",
    "  vShade = a_info.y;",
    "  vZ = a_info.x;",
    "  vFog = smoothstep(uFog.x, uFog.y, length(a_pos - uFocus));",
    "  gl_Position = uMVP * vec4(a_pos, z, 1.0);",
    "}"
  ].join("\n");

  var FS_BUILD = [
    "precision mediump float;",
    "uniform vec3 uRoof;",
    "uniform vec3 uWall;",
    "uniform vec3 uGround;",
    "uniform float uFade;",
    "varying float vShade;",
    "varying float vFog;",
    "varying float vZ;",
    "void main() {",
    "  vec3 c = mix(uWall, uRoof, vShade);",
    "  c *= mix(0.84, 1.0, max(vZ, step(0.99, vShade)));",
    "  c = mix(c, uGround, max(vFog, 1.0 - uFade));",
    "  gl_FragColor = vec4(c, 1.0);",
    "}"
  ].join("\n");

  var VS_FLAT = [
    "attribute vec2 a_pos;",
    "uniform mat4 uMVP;",
    "uniform vec3 uOff;",
    "uniform float uScale;",
    "uniform vec2 uFocus;",
    "uniform vec2 uFog;",
    "varying float vFog;",
    "void main() {",
    "  vec2 p = a_pos * uScale + uOff.xy;",
    "  vFog = smoothstep(uFog.x, uFog.y, length(p - uFocus));",
    "  gl_Position = uMVP * vec4(p, uOff.z, 1.0);",
    "}"
  ].join("\n");

  var FS_FLAT = [
    "precision mediump float;",
    "uniform vec3 uColor;",
    "uniform vec3 uGround;",
    "uniform float uAlpha;",
    "varying float vFog;",
    "void main() {",
    "  gl_FragColor = vec4(mix(uColor, uGround, vFog), uAlpha);",
    "}"
  ].join("\n");

  var VS_LINE = [
    "attribute vec3 a_a;",
    "attribute vec3 a_b;",
    "attribute vec3 a_se;",
    "uniform mat4 uMVP;",
    "uniform vec2 uRes;",
    "uniform float uWidth;",
    "varying float vT;",
    "varying float vSide;",
    "varying float vW;",
    "void main() {",
    "  vW = uWidth;",
    "  vec4 pa = uMVP * vec4(a_a, 1.0);",
    "  vec4 pb = uMVP * vec4(a_b, 1.0);",
    "  vec2 sa = pa.xy / pa.w * uRes;",
    "  vec2 sb = pb.xy / pb.w * uRes;",
    "  vec2 d = sb - sa;",
    "  float dl = length(d);",
    "  d = dl > 0.0001 ? d / dl : vec2(1.0, 0.0);",
    "  vec2 n = vec2(-d.y, d.x);",
    "  vec4 p = mix(pa, pb, a_se.y);",
    "  p.xy += n * a_se.x * uWidth / uRes * p.w;",
    "  gl_Position = p;",
    "  vT = a_se.z;",
    "  vSide = a_se.x;",
    "}"
  ].join("\n");

  var FS_LINE = [
    "precision mediump float;",
    "uniform vec3 uColor;",
    "uniform vec3 uColor2;",
    "uniform float uAlpha;",
    "uniform float uAlpha2;",
    "uniform float uProg;",
    "uniform float uDash;",
    "varying float vT;",
    "varying float vSide;",
    "varying float vW;",
    "void main() {",
    "  float edge = 1.0 - smoothstep(1.0 - 1.6 / vW, 1.0, abs(vSide));",
    "  float done = step(vT, uProg);",
    "  float dash = uDash > 0.0 ? step(0.45, fract(vT / uDash)) : 1.0;",
    "  vec3 c = mix(uColor2, uColor, done);",
    "  float a = mix(uAlpha2 * dash, uAlpha, done);",
    "  gl_FragColor = vec4(c, a * edge);",
    "}"
  ].join("\n");

  var VS_POINT = [
    "attribute vec3 a_p;",
    "uniform mat4 uMVP;",
    "uniform float uSize;",
    "uniform float uTime;",
    "uniform float uZ;",
    "varying float vPop;",
    "void main() {",
    "  float age = uTime - a_p.z;",
    "  float s = clamp(age / 0.45, 0.0, 1.0);",
    "  vPop = 1.0 - s;",
    "  gl_Position = uMVP * vec4(a_p.xy, uZ, 1.0);",
    "  gl_PointSize = uSize * (0.55 + 0.45 * s + 0.9 * (1.0 - s) * s * 4.0);",
    "}"
  ].join("\n");

  var FS_POINT = [
    "precision mediump float;",
    "uniform vec3 uColor;",
    "uniform vec3 uRing;",
    "uniform float uAlpha;",
    "uniform float uRingMix;",
    "uniform float uBorder;",
    "varying float vPop;",
    "void main() {",
    "  vec2 c = gl_PointCoord * 2.0 - 1.0;",
    "  float r = length(c);",
    "  float a = 1.0 - smoothstep(0.86, 1.0, r);",
    "  float ring = smoothstep(uBorder - 0.1, uBorder, r);",
    "  vec3 col = mix(uColor, uRing, ring * uRingMix);",
    "  gl_FragColor = vec4(col, a * uAlpha);",
    "}"
  ].join("\n");

  function compile(gl, vs, fs) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getShaderInfoLog(s) || "shader");
      }
      return s;
    }
    var p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(gl.getProgramInfoLog(p) || "link");
    }
    var info = { p: p, a: {}, u: {} };
    var na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (var i = 0; i < na; i++) {
      var an = gl.getActiveAttrib(p, i).name;
      info.a[an] = gl.getAttribLocation(p, an);
    }
    var nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var j = 0; j < nu; j++) {
      var un = gl.getActiveUniform(p, j).name;
      info.u[un] = gl.getUniformLocation(p, un);
    }
    return info;
  }

  function buffer(gl, data, usage) {
    var b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
    return b;
  }

  function persp(out, f, ax, ay, near, far, sx, sy) {
    for (var i = 0; i < 16; i++) out[i] = 0;
    out[0] = f * ax;
    out[5] = f * ay;
    out[8] = -sx;
    out[9] = -sy;
    out[10] = (far + near) / (near - far);
    out[11] = -1;
    out[14] = (2 * far * near) / (near - far);
  }

  function lookAt(out, e, t) {
    var zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2];
    var zl = Math.hypot(zx, zy, zz);
    zx /= zl; zy /= zl; zz /= zl;
    var xx = -zy, xy = zx, xz = 0;
    var xl = Math.hypot(xx, xy) || 1;
    xx /= xl; xy /= xl;
    var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * e[0] + xy * e[1] + xz * e[2]);
    out[13] = -(yx * e[0] + yy * e[1] + yz * e[2]);
    out[14] = -(zx * e[0] + zy * e[1] + zz * e[2]);
    out[15] = 1;
  }

  function mul(out, a, b) {
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
  }

  var CAM = {
    normal: { tx: -10, ty: -100, dist: 1800, elev: 0.92, fov: 0.52, follow: 0.28 },
    city: { tx: PARIS[0], ty: PARIS[1], dist: 40000, elev: 1.22, fov: 0.52, follow: 0 },
    paused: { tx: 90, ty: -10, dist: 1900, elev: 1.12, fov: 0.52, follow: 0 }
  };

  function Renderer(canvas, frame) {
    var opts = { antialias: true, alpha: false, depth: true, stencil: false, preserveDrawingBuffer: false, powerPreference: "high-performance" };
    var gl = null;
    try {
      gl = canvas.getContext("webgl2", opts) || canvas.getContext("webgl", opts) || canvas.getContext("experimental-webgl", opts);
    } catch (e) {
      gl = null;
    }
    if (!gl) throw new Error("no-webgl");
    this.gl = gl;
    this.canvas = canvas;
    this.frame = frame;
    this.P = new Float32Array(16);
    this.V = new Float32Array(16);
    this.M = new Float32Array(16);
    this.progs = {
      build: compile(gl, VS_BUILD, FS_BUILD),
      flat: compile(gl, VS_FLAT, FS_FLAT),
      line: compile(gl, VS_LINE, FS_LINE),
      point: compile(gl, VS_POINT, FS_POINT)
    };
    var bg = buildingGeometry();
    this.bBuf = buffer(gl, bg.data);
    this.bCount = bg.count;
    var pg = flatGeometry(D.p);
    this.pBuf = buffer(gl, pg.data);
    this.pCount = pg.count;
    var wg = flatGeometry(D.w);
    this.wBuf = buffer(gl, wg.data);
    this.wCount = wg.count;
    var dg = discGeometry(96);
    this.dBuf = buffer(gl, dg.data);
    this.dCount = dg.count;
    var routeLine = [];
    var rr = D.r;
    for (var i = 0; i < rr.length; i += 2) routeLine.push([rr[i] / 10, rr[i + 1] / 10]);
    var rg = lineGeometry([routeLine], 0.8, false);
    this.rBuf = buffer(gl, rg.data);
    this.rCount = rg.count;
    var ring = lineGeometry([circlePts(0, 0, GEOFENCE, 160)], 1.2, true);
    this.ringBuf = buffer(gl, ring.data);
    this.ringCount = ring.count;
    var city = lineGeometry(decodeLines(D.c), 2, false);
    this.cBuf = buffer(gl, city.data);
    this.cCount = city.count;
    var arr = lineGeometry(decodeLines(D.a), 2, false);
    this.aBuf = buffer(gl, arr.data);
    this.aCount = arr.count;
    var seine = lineGeometry(decodeLines(D.s), 2, false);
    this.sBuf = buffer(gl, seine.data);
    this.sCount = seine.count;
    var cring = lineGeometry([circlePts(PARIS[0], PARIS[1], PARIS_R, 200)], 2, true);
    this.crBuf = buffer(gl, cring.data);
    this.crCount = cring.count;
    this.ptData = new Float32Array(3 * 96);
    this.ptBuf = buffer(gl, this.ptData, gl.DYNAMIC_DRAW);
    this.wkData = new Float32Array(3);
    this.wkBuf = buffer(gl, this.wkData, gl.DYNAMIC_DRAW);
    this.size = { w: 1, h: 1, d: 1, ox: 0, oy: 0, dpr: 1 };
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  Renderer.prototype.layout = function () {
    var fr = this.frame, host = fr.parentElement;
    var fl = fr.offsetLeft, ft = fr.offsetTop, fd = fr.offsetWidth;
    var hw = host.clientWidth, hh = host.clientHeight;
    var left = Math.max(fl, 0), top = Math.max(ft, 0);
    var right = Math.min(fl + fd, hw), bottom = Math.min(ft + fd, hh);
    var w = Math.max(2, Math.round(right - left));
    var h = Math.max(2, Math.round(bottom - top));
    var ox = Math.round(left - fl);
    var oy = Math.round(top - ft);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var budget = 2600000;
    if (w * h * dpr * dpr > budget) dpr = Math.max(1, Math.sqrt(budget / (w * h)));
    this.canvas.style.left = ox + "px";
    this.canvas.style.top = oy + "px";
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (this.canvas.width !== bw) this.canvas.width = bw;
    if (this.canvas.height !== bh) this.canvas.height = bh;
    this.size = { w: w, h: h, d: fd, ox: ox, oy: oy, dpr: dpr };
  };

  Renderer.prototype.camera = function (cam) {
    var s = this.size;
    var cx = s.w / 2 + (s.d / 2 - s.ox - s.w / 2) * 0.3;
    var cy = s.h / 2 + (s.d / 2 - s.oy - s.h / 2) * 0.3;
    var sx = (cx / s.w) * 2 - 1, sy = 1 - (cy / s.h) * 2;
    var f = 1 / Math.tan(cam.fov / 2);
    var span = Math.min(s.w, s.h);
    var near = cam.dist * 0.08, far = cam.dist * 4;
    persp(this.P, f, span / s.w, span / s.h, near, far, sx, sy);
    var ce = Math.cos(cam.elev);
    var eye = [cam.tx + Math.cos(cam.az) * ce * cam.dist, cam.ty + Math.sin(cam.az) * ce * cam.dist, Math.sin(cam.elev) * cam.dist];
    lookAt(this.V, eye, [cam.tx, cam.ty, 0]);
    mul(this.M, this.P, this.V);
  };

  Renderer.prototype.project = function (x, y, z) {
    var m = this.M;
    var cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    var cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    var cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 0) return null;
    var s = this.size;
    return { x: s.ox + ((cx / cw + 1) / 2) * s.w, y: s.oy + ((1 - cy / cw) / 2) * s.h };
  };

  Renderer.prototype.attrib = function (prog, name, size, stride, offset) {
    var gl = this.gl, loc = prog.a[name];
    if (loc === undefined || loc < 0) return;
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride * 4, offset * 4);
  };

  Renderer.prototype.resetAttribs = function () {
    var gl = this.gl;
    for (var i = 0; i < 4; i++) gl.disableVertexAttribArray(i);
  };

  Renderer.prototype.drawLines = function (buf, count, o) {
    var gl = this.gl, pr = this.progs.line, u = pr.u;
    gl.useProgram(pr.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    this.resetAttribs();
    this.attrib(pr, "a_a", 3, 9, 0);
    this.attrib(pr, "a_b", 3, 9, 3);
    this.attrib(pr, "a_se", 3, 9, 6);
    gl.uniformMatrix4fv(u.uMVP, false, this.M);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uWidth, o.width * this.size.dpr);
    gl.uniform3fv(u.uColor, o.color);
    gl.uniform3fv(u.uColor2, o.color2 || o.color);
    gl.uniform1f(u.uAlpha, o.alpha);
    gl.uniform1f(u.uAlpha2, o.alpha2 === undefined ? o.alpha : o.alpha2);
    gl.uniform1f(u.uProg, o.prog === undefined ? 1e9 : o.prog);
    gl.uniform1f(u.uDash, o.dash || 0);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  };

  Renderer.prototype.drawFlat = function (buf, count, o) {
    var gl = this.gl, pr = this.progs.flat, u = pr.u;
    gl.useProgram(pr.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    this.resetAttribs();
    this.attrib(pr, "a_pos", 2, 2, 0);
    gl.uniformMatrix4fv(u.uMVP, false, this.M);
    gl.uniform3f(u.uOff, o.x || 0, o.y || 0, o.z || 0);
    gl.uniform1f(u.uScale, o.scale || 1);
    gl.uniform2f(u.uFocus, o.fx, o.fy);
    gl.uniform2f(u.uFog, o.fog0, o.fog1);
    gl.uniform3fv(u.uColor, o.color);
    gl.uniform3fv(u.uGround, COL.ground);
    gl.uniform1f(u.uAlpha, o.alpha);
    gl.drawArrays(gl.TRIANGLES, 0, count);
  };

  Renderer.prototype.drawPoints = function (buf, count, o) {
    var gl = this.gl, pr = this.progs.point, u = pr.u;
    gl.useProgram(pr.p);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    this.resetAttribs();
    this.attrib(pr, "a_p", 3, 3, 0);
    gl.uniformMatrix4fv(u.uMVP, false, this.M);
    gl.uniform1f(u.uSize, o.size * this.size.dpr);
    gl.uniform1f(u.uTime, o.time);
    gl.uniform1f(u.uZ, o.z);
    gl.uniform3fv(u.uColor, o.color);
    gl.uniform3fv(u.uRing, o.ring || o.color);
    gl.uniform1f(u.uRingMix, o.ring ? 1 : 0);
    gl.uniform1f(u.uBorder, o.border || 0.7);
    gl.uniform1f(u.uAlpha, o.alpha);
    gl.drawArrays(gl.POINTS, 0, count);
  };

  Renderer.prototype.draw = function (st, sim) {
    var gl = this.gl;
    if (gl.isContextLost()) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(COL.ground[0], COL.ground[1], COL.ground[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this.camera(st.cam);
    var fx = st.cam.tx, fy = st.cam.ty;
    var fog0 = st.cam.dist * 0.27, fog1 = st.cam.dist * 0.6;
    var live = st.live;
    var city = st.city;

    if (st.fade > 0.01) {
      gl.depthMask(false);
      this.drawFlat(this.wBuf, this.wCount, { fx: fx, fy: fy, fog0: fog0, fog1: fog1, color: COL.water, alpha: st.fade * 0.9 });
      this.drawFlat(this.pBuf, this.pCount, { fx: fx, fy: fy, fog0: fog0, fog1: fog1, color: COL.park, alpha: st.fade });
      gl.depthMask(true);
      var pb = this.progs.build, u = pb.u;
      gl.useProgram(pb.p);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bBuf);
      this.resetAttribs();
      this.attrib(pb, "a_pos", 2, 6, 0);
      this.attrib(pb, "a_info", 4, 6, 2);
      gl.uniformMatrix4fv(u.uMVP, false, this.M);
      gl.uniform1f(u.uGrow, st.grow);
      gl.uniform1f(u.uHeight, st.height);
      gl.uniform2f(u.uFocus, fx, fy);
      gl.uniform2f(u.uFog, fog0, fog1);
      gl.uniform3fv(u.uRoof, COL.roof);
      gl.uniform3fv(u.uWall, COL.wall);
      gl.uniform3fv(u.uGround, COL.ground);
      gl.uniform1f(u.uFade, st.fade);
      gl.drawArrays(gl.TRIANGLES, 0, this.bCount);
    }

    if (live > 0.01 && sim) {
      var la = live * (1 - sim.fadeOut);
      gl.disable(gl.DEPTH_TEST);
      var ra = la * sim.ringAlpha;
      if (ra > 0.01) {
        this.drawFlat(this.dBuf, this.dCount, { x: 0, y: 0, z: 1, scale: GEOFENCE, fx: 0, fy: 0, fog0: 1e9, fog1: 2e9, color: COL.blush, alpha: (0.16 + 0.22 * sim.ringFill) * ra });
        this.drawLines(this.ringBuf, this.ringCount, { width: 7 + 2.5 * sim.ringFill, color: COL.ground, alpha: ra * 0.85 });
        this.drawLines(this.ringBuf, this.ringCount, { width: 3.5 + 2 * sim.ringFill, color: COL.blush, alpha: ra });
      }
      this.drawLines(this.rBuf, this.rCount, {
        width: 5, color: COL.ground, color2: COL.ground, alpha: la * 0.9, alpha2: la * 0.55, prog: sim.d, dash: 12
      });
      var n = Math.min(sim.pings.length, 96);
      for (var i = 0; i < n; i++) {
        var p = sim.pings[sim.pings.length - n + i];
        this.ptData[i * 3] = p[0];
        this.ptData[i * 3 + 1] = p[1];
        this.ptData[i * 3 + 2] = p[2];
      }
      if (n) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.ptBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.ptData.subarray(0, n * 3));
        this.drawPoints(this.ptBuf, n, { size: 13, time: sim.t, z: 1.5, color: COL.blush, ring: COL.ground, border: 0.68, alpha: la });
      }
      this.drawFlat(this.dBuf, this.dCount, { x: sim.x, y: sim.y, z: 1.6, scale: 34, fx: 0, fy: 0, fog0: 1e9, fog1: 2e9, color: COL.ground, alpha: 0.35 * la });
      this.wkData[0] = sim.x;
      this.wkData[1] = sim.y;
      this.wkData[2] = -10;
      gl.bindBuffer(gl.ARRAY_BUFFER, this.wkBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.wkData);
      this.drawPoints(this.wkBuf, 1, { size: 24, time: 0, z: 2, color: COL.pale, ring: COL.ground, border: 0.62, alpha: la });
      gl.enable(gl.DEPTH_TEST);
    }

    if (city > 0.01) {
      gl.disable(gl.DEPTH_TEST);
      this.drawFlat(this.dBuf, this.dCount, { x: PARIS[0], y: PARIS[1], z: 2, scale: PARIS_R, fx: 0, fy: 0, fog0: 1e9, fog1: 2e9, color: COL.blush, alpha: 0.16 * city });
      this.drawLines(this.crBuf, this.crCount, { width: 3, color: COL.blush, alpha: city });
      this.drawLines(this.sBuf, this.sCount, { width: 3, color: COL.slate, alpha: city * 0.9 });
      this.drawLines(this.aBuf, this.aCount, { width: 1.2, color: COL.pale, alpha: city * 0.45 });
      this.drawLines(this.cBuf, this.cCount, { width: 2.2, color: COL.pale, alpha: city });
      gl.enable(gl.DEPTH_TEST);
    }
  };

  function create(opts) {
    if (!D) return null;
    var route = buildRoute();
    var listeners = opts.onEvent || function () {};
    var sim = new Sim(route, function (name, data) { listeners(name, data); });
    var reduced = !!opts.reduced;
    var renderer = null;
    var failed = false;
    try {
      renderer = new Renderer(opts.canvas, opts.frame);
    } catch (e) {
      renderer = null;
      failed = String(e && e.message || e);
    }
    var mode = "normal";
    var cam = { tx: CAM.normal.tx, ty: CAM.normal.ty, dist: CAM.normal.dist * 1.9, elev: 1.35, fov: CAM.normal.fov, az: -1.95 };
    var st = { cam: cam, grow: reduced ? 4000 : -200, height: 1.35, fade: 1, live: 1, city: 0 };
    var visible = true, running = false, raf = 0, last = 0, clock = 0;

    function targets() {
      var c = CAM[mode];
      var tx = c.tx, ty = c.ty;
      if (c.follow && sim.x !== undefined) {
        tx += (sim.x - c.tx) * c.follow;
        ty += (sim.y - c.ty) * c.follow;
      }
      return {
        tx: tx, ty: ty, dist: c.dist, elev: c.elev, fov: c.fov,
        az: -1.95 + 0.16 * Math.sin(clock * 0.07),
        height: mode === "paused" ? 0.02 : 1.35,
        fade: mode === "city" ? 0 : mode === "paused" ? 0.55 : 1,
        live: mode === "normal" ? 1 : 0,
        city: mode === "city" ? 1 : 0
      };
    }

    function step(dt, snap) {
      var t = targets();
      var k = snap ? 1 : 1 - Math.exp(-dt * 2.1);
      var kf = snap ? 1 : 1 - Math.exp(-dt * 3.2);
      cam.tx += (t.tx - cam.tx) * k;
      cam.ty += (t.ty - cam.ty) * k;
      cam.dist = Math.exp(Math.log(cam.dist) + (Math.log(t.dist) - Math.log(cam.dist)) * k);
      cam.elev += (t.elev - cam.elev) * k;
      cam.fov += (t.fov - cam.fov) * k;
      cam.az += (t.az - cam.az) * k;
      st.height += (t.height - st.height) * kf;
      st.fade += (t.fade - st.fade) * kf;
      st.live += (t.live - st.live) * kf;
      st.city += (t.city - st.city) * (snap ? 1 : 1 - Math.exp(-dt * 1.6));
    }

    function render() {
      if (!renderer) return;
      renderer.draw(st, sim);
      if (opts.onFrame) opts.onFrame(api);
    }

    function frame(now) {
      raf = 0;
      if (!running) return;
      var dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
      last = now;
      clock += dt;
      if (!reduced) {
        sim.advance(dt);
        if (st.grow < 4000) st.grow += dt * 1150;
        step(dt, false);
      }
      render();
      if (!reduced) raf = requestAnimationFrame(frame);
    }

    function start() {
      if (running || !visible) return;
      running = true;
      last = 0;
      if (!raf) raf = requestAnimationFrame(frame);
    }

    function stop() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    }

    var api = {
      webgl: !!renderer,
      failed: failed,
      sim: sim,
      route: route,
      mode: function () { return mode; },
      setMode: function (m) {
        if (!CAM[m] || m === mode) return;
        mode = m;
        sim.mode = m;
        if (reduced) {
          step(0, true);
          render();
        }
      },
      project: function (x, y, z) { return renderer ? renderer.project(x, y, z || 0) : null; },
      layout: function () {
        if (!renderer) return;
        renderer.layout();
        if (reduced) render();
      },
      setVisible: function (v) {
        visible = v;
        if (v && !reduced && renderer) start(); else stop();
      },
      start: function () {
        if (reduced || !renderer) {
          sim.jumpTo(route.enter + 70);
          step(0, true);
          render();
          return;
        }
        start();
      },
      stop: stop
    };

    if (renderer) {
      opts.canvas.addEventListener("webglcontextlost", function (ev) {
        ev.preventDefault();
        stop();
        renderer = null;
        api.webgl = false;
        if (opts.onLost) opts.onLost();
      });
      renderer.layout();
    }
    return api;
  }

  window.WAMap = { create: create };
})();
