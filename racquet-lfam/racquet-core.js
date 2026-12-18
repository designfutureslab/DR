/* racquet-core.js
   Parametric large-format tennis racquet, symmetric segmentation, and
   curved-layer (along-the-centreline) slicing estimates for LFAM.
   Pure JS, no dependencies: runs in the browser (window.RacquetCore) and in Node.
   Units: mm. Racquet coordinates: x across, y along the racquet (butt at y=0, tip up),
   z = depth (perpendicular to the string bed). */
(function (root) {
'use strict';

const DEG = Math.PI / 180;

/* Reference planforms: centrelines of a real 27-inch (686 mm) modern racquet. Scaled to `length`.
   The head is a superellipse whose exponent can change around the hoop (nTop at 12 o'clock,
   nSide at 3 and 9, nLow where the throat arms leave). Beam = depth factors at tip / sides / throat. */
const STYLES = {
  square: {                    // squared tour head: flat top, straight sides, flat bridge, slim throat
    label: 'Squared tour head',
    headCy: 521, headA: 125, headB: 158, nTop: 3.2, nSide: 2.6, nLow: 2.3, headEgg: 0.08,
    tMerge: -30 * DEG, crotchY: 272, armHalf: 38 * DEG, lamM: 0.55, lamC: 0.28, gripLen: 190, taperLen: 26,
    yokeEndY: 380, yokeSag: 3, corner: 0.55, beam: [0.97, 1, 0.8]
  },
  oval: {                      // classic oval head, beam deepening towards the throat
    label: 'Classic oval head',
    headCy: 517, headA: 122, headB: 162, nTop: 2.3, nSide: 2.3, nLow: 2.3, headEgg: 0.05,
    tMerge: -42 * DEG, crotchY: 268, armHalf: 34 * DEG, gripLen: 190, taperLen: 26,
    yokeEndY: 372, yokeSag: 8, corner: 0.8, beam: null
  }
};
const REF = STYLES.oval;       // kept for older callers
const styleOf = P => STYLES[P.style] || STYLES.square;

const DEFAULTS = {
  style: 'square',  // head planform: 'square' (tour) or 'oval'
  length: 2000,     // overall length, butt to tip
  headWidth: null,  // outside width of the head (mm); null = in proportion to the length
  frameW: 50,       // frame width seen face-on
  frameD: 90,       // frame depth (perpendicular to the string bed)
  gripG: 105,       // handle octagon, across flats
  beamTaper: 0.08,  // oval style: depth -8% at the tip, +8% at the throat (squared style uses its beam profile)
  corner: null,     // section corner radius, fraction of half the smaller side; null = the style's
  handleCut: 100,   // handle piece runs this far up each throat arm from the crotch (along the centreline)
  nHead: 6,         // segments in the head arch (excluding handle and bridge)
  cuts: null,       // per side, fractions of the half-arch from the top (0) to the handle cut (1)
  layerH: 3,        // average layer height along the centreline
  layerT: 80,       // seconds per layer
  maxTilt: 45,      // flag pieces whose layers tilt more than this from the bed
  minLH: 2, maxLH: 4.5,   // bead-profile layer height limits
  maxHeight: 1500,  // C.2 usable build height (placeholder, set to the real cell)
  beadW: 12,        // bead width (bead height = layer height)
  walls: 1,         // beads side by side in the wall
  density: 0.92,    // g/cm3, mostly-LDPE blend (placeholder until confirmed)
  mbPct: 2,         // masterbatch, % of the total blend
  wastePct: 15,     // purge, start-up and offcut allowance, % on top of the printed parts
  flips: {},        // piece id -> true: stand it on its other end
  // display pose: the racquet stands edge-on (string bed vertical) on two printed stands
  lean: 16,         // long axis above horizontal, head up (deg)
  turn: -28,        // rotation about the vertical (deg)
  roll: 0,          // rotation about the long axis (deg): 0 = string bed vertical, 90 = lying face down
  lift: 220,        // clearance under the racquet's lowest point (mm)
  standA: 0.5,      // handle stand: position along the grip, fraction from the butt
  standB: null,     // head stand: position on the hoop (-1 left .. 0 top .. 1 right of the half-arch); null = lowest point
  trunkD: 44,       // stand trunk diameter (mm)
  tipD: 20,         // branch tip diameter (mm)
  footR: 210,       // reach of the stand's roots along the floor (mm)
  spread: 80,       // cradle contacts sit this far either side of the stand's centre, along the frame (mm)
  wrap: 50,         // cradle contacts sit this far either side of straight down, around the section (deg)
  gap: 1,           // clearance between cradle and frame (mm)
  standDensity: 1.27 // PETG g/cm3
};

/* ---------- small maths ---------- */
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const sgnpow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
function smin(a, b, k) { if (k <= 0) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }
function roundBox2(ax, ay, bx, by, r) {          // exact 2D rounded-rectangle SDF, ax/ay = |coords|
  r = Math.min(r, bx, by);
  const qx = ax - bx + r, qy = ay - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function octagon(px, py, apothem) {              // exact regular-octagon SDF (Inigo Quilez)
  const kx = -0.9238795325, ky = 0.3826834323, kz = 0.4142135623;
  px = Math.abs(px); py = Math.abs(py);
  let d = 2 * Math.min(kx * px + ky * py, 0); px -= d * kx; py -= d * ky;
  d = 2 * Math.min(-kx * px + ky * py, 0); px += d * kx; py -= d * ky;
  px -= clamp(px, -kz * apothem, kz * apothem); py -= apothem;
  return Math.hypot(px, py) * Math.sign(py);
}

/* ---------- planform: right half of the frame centreline, top centre -> crotch ---------- */
function headExp(R, s) {
  return s >= 0 ? lerp(R.nSide, R.nTop, smooth(0, 1, s)) : lerp(R.nSide, R.nLow, smooth(0, 0.8, -s));
}
function ovalRef(R, asp, t) {
  const c = Math.cos(t), s = Math.sin(t), e = 2 / headExp(R, s);
  return [R.headA * asp * sgnpow(c, e) * (1 + R.headEgg * s), R.headCy + R.headB * sgnpow(s, e)];
}
const scaleK = (P, R) => (P.length - P.frameW / 2) / (R.headCy + R.headB);
function headHalfRef(R) {      // widest half-width of the head centreline at aspect 1 (reference units)
  let m = 0;
  for (let i = 0; i <= 900; i++) m = Math.max(m, ovalRef(R, 1, lerp(R.tMerge, 90 * DEG, i / 900))[0]);
  return m;
}
function headAspect(P, R) {    // across-the-head stretch that gives the requested head width
  const natural = 2 * headHalfRef(R) * scaleK(P, R) + P.frameW;
  const want = +P.headWidth;
  const asp = want > 0 ? clamp((want - P.frameW) / (natural - P.frameW), 0.8, 1.25) : 1;
  return { asp, natural };
}

function buildCentreline(P, R, asp) {
  const pts = [];
  const nOval = 6000;
  for (let i = 0; i <= nOval; i++) pts.push(ovalRef(R, asp, lerp(90 * DEG, R.tMerge, i / nOval)));
  const M = ovalRef(R, asp, R.tMerge), e = 1e-5;
  const a = ovalRef(R, asp, R.tMerge - e), b = ovalRef(R, asp, R.tMerge + e);
  let tm = [a[0] - b[0], a[1] - b[1]]; const tl = Math.hypot(tm[0], tm[1]); tm = [tm[0] / tl, tm[1] / tl];
  const C = [0, R.crotchY], tc = [-Math.sin(R.armHalf), -Math.cos(R.armHalf)];
  const dMC = Math.hypot(M[0] - C[0], M[1] - C[1]), lamM = (R.lamM || 0.35) * dMC, lamC = (R.lamC || 0.35) * dMC;
  const P1 = [M[0] + tm[0] * lamM, M[1] + tm[1] * lamM], P2 = [C[0] - tc[0] * lamC, C[1] - tc[1] * lamC];
  const nArm = 1500;
  for (let i = 1; i <= nArm; i++) {
    const t = i / nArm, u = 1 - t;
    pts.push([u * u * u * M[0] + 3 * u * u * t * P1[0] + 3 * u * t * t * P2[0] + t * t * t * C[0],
              u * u * u * M[1] + 3 * u * u * t * P1[1] + 3 * u * t * t * P2[1] + t * t * t * C[1]]);
  }
  // scale so the tip of the frame (centreline top + half frame width) sits at `length`
  const k = scaleK(P, R);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) * k);
  const sMerge = cum[nOval];
  const total = cum[cum.length - 1];
  const ds = Math.max(0.5, P.length / 3000);
  const n = Math.ceil(total / ds) + 1, step = total / (n - 1);
  const X = new Float64Array(n), Y = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = i * step;
    while (j < cum.length - 2 && cum[j + 1] < s) j++;
    const f = (s - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-12);
    X[i] = lerp(pts[j][0], pts[j + 1][0], f) * k; Y[i] = lerp(pts[j][1], pts[j + 1][1], f) * k;
  }
  X[0] = 0;
  const TX = new Float64Array(n), TY = new Float64Array(n), TH = new Float64Array(n), K = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
    let tx = X[i1] - X[i0], ty = Y[i1] - Y[i0]; const l = Math.hypot(tx, ty);
    TX[i] = tx / l; TY[i] = ty / l;
  }
  TX[0] = 1; TY[0] = 0;
  TH[0] = 0;
  for (let i = 1; i < n; i++) {
    let d = Math.atan2(TY[i], TX[i]) - Math.atan2(TY[i - 1], TX[i - 1]);
    if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI;
    TH[i] = TH[i - 1] + d;
  }
  // curvature dθ/ds, smoothed over ~ 1% of the length
  const w = Math.max(2, Math.round(P.length * 0.006 / step));
  for (let i = 0; i < n; i++) {
    const i0 = Math.max(0, i - w), i1 = Math.min(n - 1, i + w);
    K[i] = (TH[i1] - TH[i0]) / ((i1 - i0) * step);
  }
  return { k, n, step, S: total, X, Y, TX, TY, TH, K, crotchY: R.crotchY * k, sMerge };
}

