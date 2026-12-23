// One swarm of particles for the whole page.
// Every scene marks an element as a "stage"; the swarm takes that element's place on screen
// and turns into the next shape as you scroll. Nothing here is needed to read the page.

const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec4 h;            // four random numbers per particle
layout(location=1) in vec4 a;            // shape we leave: xyz (shape width = 1), w = light
layout(location=2) in vec4 b;            // shape we enter. w < 0: accent. w < -2: falls to the centre. w < -4: runs along the wire
uniform vec2 V; uniform float D, T, u, chaos, limeY, drift;
uniform mat3 Ra, Rb; uniform vec4 Pa, Pb; // offset from the screen centre (px), scale (px)
uniform vec4 Sa, Sb;                      // sweep position, sweep strength, lit, light
uniform vec2 Z, K;                        // dot size in px; how freely the particles float
uniform vec4 M;                           // pointer x, y, radius, force
out vec3 vc; out float va, vs, vh, vo;
const float CAM = 1900.;
float io(float x){ x = clamp(x, 0., 1.); return x*x*x*(x*(x*6.-15.)+10.); }
vec4 place(vec4 s){                       // xyz + light, with the two kinds of moving dots
  float w = s.w; if (w > -2.) return vec4(s.xyz, abs(w));
  float f = fract(h.x + T * (w < -4. ? .16 : .11) * (.6 + .8*h.y));
  if (w < -4.) return vec4(s.x * (2.*f - 1.), s.yz, (-w - 4.) * smoothstep(0., .15, f) * smoothstep(1., .85, f));
  return vec4(s.xyz * (1. - f*f), (-w - 2.) * sin(3.14159 * f));
}
void main(){
  vec4 A = place(a), B = place(b);
  vec3 pa = Ra * A.xyz * Pa.w + Pa.xyz, pb = Rb * B.xyz * Pb.w + Pb.xyz;
  float o = mix(h.w, clamp(A.x + .5, 0., 1.), .35), e = io(u * 1.6 - .6 * o), s = sin(3.14159265 * e);
  vec3 p = mix(pa, pb, e); vec2 d = pb.xy - pa.xy;
  p.xy += vec2(-d.y, d.x) * s * .16 * (.35 + h.x);
  p += normalize(h.xyz - .5) * chaos * s * (.25 + h.y);
  p.xy += vec2(sin(p.y*.007 + T*1.3 + h.x*3.), cos(p.x*.007 - T*1.1 + h.y*3.)) * chaos * .28 * s;
  p += vec3(sin(T*1.1 + h.x*40.), cos(T*.9 + h.y*40.), sin(T*.7 + h.z*40.)) * drift;
  float wa = mix(K.x, K.y, e), fly = wa * drift * (2.2 + 46. * pow(h.y, 9.));   // most tremble in place, a few leave and come back
  p += vec3(sin(T*(.35 + .5*h.x) + h.z*50. + p.y*.012), cos(T*(.30 + .5*h.z) + h.x*50. + p.x*.010), sin(T*.4 + h.y*70.)) * fly;
  float k = CAM / (CAM - min(p.z, CAM*.8)); vec2 q = p.xy * k;

  vec2 m = q - M.xy; float f = exp(-dot(m, m) / (M.z * M.z)) * M.w;
  q += (normalize(m + .001) * (.35 + 1.1*h.y) + vec2(-m.y, m.x) / M.z * .5) * f * M.z * .55;

  float sa = exp(-pow((a.x - Sa.x) * 16., 2.)) * Sa.y, sb = exp(-pow((b.x - Sb.x) * 16., 2.)) * Sb.y;
  float twA = Sa.z * step(.55, h.z) * (.45 + .55 * sin(T*2.2 + h.y*60.)), twB = Sb.z * step(.55, h.z) * (.45 + .55 * sin(T*2.2 + h.y*60.));
  float light = mix(A.w * Sa.w * (1. + 2.4*sa) + .10*sa, B.w * Sb.w * (1. + 2.4*sb) + .10*sb, e) * (1. + .5*s + .25*f);
  float hot = clamp(mix(max(step(a.w, -.0001), max(sa, twA)), max(step(b.w, -.0001), max(sb, twB)), e), 0., 1.);

  float y = V.y*.5 + q.y; vo = smoothstep(limeY - 1., limeY + 1., y);
  vc = mix(mix(vec3(.918,.945,.925), vec3(.776,.949,.478), hot), vec3(.043,.078,.055), vo);
  va = min(light, 1.6) * mix(1., 2.3, vo); vh = hot * (1. - vo);
  vs = mix(Z.x, Z.y, e) * (.8 + .4*h.x) * k * (1. + .25*s);
  float px = max(vs * D, 1.4); va *= min(1., vs * D / 1.4); vs = px;
  gl_PointSize = px * mix(1., 3., step(.02, vh)) + 1.;
  gl_Position = va < .004 ? vec4(9.) : vec4(q / (V*.5) * vec2(1., -1.), 0., 1.);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vc; in float va, vs, vh, vo; out vec4 o;
void main(){
  float w = vs * mix(1., 3., step(.02, vh)) + 1., r = length((gl_PointCoord - .5) * w);
  float core = clamp(vs*.5 - r + .5, 0., 1.), halo = vh * .16 * exp(-r*r / (vs*vs*.45)), al = va * (core + halo);
  o = vec4(vc * min(al, 1.), min(al, 1.) * vo);      // light adds up on the dark ground, ink covers on the lime one
}`;

const rnd = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const gauss = (R) => Math.sqrt(-2 * Math.log(Math.max(1e-6, R()))) * Math.cos(6.2831853 * R());

// ------------------------------------------------------------------ shapes. Width is always 1, y points down
export const shapes = {
  // a word made of loose particles: each one has its own place in the letters, a few hang in the air around them
  word(N, s, { air = .16, weight = 700, font = '"Inter Tight"' } = {}) {
    const S = 420, c = document.createElement("canvas"), x = c.getContext("2d", { willReadFrequently: true }), f = `${weight} ${S}px ${font}, sans-serif`;
    x.font = f; x.letterSpacing = "-10px"; const m = x.measureText(s), W = Math.ceil(m.width) + 40, H = Math.ceil(m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) + 20;
    c.width = W; c.height = H; x.font = f; x.letterSpacing = "-10px"; x.fillStyle = "#fff"; x.fillText(s, 20, m.actualBoundingBoxAscent + 10);
    const d = x.getImageData(0, 0, W, H).data, on = (i, j) => i >= 0 && j >= 0 && i < W && j < H && d[(j * W + i) * 4 + 3] > 128, IN = [], RIM = [];
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (on(i, j)) (on(i - 5, j) && on(i + 5, j) && on(i, j - 5) && on(i, j + 5) ? IN : RIM).push(i, j);
    const R = rnd(7), P = new Float32Array(N * 4), loose = Math.floor(N * air);
    for (let i = 0; i < N; i++) {
      const j = i * 4, rim = R() < .17, L = rim ? RIM : IN, k = Math.floor(R() * L.length / 2) * 2; let u = (L[k] + R() - W / 2) / W, v = (L[k + 1] + R() - H / 2) / W, z = gauss(R) * .012, l = rim ? .10 + .50 * Math.pow(R(), 2) : .05 + .75 * Math.pow(R(), 4);
      if (i < loose) { const far = i < loose * .45, o = far ? .10 + .34 * R() : .016 * -Math.log(1 - R() * .98), t = R() * 6.2832; u += Math.cos(t) * o * (far ? 1.7 : 1); v += Math.sin(t) * o * (far ? (Math.sin(t) > 0 ? .5 : .8) : 1); z = gauss(R) * (far ? .22 : .04); l = far ? .06 + .6 * Math.pow(R(), 5) : .12 + .4 * R() * R(); if (R() < .10) l = -l; }
      P[j] = u; P[j + 1] = v; P[j + 2] = z; P[j + 3] = l;
    }
    return { P, ratio: W / H, wander: 1 };
  },
  // layers of a model; every dot stands for a block of weights. gap: split in two at `cut`
  stack(N, { layers = 48, tall = .23, deep = .21, gap = 0, cut = 29, wire = 0, rain = 0, light = 1, fray = 0 } = {}) {
    const extra = Math.floor(N * (wire + rain)), n0 = N - extra, side = Math.floor(Math.sqrt(n0 / layers)), P = new Float32Array(N * 4), R = rnd(5);
    for (let i = 0; i < N; i++) {
      const j = i * 4;
      if (i >= n0) {
        if (wire) { P[j] = gap * 1.05; P[j + 1] = gauss(R) * .0035; P[j + 2] = gauss(R) * .0035; P[j + 3] = -4 - .55; }
        else { const t = R() * 6.2832, z = R() * 2 - 1, r = .5 + .34 * R(), q = Math.sqrt(1 - z * z); P[j] = r * q * Math.cos(t); P[j + 1] = r * q * Math.sin(t) * .8; P[j + 2] = r * z * .8; P[j + 3] = -2 - .75; }
        continue;
      }
      const s = i % (layers * side * side), l = Math.floor(s / (side * side)), c = Math.floor(s / side) % side, r = s % side, edge = !c || !r || c === side - 1 || r === side - 1, dup = i >= layers * side * side;
      P[j] = (l + .5) / layers - .5; if (gap) P[j] = P[j] * (1 - 2 * gap) + (l < cut ? -gap : gap);
      P[j + 1] = ((r + .5) / side - .5) * tall; P[j + 2] = ((c + .5) / side - .5) * deep; P[j + 3] = dup ? 0 : light * (edge ? .62 + .2 * R() : .03 + .34 * Math.pow(R(), 4));
      if (fray) { const q = Math.pow(Math.max(0, (l + .5) / layers - .3) / .7, 2.2) * fray; P[j] += gauss(R) * .16 * q; P[j + 1] += gauss(R) * .15 * q; P[j + 2] += gauss(R) * .15 * q; P[j + 3] *= 1 - .45 * q; }   // the far layers come loose
    }
    return { P, ratio: 1 / (tall * 1.9) };
  },
  // two machines' tables of words, a row for every word; a and b: the rows each one has just read
  table(N, { rows = 34, cols = 52, a = [], b = [], light = 1 } = {}) {
    const P = new Float32Array(N * 4), R = rnd(31), w = .472, h = .34;
    for (let i = 0; i < N; i++) {
      const j = i * 4, right = i & 1, row = (i >> 1) % rows, read = (right ? b : a).includes(row), v = R();
      P[j] = ((Math.floor(R() * cols) + .5 + gauss(R) * .16) / cols - .5) * w + (right ? .264 : -.264);
      P[j + 1] = ((row + .5 + gauss(R) * .10) / rows - .5) * h; P[j + 2] = read ? .012 : 0;
      P[j + 3] = light * (read ? -(.12 + .62 * v * v * v) : .035 + .40 * Math.pow(v, 5));
    }
    return { P, ratio: 2.8 };
  },
  // loose dust around a 16:9 frame
  halo(N, ratio = 16 / 9) {
    const P = new Float32Array(N * 4), R = rnd(23), w = 1, h = 1 / ratio;
    for (let i = 0; i < N; i++) {
      const j = i * 4, t = R() * 2 * (w + h), o = -Math.log(1 - R() * .985) * .05 + .004, z = gauss(R) * .06; let x, y, nx = 0, ny = 0;
      if (t < w) { x = t - w / 2; y = -h / 2; ny = -1; } else if (t < w + h) { x = w / 2; y = t - w - h / 2; nx = 1; } else if (t < 2 * w + h) { x = t - w - h - w / 2; y = h / 2; ny = 1; } else { x = -w / 2; y = t - 2 * w - h - h / 2; nx = -1; }
      P[j] = x + nx * o + (ny ? gauss(R) * o * .8 : 0); P[j + 1] = y + ny * o * (ny > 0 ? .45 : 1) + (nx ? gauss(R) * o * .8 : 0); P[j + 2] = z; P[j + 3] = (.07 + .55 * Math.pow(R(), 5)) * Math.exp(-o * 9) * (R() < .1 ? -1 : 1);
    }
    return { P, ratio };
  },
  dust(N) {
    const P = new Float32Array(N * 4), R = rnd(13);
    for (let i = 0; i < N; i++) { const z = 2 * R() - 1, t = R() * 6.2832, r = .75 * Math.sqrt(R()), q = Math.sqrt(1 - z * z), j = i * 4; P[j] = r * q * Math.cos(t) * 1.5; P[j + 1] = r * z; P[j + 2] = r * q * Math.sin(t); P[j + 3] = .05 + .4 * R() * R() * R(); }
    return { P, ratio: 2 };
  }
};

const rot = (rx, ry) => { const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry); return [c, b * d, -a * d, 0, a, b, d, -b * c, a * c]; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), lerp = (a, b, u) => a + (b - a) * u, ease = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// stages: [{ zone, el, shape, fit, rx, ry, turn, light, size, lit }], in page order
export function createSwarm(canvas, stages, { N, still = false, limeEl = null }) {
  const life = new AbortController(), { signal } = life;
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
  gl.useProgram(pr); const U = new Proxy({}, { get: (o, k) => (k in o ? o[k] : (o[k] = gl.getUniformLocation(pr, k))) });
  const R = rnd(20261222), H = new Float32Array(N * 4).map(() => R()), buf = new Map();
  const upload = (arr) => { if (!buf.has(arr)) { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); buf.set(arr, b); } return buf.get(arr); };
  const bind = (loc, arr) => { gl.bindBuffer(gl.ARRAY_BUFFER, upload(arr)); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0); };
  bind(0, H); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const dust = { ...stages[0], shape: shapes.dust(N), fit: 1.5, light: 1, size: 2, turn: 0 }, all = [dust, ...stages];
  let W = 0, Hh = 0, D = 1, p = still ? 1 : 0, t0 = performance.now(), last = t0, on = true, dim = 1;
  const ptr = { x: 0, y: 0, tx: 0, ty: 0, f: 0, tf: 0 };
  const size = () => { D = Math.min(devicePixelRatio || 1, 2); W = document.documentElement.clientWidth; Hh = innerHeight; canvas.width = Math.round(W * D); canvas.height = Math.round(Hh * D); gl.viewport(0, 0, canvas.width, canvas.height); };
  size(); addEventListener("resize", () => { size(); if (still) frame(performance.now()); }, { signal });
  if (!still && matchMedia("(hover:hover)").matches) {
    addEventListener("pointermove", (e) => { ptr.tx = e.clientX - W / 2; ptr.ty = e.clientY - Hh / 2; if (ptr.tf === 0) { ptr.x = ptr.tx; ptr.y = ptr.ty; } ptr.tf = 1; }, { passive: true, signal });
    document.documentElement.addEventListener("pointerleave", () => { ptr.tf = 0; }, { signal });
  }

  // where the page is, as stage number + progress to the next one
  function target() {
    const mid = Hh / 2, z = stages.map((s) => s.zone.getBoundingClientRect());
    for (let i = 0; i < stages.length - 1; i++) {
      let from = z[i].bottom - .34 * Hh, to = z[i + 1].top + .36 * Hh; if (to - from < .4 * Hh) { const c = (from + to) / 2; from = c - .2 * Hh; to = c + .2 * Hh; }
      if (mid < to) return 1 + i + clamp((mid - from) / (to - from), 0, 1);
    }
    return stages.length;
  }
  function pose(s, t) {
    const r = s.el.getBoundingClientRect(), k = Math.min(r.width, r.height * s.shape.ratio) * (s.fit || 1), off = clamp((r.top + r.height / 2 - Hh / 2) / Hh, -1, 1);
    return { P: [r.left + r.width / 2 - W / 2, r.top + r.height / 2 - Hh / 2, 0, k], R: rot((s.rx || 0) + ptr.y / Hh * .06 * ptr.f, (s.ry || 0) + (s.turn || 0) * off + Math.sin(t * .22) * (s.sway || 0) + ptr.x / W * .10 * ptr.f), z: s.size || 1.7 };
  }
  function set(n, s, now) {
    let pos = -9, amp = 0; if (s.sweep) { const v = (now - s.sweep.t0) / s.sweep.ms; if (v < 1) { pos = lerp(-.6, .6, v); amp = Math.min(1, 6 * v, 6 * (1 - v)) * (s.flash || 1); } }
    s._lit = lerp(s._lit || 0, s.lit || 0, .06); gl.uniform4f(U["S" + n], pos, amp, s._lit, (s.light || 1) * dim);
  }
  function frame(now) {
    const dt = Math.min(.05, (now - last) / 1000); last = now; const t = still ? 0 : (now - t0) / 1000;
    const goal = target(), intro = still ? 9 : ease((now - t0 - 250) / 2600);
    if (still) p = Math.round(goal); else if (intro < 1 && goal < 1.6) p = intro; else p += (goal - p) * (1 - Math.exp(-dt * 5.5));
    ptr.x += (ptr.tx - ptr.x) * .14; ptr.y += (ptr.ty - ptr.y) * .14; ptr.f += (ptr.tf - ptr.f) * .08;
    let calm = 1, i = clamp(Math.floor(p), 0, all.length - 1), u = p - i; if (u < .0015) u = 0; let A = all[i], B = all[Math.min(i + 1, all.length - 1)];
    const st = u > .5 ? B : A;                                     // a stage can change its own shape in place (form sent)
    if (st.swap) { const v = still ? 1 : clamp((now - st.swap.t0) / st.swap.ms, 0, 1); if (v >= 1) { st.shape = st.swap.to; st.swap = null; } else { A = st; B = { ...st, shape: st.swap.to, swap: null }; u = ease(v); calm = st.swap.chaos; } }
    const a = pose(A, t), b = pose(B, t); bind(1, A.shape.P); bind(2, B.shape.P);
    gl.uniform2f(U.V, W, Hh); gl.uniform1f(U.D, D); gl.uniform1f(U.T, t); gl.uniform1f(U.u, A === B ? 0 : u); gl.uniform1f(U.chaos, still ? 0 : Math.min(W, 1100) * .15 * calm); gl.uniform1f(U.drift, still ? 0 : .7);
    gl.uniform1f(U.limeY, limeEl ? limeEl.getBoundingClientRect().top : 1e6);
    gl.uniformMatrix3fv(U.Ra, false, a.R); gl.uniformMatrix3fv(U.Rb, false, b.R); gl.uniform4fv(U.Pa, a.P); gl.uniform4fv(U.Pb, b.P); gl.uniform2f(U.Z, a.z, b.z); gl.uniform2f(U.K, A.shape.wander || 0, B.shape.wander || 0);
    set("a", A, now); if (A !== B) set("b", B, now); else gl.uniform4f(U.Sb, -9, 0, A._lit || 0, (A.light || 1) * dim);
    gl.uniform4f(U.M, ptr.x, ptr.y, Math.min(150, W * .12), still ? 0 : ptr.f * .8);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.POINTS, 0, N);
  }
  const loop = (now) => { if (signal.aborted) return; if (on && !document.hidden) frame(now); requestAnimationFrame(loop); };
  if (still) { const f = () => requestAnimationFrame((now) => signal.aborted || frame(now)); addEventListener("scroll", f, { passive: true, signal }); f(); } else requestAnimationFrame(loop);
  return {
    destroy() { life.abort(); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
    pause(v) { on = !v; }, dim(v) { dim = v; }, frame,
    sweep(s, ms = 950) { if (!still) s.sweep = { t0: performance.now(), ms }; },
    become(s, shape, { ms = 2100, chaos = 1 } = {}) { s.swap = { to: shape, t0: performance.now(), ms, chaos }; if (still) requestAnimationFrame(frame); }
  };
}
