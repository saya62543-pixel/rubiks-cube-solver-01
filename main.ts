// Rubik's Cube solver — Herbert Kociemba's two-phase algorithm, implemented from
// scratch for the make.fun bounty rubiks-cube-solver-01-run-20261206.
//
// Phase 1 drives a scrambled cube into the subgroup H (all corners and edges
// correctly oriented, UD-slice edges inside the slice) using any of the 18 moves.
// Phase 2 solves the cube from inside H using only U/D quarter turns and half
// turns of every face. The search is iterative deepening on the total solution
// length, so the first solution found is the shortest this decomposition can
// reach within the node budget. All pruning tables are generated at startup by
// breadth-first search; nothing is shipped as a lookup table.
//
// Determinism: the search is budgeted purely by node counts — no clock reads,
// no randomness, no environment-dependent variation — so two runs on the same
// input produce byte-identical outputs.
//
// I/O: reads MAKEFUN_INPUT_DIR/<id>/cube.txt (Kociemba facelet order U,R,F,D,L,B)
// and writes MAKEFUN_OUTPUT_DIR/<id>/solution.txt, moves space-separated.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube definition
const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation changes (the task's
// move spec: generator/subject/cube.mjs in the kit). A move number is
// face * 3 + power, power 0 = quarter turn, 1 = half turn, 2 = counter-quarter.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const faceIdx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [faceIdx('U', 9), faceIdx('R', 1), faceIdx('F', 3)], [faceIdx('U', 7), faceIdx('F', 1), faceIdx('L', 3)],
  [faceIdx('U', 1), faceIdx('L', 1), faceIdx('B', 3)], [faceIdx('U', 3), faceIdx('B', 1), faceIdx('R', 3)],
  [faceIdx('D', 3), faceIdx('F', 9), faceIdx('R', 7)], [faceIdx('D', 1), faceIdx('L', 9), faceIdx('F', 7)],
  [faceIdx('D', 7), faceIdx('B', 9), faceIdx('L', 7)], [faceIdx('D', 9), faceIdx('R', 9), faceIdx('B', 7)],
];
const EDGE_FACELET = [
  [faceIdx('U', 6), faceIdx('R', 2)], [faceIdx('U', 8), faceIdx('F', 2)], [faceIdx('U', 4), faceIdx('L', 2)], [faceIdx('U', 2), faceIdx('B', 2)],
  [faceIdx('D', 6), faceIdx('R', 8)], [faceIdx('D', 2), faceIdx('F', 8)], [faceIdx('D', 4), faceIdx('L', 8)], [faceIdx('D', 8), faceIdx('B', 8)],
  [faceIdx('F', 6), faceIdx('R', 4)], [faceIdx('F', 4), faceIdx('L', 6)], [faceIdx('B', 6), faceIdx('L', 4)], [faceIdx('B', 4), faceIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Parse a 54-letter facelet string into cubie form, or null when invalid.
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= n && k <= 12; k++) CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}

// Lehmer-code rank of a permutation array.
function permRank(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

// Inverse of permRank: writes the permutation of 0..n-1 into out.
function permUnrank(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    out[i] = avail[q];
    avail.splice(q, 1);
  }
}

// Slice coordinate: index (0..494) of the combination of the 4 slots holding
// UD-slice edges. Ranked so the solved cube (slice edges at slots 8..11) is 0:
// positions are mirrored (11 - p) before the combinatorial ranking.
function sliceRank(pos) { // pos: 4 ascending slot positions of slice edges
  const m0 = 11 - pos[3], m1 = 11 - pos[2], m2 = 11 - pos[1], m3 = 11 - pos[0];
  return CNK[m3][4] + CNK[m2][3] + CNK[m1][2] + CNK[m0][1];
}
function sliceUnrank(idx, out) { // out: 4 ascending slot positions
  let p3 = 11; while (CNK[p3][4] > idx) p3--; idx -= CNK[p3][4];
  let p2 = p3 - 1; while (CNK[p2][3] > idx) p2--; idx -= CNK[p2][3];
  let p1 = p2 - 1; while (CNK[p1][2] > idx) p1--; idx -= CNK[p1][2];
  let p0 = p1 - 1; while (CNK[p0][1] > idx) p0--; idx -= CNK[p0][1];
  out[0] = 11 - p3; out[1] = 11 - p2; out[2] = 11 - p1; out[3] = 11 - p0;
}