/* ---------- model: centreline + section laws ---------- */
function makeModel(P) {
  const R = styleOf(P), A = headAspect(P, R);
  const cl = buildCentreline(P, R, A.asp);
  const S = cl.S, uM = cl.sMerge / S;
  const corner = P.corner != null ? P.corner : R.corner;
  const Wa = 0.15;                 // throat arms 15% wider face-on
  const sec = s => {               // s along the right half from the top centre
    const u = clamp(s / S, 0, 1);
    const W = P.frameW * (1 + Wa * smooth(0.7, 1, u));
    const D = R.beam
      ? P.frameD * lerp(R.beam[0], R.beam[1], smooth(0, 0.3, u)) * lerp(1, R.beam[2] / R.beam[1], smooth(uM - 0.12, uM + 0.18, u))
      : P.frameD * (1 - P.beamTaper + 2 * P.beamTaper * smooth(0.05, 0.85, u));
    return { W, D, r: corner * Math.min(W, D) / 2 };
  };
  const idx = s => { const f = clamp(s, 0, S) / cl.step; const i = Math.min(Math.floor(f), cl.n - 2); return [i, f - i]; };
  const right = s => {
    const [i, f] = idx(s);
    let tx = lerp(cl.TX[i], cl.TX[i + 1], f), ty = lerp(cl.TY[i], cl.TY[i + 1], f); const l = Math.hypot(tx, ty);
    return { x: lerp(cl.X[i], cl.X[i + 1], f), y: lerp(cl.Y[i], cl.Y[i + 1], f), tx: tx / l, ty: ty / l,
             th: lerp(cl.TH[i], cl.TH[i + 1], f), k: lerp(cl.K[i], cl.K[i + 1], f) };
  };
  // Arch parameter sigma: -S (left crotch) .. 0 (top centre) .. +S (right crotch), increasing clockwise.
  const at = sig => {
    const s = Math.abs(sig), r = right(s), c = sec(s);
    if (sig >= 0) return { x: r.x, y: r.y, tx: r.tx, ty: r.ty, th: r.th, k: r.k, W: c.W, D: c.D, r: c.r };
    return { x: -r.x, y: r.y, tx: r.tx, ty: -r.ty, th: -r.th, k: r.k, W: c.W, D: c.D, r: c.r };
  };
  const sHead = S - P.handleCut;
  // cumulative turning on the right half (for equal-tilt cut placement)
  const turn = new Float64Array(cl.n);
  for (let i = 1; i < cl.n; i++) turn[i] = turn[i - 1] + Math.abs(cl.TH[i] - cl.TH[i - 1]);
  const turnAt = s => { const [i, f] = idx(s); return lerp(turn[i], turn[i + 1], f); };
  const sAtTurn = T => { let lo = 0, hi = sHead; for (let it = 0; it < 60; it++) { const m = (lo + hi) / 2; if (turnAt(m) < T) lo = m; else hi = m; } return (lo + hi) / 2; };
  // nearest point on the right-half centreline within an index window (2D)
  const nearestRight = (x, y, i0, i1, stride) => {
    let best = 1e18, bs = 0;
    for (let i = i0; i < i1; i += stride) {
      const j = Math.min(i + stride, i1);
      const ax = cl.X[i], ay = cl.Y[i], bx = cl.X[j], by = cl.Y[j];
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
      let t = L2 > 0 ? ((x - ax) * vx + (y - ay) * vy) / L2 : 0; t = clamp(t, 0, 1);
      const dx = x - ax - vx * t, dy = y - ay - vy * t, d2 = dx * dx + dy * dy;
      if (d2 < best) { best = d2; bs = (i + t * (j - i)) * cl.step; }
    }
    return { d: Math.sqrt(best), s: bs };
  };
  const yGrip = R.gripLen * cl.k, yTaper = (R.gripLen + R.taperLen) * cl.k;
  let xm = 0; for (let i = 0; i < cl.n; i++) xm = Math.max(xm, cl.X[i]);
  const headWidth = 2 * xm + P.frameW;
  return { P, R, corner, aspect: A.asp, headWidthNatural: A.natural, headWidth, cl, S, sHead, sec, right, at, turnAt, sAtTurn, nearestRight, yGrip, yTaper, crotchY: cl.crotchY };
}

/* ---------- cut layout ---------- */
function cutsPerSide(n) { return n % 2 === 0 ? n / 2 - 1 : (n - 1) / 2; }
function presetCuts(model, n, mode) {
  const m = cutsPerSide(n), out = [];
  const total = mode === 'length' ? model.sHead : model.turnAt(model.sHead);
  const toFrac = v => (mode === 'length' ? v : model.sAtTurn(v)) / model.sHead;
  for (let i = 1; i <= m; i++) {
    const v = n % 2 === 0 ? i * total / (n / 2) : total / n + (i - 1) * 2 * total / n;
    out.push(toFrac(v));
  }
  return out;
}
function sanitiseCuts(cuts, n) {
  const m = cutsPerSide(n);
  if (!Array.isArray(cuts) || cuts.length !== m) return null;
  const out = cuts.map(v => clamp(+v || 0, 0.01, 0.99)).sort((a, b) => a - b);
  for (let i = 1; i < m; i++) if (out[i] - out[i - 1] < 0.01) out[i] = Math.min(0.99, out[i - 1] + 0.01);
  return out;
}
const LETTERS = 'ABCDEFGHIJKLMNOP';
function headPieces(model, n, fr) {
  const S = model.sHead, b = fr.map(f => f * S), list = [];
  if (n % 2 === 0) {
    const bounds = [0, ...b, S];
    for (let i = 0; i < bounds.length - 1; i++) {
      const L = LETTERS[i];
      list.push({ id: L + 'R', label: L + ' right', pair: L, side: 1, s0: bounds[i], s1: bounds[i + 1] });
      list.push({ id: L + 'L', label: L + ' left', pair: L, side: -1, s0: -bounds[i + 1], s1: -bounds[i] });
    }
  } else {
    list.push({ id: 'A', label: 'A crown', pair: 'A', side: 0, s0: -b[0], s1: b[0] });
    const bounds = [...b, S];
    for (let i = 0; i < bounds.length - 1; i++) {
      const L = LETTERS[i + 1];
      list.push({ id: L + 'R', label: L + ' right', pair: L, side: 1, s0: bounds[i], s1: bounds[i + 1] });
      list.push({ id: L + 'L', label: L + ' left', pair: L, side: -1, s0: -bounds[i + 1], s1: -bounds[i] });
    }
  }
  return list;
}

/* ---------- rounded-rectangle section, consistent vertex order ---------- */
const ARC = 7; // points per corner arc
function sectionPts(W, D, r) {
  const out = [], cu = W / 2 - r, cz = D / 2 - r;
  const cs = [[cu, cz], [-cu, cz], [-cu, -cz], [cu, -cz]];
  for (let q = 0; q < 4; q++) for (let i = 0; i <= ARC; i++) {
    const a = (q + i / ARC) * Math.PI / 2;
    out.push([cs[q][0] + r * Math.cos(a), cs[q][1] + r * Math.sin(a)]);
  }
  return out; // CCW in (u = left normal, z)
}
const NSEC = 4 * (ARC + 1);

/* ---------- swept tube between two arch parameters (planar caps) ---------- */
function sweepArch(model, s0, s1) {
  const len = s1 - s0, P = model.P;
  const nr = Math.max(2, Math.ceil(len / Math.max(3, P.length / 330)) + 1);
  const pos = new Float32Array((nr * NSEC + 2) * 3), heat = new Float32Array(nr * NSEC + 2);
  const sig = new Float32Array(nr * NSEC + 2);
  let v = 0;
  for (let i = 0; i < nr; i++) {
    const s = s0 + len * i / (nr - 1), c = model.at(s), nx = -c.ty, ny = c.tx;
    const sp = sectionPts(c.W, c.D, c.r);
    for (const [u, z] of sp) {
      pos[v * 3] = c.x + nx * u; pos[v * 3 + 1] = c.y + ny * u; pos[v * 3 + 2] = z;
      heat[v] = 1 - c.k * u; sig[v] = s; v++;
    }
  }
  const c0 = model.at(s0), c1 = model.at(s1);
  const ia = v; pos.set([c0.x, c0.y, 0], v * 3); heat[v] = 1; sig[v] = s0; v++;
  const ib = v; pos.set([c1.x, c1.y, 0], v * 3); heat[v] = 1; sig[v] = s1; v++;
  const idx = [];
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < NSEC; j++) {
    const a = i * NSEC + j, b = i * NSEC + (j + 1) % NSEC, c = a + NSEC, d = b + NSEC;
    idx.push(a, b, d, a, d, c);
  }
  const last = (nr - 1) * NSEC, side = idx.length;
  for (let j = 0; j < NSEC; j++) {
    idx.push(ia, (j + 1) % NSEC, j);
    idx.push(ib, last + j, last + (j + 1) % NSEC);
  }
  return { positions: pos, indices: new Uint32Array(idx), heat, sigma: sig, side };
}

