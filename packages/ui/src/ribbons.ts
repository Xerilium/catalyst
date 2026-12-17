/**
 * The About ribbons: thin twisting veils of light, drawn with WebGL on one canvas. No image is read.
 * Each ribbon is a strip along a moving centerline. Its width vector turns in depth, so the strip narrows to a line where it is edge-on.
 * @req FR:reactor/board-page/settings.about.ribbons
 * @req FR:reactor/board-page/settings.about.ribbons.code
 */

/** One ribbon. Points are fractions of the card (x right, y down); lengths are fractions of the card height. */
export interface Ribbon {
  from: [number, number];
  to: [number, number];
  /** Sideways arc of the centerline. */
  bend: number;
  /** Travelling waves of the centerline: amplitude, cycles along the ribbon, phase, cycles a second. */
  waves: [number, number, number, number][];
  /** Half width at the widest point. */
  width: number;
  /** Where along the ribbon (0 to 1) it is edge-on. */
  knot: number;
  /** Half turns of the width vector along the ribbon. */
  turns: number;
  /** Shift of the color along the cyan-to-violet ramp. */
  hue: number;
  seed: number;
  /** Brightness. */
  power: number;
}

/** Floats for each vertex: x, y, u, v, gain, alpha, hue, seed, half width in px, facing (-1 to 1; 0 is edge-on). */
export const STRIDE = 10;
/** Points along one ribbon. */
const STEPS = 96;
/** The limit of the edge-on brightness gain. */
export const MAX_GAIN = 7;
/** No ribbon shows left of this fraction of the card width. */
export const CLEAR_X = 0.27;
/** The shortest time between two frames: 30 frames a second. */
export const FRAME_MS = 1000 / 30;
/** The time of the still frame. */
const STILL_T = 21;
const PERSPECTIVE = 0.9;
/** Extra half width of the glow around a ribbon. */
const GLOW = 0.07;
const TAU = Math.PI * 2;

/** Two groups, each a fan of veils that cross at one knot: the bottom sweep, and the top right corner. */
export const RIBBONS: Ribbon[] = [
  { from: [0.20, 0.95], to: [1.08, 0.70], bend: 0.03, waves: [[0.05, 1.15, 0.1, 0.034], [0.016, 2.6, 0.4, -0.054]], width: 0.150, knot: 0.42, turns: 1.05, hue: -0.06, seed: 0.13, power: 1.0 },
  { from: [0.26, 1.04], to: [1.08, 0.88], bend: -0.06, waves: [[0.06, 1, 0.62, 0.027], [0.014, 2.2, 0.15, 0.046]], width: 0.125, knot: 0.37, turns: 0.85, hue: 0.02, seed: 0.47, power: 0.85 },
  { from: [0.34, 0.80], to: [1.08, 0.96], bend: 0.07, waves: [[0.045, 1.3, 0.35, -0.03], [0.012, 3, 0.7, 0.05]], width: 0.105, knot: 0.30, turns: 1.25, hue: 0.06, seed: 0.71, power: 0.7 },
  { from: [0.62, 1.04], to: [1.10, 0.50], bend: 0.06, waves: [[0.04, 0.9, 0.8, 0.024]], width: 0.170, knot: 0.86, turns: 0.60, hue: 0.16, seed: 0.29, power: 0.55 },
  { from: [0.60, 0.25], to: [1.08, 0.06], bend: 0.06, waves: [[0.03, 1.1, 0.25, 0.037], [0.01, 2.4, 0.55, -0.059]], width: 0.085, knot: 0.42, turns: 0.95, hue: 0.0, seed: 0.83, power: 0.9 },
  { from: [0.64, 0.17], to: [1.10, 0.30], bend: -0.04, waves: [[0.028, 1, 0.7, -0.029]], width: 0.070, knot: 0.36, turns: 1.10, hue: 0.08, seed: 0.59, power: 0.7 },
  { from: [0.74, 0.33], to: [1.06, -0.08], bend: 0.05, waves: [[0.022, 0.9, 0.05, 0.026]], width: 0.110, knot: 0.22, turns: 0.70, hue: 0.14, seed: 0.37, power: 0.5 },
];