// Coordinates of a cubie cube.
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = (f << 1) | eo[i]; return f; }
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return sliceRank(pos);
}

// Apply one move to corner orientations / edge orientations / slice-edge mask.
function moveCo(co, m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  let cur = co;
  for (let k = 0; k < times; k++) {
    const nc = new Array(8);
    for (let to = 0; to < 8; to++) nc[to] = (cur[face.cp[to]] + face.co[to]) % 3;
    cur = nc;
  }
  return cur;
}
function moveEo(eo, m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  let cur = eo;
  for (let k = 0; k < times; k++) {
    const ne = new Array(12);
    for (let to = 0; to < 12; to++) ne[to] = cur[face.ep[to]] ^ face.eo[to];
    cur = ne;
  }
  return cur;
}
function moveSliceMask(mask, m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  let cur = mask;
  for (let k = 0; k < times; k++) {
    let nm = 0;
    for (let j = 0; j < 12; j++) if ((cur >> face.ep[j]) & 1) nm |= (1 << j);
    cur = nm;
  }
  return cur;
}
function maskToPositions(mask, out) {
  let n = 0;
  for (let j = 0; j < 12; j++) if ((mask >> j) & 1) out[n++] = j;
}
function positionsToMask(pos) {
  let mask = 0;
  for (let i = 0; i < 4; i++) mask |= (1 << pos[i]);
  return mask;
}

// Apply one move to a corner / edge permutation (phase 2 tables).
function movePerm(p, src, n, m) {
  const fi = (m / 3) | 0;
  const face = BASIC[fi];
  const times = (m % 3) + 1;
  let cur = p;
  for (let k = 0; k < times; k++) {
    const np = new Array(n);
    for (let to = 0; to < n; to++) np[to] = cur[src[fi][to]];
    cur = np;
  }
  return cur;
}

// Phase 2 moves: U, U2, U', D, D2, D', R2, F2, L2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const P2F = [0, 0, 0, 3, 3, 3, 1, 2, 4, 5];
// Source-slot tables for the permutation moves above.
const CP_SRC = BASIC.map((b) => b.cp);
const EP_SRC = BASIC.map((b) => b.ep);

// ---------------------------------------------------------------- tables
let twistMove, flipMove, sliceMove; // phase 1 move tables
let cpMove, epMove, spMove;         // phase 2 move tables
let tfPrun, sfPrun;                 // phase 1 pruning tables
let cpSpPrun, epSpPrun;             // phase 2 pruning tables, corner/edge perm x slice perm

function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    let x = t;
    const co = new Array(8);
    let sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const nc = moveCo(co, m);
      twistMove[t * 18 + m] = nc[0] + 3 * nc[1] + 9 * nc[2] + 27 * nc[3] + 81 * nc[4] + 243 * nc[5] + 729 * nc[6];
    }
  }
  flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    // Edge orientation has even parity, so eo[11] is fixed by eo[0..10];
    // it matters because R and B moves read it.
    const eo = new Array(12);
    let parity = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (f >> i) & 1; parity ^= eo[i]; }
    eo[11] = parity;
    for (let m = 0; m < 18; m++) {
      const ne = moveEo(eo, m);
      let v = 0;
      for (let i = 10; i >= 0; i--) v = (v << 1) | ne[i];
      flipMove[f * 18 + m] = v;
    }
  }
  sliceMove = new Uint16Array(495 * 18);
  const pos = new Array(4), npos = new Array(4);
  for (let s = 0; s < 495; s++) {
    sliceUnrank(s, pos);
    const mask = positionsToMask(pos);
    for (let m = 0; m < 18; m++) {
      const nm = moveSliceMask(mask, m);
      maskToPositions(nm, npos);
      sliceMove[s * 18 + m] = sliceRank(npos);
    }
  }
  cpMove = new Uint16Array(40320 * 10);
  epMove = new Uint16Array(40320 * 10);
  spMove = new Uint16Array(24 * 10);
  const p8 = new Array(8), e8 = new Array(8), s4 = new Array(4);
  for (let idx = 0; idx < 40320; idx++) {
    permUnrank(idx, 8, p8);
    permUnrank(idx, 8, e8);
    for (let i = 0; i < 10; i++) {
      cpMove[idx * 10 + i] = permRank(movePerm(p8, CP_SRC, 8, P2[i]));
      // Edges: a phase-2 half turn of R/F/L/B swaps U/D edges with slice edges
      // halfway through, so the move must be composed as a whole 12-slot source
      // permutation first, then restricted to the 8 U/D slots.
      const src = composedEpSrc(P2[i]);
      const ne = new Array(8);
      for (let to = 0; to < 8; to++) ne[to] = e8[src[to]];
      epMove[idx * 10 + i] = permRank(ne);
    }
  }
  for (let idx = 0; idx < 24; idx++) {
    permUnrank(idx, 4, s4);
    for (let i = 0; i < 10; i++) {
      const src = composedEpSrc(P2[i]);
      const ns = new Array(4);
      for (let to = 0; to < 4; to++) ns[to] = s4[src[8 + to] - 8];
      spMove[idx * 10 + i] = permRank(ns);
    }
  }
}