/* ---------- bridge (yoke): circular arc between the throat arms ---------- */
function yokeGeom(model) {
  const P = model.P, cl = model.cl, R0 = model.R, yE = R0.yokeEndY * cl.k;
  // find the right-arm centreline point at height yE (search the lower part of the half)
  let sE = model.S;
  for (let i = cl.n - 1; i > 0; i--) if (cl.Y[i] >= yE) { sE = i * cl.step; break; }
  const E = model.right(sE), sag = R0.yokeSag * cl.k;
  const half = E.x, cy = E.y + (half * half - sag * sag) / (2 * sag); // circle centre above the bridge
  const R = cy - (E.y - sag), a0 = Math.atan2(E.y - cy, -half), a1 = Math.atan2(E.y - cy, half);
  const sA = model.sec(sE);
  const W = 0.8 * P.frameW, D = 0.85 * sA.D, r = model.corner * Math.min(W, D) / 2;
  const pt = t => { const a = lerp(a0, a1, t); return { x: R * Math.cos(a), y: cy + R * Math.sin(a), tx: -Math.sin(a), ty: Math.cos(a) }; };
  // NB: angle increases from a0 (left, ~-150deg) to a1 (right, ~-30deg) -> travel left->right along the bottom
  const fix = t => { const p = pt(t); const d = (a1 - a0) > 0 ? 1 : -1; return { x: p.x, y: p.y, tx: p.tx * d, ty: p.ty * d }; };
  const length = R * Math.abs(a1 - a0);
  const turning = Math.abs(a1 - a0);
  // arm-tube SDF near each end, for trimming the bridge to a saddle fit
  const i0 = Math.max(0, Math.floor((sE - 3 * P.frameW) / cl.step)), i1 = Math.min(cl.n - 1, Math.ceil((sE + 3 * P.frameW) / cl.step));
  const armSDF = (x, y, z) => {
    const q = model.nearestRight(Math.abs(x), y, i0, i1, 1), c = model.sec(q.s);
    return roundBox2(q.d, Math.abs(z), c.W / 2, c.D / 2, c.r);
  };
  return { E, sE, W, D, r, R, cy, a0, a1, length, turning, pt: fix, armSDF, sag };
}

function sweepYoke(model, y, fit) {
  const nr = Math.max(8, Math.ceil(y.length / Math.max(3, model.P.length / 330)) + 1);
  const sp = sectionPts(y.W, y.D, y.r);
  const cols = [[0, 0], ...sp];
  const ends = cols.map(([u, z]) => {
    if (!fit) return [0, 1];
    const f = (t) => { const c = y.pt(t), nx = -c.ty, ny = c.tx; return y.armSDF(c.x + nx * u, c.y + ny * u, z); };
    const bis = (lo, hi) => { for (let it = 0; it < 40; it++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; } return (lo + hi) / 2; };
    return [bis(0.5, 0), bis(0.5, 1)];
  });
  const nv = nr * NSEC + 2, pos = new Float32Array(nv * 3), heat = new Float32Array(nv).fill(1), lay = new Float32Array(nv), seam = new Float32Array(nv);
  let v = 0;   // lay: arc length along the bridge; seam: distance to its fitted end
  const put = (t, u, z, sd) => { const c = y.pt(t), nx = -c.ty, ny = c.tx; pos[v * 3] = c.x + nx * u; pos[v * 3 + 1] = c.y + ny * u; pos[v * 3 + 2] = z; heat[v] = 1 - u / y.R; lay[v] = t * y.length; seam[v] = sd; v++; };
  for (let i = 0; i < nr; i++) for (let j = 0; j < NSEC; j++) {
    const [ta, tb] = ends[j + 1], t = lerp(ta, tb, i / (nr - 1)); put(t, sp[j][0], sp[j][1], Math.min(t - ta, tb - t) * y.length);
  }
  const ia = v; put(ends[0][0], 0, 0, 0);
  const ib = v; put(ends[0][1], 0, 0, 0);
  const idx = [];
  for (let i = 0; i < nr - 1; i++) for (let j = 0; j < NSEC; j++) {
    const a = i * NSEC + j, b = i * NSEC + (j + 1) % NSEC, c = a + NSEC, d = b + NSEC;
    idx.push(a, b, d, a, d, c);
  }
  const last = (nr - 1) * NSEC, side = idx.length;
  for (let j = 0; j < NSEC; j++) { idx.push(ia, (j + 1) % NSEC, j); idx.push(ib, last + j, last + (j + 1) % NSEC); }
  return { positions: pos, indices: new Uint32Array(idx), heat, side, lay, seam };
}

/* ---------- surface nets (Mikola Lysenko), negative = inside ---------- */
const cubeEdges = new Int32Array(24), edgeTable = new Int32Array(256);
(function () {
  let k = 0;
  for (let i = 0; i < 8; i++) for (let j = 1; j <= 4; j <<= 1) { const p = i ^ j; if (i <= p) { cubeEdges[k++] = i; cubeEdges[k++] = p; } }
  for (let i = 0; i < 256; i++) {
    let em = 0;
    for (let j = 0; j < 24; j += 2) { const a = !!(i & (1 << cubeEdges[j])), b = !!(i & (1 << cubeEdges[j + 1])); em |= a !== b ? (1 << (j >> 1)) : 0; }
    edgeTable[i] = em;
  }
})();
function surfaceNets(data, dims, origin, h) {
  const verts = [], tris = [], x = new Int32Array(3);
  const R = [1, dims[0] + 1, (dims[0] + 1) * (dims[1] + 1)];
  const buffer = new Int32Array(R[2] * 2), grid = new Float32Array(8);
  let n = 0, bufNo = 1;
  for (x[2] = 0; x[2] < dims[2] - 1; ++x[2], n += dims[0], bufNo ^= 1, R[2] = -R[2]) {
    let m = 1 + (dims[0] + 1) * (1 + bufNo * (dims[1] + 1));
    for (x[1] = 0; x[1] < dims[1] - 1; ++x[1], ++n, m += 2)
      for (x[0] = 0; x[0] < dims[0] - 1; ++x[0], ++n, ++m) {
        let mask = 0, g = 0, id = n;
        for (let k = 0; k < 2; ++k, id += dims[0] * (dims[1] - 2))
          for (let j = 0; j < 2; ++j, id += dims[0] - 2)
            for (let i = 0; i < 2; ++i, ++g, ++id) { const p = data[id]; grid[g] = p; mask |= p < 0 ? (1 << g) : 0; }
        if (mask === 0 || mask === 0xff) continue;
        const em = edgeTable[mask], v = [0, 0, 0]; let ec = 0;
        for (let i = 0; i < 12; ++i) {
          if (!(em & (1 << i))) continue;
          ++ec;
          const e0 = cubeEdges[i << 1], e1 = cubeEdges[(i << 1) + 1], g0 = grid[e0], g1 = grid[e1];
          let t = g0 - g1; if (Math.abs(t) > 1e-9) t = g0 / t; else continue;
          for (let j = 0, k = 1; j < 3; ++j, k <<= 1) { const a = e0 & k, b = e1 & k; if (a !== b) v[j] += a ? 1 - t : t; else v[j] += a ? 1 : 0; }
        }
        const s = 1 / ec;
        buffer[m] = verts.length / 3;
        verts.push(origin[0] + (x[0] + s * v[0]) * h, origin[1] + (x[1] + s * v[1]) * h, origin[2] + (x[2] + s * v[2]) * h);
        for (let i = 0; i < 3; ++i) {
          if (!(em & (1 << i))) continue;
          const iu = (i + 1) % 3, iv = (i + 2) % 3;
          if (x[iu] === 0 || x[iv] === 0) continue;
          const du = R[iu], dv = R[iv];
          const a = buffer[m], b = buffer[m - du], c = buffer[m - du - dv], d = buffer[m - dv];
          if (mask & 1) tris.push(a, b, c, a, c, d); else tris.push(a, d, c, a, c, b);
        }
      }
  }
  return { positions: new Float32Array(verts), indices: new Uint32Array(tris) };
}