const smooth = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/**
 * The vertices of one ribbon at time `t` (seconds), as a triangle strip in clip space.
 * `aspect` is the card width over its height; `px` is the card height in device pixels.
 * @req FR:reactor/board-page/settings.about.ribbons.silk
 * @req FR:reactor/board-page/settings.about.ribbons.clear
 * @req FR:reactor/board-page/settings.about.ribbons.motion
 */
export function strip(r: Ribbon, t: number, aspect: number, px: number, out = new Float32Array((STEPS + 1) * 2 * STRIDE), spread = 0): Float32Array {
  const ax = r.from[0] * aspect, ay = r.from[1], dx = r.to[0] * aspect - ax, dy = r.to[1] - ay;
  const len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
  const at = (u: number): [number, number] => {
    const arc = Math.max(0, Math.sin(Math.PI * u));
    let off = r.bend * arc;
    // The waves stay small at the two ends, so the ends hold their place.
    for (const [amp, freq, phase, speed] of r.waves) off += amp * Math.sin(TAU * (freq * u + phase + speed * t)) * arc ** 0.5;
    return [ax + dx * u + nx * off, ay + dy * u + ny * off];
  };
  const minHalf = 0.7 / px;
  for (let i = 0; i <= STEPS; i++) {
    const u = i / STEPS;
    const [x, y] = at(u), [x0, y0] = at(u - 0.004), [x1, y1] = at(u + 0.004);
    const tl = Math.hypot(x1 - x0, y1 - y0) || 1, px_ = -(y1 - y0) / tl, py_ = (x1 - x0) / tl;
    const knot = r.knot + 0.045 * Math.sin(TAU * (0.011 * t + r.seed));
    const theta = Math.PI / 2 + Math.PI * r.turns * (u - knot) + 0.22 * Math.sin(TAU * (0.8 * u + 0.013 * t + r.seed * 3));
    const cos = Math.cos(theta), sin = Math.sin(theta);
    const w = r.width * Math.sin(Math.PI * u) ** 0.8 * (1 + 0.12 * Math.sin(TAU * (1.3 * u - 0.017 * t + r.seed * 5)));
    const flat = Math.abs(w * cos), thin = Math.max(flat, minHalf);
    // The strip never turns inside out: past the knot, the shader moves the lit edge to the other side.
    const facing = Math.max(-1, Math.min(1, (w * cos) / (minHalf * 4)));
    const near = Math.exp(-(((u - knot) / 0.13) ** 2));
    const gain = spread ? near : Math.min(MAX_GAIN, w / thin), half = thin + spread * Math.sin(Math.PI * u);
    // The ends fade out, and so does all that is left of the clear line.
    const alpha = r.power * smooth(0, 0.16, u) * smooth(1, 0.9, u);
    for (let e = 0; e < 2; e++) {
      const v = e ? 1 : -1, depth = 1 + v * w * sin * PERSPECTIVE;
      const ex = x + px_ * half * v * depth, ey = y + py_ * half * v * depth;
      const o = (i * 2 + e) * STRIDE, xf = ex / aspect;
      out[o] = xf * 2 - 1; out[o + 1] = 1 - ey * 2; out[o + 2] = u; out[o + 3] = v;
      out[o + 4] = gain; out[o + 5] = alpha * smooth(CLEAR_X, CLEAR_X + 0.09, Math.min(xf, x / aspect));
      out[o + 6] = r.hue; out[o + 7] = r.seed; out[o + 8] = half * px; out[o + 9] = facing;
    }
  }
  return out;
}