// The composed 12-slot source permutation of one whole move: applying the move
// to an edge permutation e gives newE[to] = e[src[to]].
function composedEpSrc(m) {
  const face = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  let src = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let k = 0; k < times; k++) {
    const ns = new Array(12);
    for (let to = 0; to < 12; to++) ns[to] = src[face.ep[to]];
    src = ns;
  }
  return src;
}

// BFS over (twist, flip) pairs; state index = twist * 2048 + flip.
function bfsTwistFlip() {
  const n = 2187 * 2048;
  const prun = new Int8Array(n).fill(-1);
  const q = new Int32Array(n);
  prun[0] = 0;
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s];
    const t = s >> 11, f = s & 2047;
    const tb = t * 18, fb = f * 18;
    for (let m = 0; m < 18; m++) {
      const ns = (twistMove[tb + m] << 11) | flipMove[fb + m];
      if (prun[ns] < 0) { prun[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return prun;
}

// BFS over (slice, flip) pairs; state index = slice * 2048 + flip.
function bfsSliceFlip() {
  const n = 495 * 2048;
  const prun = new Int8Array(n).fill(-1);
  const q = new Int32Array(n);
  prun[0] = 0;
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s];
    const sl = s >> 11, f = s & 2047;
    const sb = sl * 18, fb = f * 18;
    for (let m = 0; m < 18; m++) {
      const ns = (sliceMove[sb + m] << 11) | flipMove[fb + m];
      if (prun[ns] < 0) { prun[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return prun;
}

function buildPruningTables() {
  tfPrun = bfsTwistFlip();
  sfPrun = bfsSliceFlip();
  // Phase 2: the joint (corner perm, slice perm) and (edge perm, slice perm)
  // distances. Each dominates the corresponding separate table, because a
  // joint solution projects to a solution of each coordinate alone, and the
  // joint distance captures how the two coordinates interfere.
  cpSpPrun = bfsPair(40320 * 24, 10, cpMove, spMove, 24);
  epSpPrun = bfsPair(40320 * 24, 10, epMove, spMove, 24);
}

// Breadth-first search over a pair of coordinates; state index = a * bSize + b.
function bfsPair(size, nMoves, moveA, moveB, bSize) {
  const prun = new Int8Array(size).fill(-1);
  const q = new Int32Array(size);
  prun[0] = 0;
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s];
    const a = (s / bSize) | 0, b = s % bSize;
    const ab = a * nMoves, bb = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[ab + m] * bSize + moveB[bb + m];
      if (prun[ns] < 0) { prun[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return prun;
}

// Phase-2 lower bound for a state inside H.
function h2Of(cp, ep, sp) {
  const a = cpSpPrun[cp * 24 + sp];
  const b = epSpPrun[ep * 24 + sp];
  return a > b ? a : b;
}

// ---------------------------------------------------------------- search
// Node budgets (deterministic: counted in search nodes only, never wall time).
const ENUM_NODES_PER_D1 = 12000000; // nodes allowed enumerating phase-1 solutions at one depth (<=12)
const ENUM_COUNT_CAP = 30000;       // max phase-1 solutions kept per depth
const KEEP_SOLUTIONS = 30000;       // max stored phase-1 solutions kept overall
const STEP2_BUDGET = 60000000;     // nodes allowed searching phase 2 over the stored solutions
const P2_CALL_CAP = 500000;       // nodes allowed in a single phase-2 attempt
const RESCUE_SLICE_NODES = 2000000; // nodes allowed per total-depth level, rescue pass

let nodes = 0;        // nodes spent under the current cap
let sliceLimit = 0;   // node cap currently in force
let aborted = false;  // current cap ran out
let p2nodes = 0;      // nodes spent in the current phase-2 attempt
let p2over = false;   // current phase-2 attempt ran out of its node cap
let solution = null;  // move numbers of the solution found, if any

let initCp, initCo, initEp, initEo; // cubie form of the cube being solved

// Phase-1 solutions collected once per depth, reused for every total depth.
let enumList = [];
let enumStop = false;
let enumCount = 0;

// The cube after applying a phase-1 move sequence to the initial cube.
function cubeAfter(path) {
  let cp = initCp.slice(), co = initCo.slice(), ep = initEp.slice(), eo = initEo.slice();
  for (const m of path) {
    const face = BASIC[(m / 3) | 0];
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) {
      const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
      for (let to = 0; to < 8; to++) { const from = face.cp[to]; ncp[to] = cp[from]; nco[to] = (co[from] + face.co[to]) % 3; }
      for (let to = 0; to < 12; to++) { const from = face.ep[to]; nep[to] = ep[from]; neo[to] = eo[from] ^ face.eo[to]; }
      cp = ncp; co = nco; ep = nep; eo = neo;
    }
  }
  return { cp, co, ep, eo };
}

// Phase 2 depth-first search inside H. Returns true when solved within rem.
function dfs2(cp, ep, sp, rem, lastFace, path) {
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (rem === 0) return false;
  if (h2Of(cp, ep, sp) > rem) return false;
  for (let i = 0; i < 10; i++) {
    const face = P2F[i];
    if (face === lastFace) continue;
    nodes++;
    p2nodes++;
    if (nodes >= sliceLimit) { aborted = true; return false; }
    if (p2nodes >= P2_CALL_CAP) { p2over = true; return false; }
    path.push(P2[i]);
    if (dfs2(cpMove[cp * 10 + i], epMove[ep * 10 + i], spMove[sp * 10 + i], rem - 1, face, path)) return true;
    path.pop();
    if (aborted || p2over) return false;
  }
  return false;
}

// Try to finish a phase-1 solution (path1) with a phase-2 search of depth d2.
function tryPhase2(path1, d2) {
  const c = cubeAfter(path1);
  const cp = permRank(c.cp);
  const ep = permRank(c.ep.slice(0, 8));
  const sp = permRank([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
  const path2 = [];
  p2nodes = 0;
  p2over = false;
  const lastFace = path1.length ? (path1[path1.length - 1] / 3) | 0 : -1;
  if (dfs2(cp, ep, sp, d2, lastFace, path2)) {
    solution = path1.concat(path2);
    return true;
  }
  return false;
}

// Phase 1 depth-first search to exactly rem moves. When the phase-1 goal is
// reached, a phase-2 search of depth d2 is attempted for that state.
function dfs1(t, f, s, rem, lastFace, path, d2) {
  if (rem === 0) {
    if (t === 0 && f === 0 && s === 0) return tryPhase2(path, d2);
    return false;
  }
  const ti = (t << 11) | f;
  const si = (s << 11) | f;
  let h = tfPrun[ti];
  if (sfPrun[si] > h) h = sfPrun[si];
  if (h > rem) return false;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    nodes++;
    if (nodes >= sliceLimit) { aborted = true; return false; }
    path.push(m);
    if (dfs1(twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m], rem - 1, face, path, d2)) return true;
    path.pop();
    if (aborted) return false;
  }
  return false;
}

// Enumerate the phase-1 solutions of exactly rem moves, recording each one's
// phase-2 start coordinates and phase-2 lower bound. Stops early when the
// node cap or the per-depth count cap is hit; the recorded solutions are a
// prefix of the depth-first order.
function dfs1Enum(t, f, s, rem, lastFace, path, d1) {
  if (rem === 0) {
    if (t === 0 && f === 0 && s === 0) {
      const c = cubeAfter(path);
      const cp = permRank(c.cp);
      const ep = permRank(c.ep.slice(0, 8));
      const sp = permRank([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
      const h2 = h2Of(cp, ep, sp);
      enumList.push({ d1, moves: path.slice(), cp, ep, sp, h2, proven: -1 });
      enumCount++;
      if (enumCount >= ENUM_COUNT_CAP) enumStop = true;
    }
    return;
  }
  const ti = (t << 11) | f;
  const si = (s << 11) | f;
  let h = tfPrun[ti];
  if (sfPrun[si] > h) h = sfPrun[si];
  if (h > rem) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    nodes++;
    if (nodes >= sliceLimit) { enumStop = true; return; }
    path.push(m);
    dfs1Enum(twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m], rem - 1, face, path, d1);
    path.pop();
    if (enumStop) return;
  }
}

// Solve one cube. Returns move numbers, or null if no solution was found
// within the budgets (the rescue pass makes this essentially unreachable).
function solveCube(cube) {
  initCp = cube.cp; initCo = cube.co; initEp = cube.ep; initEo = cube.eo;
  const t0 = twistOf(cube.co), f0 = flipOf(cube.eo), s0 = sliceOf(cube.ep);
  const h1 = Math.max(tfPrun[(t0 << 11) | f0], sfPrun[(s0 << 11) | f0]);
  solution = null;

  // Enumerate the phase-1 solutions once per depth; every total depth below
  // reuses them instead of re-exploring the phase-1 trees.
  enumList = [];
  for (let d1 = h1; d1 <= 12; d1++) {
    nodes = 0;
    sliceLimit = ENUM_NODES_PER_D1;
    enumStop = false;
    enumCount = 0;
    dfs1Enum(t0, f0, s0, d1, -1, [], d1);
  }
  if (enumList.length > 0) {
    // The shortest totals come from the smallest d1 + phase-2 lower bound.
    enumList.sort((a, b) => (a.d1 + a.h2) - (b.d1 + b.h2));
    if (enumList.length > KEEP_SOLUTIONS) enumList.length = KEEP_SOLUTIONS;
    let lo = Infinity;
    for (const s of enumList) if (s.d1 + s.h2 < lo) lo = s.d1 + s.h2;
    if (lo < h1) lo = h1;
    // Shortest total first: a phase-2 search that fails exhaustively at some
    // limit proves there is no solution at or below it, so it is never retried.
    nodes = 0;
    sliceLimit = STEP2_BUDGET;
    aborted = false;
    for (let d = lo; d <= 26; d++) {
      for (const sol of enumList) {
        if (sol.d1 > d) continue;
        const d2 = d - sol.d1;
        if (d2 < sol.h2 || sol.proven >= d2) continue;
        const path2 = [];
        p2nodes = 0;
        p2over = false;
        const lastFace = sol.moves.length ? (sol.moves[sol.moves.length - 1] / 3) | 0 : -1;
        if (dfs2(sol.cp, sol.ep, sol.sp, d2, lastFace, path2)) {
          return sol.moves.concat(path2);
        }
        if (aborted) break;
        if (!p2over) sol.proven = d2;
      }
      if (aborted) break;
    }
  }

  // Rescue: the original interleaved search with generous budgets, in case
  // the stored solutions held no short completion.
  for (let d = h1; d <= 26; d++) {
    nodes = 0;
    sliceLimit = RESCUE_SLICE_NODES;
    aborted = false;
    for (let d1 = Math.max(0, d - 18); d1 <= Math.min(d, 12); d1++) {
      const path = [];
      if (dfs1(t0, f0, s0, d1, -1, path, d - d1)) return solution;
      if (aborted) break;
    }
    if (solution) return solution;
  }
  return null;
}

// ---------------------------------------------------------------- main
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildPruningTables();

for (const id of readdirSync(IN).sort()) {
  const text = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
  const cube = parseFacelets(text);
  let moves = [];
  if (cube) {
    const sol = solveCube(cube);
    if (sol) moves = sol;
  }
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), moves.length ? moves.map(moveName).join(' ') + '\n' : '\n');
}