/* ---------- handle piece: grip + shaft + crotch + arm stubs, as an SDF ---------- */
function gripAt(model, y) {         // grip octagon apothem (to the flats) and its corner rounding at height y
  const P = model.P, Ga = P.gripG / 2, flare = 0.07, flareLen = 0.018 * P.length;
  let gA = Ga * (1 + flare * (1 - smooth(0, flareLen, y)));
  gA = lerp(gA, 0.31 * P.gripG, smooth(model.yGrip, model.yTaper, y));
  return { gA, ro: 0.06 * P.gripG, flareLen };
}
function handleGeom(model) {
  const P = model.P, cl = model.cl;
  const h = Math.max(1.6, P.length / 750);
  const cut = model.right(model.sHead), cutSec = model.sec(model.sHead);
  const Ga = P.gripG / 2, flare = 0.07, flareLen = 0.018 * P.length;
  const throat = model.sec(model.S);
  const sh0 = { w: 0.62 * P.gripG, d: 0.86 * P.gripG }, sh1 = { w: 1.1 * throat.W, d: throat.D };
  const yG = model.yGrip, yT = model.yTaper, yC = model.crotchY;
  const yTop = cut.y + Math.max(cutSec.W, cutSec.D) * 0.75;
  const xMax = Math.max(Ga * (1 + flare), cut.x + cutSec.W) + 0.3 * P.gripG + 3 * h;
  const zMax = Math.max(Ga * (1 + flare), cutSec.D / 2, throat.D / 2) + 0.05 * P.gripG + 3 * h;
  const origin = [-xMax, -2 * h, -zMax];
  const dims = [Math.ceil(2 * xMax / h) + 1, Math.ceil((yTop + 4 * h) / h) + 1, Math.ceil(2 * zMax / h) + 1];
  const i0 = Math.max(0, Math.floor((model.sHead - 3 * cutSec.W) / cl.step)), i1 = cl.n - 1;
  const stride = Math.max(1, Math.round(h / cl.step / 2));
  const nx = dims[0], ny = dims[1], nz = dims[2];
  // per (x,y) column: distances to right and left arm centrelines
  const colR = new Float32Array(nx * ny), colL = new Float32Array(nx * ny), sR = new Float32Array(nx * ny), sL = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    const y = origin[1] + j * h;
    for (let i = 0; i < nx; i++) {
      const x = origin[0] + i * h, c = i + nx * j;
      if (y < yC - 3 * sh1.w) { colR[c] = colL[c] = 1e9; continue; }
      const a = model.nearestRight(x, y, i0, i1, stride), b = model.nearestRight(-x, y, i0, i1, stride);
      colR[c] = a.d; sR[c] = a.s; colL[c] = b.d; sL[c] = b.s;
    }
  }
  const tR = [cut.tx, cut.ty], tL = [-cut.tx, cut.ty];
  const kArm = 0.55 * throat.W, kNeck = 0.6 * throat.W, kGrip = 0.1 * P.gripG;
  // in-plane blending (fillets live in the planform), then the section rounding in depth:
  // no bulge on the faces where members merge
  const ext = (e2, az, dh, r) => { r = Math.min(r, dh); const qx = e2 + r, qy = az - dh + r; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r; };
  const field = new Float32Array(nx * ny * nz);
  for (let j = 0; j < ny; j++) {
    const y = origin[1] + j * h;
    const { gA, ro } = gripAt(model, y);
    const shT = smooth(yG, yC, y);
    const sw = lerp(sh0.w, sh1.w, shT) / 2, sd = lerp(sh0.d, sh1.d, shT) / 2;
    const shY = Math.max(yG - 0.5 * (yT - yG) - y, y - (yC + 0.25 * sh1.w));
    for (let i = 0; i < nx; i++) {
      const x = origin[0] + i * h, ax = Math.abs(x), c = i + nx * j;
      let e2 = Math.max(ax - sw, shY), dh = sd, rr = model.corner * Math.min(sw, sd);
      let pR = -1e9, pL = -1e9;
      if (colR[c] < 1e8) {
        const a = model.sec(sR[c]), b = model.sec(sL[c]);
        const eR = colR[c] - a.W / 2, eL = colL[c] - b.W / 2, eA = smin(eR, eL, kArm);
        const near = eR < eL ? a : b;
        if (eA < e2) { dh = near.D / 2; rr = near.r; }
        e2 = smin(e2, eA, kNeck);
        pR = -((x - cut.x) * tR[0] + (y - cut.y) * tR[1]);
        pL = -((x + cut.x) * tL[0] + (y - cut.y) * tL[1]);
      }
      for (let k = 0; k < nz; k++) {
        const az = Math.abs(origin[2] + k * h);
        let dG = Math.max(octagon(ax, az, gA - ro) - ro, y - yT);
        let d = smin(dG, ext(e2, az, dh, rr), kGrip);
        d = Math.max(d, pR, pL, -y);
        field[c + nx * ny * k] = d;
      }
    }
  }
  const mesh = surfaceNets(field, dims, origin, h);
  let ymax = 0; for (let i = 1; i < mesh.positions.length; i += 3) ymax = Math.max(ymax, mesh.positions[i]);
  return { mesh, height: ymax, cell: h, cut, cutSec };
}

/* ---------- mesh utilities ---------- */
function meshVolume(m) {
  const p = m.positions, I = m.indices; let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}
function edgeCheck(m) {            // counts edges not shared by exactly two triangles (0 = closed)
  const I = m.indices, map = new Map();
  for (let t = 0; t < I.length; t += 3) for (let e = 0; e < 3; e++) {
    const a = I[t + e], b = I[t + (e + 1) % 3], key = a < b ? a * 4294967296 + b : b * 4294967296 + a;
    map.set(key, (map.get(key) || 0) + 1);
  }
  let bad = 0; for (const v of map.values()) if (v !== 2) bad++;
  return bad;
}
// rigid placement: rotate about z by ang (radians) around (cx,cy), then translate by (ox,oy,oz)
function placeFn(cx, cy, ang, ox, oy, oz) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return (x, y, z) => [c * (x - cx) - s * (y - cy) + ox, s * (x - cx) + c * (y - cy) + oy, z + oz];
}
function transformMesh(m, f) {
  const p = m.positions, out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) { const q = f(p[i], p[i + 1], p[i + 2]); out[i] = q[0]; out[i + 1] = q[1]; out[i + 2] = q[2]; }
  return Object.assign({}, m, { positions: out });
}
function bounds(p) {
  const b = [1e18, 1e18, 1e18, -1e18, -1e18, -1e18];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], p[i + k]); b[k + 3] = Math.max(b[k + 3], p[i + k]); }
  return b;
}

/* ---------- material: shell of `walls` beads following the section ---------- */
const rrArea = (W, D, r) => W * D - (4 - Math.PI) * r * r;
function shellArea(W, D, r, t) {           // rounded-rectangle section minus its inset by t
  const A = rrArea(W, D, r);
  if (2 * t >= Math.min(W, D)) return A;   // walls meet: prints solid
  return A - rrArea(W - 2 * t, D - 2 * t, Math.max(r - t, 0));
}
function sweptShellVolume(model, s0, s1, t) {  // Pappus: the section is symmetric about the centreline
  const n = Math.max(8, Math.ceil((s1 - s0) / 5)); let v = 0;
  for (let i = 0; i < n; i++) { const c = model.at(lerp(s0, s1, (i + 0.5) / n)); v += shellArea(c.W, c.D, c.r, t); }
  return v * (s1 - s0) / n;
}
/* planar slices of a closed mesh at y = y0 + i*dy: per level, the loops' areas and perimeters */
function sliceLoops(mesh, y0, dy, nLev) {
  const p = mesh.positions, I = mesh.indices, nv = p.length / 3;
  const segs = Array.from({ length: nLev }, () => []);
  for (let t = 0; t < I.length; t += 3) {
    const ia = I[t], ib = I[t + 1], ic = I[t + 2];
    const ya = p[ia * 3 + 1], yb = p[ib * 3 + 1], yc = p[ic * 3 + 1];
    const lo = Math.max(0, Math.ceil((Math.min(ya, yb, yc) - y0) / dy)), hi = Math.min(nLev - 1, Math.floor((Math.max(ya, yb, yc) - y0) / dy));
    if (hi < lo) continue;
    const ax = p[ia * 3], az = p[ia * 3 + 2], bx = p[ib * 3], bz = p[ib * 3 + 2], cx = p[ic * 3], cz = p[ic * 3 + 2];
    // triangle normal (x and z parts) to orient the cut so the solid lies on one consistent side
    const ux = bx - ax, uy = yb - ya, uz = bz - az, wx = cx - ax, wy = yc - ya, wz = cz - az;
    const nx = uy * wz - uz * wy, nz = ux * wy - uy * wx;
    const V = [[ia, ax, ya, az], [ib, bx, yb, bz], [ic, cx, yc, cz]];
    for (let L = lo; L <= hi; L++) {
      const y = y0 + L * dy, cut = [];
      for (let e = 0; e < 3; e++) {
        const A = V[e], B = V[(e + 1) % 3], da = A[2] - y, db = B[2] - y;
        if ((da < 0) === (db < 0)) continue;
        const f = da / (da - db);
        cut.push([A[1] + (B[1] - A[1]) * f, A[3] + (B[3] - A[3]) * f, Math.min(A[0], B[0]) * nv + Math.max(A[0], B[0])]);
      }
      if (cut.length !== 2) continue;
      let [P1, P2] = cut;
      if ((P2[0] - P1[0]) * -nz + (P2[1] - P1[1]) * nx < 0) [P1, P2] = [P2, P1];
      segs[L].push(P1, P2);
    }
  }
  return segs.map(list => {             // join segments that share a mesh edge into loops
    const parent = new Map(), find = k => { let r = k; while (parent.get(r) !== r) r = parent.get(r); let q = k; while (parent.get(q) !== r) { const n = parent.get(q); parent.set(q, r); q = n; } return r; };
    for (let i = 0; i < list.length; i += 2) {
      for (const k of [list[i][2], list[i + 1][2]]) if (!parent.has(k)) parent.set(k, k);
      const a = find(list[i][2]), b = find(list[i + 1][2]); if (a !== b) parent.set(a, b);
    }
    const loops = new Map();
    for (let i = 0; i < list.length; i += 2) {
      const a = list[i], b = list[i + 1], r = find(a[2]);
      const l = loops.get(r) || { A: 0, P: 0 }; l.A += (a[0] * b[1] - b[0] * a[1]) / 2; l.P += Math.hypot(b[0] - a[0], b[1] - a[1]); loops.set(r, l);
    }
    return [...loops.values()].map(l => ({ A: Math.abs(l.A), P: l.P }));
  });
}
function planarShellVolume(mesh, layers, h, t) {
  let v = 0;
  for (const loops of sliceLoops(mesh, h / 2, h, layers))
    for (const { A, P } of loops) v += (P > 0 && t < 2 * A / P) ? Math.min(A, P * t - Math.PI * t * t) : A;   // Steiner inset; solid once the walls meet
  return v * h;
}