const VERT = `
attribute vec2 aPos; attribute vec4 aA; attribute vec4 aB;
varying vec4 vA; varying vec4 vB; varying float vX;
void main() { vA = aA; vB = aB; vX = aPos.x * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

/** The shade across a ribbon: `v` runs from the far edge (-1) to the lit edge (1). */
const FRAG = `
precision mediump float;
varying vec4 vA; varying vec4 vB; varying float vX;
uniform vec3 uC0, uC1, uC2; uniform float uLight, uGlow, uT;
void main() {
  float u = vA.x, v = vA.y, gain = vA.z, alpha = vA.w, hue = vB.x, seed = vB.y, wpx = vB.z;
  float d = (1.0 - v * vB.w) * 0.5;
  float rim = smoothstep(0.0, 1.5, (1.0 - abs(v)) * wpx);
  float line = exp(-pow(d * wpx * 2.0 / 1.3, 2.0));
  float far = exp(-pow((1.0 - d) * wpx * 2.0 / 1.1, 2.0)) * 0.3;
  float fill = exp(-d * 3.8) * 0.3 + 0.015;
  float strands = 0.5 + 0.5 * sin(d * (23.0 + 9.0 * seed) + u * 5.0 + seed * 40.0 + 0.6 * sin(u * 9.0 - uT * 0.25 + seed * 9.0));
  fill *= 0.72 + 0.28 * strands * strands;
  float i = uGlow > 0.5
    ? exp(-v * v * 3.2) * (0.008 + 0.23 * gain * gain)
    : ((line + far) * (0.9 + 0.2 * gain) + fill * gain * 1.6) * rim;
  i *= alpha;
  float h = clamp((vX - 0.52) * 1.5 + hue + 0.2 - 0.3 * clamp((gain - 1.0) / 3.0, 0.0, 1.0), 0.0, 1.0);
  vec3 c = mix(mix(uC0, uC1, smoothstep(0.0, 0.5, h)), uC2, smoothstep(0.5, 1.0, h));
  if (uLight > 0.5) {
    float a = 1.0 - exp(-i * 1.15);
    gl_FragColor = vec4(mix(vec3(1.0), c, a * 0.9), 1.0);
  } else {
    gl_FragColor = vec4(c * i + vec3(0.7, 0.92, 1.0) * i * i * 0.1, 1.0);
  }
}`;

type Rgb = [number, number, number];
const DARK: Rgb[] = [[0.13, 0.83, 0.93], [0.31, 0.55, 1], [0.66, 0.33, 0.97]];
const color = (s: string, or: Rgb): Rgb => { const m = /^#([0-9a-f]{6})$/i.exec(s.trim()); return m ? [0, 2, 4].map((k) => parseInt(m[1]!.slice(k, k + 2), 16) / 255) as Rgb : or; };

/**
 * Draws the ribbons on the canvas and keeps them moving. Returns the stop function.
 * The loop runs only while the canvas is on screen, the tab shows, and the owner permits motion.
 * @req FR:reactor/board-page/settings.about.ribbons.blend
 * @req FR:reactor/board-page/settings.about.ribbons.motion
 * @req FR:reactor/board-page/settings.about.ribbons.pause
 * @req FR:reactor/board-page/settings.about.ribbons.still
 * @req FR:reactor/board-page/settings.about.ribbons.none
 */
export function startRibbons(canvas: HTMLCanvasElement): () => void {
  let gl: WebGLRenderingContext | null = null;
  try { gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' }) as WebGLRenderingContext | null; } catch { gl = null; }
  if (!gl) { canvas.hidden = true; return () => undefined; }
  const g = gl;
  const data = new Float32Array((STEPS + 1) * 2 * STRIDE);
  let uni: Record<string, WebGLUniformLocation | null> = {};
  const setup = () => {
    const prog = g.createProgram()!;
    for (const [type, text] of [[g.VERTEX_SHADER, VERT], [g.FRAGMENT_SHADER, FRAG]] as const) { const s = g.createShader(type)!; g.shaderSource(s, text); g.compileShader(s); g.attachShader(prog, s); }
    g.linkProgram(prog);
    g.useProgram(prog);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    const bytes = STRIDE * 4;
    for (const [name, size, at] of [['aPos', 2, 0], ['aA', 4, 2], ['aB', 4, 6]] as const) { const loc = g.getAttribLocation(prog, name); g.enableVertexAttribArray(loc); g.vertexAttribPointer(loc, size, g.FLOAT, false, bytes, at * 4); }
    uni = Object.fromEntries(['uC0', 'uC1', 'uC2', 'uLight', 'uGlow', 'uT'].map((n) => [n, g.getUniformLocation(prog, n)]));
    g.enable(g.BLEND);
  };
  setup();

  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let seen = false, frame = 0, last = -Infinity, clock = STILL_T, prev = 0, dead = false;
  const moving = () => seen && !document.hidden && !reduce.matches && !dead;

  const draw = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const look = getComputedStyle(canvas), light = (look.getPropertyValue('--rx-rib-mode').trim() || 'add') === 'multiply';
    g.viewport(0, 0, w, h);
    g.clearColor(light ? 1 : 0, light ? 1 : 0, light ? 1 : 0, 1);
    g.clear(g.COLOR_BUFFER_BIT);
    if (light) g.blendFunc(g.DST_COLOR, g.ZERO); else g.blendFunc(g.ONE, g.ONE);
    ['a', 'b', 'c'].forEach((k, i) => g.uniform3fv(uni[`uC${i}`]!, color(look.getPropertyValue(`--rx-rib-${k}`), DARK[i]!)));
    g.uniform1f(uni.uLight!, light ? 1 : 0);
    g.uniform1f(uni.uT!, clock);
    for (const r of RIBBONS) {
      strip(r, clock, w / h, h, data);
      g.bufferData(g.ARRAY_BUFFER, data, g.DYNAMIC_DRAW);
      g.uniform1f(uni.uGlow!, 0);
      g.drawArrays(g.TRIANGLE_STRIP, 0, (STEPS + 1) * 2);
      // The glow: the same ribbon, wider and faint, strongest at the knot.
      strip(r, clock, w / h, h, data, GLOW);
      g.bufferData(g.ARRAY_BUFFER, data, g.DYNAMIC_DRAW);
      g.uniform1f(uni.uGlow!, 1);
      g.drawArrays(g.TRIANGLE_STRIP, 0, (STEPS + 1) * 2);
    }
  };

  const tick = (now: number) => {
    frame = 0;
    if (!moving()) return;
    frame = requestAnimationFrame(tick);
    if (now - last < FRAME_MS - 1) return;
    // A long gap, such as a pause, adds no time: the ribbons go on from where they were.
    clock += Math.min(now - (prev || now), 100) / 1000;
    prev = last = now;
    draw();
  };
  /** Starts the loop when it can run. Draws one frame when it can not, so the canvas is never empty or stale. */
  const sync = () => {
    if (moving()) { if (!frame) { prev = 0; frame = requestAnimationFrame(tick); } return; }
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (!dead && seen && !document.hidden) draw();
  };

  const io = new IntersectionObserver((e) => { seen = e[e.length - 1]!.isIntersecting; sync(); });
  io.observe(canvas);
  const ro = new ResizeObserver(() => { if (!frame && !dead) draw(); });
  ro.observe(canvas);
  const mo = new MutationObserver(() => { if (!frame && !dead) draw(); });
  mo.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ['data-gen-mode'] });
  const lost = (e: Event) => { e.preventDefault(); dead = true; sync(); };
  const back = () => { dead = false; setup(); sync(); };
  document.addEventListener('visibilitychange', sync);
  reduce.addEventListener('change', sync);
  canvas.addEventListener('webglcontextlost', lost);
  canvas.addEventListener('webglcontextrestored', back);
  draw();

  return () => {
    dead = true;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    io.disconnect(); ro.disconnect(); mo.disconnect();
    document.removeEventListener('visibilitychange', sync);
    reduce.removeEventListener('change', sync);
    canvas.removeEventListener('webglcontextlost', lost);
    canvas.removeEventListener('webglcontextrestored', back);
  };
}