/* ---------- layer analysis for a piece sliced along a centreline ---------- */
function analyseCurved(len, frames, P) {
  // frames(f) -> {th, k, W} for f in [0,1] measured from the base end
  const layers = Math.max(1, Math.ceil(len / P.layerH - 1e-9));
  const hAvg = len / layers;
  const th0 = frames(0).th;
  let tilt = 0, lhMin = 1e9, lhMax = 0;
  const n = Math.max(40, Math.ceil(len / 4));
  for (let i = 0; i <= n; i++) {
    const f = frames(i / n);
    tilt = Math.max(tilt, Math.abs(f.th - th0));
    const a = hAvg * (1 - Math.abs(f.k) * f.W / 2), b = hAvg * (1 + Math.abs(f.k) * f.W / 2);
    lhMin = Math.min(lhMin, a); lhMax = Math.max(lhMax, b);
  }
  return { layers, hAvg, tilt: tilt / DEG, lhMin, lhMax, time: layers * P.layerT };
}

/* ---------- build everything ---------- */
const cache = { key: '', handle: null };
function build(input) {
  const P = Object.assign({}, DEFAULTS, input || {});
  P.flips = Object.assign({}, (input && input.flips) || {});
  P.nHead = clamp(Math.round(P.nHead), 2, 14);
  let model = makeModel(P);
  const Wt = model.sec(model.S).W;
  const hcMin = Wt / (2 * Math.sin(model.R.armHalf)) + 0.6 * Wt;
  const hc = clamp(P.handleCut, hcMin, model.S * 0.9);
  if (hc !== P.handleCut) { P.handleCut = hc; model = makeModel(P); }
  const cuts = sanitiseCuts(P.cuts, P.nHead) || presetCuts(model, P.nHead, 'tilt');
  P.cuts = cuts;
  const pieces = [];

  // handle (cached: depends only on model shape)
  const key = [P.style, P.headWidth, P.length, P.frameW, P.frameD, P.gripG, P.beamTaper, P.corner, P.handleCut].join('|');
  if (cache.key !== key) { cache.key = key; cache.handle = handleGeom(model); }
  const hg = cache.handle;
  P.beadW = clamp(+P.beadW || DEFAULTS.beadW, 0.5, 200); P.walls = clamp(Math.round(+P.walls || 1), 1, 20);
  const tWall = P.beadW * P.walls;
  {
    const layers = Math.max(1, Math.ceil(hg.height / P.layerH - 1e-9));
    const vkey = key + '|' + layers + '|' + tWall;
    if (cache.vkey !== vkey) { cache.vkey = vkey; cache.hvol = planarShellVolume(hg.mesh, layers, hg.height / layers, tWall); }
    const armTilt = Math.abs(Math.atan2(hg.cut.tx, -hg.cut.ty)) / DEG;
    pieces.push({ id: 'H', label: 'H handle', pair: 'H', kind: 'handle', side: 0, mesh: hg.mesh,
      len: hg.height, layers, hAvg: hg.height / layers, tilt: armTilt, lhMin: P.layerH, lhMax: P.layerH,
      time: layers * P.layerT, planar: true, vol: cache.hvol,
      place: (ox) => placeFn(0, 0, 0, ox, 0, 0) });
  }

  // head arch
  for (const hp of headPieces(model, P.nHead, cuts)) {
    const flip = !!P.flips[hp.id];
    // default base: the end farther from the top centre (crown: right end)
    let baseHi = hp.side >= 0; if (flip) baseHi = !baseHi;
    const sb = baseHi ? hp.s1 : hp.s0, sf = baseHi ? hp.s0 : hp.s1;
    const len = hp.s1 - hp.s0;
    const frames = f => { const c = model.at(lerp(sb, sf, f)); return { th: c.th, k: c.k, W: c.W }; };
    const A = analyseCurved(len, frames, P);
    const cb = model.at(sb), sgn = baseHi ? -1 : 1;
    const tin = [cb.tx * sgn, cb.ty * sgn];
    const ang = Math.PI / 2 - Math.atan2(tin[1], tin[0]);
    const mesh = sweepArch(model, hp.s0, hp.s1);
    pieces.push(Object.assign(hp, A, { kind: 'head', mesh, len, baseHi, flip, base: sb, far: sf, vol: sweptShellVolume(model, hp.s0, hp.s1, tWall),
      place: (ox) => placeFn(cb.x, cb.y, ang, ox, 0, 0) }));
  }

  // bridge (yoke): fitted piece for the assembly, straight-ended blank for printing
  const yg = yokeGeom(model);
  {
    const flip = !!P.flips.Y;
    const fit = sweepYoke(model, yg, true), blank = sweepYoke(model, yg, false);
    const tb = flip ? 0 : 1, c = yg.pt(tb), sgn = flip ? 1 : -1;
    const tin = [c.tx * sgn, c.ty * sgn], ang = Math.PI / 2 - Math.atan2(tin[1], tin[0]);
    const kY = 1 / yg.R;
    const frames = f => { const t = flip ? f : 1 - f, p = yg.pt(t); return { th: Math.atan2(p.ty, p.tx), k: kY, W: yg.W }; };
    const A = analyseCurved(yg.length, frames, P);
    pieces.push(Object.assign({ id: 'Y', label: 'Y bridge', pair: 'Y', kind: 'yoke', side: 0, mesh: fit, printMesh: blank,
      len: yg.length, flip, vol: shellArea(yg.W, yg.D, yg.r, tWall) * yg.length, place: (ox) => placeFn(c.x, c.y, ang, ox, 0, 0) }, A));
  }

  // print-pose layout: pieces standing on the bed in a row (x), bed plane y = 0
  let ox = 0; const gap = Math.max(150, P.length * 0.09);
  const order = ['H', ...pieces.filter(p => p.kind === 'head').map(p => p.id), 'Y'];
  for (const id of order) {
    const p = pieces.find(q => q.id === id);
    const src = p.printMesh || p.mesh;
    const tmp = transformMesh(src, p.place(0));
    const b = bounds(tmp.positions);
    const shift = ox - b[0];
    p.printPose = transformMesh(src, p.place(shift));
    const bb = bounds(p.printPose.positions);
    p.height = bb[4]; p.footX = bb[3] - bb[0]; p.footZ = bb[5] - bb[2];
    p.slotX = shift;
    ox = bb[3] + gap;
  }
  // flags
  for (const p of pieces) {
    p.flags = [];
    if (p.tilt > P.maxTilt + 1e-6) p.flags.push(p.planar ? 'overhang' : 'tilt');
    if (!p.planar && (p.lhMin < P.minLH - 1e-6 || p.lhMax > P.maxLH + 1e-6)) p.flags.push('layer height');
    if (p.height > P.maxHeight + 1e-6) p.flags.push('too tall');
  }
  for (const p of pieces) p.mass = p.vol * P.density / 1e6;              // mm3 x g/cm3 -> kg
  const totals = { pieces: pieces.length, layers: pieces.reduce((a, p) => a + p.layers, 0), time: pieces.reduce((a, p) => a + p.time, 0),
    mass: pieces.reduce((a, p) => a + p.mass, 0) };
  const toOrder = totals.mass * (1 + P.wastePct / 100), mb = toOrder * P.mbPct / 100;
  const material = { net: totals.mass, order: toOrder, masterbatch: mb, base: toOrder - mb, rate: totals.time > 0 ? totals.mass / (totals.time / 3600) : 0, wall: tWall };
  return { P, model, pieces, totals, material, yoke: yg, handle: hg, layoutWidth: ox - gap, handleCutMin: hcMin,
    headWidth: model.headWidth, headWidthNatural: model.headWidthNatural, aspect: model.aspect };
}

/* ---------- layer frames (for export and drawing): every layer plane along a piece ---------- */
function layerFrames(res, piece) {
  const out = [], P = res.P, m = res.model;
  if (piece.kind === 'handle') {
    for (let i = 0; i <= piece.layers; i++) out.push({ o: [0, i * piece.hAvg, 0], n: [0, 1, 0], s: i * piece.hAvg });
  } else if (piece.kind === 'head') {
    for (let i = 0; i <= piece.layers; i++) {
      const s = lerp(piece.base, piece.far, i / piece.layers), c = m.at(s), d = piece.baseHi ? -1 : 1;
      out.push({ o: [c.x, c.y, 0], n: [c.tx * d, c.ty * d, 0], s: i * piece.hAvg, W: c.W, D: c.D, r: c.r, t: [c.tx, c.ty] });
    }
  } else {
    const y = res.yoke;
    for (let i = 0; i <= piece.layers; i++) {
      const t = piece.flip ? i / piece.layers : 1 - i / piece.layers, c = y.pt(t), d = piece.flip ? 1 : -1;
      out.push({ o: [c.x, c.y, 0], n: [c.tx * d, c.ty * d, 0], s: i * piece.hAvg, W: y.W, D: y.D, r: y.r, t: [c.tx, c.ty] });
    }
  }
  return out;
}

/* ---------- display: the assembled racquet posed in a room, on two printed tree stands ---------- */
const v3add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const v3sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const v3mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const v3dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const v3len = a => Math.hypot(a[0], a[1], a[2]);
const v3nrm = a => { const l = v3len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const v3lerp = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
function m3mul(A, B) { const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) C[i][j] += A[i][k] * B[k][j]; return C; }

// world (y up, floor y = 0) = Ry(turn) Rz(lean) Rx(roll) B local + T.  B lays the racquet on its edge:
// local y (butt -> tip) -> +X, local x (across the head) -> -Y, local z (string-bed normal) -> +Z.
function displayPose(res) {
  const P = res.P, c = Math.cos, s = Math.sin, a = P.roll * DEG, b = P.lean * DEG, g = P.turn * DEG;
  const B = [[0, 1, 0], [-1, 0, 0], [0, 0, 1]];
  const Rx = [[1, 0, 0], [0, c(a), -s(a)], [0, s(a), c(a)]];
  const Rz = [[c(b), -s(b), 0], [s(b), c(b), 0], [0, 0, 1]];
  const Ry = [[c(g), 0, s(g)], [0, 1, 0], [-s(g), 0, c(g)]];
  const M = m3mul(Ry, m3mul(Rz, m3mul(Rx, B)));
  const rot = (x, y, z) => [M[0][0] * x + M[0][1] * y + M[0][2] * z, M[1][0] * x + M[1][1] * y + M[1][2] * z, M[2][0] * x + M[2][1] * y + M[2][2] * z];
  const unrot = (x, y, z) => [M[0][0] * x + M[1][0] * y + M[2][0] * z, M[0][1] * x + M[1][1] * y + M[2][1] * z, M[0][2] * x + M[1][2] * y + M[2][2] * z];
  const bb = [1e18, 1e18, 1e18, -1e18, -1e18, -1e18];
  for (const p of res.pieces) {
    const q = p.mesh.positions;
    for (let i = 0; i < q.length; i += 3) { const w = rot(q[i], q[i + 1], q[i + 2]); for (let k = 0; k < 3; k++) { if (w[k] < bb[k]) bb[k] = w[k]; if (w[k] > bb[k + 3]) bb[k + 3] = w[k]; } }
  }
  const T = [-(bb[0] + bb[3]) / 2, P.lift - bb[1], -(bb[2] + bb[5]) / 2];
  const apply = (x, y, z) => { const w = rot(x, y, z); return [w[0] + T[0], w[1] + T[1], w[2] + T[2]]; };
  const inv = (X, Y, Z) => unrot(X - T[0], Y - T[1], Z - T[2]);
  return { M, T, rot, unrot, apply, inv, box: [bb[0] + T[0], bb[1] + T[1], bb[2] + T[2], bb[3] + T[0], bb[4] + T[1], bb[5] + T[2]] };
}

// stand stations: where each stand holds the racquet, with the local section there
function standStations(res, pose) {
  const P = res.P, m = res.model, cl = m.cl, out = [];
  // A: on the grip, cradling the octagon
  const gl = m.yGrip, g0 = gripAt(m, 0), spA = Math.min(P.spread, 0.28 * gl);
  const lo = g0.flareLen + spA + 0.03 * gl, hi = gl - spA - 0.03 * gl;
  const yA = clamp(P.standA * gl, Math.min(lo, hi), Math.max(lo, hi));
  const gripSec = y => { const g = gripAt(m, y); return { c: [0, y, 0], t: [0, 1, 0], u: [1, 0, 0], v: [0, 0, 1], ext: g.gA * 1.3,
    sdf2: (a, b) => octagon(Math.abs(a), Math.abs(b), g.gA - g.ro) - g.ro }; };
  out.push({ id: 'A', name: 'Handle stand', at: yA, along: [gripSec(yA - spA), gripSec(yA + spA)],
    sdf: (x, y, z) => { const g = gripAt(m, y); return Math.max(octagon(Math.abs(x), Math.abs(z), g.gA - g.ro) - g.ro, -y, y - m.yTaper); } });
  // B: on the hoop. Default: under its lowest point as posed.
  const sMax = m.sHead - P.spread - 0.5 * P.frameW;
  let sig;
  if (P.standB == null || !isFinite(P.standB)) {
    let best = 1e18; sig = 0;
    for (let i = 0; i <= 600; i++) {
      const s = -sMax + 2 * sMax * i / 600, c = m.at(s), y = pose.apply(c.x, c.y, 0)[1];
      if (y < best) { best = y; sig = s; }
    }
  } else sig = clamp(P.standB, -1, 1) * sMax;
  const hoopSec = s => { const c = m.at(s); return { c: [c.x, c.y, 0], t: [c.tx, c.ty, 0], u: [-c.ty, c.tx, 0], v: [0, 0, 1], ext: Math.max(c.W, c.D),
    sdf2: (a, b) => roundBox2(Math.abs(a), Math.abs(b), c.W / 2, c.D / 2, c.r) }; };
  const sa = Math.abs(sig), win = P.spread + 4 * Math.max(P.frameW, P.frameD);
  const i0 = Math.max(0, Math.floor((sa - win) / cl.step)), i1 = Math.min(cl.n - 1, Math.ceil((sa + win) / cl.step));
  out.push({ id: 'B', name: 'Head stand', at: sig, frac: sig / sMax, along: [hoopSec(sig - P.spread), hoopSec(sig + P.spread)],
    sdf: (x, y, z) => { const q = m.nearestRight(Math.abs(x), y, i0, i1, 1), c = m.sec(q.s); return roundBox2(q.d, Math.abs(z), c.W / 2, c.D / 2, c.r); } });
  // contacts: two along the frame, each a pair either side of straight down, around the section
  const down = pose.unrot(0, -1, 0);
  for (const st of out) {
    st.contacts = []; st.flat = 1;
    for (const a of st.along) {
      const du = v3dot(down, a.u), dv = v3dot(down, a.v), l = Math.hypot(du, dv);
      st.flat = Math.min(st.flat, l);                      // 1: section plane holds the vertical, 0: the frame runs vertically here
      const e0 = l > 1e-6 ? [du / l, dv / l] : [1, 0];
      for (const sg of [-1, 1]) {
        const w = sg * clamp(P.wrap, 5, 85) * DEG, eu = e0[0] * Math.cos(w) - e0[1] * Math.sin(w), ev = e0[0] * Math.sin(w) + e0[1] * Math.cos(w);
        let lo2 = 0, hi2 = 3 * a.ext;
        for (let it = 0; it < 48; it++) { const mid = (lo2 + hi2) / 2; if (a.sdf2(mid * eu, mid * ev) < 0) lo2 = mid; else hi2 = mid; }
        const t = (lo2 + hi2) / 2, pu = t * eu, pv = t * ev, h = 0.05;
        let gu = a.sdf2(pu + h, pv) - a.sdf2(pu - h, pv), gv = a.sdf2(pu, pv + h) - a.sdf2(pu, pv - h); const gl2 = Math.hypot(gu, gv) || 1; gu /= gl2; gv /= gl2;
        const Cl = v3add(a.c, v3add(v3mul(a.u, pu), v3mul(a.v, pv))), Nl = v3add(v3mul(a.u, gu), v3mul(a.v, gv));
        st.contacts.push({ C: pose.apply(...Cl), N: pose.rot(...Nl) });
      }
    }
  }
  return out;
}

// exact round cone (Inigo Quilez), precomputed per segment
function roundCone(a, b, r1, r2) {
  const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2], l2 = Math.max(1e-6, bx * bx + by * by + bz * bz), l = Math.sqrt(l2);
  let rr = r1 - r2; if (Math.abs(rr) > 0.98 * l) { rr = Math.sign(rr) * 0.98 * l; r2 = r1 - rr; }
  const R = Math.max(r1, r2);
  return { ax: a[0], ay: a[1], az: a[2], bx, by, bz, l2, rr, a2: l2 - rr * rr, il2: 1 / l2, r1, r2,
    lo: [Math.min(a[0], b[0]) - R, Math.min(a[1], b[1]) - R, Math.min(a[2], b[2]) - R], hi: [Math.max(a[0], b[0]) + R, Math.max(a[1], b[1]) + R, Math.max(a[2], b[2]) + R] };
}
function sdRoundCone(s, px, py, pz) {
  const pax = px - s.ax, pay = py - s.ay, paz = pz - s.az;
  const y = pax * s.bx + pay * s.by + paz * s.bz, z = y - s.l2;
  const qx = pax * s.l2 - s.bx * y, qy = pay * s.l2 - s.by * y, qz = paz * s.l2 - s.bz * y;
  const x2 = qx * qx + qy * qy + qz * qz, y2 = y * y * s.l2, z2 = z * z * s.l2;
  const k = Math.sign(s.rr) * s.rr * s.rr * x2;
  if (Math.sign(z) * s.a2 * z2 > k) return Math.sqrt(x2 + z2) * s.il2 - s.r2;
  if (Math.sign(y) * s.a2 * y2 < k) return Math.sqrt(x2 + y2) * s.il2 - s.r1;
  return (Math.sqrt(x2 * s.a2 * s.il2) + y * s.rr) * s.il2 - s.r1;
}
const bez3 = (a, b, c, d, t) => { const u = 1 - t; return [0, 1, 2].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]); };

// one tree stand under a station's four contacts
function standTree(P, st, side, h) {
  const rT = P.trunkD / 2, rTip = P.tipD / 2, rPad = 1.7 * rTip, up = [0, 1, 0], warn = [];
  const pads = st.contacts.map(c => ({ E: v3add(c.C, v3mul(c.N, 0.25 * rPad)), N: c.N, C: c.C }));
  const F = [pads.reduce((a, p) => a + p.E[0], 0) / pads.length, 0, pads.reduce((a, p) => a + p.E[2], 0) / pads.length];
  const hc = Math.min(...pads.map(p => p.E[1]));
  const dmax = Math.max(...pads.map(p => Math.hypot(p.E[0] - F[0], p.E[2] - F[2])));
  const tanT = Math.tan(clamp(P.maxTilt, 15, 75) * DEG);
  // each limb carries its pair along the frame, each twig carries one pad around the section:
  // give both enough rise to stay inside the printable lean (with a margin for their curve)
  const hMin = 1.6 * rT, groups = [];
  let hJ1 = 1e9;
  for (let i = 0; i < 2; i++) {
    const pa = pads[2 * i], pb = pads[2 * i + 1], mid = v3mul(v3add(pa.E, pb.E), 0.5);
    const J2xz = [lerp(F[0], mid[0], 0.92), lerp(F[2], mid[2], 0.92)];
    const dTw = Math.max(Math.hypot(pa.E[0] - J2xz[0], pa.E[2] - J2xz[1]), Math.hypot(pb.E[0] - J2xz[0], pb.E[2] - J2xz[1]));
    const dLi = Math.hypot(J2xz[0] - F[0], J2xz[1] - F[2]);
    const top = Math.min(pa.E[1], pb.E[1]) - 0.6 * rPad;
    const y2 = top - Math.max(1.3 * dTw / tanT, 1.2 * rPad);
    groups.push({ pa, pb, J2xz, y2, dLi });
    hJ1 = Math.min(hJ1, y2 - Math.max(1.3 * dLi / tanT, 0.8 * rT));
  }
  if (hJ1 < hMin) {
    warn.push('the racquet sits too low for printable branches: raise it, or bring the cradles closer');
    hJ1 = Math.min(hMin, Math.min(...groups.map(g => g.y2)) - rT);
  }
  const J1 = [F[0], hJ1, F[2]];
  const rTw = Math.max(1.3 * rTip, 0.45 * rT);
  const branches = [];          // { pts, r, k, kind }
  const curve = (a, b, c, d, r0, r1, kind, k) => {
    const L = v3len(v3sub(d, a)) + 1e-6, n = clamp(Math.ceil(L / (2.5 * (r0 + r1) / 2)), 3, 16), pts = [], r = [];
    for (let i = 0; i <= n; i++) { const t = i / n; pts.push(bez3(a, b, c, d, t)); r.push(lerp(r0, r1, Math.pow(t, 0.85))); }
    branches.push({ pts, r, k, kind });
  };
  curve(F, v3lerp(F, J1, 1 / 3), v3lerp(F, J1, 2 / 3), J1, rT, 0.82 * rT, 'trunk', 0);
  // roots: an X across the frame plane, flat on the floor
  const R = Math.max(P.footR, 1.5 * rT), rRoot = Math.max(6, 0.4 * rT);
  for (const sg of [-1, 1]) for (const tw of [-1, 1]) {
    const a = tw * 35 * DEG, d = [sg * (side[0] * Math.cos(a) - side[2] * Math.sin(a)), 0, sg * (side[0] * Math.sin(a) + side[2] * Math.cos(a))];
    const pts = [], r = [], n = clamp(Math.ceil(R / (1.2 * rT)), 4, 14);
    for (let i = 0; i <= n; i++) {        // buttress roots: thick where they leave the trunk, flat on the floor
      const t = i / n, rr = lerp(0.8 * rT, rRoot, Math.pow(t, 0.7));
      pts.push([F[0] + d[0] * R * t, 0.5 * rr + Math.pow(1 - t, 2.2) * 1.4 * rT, F[2] + d[2] * R * t]); r.push(rr);
    }
    branches.push({ pts, r, k: 0.8 * rT, kind: 'root' });
  }
  // limbs to a junction under each pair, then twigs that arrive square to the frame
  // smooth curves that leave and arrive a little more upright than their chord
  const lean = (a, b, f) => { const ch = v3nrm(v3sub(b, a)); return v3nrm(v3lerp(ch, up, f)); };
  for (const g of groups) {
    const J2 = [g.J2xz[0], Math.max(g.y2, hJ1 + 0.8 * rT), g.J2xz[1]];
    const Lj = v3len(v3sub(J2, J1));
    curve(J1, v3add(J1, v3mul(lean(J1, J2, 0.45), 0.34 * Lj)), v3sub(J2, v3mul(lean(J1, J2, 0.3), 0.34 * Lj)), J2, 0.66 * rT, 1.05 * rTw, 'limb', 0.45 * rT);
    for (const p of [g.pa, g.pb]) {
      const L = v3len(v3sub(p.E, J2));
      curve(J2, v3add(J2, v3mul(lean(J2, p.E, 0.4), 0.34 * L)), v3sub(p.E, v3mul(lean(J2, p.E, 0.25), 0.3 * L)), p.E, rTw, rTip, 'twig', 0.6 * rTw);
      branches.push({ pts: [p.E, p.E], n: p.N, r: [rPad, rPad], k: 0.7 * rTip, kind: 'pad' });
    }
  }
  // steepest printed overhang along the limbs and twigs (printed upright, foot on the bed)
  let steep = 0;
  for (const b of branches) if (b.kind === 'limb' || b.kind === 'twig')
    for (let i = 1; i < b.pts.length; i++) { const d = v3sub(b.pts[i], b.pts[i - 1]), l = v3len(d); if (l > 1e-6) steep = Math.max(steep, Math.acos(clamp(d[1] / l, -1, 1)) / DEG); }
  // signed distance field, meshed with surface nets
  const segs = branches.map(b => {
    const ss = [];
    for (let i = 1; i < b.pts.length; i++) ss.push(roundCone(b.pts[i - 1], b.pts[i], b.r[i - 1], b.r[i]));
    if (b.kind === 'pad') ss[0] = roundCone(v3sub(b.pts[0], v3mul(b.n, 0.2 * b.r[0])), v3add(b.pts[0], v3mul(b.n, 0.2 * b.r[0])), b.r[0], b.r[0]);
    const m = b.k + 2 * h, lo = [1e18, 1e18, 1e18], hi = [-1e18, -1e18, -1e18];
    for (const s of ss) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], s.lo[k] - m); hi[k] = Math.max(hi[k], s.hi[k] + m); }
    return { ss, k: b.k, lo, hi };
  });
  const lo = [1e18, 1e18, 1e18], hi = [-1e18, -1e18, -1e18];
  for (const g of segs) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], g.lo[k]); hi[k] = Math.max(hi[k], g.hi[k]); }
  lo[1] = -2 * h;
  const origin = [lo[0] - h, lo[1], lo[2] - h];
  const dims = [Math.ceil((hi[0] - origin[0]) / h) + 2, Math.ceil((hi[1] - origin[1]) / h) + 2, Math.ceil((hi[2] - origin[2]) / h) + 2];
  const nx = dims[0], ny = dims[1], nz = dims[2], field = new Float32Array(nx * ny * nz).fill(3 * h);
  for (const g of segs) {                         // per branch: min over its segments, then a smooth union
    const mg = g.k + 2 * h;
    const i0 = Math.max(0, Math.floor((g.lo[0] - origin[0]) / h)), i1 = Math.min(nx - 1, Math.ceil((g.hi[0] - origin[0]) / h));
    const j0 = Math.max(0, Math.floor((g.lo[1] - origin[1]) / h)), j1 = Math.min(ny - 1, Math.ceil((g.hi[1] - origin[1]) / h));
    const k0 = Math.max(0, Math.floor((g.lo[2] - origin[2]) / h)), k1 = Math.min(nz - 1, Math.ceil((g.hi[2] - origin[2]) / h));
    for (let k = k0; k <= k1; k++) { const z = origin[2] + k * h;
      for (let j = j0; j <= j1; j++) { const y = origin[1] + j * h;
        for (let i = i0; i <= i1; i++) { const x = origin[0] + i * h;
          let d = 1e9;
          for (const s of g.ss) if (x > s.lo[0] - mg && x < s.hi[0] + mg && y > s.lo[1] - mg && y < s.hi[1] + mg && z > s.lo[2] - mg && z < s.hi[2] + mg) { const e = sdRoundCone(s, x, y, z); if (e < d) d = e; }
          if (d > 1e8) continue;
          const c = i + nx * (j + ny * k), f = field[c];
          field[c] = f >= 3 * h ? Math.min(f, d) : smin(f, d, g.k);
        } } }
  }
  // cradles: carve the racquet (plus the gap) out of the pads
  for (const p of pads) {
    const ext = rPad * 1.6 + 2 * h;
    const i0 = Math.max(0, Math.floor((p.E[0] - ext - origin[0]) / h)), i1 = Math.min(nx - 1, Math.ceil((p.E[0] + ext - origin[0]) / h));
    const j0 = Math.max(0, Math.floor((p.E[1] - ext - origin[1]) / h)), j1 = Math.min(ny - 1, Math.ceil((p.E[1] + ext - origin[1]) / h));
    const k0 = Math.max(0, Math.floor((p.E[2] - ext - origin[2]) / h)), k1 = Math.min(nz - 1, Math.ceil((p.E[2] + ext - origin[2]) / h));
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const c = i + nx * (j + ny * k); if (field[c] >= 3 * h) continue;
      const x = origin[0] + i * h, y = origin[1] + j * h, z = origin[2] + k * h, q = st.pose.inv(x, y, z);
      // carve the frame out, and stop the cup at a little past the contact's tangent plane so no knife-thin lip
      // wraps round a corner of the section
      const above = (x - p.C[0]) * p.N[0] + (y - p.C[1]) * p.N[1] + (z - p.C[2]) * p.N[2];
      field[c] = -smin(-field[c], -Math.max(P.gap - st.sdf(q[0], q[1], q[2]), -above - 0.3 * rPad), 1.5 * h);   // rounded rim
    }
  }
  for (let j = 0; j < ny; j++) { const y = origin[1] + j * h; if (y >= 0) break;
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const c = i + nx * (j + ny * k); field[c] = Math.max(field[c], -y); } }
  blur3(field, dims);            // one light pass: rounds crotches and cup rims
  unpinch(field, dims);          // and no saddle faces, so every edge of the mesh is shared by exactly two triangles
  const mesh = surfaceNets(field, dims, origin, h);
  return { mesh, pads, F, J1, steep, warn, rPad, hJ1 };
}

function blur3(f, dims) {         // separable [1 2 1]/4 along each axis, in place
  const [nx, ny, nz] = dims, st = [1, nx, nx * ny], n = [nx, ny, nz], tmp = new Float32Array(Math.max(nx, ny, nz));
  for (let ax = 0; ax < 3; ax++) {
    const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3;
    for (let q = 0; q < n[a2]; q++) for (let p = 0; p < n[a1]; p++) {
      const base = p * st[a1] + q * st[a2], s = st[ax], L = n[ax];
      for (let i = 0; i < L; i++) tmp[i] = f[base + i * s];
      for (let i = 1; i < L - 1; i++) f[base + i * s] = 0.25 * tmp[i - 1] + 0.5 * tmp[i] + 0.25 * tmp[i + 1];
    }
  }
}
// surface nets puts one vertex per cell, so a face whose corners alternate in sign (a saddle) makes an edge
// shared by four triangles. Join the pair the face centre agrees with by flipping the weaker of the other pair.
function unpinch(f, dims) {
  const [nx, ny, nz] = dims, st = [1, nx, nx * ny], n = [nx, ny, nz];
  for (let pass = 0; pass < 12; pass++) {
    let fixed = 0;
    for (let ax = 0; ax < 3; ax++) {          // faces normal to axis ax, spanned by a1 and a2
      const a1 = (ax + 1) % 3, a2 = (ax + 2) % 3, s1 = st[a1], s2 = st[a2];
      for (let k = 0; k < n[ax]; k++) for (let j = 0; j < n[a2] - 1; j++) for (let i = 0; i < n[a1] - 1; i++) {
        const c = k * st[ax] + i * s1 + j * s2, v0 = f[c], v1 = f[c + s1], v2 = f[c + s2], v3 = f[c + s1 + s2];
        const n0 = v0 < 0, n1 = v1 < 0, n2 = v2 < 0, n3 = v3 < 0;
        if (n0 !== n3 || n1 !== n2 || n0 === n1) continue;
        const inside = v0 + v1 + v2 + v3 < 0;       // centre inside: join the inside pair
        let a, b, va, vb;
        if (n0 === inside) { a = c + s1; b = c + s2; va = v1; vb = v2; } else { a = c; b = c + s1 + s2; va = v0; vb = v3; }
        const t = Math.abs(va) < Math.abs(vb) ? a : b;
        f[t] = inside ? -1e-4 : 1e-4; fixed++;
      }
    }
    if (!fixed) break;
  }
}
function meshCentroid(m) {
  const p = m.positions, I = m.indices; let V = 0, cx = 0, cy = 0, cz = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    const v = (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
    V += v; cx += v * (p[a] + p[b] + p[c]) / 4; cy += v * (p[a + 1] + p[b + 1] + p[c + 1]) / 4; cz += v * (p[a + 2] + p[b + 2] + p[c + 2]) / 4;
  }
  return { V: Math.abs(V), c: V ? [cx / V, cy / V, cz / V] : [0, 0, 0] };
}
function hull2(pts) {                       // monotone chain, [x, z] points, counter-clockwise
  const a = pts.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  if (a.length < 3) return a;
  const cr = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const lo = [], hi = [];
  for (const p of a) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = a.length - 1; i >= 0; i--) { const p = a[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
function hullMargin(H, p) {                 // distance from p to the hull's edge, negative outside
  if (H.length < 3) return -1e9;
  let m = 1e18;
  for (let i = 0; i < H.length; i++) {
    const a = H[i], b = H[(i + 1) % H.length], ex = b[0] - a[0], ez = b[1] - a[1], l = Math.hypot(ex, ez) || 1;
    m = Math.min(m, (ex * (p[1] - a[1]) - ez * (p[0] - a[0])) / l);
  }
  return m;
}

const dcache = { key: '', val: null };
function display(res) {
  const P = res.P;
  const key = [cache.key, P.lean, P.turn, P.roll, P.lift, P.standA, P.standB, P.trunkD, P.tipD, P.footR, P.spread, P.wrap, P.gap, P.maxTilt].join('|');
  if (dcache.key !== key) {
    const pose = displayPose(res), stations = standStations(res, pose);
    const h = clamp(P.length / 560, 2.5, 6);
    let side = pose.rot(0, 0, 1); side = [side[0], 0, side[2]];
    if (Math.hypot(side[0], side[2]) < 0.3) { const ax = pose.rot(0, 1, 0); side = [-ax[2], 0, ax[0]]; }
    const sl = Math.hypot(side[0], side[2]) || 1; side = [side[0] / sl, 0, side[2] / sl];
    const stands = stations.map(st => { st.pose = pose; const t = standTree(P, st, side, h); return Object.assign({ id: st.id, name: st.name, at: st.at, frac: st.frac, flat: st.flat, contacts: st.contacts }, t); });
    dcache.key = key; dcache.val = { pose, stands, h, side };
  }
  const { pose, stands } = dcache.val, warn = [];
  // masses and balance (cheap: recomputed for density and wall changes)
  let mR = 0, gR = [0, 0, 0];
  for (const p of res.pieces) {
    if (!p._cen) p._cen = meshCentroid(p.mesh).c;
    const w = pose.apply(...p._cen); mR += p.mass; gR = v3add(gR, v3mul(w, p.mass));
  }
  gR = v3mul(gR, 1 / (mR || 1));
  let mT = mR, gT = v3mul(gR, mR);
  const foot = [];
  for (const s of stands) {
    if (!s._cen) { const c = meshCentroid(s.mesh); s._cen = c.c; s.vol = c.V; const b = bounds(s.mesh.positions); s.height = b[4]; }
    s.mass = s.vol * P.standDensity / 1e6;
    mT += s.mass; gT = v3add(gT, v3mul(s._cen, s.mass));
    const q = s.mesh.positions; for (let i = 0; i < q.length; i += 3) if (q[i + 1] < 0.6 * dcache.val.h) foot.push([q[i], q[i + 2]]);
  }
  gT = v3mul(gT, 1 / mT);
  // load share by the lever rule, along the line between the two cradles
  const cA = stands[0].pads.reduce((a, p) => v3add(a, v3mul(p.C, 0.25)), [0, 0, 0]), cB = stands[1].pads.reduce((a, p) => v3add(a, v3mul(p.C, 0.25)), [0, 0, 0]);
  const ab = [cB[0] - cA[0], cB[2] - cA[2]], L2 = ab[0] * ab[0] + ab[1] * ab[1] || 1;
  const fB = ((gR[0] - cA[0]) * ab[0] + (gR[2] - cA[2]) * ab[1]) / L2;
  stands[0].share = 1 - fB; stands[1].share = fB;
  if (fB < 0 || fB > 1) warn.push('the racquet\u2019s balance point is outside the two stands, so it would tip off: move a stand past it');
  // stability: fixed to the cradles, the whole piece stands on both feet; resting only on the pads it is much less
  const H = hull2(foot), marg = hullMargin(H, [gT[0], gT[2]]);
  const tipFixed = Math.atan2(Math.max(0, marg), gT[1]) / DEG;
  const padPts = stands.flatMap(s => s.contacts.map(c => [c.C[0], c.C[2]]));
  const Hp = hull2(padPts), margP = hullMargin(Hp, [gR[0], gR[2]]);
  const hPad = Math.min(...stands.flatMap(s => s.contacts.map(c => c.C[1])));
  const tipRest = Math.atan2(Math.max(0, margP), Math.max(1, gR[1] - hPad)) / DEG;
  for (const s of stands) {
    if (s.flat < 0.55) warn.push((s.id === 'A' ? 'the handle' : 'the frame') + ' runs steeply at the ' + s.name.toLowerCase() + ', so its cradle holds it at an angle');
    if (s.steep > P.maxTilt + 0.5) warn.push(s.name + ': branches lean ' + s.steep.toFixed(0) + '\u00b0 from vertical, over your ' + P.maxTilt + '\u00b0 limit');
    for (const w of s.warn) warn.push(s.name + ': ' + w);
  }
  return { pose, stands, com: gR, comAll: gT, massRacquet: mR, massAll: mT, hull: H, margin: marg, tipFixed, marginRest: margP, tipRest, warn, h: dcache.val.h, side: dcache.val.side };
}

/* ---------- binary STL (Z-up for Rhino: racquet/print y -> Z, z -> -Y) ---------- */
function toZup(x, y, z) { return [x, -z, y]; }
function stlBinary(meshes) {
  let nt = 0; for (const m of meshes) nt += m.indices.length / 3;
  const buf = new ArrayBuffer(84 + nt * 50), dv = new DataView(buf);
  dv.setUint32(80, nt, true);
  let o = 84;
  for (const m of meshes) {
    const p = m.positions, I = m.indices;
    for (let t = 0; t < I.length; t += 3) {
      const v = [0, 1, 2].map(e => toZup(p[I[t + e] * 3], p[I[t + e] * 3 + 1], p[I[t + e] * 3 + 2]));
      const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2];
      const wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz) || 1;
      dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true); o += 12;
      for (const q of v) { dv.setFloat32(o, q[0], true); dv.setFloat32(o + 4, q[1], true); dv.setFloat32(o + 8, q[2], true); o += 12; }
      o += 2;
    }
  }
  return new Uint8Array(buf);
}

const api = { DEFAULTS, REF, STYLES, build, presetCuts, cutsPerSide, makeModel, layerFrames, stlBinary, toZup,
  meshVolume, edgeCheck, transformMesh, bounds, sectionPts, shellArea, planarShellVolume, display, displayPose };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RacquetCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
