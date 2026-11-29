// main.ts — Rubik's Cube solver (Kociemba two-phase), written from the contest spec.
// Node 22+, standard library only. Plain JavaScript in a .ts file (erasable syntax).
// Deterministic: every search budget is a node count, never the wall clock, so two
// executions on the same set write byte-identical outputs.
// Usage: MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
// (defaults /input and /output). Answers every instance <id>/cube.txt with
// <id>/solution.txt, creating each output directory.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------- cube model
const FACES = 'URFDLB';
const FACE_IDX = { U: 0, R: 1, F: 2, D: 3, L: 4, B: 5 };
function fidx(face, n) { return 9 * FACE_IDX[face] + n - 1; }

// Facelet indices (into the 54-char Kociemba facelet string) of each cubie.
// CORNER_FACELET[i][0] is always the U/D facelet of corner position i.
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)],
  [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)],
  [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)],
  [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)],
  [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)],
  [fidx('U', 8), fidx('F', 2)],
  [fidx('U', 4), fidx('L', 2)],
  [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)],
  [fidx('D', 2), fidx('F', 8)],
  [fidx('D', 4), fidx('L', 8)],
  [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)],
  [fidx('F', 4), fidx('L', 6)],
  [fidx('B', 6), fidx('L', 4)],
  [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const CORNER_KEY = CORNER_COLOR.map((c) => [...c].sort().join(''));
const EDGE_KEY = EDGE_COLOR.map((c) => [...c].sort().join(''));

// The six basic face turns (cubejs Cube.moves), faces U R F D L B in order.
// A cube is {cp[8], co[8], ep[12], eo[12]}; multiplication (this times m):
//   newCp[to] = this.cp[m.cp[to]], newCo[to] = (this.co[m.cp[to]] + m.co[to]) % 3
//   newEp[to] = this.ep[m.ep[to]], newEo[to] = (this.eo[m.ep[to]] + m.eo[to]) % 2
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Move number m = face*3 + power (power 0 quarter, 1 half, 2 counter-quarter).
// Applying move m means applying BASIC[face] (power+1) times.
function moveName(m) {
  const face = FACES[(m / 3) | 0];
  const p = m % 3;
  return face + (p === 0 ? '' : p === 1 ? '2' : "'");
}
function moveFromName(s) {
  const face = FACES.indexOf(s[0]);
  const p = s.length === 1 ? 0 : s[1] === '2' ? 1 : 2;
  return face * 3 + p;
}

function identityCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function multiply(a, b) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = a.cp[b.cp[i]]; co[i] = (a.co[b.cp[i]] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = a.ep[b.ep[i]]; eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
function applyMove(cube, m) {
  const face = (m / 3) | 0, times = (m % 3) + 1;
  let c = cube;
  for (let t = 0; t < times; t++) c = multiply(c, BASIC[face]);
  return c;
}
function applyMoves(cube, moves) {
  let c = cube;
  for (const m of moves) c = applyMove(c, m);
  return c;
}
function isSolved(cube) {
  for (let i = 0; i < 8; i++) if (cube.cp[i] !== i || cube.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (cube.ep[i] !== i || cube.eo[i] !== 0) return false;
  return true;
}

// Facelet string -> cubie cube. co[i] is the index (0..2) of the facelet whose
// letter is U or D; eo[i] is the index (0..1) of the facelet carrying the
// cubie's primary colour (U/D for UD edges, F/B for slice edges).
function parseFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const letters = [s[CORNER_FACELET[i][0]], s[CORNER_FACELET[i][1]], s[CORNER_FACELET[i][2]]];
    const key = [...letters].sort().join('');
    let cubie = -1;
    for (let c = 0; c < 8; c++) if (CORNER_KEY[c] === key) { cubie = c; break; }
    if (cubie < 0) throw new Error('bad corner at position ' + i);
    cp[i] = cubie;
    let o = 0;
    for (let n = 0; n < 3; n++) if (letters[n] === 'U' || letters[n] === 'D') { o = n; break; }
    co[i] = o;
  }
  for (let i = 0; i < 12; i++) {
    const letters = [s[EDGE_FACELET[i][0]], s[EDGE_FACELET[i][1]]];
    const key = [...letters].sort().join('');
    let edge = -1;
    for (let e = 0; e < 12; e++) if (EDGE_KEY[e] === key) { edge = e; break; }
    if (edge < 0) throw new Error('bad edge at position ' + i);
    ep[i] = edge;
    // Orientation: index of the facelet carrying the cubie's primary colour —
    // U/D for the eight UD edges (0..7), F/B for the four slice edges (8..11).
    let o = 0;
    for (let n = 0; n < 2; n++) {
      const L = letters[n];
      if (edge < 8 ? (L === 'U' || L === 'D') : (L === 'F' || L === 'B')) { o = n; break; }
    }
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}
// Cubie cube -> facelet string (inverse of parseFacelets; used to self-check).
// Centres never move, so start from the solved string and overwrite cubies.
function faceletsFromCubie(cube) {
  const s = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB'.split('');
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 3; j++) {
      s[CORNER_FACELET[i][j]] = CORNER_COLOR[cube.cp[i]][(j - cube.co[i] + 3) % 3];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 2; j++) {
      s[EDGE_FACELET[i][j]] = EDGE_COLOR[cube.ep[i]][(j - cube.eo[i] + 2) % 2];
    }
  }
  return s.join('');
}

// ---------------------------------------------------------------- combinatorics
function choose(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];
// Lehmer code of a permutation of 0..n-1.
function permIdx(arr) {
  const n = arr.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIdx(idx, n) {
  const pool = [];
  for (let i = 0; i < n; i++) pool.push(i);
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = Math.floor(idx / f);
    idx %= f;
    out.push(pool.splice(c, 1)[0]);
  }
  return out;
}

// ---------------------------------------------------------------- coordinates
// twist: base-3 index of co[0..6] (co[7] follows from the twist sum).
function twistIdx(co) {
  let v = 0;
  for (let i = 6; i >= 0; i--) v = v * 3 + co[i];
  return v;
}
function twistCoFromIdx(v) {
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = v % 3; v = (v / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
// flip: base-2 index of eo[0..10] (eo[11] follows from the flip parity).
function flipIdx(eo) {
  let v = 0;
  for (let i = 10; i >= 0; i--) v = v * 2 + eo[i];
  return v;
}
function flipEoFromIdx(v) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = v % 2; v = (v / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
// slice: combination index of the 4 E-slice edges (FR,FL,BL,BR = 8..11) among
// the 12 edge positions, flipped so the solved cube is 0 (max combination 494).
function sliceIdx(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  const c = choose(pos[0], 1) + choose(pos[1], 2) + choose(pos[2], 3) + choose(pos[3], 4);
  return 494 - c;
}
function slicePositionsFromIdx(v) {
  let rem = 494 - v;
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (choose(p + 1, k) <= rem) p++;
    pos[k - 1] = p;
    rem -= choose(p, k);
  }
  return pos;
}
// Phase-2 coordinates: corner permutation (Lehmer of cp), UD-edge permutation
// (Lehmer of ep[0..7]), E-slice permutation (Lehmer of ep[8..11] minus 8).
function cpIdx(cp) { return permIdx(cp); }
function udIdx(ep) { return permIdx(ep.slice(0, 8)); }
function spIdx(ep) { return permIdx(ep.slice(8, 12).map((v) => v - 8)); }

// ---------------------------------------------------------------- move tables
// Built by the representative-cube method: for each coordinate value, take the
// cubie cube with that coordinate and everything else solved, apply each move,
// read the resulting coordinate. (Implemented as direct coordinate transitions,
// which are exactly the same computation: a coordinate's transition under a
// move depends only on that coordinate and the move.)
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495;
const N_CP = 40320, N_UD = 40320, N_SP = 24;
// Phase-2 moves: U,U2,U',D,D2,D',R2,L2,F2,B2 (move numbers).
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TWIST_M, FLIP_M, SLICE_M, CP_M, UD_M, SP_M;
let TWIST_D, FLIP_D, SLICE_D, CP_D, UD_D, SP_D;
// Combined pruning tables (BFS over coordinate PAIRS). A pair distance is
// the true distance to solve both coordinates jointly, so it is a far
// tighter lower bound than the max of the two single distances — the gap
// between the bound and the true depth is what makes the searches explode,
// so closing it is what makes collecting and testing many G1 cubes cheap.
//   phase 1: (twist,flip) 2187x2048, (twist,slice) 2187x495, (flip,slice)
//   2048x495; phase 2: (corner perm, slice perm) and (UD-edge perm, slice
//   perm), 40320x24 each. All are built at runtime in memory, none shipped.
let TF_D, TS_D, FS_D, CPSP_D, UDSP_D;

function buildMoveTables() {
  TWIST_M = new Uint16Array(N_TWIST * 18);
  for (let t = 0; t < N_TWIST; t++) {
    const co = twistCoFromIdx(t);
    for (let m = 0; m < 18; m++) {
      const mv = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = co;
      for (let k = 0; k < times; k++) {
        const next = new Array(8);
        for (let i = 0; i < 8; i++) next[i] = (cur[mv.cp[i]] + mv.co[i]) % 3;
        cur = next;
      }
      TWIST_M[t * 18 + m] = twistIdx(cur);
    }
  }
  FLIP_M = new Uint16Array(N_FLIP * 18);
  for (let f = 0; f < N_FLIP; f++) {
    const eo = flipEoFromIdx(f);
    for (let m = 0; m < 18; m++) {
      const mv = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = eo;
      for (let k = 0; k < times; k++) {
        const next = new Array(12);
        for (let i = 0; i < 12; i++) next[i] = (cur[mv.ep[i]] + mv.eo[i]) % 2;
        cur = next;
      }
      FLIP_M[f * 18 + m] = flipIdx(cur);
    }
  }
  SLICE_M = new Uint16Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    const pos = slicePositionsFromIdx(s);
    const inSlice = new Set(pos);
    const rest = [];
    for (let i = 0; i < 12; i++) if (!inSlice.has(i)) rest.push(i);
    const ep = new Array(12);
    for (let k = 0; k < 4; k++) ep[pos[k]] = 8 + k;
    for (let k = 0; k < 8; k++) ep[rest[k]] = k;
    for (let m = 0; m < 18; m++) {
      const mv = BASIC[(m / 3) | 0];
      const times = (m % 3) + 1;
      let cur = ep;
      for (let k = 0; k < times; k++) {
        const next = new Array(12);
        for (let i = 0; i < 12; i++) next[i] = cur[mv.ep[i]];
        cur = next;
      }
      SLICE_M[s * 18 + m] = sliceIdx(cur);
    }
  }
  CP_M = new Uint16Array(N_CP * 10);
  for (let c = 0; c < N_CP; c++) {
    const cp = permFromIdx(c, 8);
    for (let mi = 0; mi < 10; mi++) {
      const mv = BASIC[(P2_MOVES[mi] / 3) | 0];
      const times = (P2_MOVES[mi] % 3) + 1;
      let cur = cp;
      for (let k = 0; k < times; k++) {
        const next = new Array(8);
        for (let i = 0; i < 8; i++) next[i] = cur[mv.cp[i]];
        cur = next;
      }
      CP_M[c * 10 + mi] = permIdx(cur);
    }
  }
  UD_M = new Uint16Array(N_UD * 10);
  for (let u = 0; u < N_UD; u++) {
    // Representative: the 8 UD edges permuted, slice edges solved. Apply the
    // move on the full 12-edge array: a single quarter turn moves UD edges
    // into the slice, so the transition must not be restricted to 8 entries
    // mid-move — only the composed phase-2 move keeps UD edges in place.
    const ep = [...permFromIdx(u, 8), 8, 9, 10, 11];
    for (let mi = 0; mi < 10; mi++) {
      const mv = BASIC[(P2_MOVES[mi] / 3) | 0];
      const times = (P2_MOVES[mi] % 3) + 1;
      let cur = ep;
      for (let k = 0; k < times; k++) {
        const next = new Array(12);
        for (let i = 0; i < 12; i++) next[i] = cur[mv.ep[i]];
        cur = next;
      }
      UD_M[u * 10 + mi] = permIdx(cur.slice(0, 8));
    }
  }
  SP_M = new Uint16Array(N_SP * 10);
  for (let s = 0; s < N_SP; s++) {
    // Representative: UD edges solved, slice edges permuted. Same full-array
    // application as above; only the composed phase-2 move keeps slice edges
    // in the slice.
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, ...permFromIdx(s, 4).map((v) => v + 8)];
    for (let mi = 0; mi < 10; mi++) {
      const mv = BASIC[(P2_MOVES[mi] / 3) | 0];
      const times = (P2_MOVES[mi] % 3) + 1;
      let cur = ep;
      for (let k = 0; k < times; k++) {
        const next = new Array(12);
        for (let i = 0; i < 12; i++) next[i] = cur[mv.ep[i]];
        cur = next;
      }
      SP_M[s * 10 + mi] = permIdx(cur.slice(8, 12).map((v) => v - 8));
    }
  }
}

function bfsDist(moveTable, nStates, nMoves) {
  const dist = new Int8Array(nStates).fill(-1);
  const q = new Int32Array(nStates);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (dist[ns] < 0) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}

function buildPruningTables() {
  TWIST_D = bfsDist(TWIST_M, N_TWIST, 18);
  FLIP_D = bfsDist(FLIP_M, N_FLIP, 18);
  SLICE_D = bfsDist(SLICE_M, N_SLICE, 18);
  CP_D = bfsDist(CP_M, N_CP, 10);
  UD_D = bfsDist(UD_M, N_UD, 10);
  SP_D = bfsDist(SP_M, N_SP, 10);
  TF_D = bfsPair(TWIST_M, FLIP_M, N_TWIST, N_FLIP, 18);
  TS_D = bfsPair(TWIST_M, SLICE_M, N_TWIST, N_SLICE, 18);
  FS_D = bfsPair(FLIP_M, SLICE_M, N_FLIP, N_SLICE, 18);
  CPSP_D = bfsPair(CP_M, SP_M, N_CP, N_SP, 10);
  UDSP_D = bfsPair(UD_M, SP_M, N_UD, N_SP, 10);
}

// BFS distances over a coordinate pair (state index a*nB+b). The pair
// distance is the exact number of moves to solve both coordinates jointly.
function bfsPair(moveA, moveB, nA, nB, nMoves) {
  const N = nA * nB;
  const dist = new Int8Array(N).fill(-1);
  const q = new Int32Array(N);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const a = (s / nB) | 0, b = s % nB;
    const d = dist[s] + 1;
    const baseA = a * nMoves, baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * nB + moveB[baseB + m];
      if (dist[ns] < 0) { dist[ns] = d; q[tail++] = ns; }
    }
  }
  return dist;
}

// Lower bounds used by the searches (pair tables dominate the single ones).
function phase1Bound(t, f, s) {
  return Math.max(TF_D[t * N_FLIP + f], TS_D[t * N_SLICE + s], FS_D[f * N_SLICE + s]);
}
function phase2Bound(cpI, udI, spI) {
  return Math.max(CPSP_D[cpI * N_SP + spI], UDSP_D[udI * N_SP + spI]);
}

// ---------------------------------------------------------------- search
// Per-cube node budget (work, not wall clock) — keeps the run deterministic
// and well inside the 60 s wall budget. Tuned on the practice set.
// Strategy: phase 1 is cheap, so collect MANY phase-1 solutions (a lottery
// of G1 cubes); phase 2 is where the cost lives, and its cost explodes with
// depth, so each phase-2 attempt gets a small node cap and only the cheap,
// short ones are kept. Candidates are tried in order of their total lower
// bound (phase-1 depth + phase-2 lower bound), which puts the most promising
// G1 cubes first. A cube whose phase-2 search keeps missing its cap is
// abandoned for the next ticket instead of burning the budget on it.
const PER_CUBE_NODES = 50000000;
const ATTEMPT_CAP = 3000000; // max nodes for one phase-2 attempt: the house
// baseline spends ~6M nodes per cube on one phase-2 search, so a cap far below
// that starves the search; 3M catches the 12–13-move phase-2 solutions and
// abandons the very expensive 14+-move ones for the next ticket.
const COLLECT_DEPTH_CAP = 2000000; // max nodes per phase-1 rotation at one depth
const EARLY_STOP_LEN = 16; // stop improving a cube once this short (par+1..2)
const MAX_PER_DEPTH = 10000; // phase-1 solutions collected per depth
const MAX_CANDIDATES = 20000; // phase-1 solutions tried per cube, at most

// Search state: `nodes`/`limit` is the per-cube budget; `attemptEnd` is the
// per-attempt node cap (Infinity when no attempt is running). Either limit
// sets `over`; the caller tells them apart by whether `nodes` hit `limit`.

// Phase-1 DFS in coordinate space: collect up to maxOut move sequences of
// exactly `bound` moves that reach G1 (twist/flip/slice all 0). `order` is the
// move order to try; rotating it samples different regions of the solution
// space (the plain order only ever reaches the U-first corner of it).
function dfsP1(t, f, s, depth, bound, prevFace, path, out, maxOut, st, order) {
  if (st.over || out.length >= maxOut) return;
  st.nodes++;
  if (st.nodes > st.limit || st.nodes > st.attemptEnd) { st.over = true; return; }
  const h = phase1Bound(t, f, s);
  if (h > bound - depth) return;
  if (depth === bound) { if (h === 0) out.push(path.slice()); return; }
  for (const m of order) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    path.push(m);
    dfsP1(TWIST_M[t * 18 + m], FLIP_M[f * 18 + m], SLICE_M[s * 18 + m],
      depth + 1, bound, face, path, out, maxOut, st, order);
    path.pop();
    if (st.over || out.length >= maxOut) return;
  }
}

// Phase-2 DFS in coordinate space (10 allowed moves). Finds a solution of
// length <= maxDepth; returns true and leaves it in path when found.
function dfsP2(cpI, udI, spI, depth, maxDepth, prevFace, path, st) {
  if (st.over) return false;
  st.nodes++;
  if (st.nodes > st.limit || st.nodes > st.attemptEnd) { st.over = true; return false; }
  const h = phase2Bound(cpI, udI, spI);
  if (h === 0) return true;
  if (depth === maxDepth) return false;
  if (h > maxDepth - depth) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    path.push(m);
    if (dfsP2(CP_M[cpI * 10 + mi], UD_M[udI * 10 + mi], SP_M[spI * 10 + mi],
      depth + 1, maxDepth, face, path, st)) return true;
    path.pop();
    if (st.over) return false;
  }
  return false;
}

function p2LowerBound(g1) {
  return phase2Bound(cpIdx(g1.cp), udIdx(g1.ep), spIdx(g1.ep));
}

// Phase-2 IDA*: minimal solution for a G1 cube, up to cap moves.
function solveP2(g1, cap, st) {
  const cpI = cpIdx(g1.cp), udI = udIdx(g1.ep), spI = spIdx(g1.ep);
  const lb2 = phase2Bound(cpI, udI, spI);
  for (let d2 = lb2; d2 <= cap; d2++) {
    const path = [];
    if (dfsP2(cpI, udI, spI, 0, d2, -1, path, st)) return path;
    if (st.over) return null;
  }
  return null;
}

// Merge/cancel adjacent same-face turns (quarter-turn sums mod 4).
function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0, q = (m % 3) + 1;
    const last = out[out.length - 1];
    if (last && last.face === face) {
      last.q = (last.q + q) % 4;
      if (last.q === 0) out.pop();
    } else {
      out.push({ face, q });
    }
  }
  return out.map((e) => e.face * 3 + (e.q - 1));
}

function solveCube(cube, nodeBudget) {
  const st = { nodes: 0, limit: nodeBudget, over: false, attemptEnd: Infinity };
  const t0 = twistIdx(cube.co), f0 = flipIdx(cube.eo), s0 = sliceIdx(cube.ep);
  const lb1 = phase1Bound(t0, f0, s0);
  // Collect phase-1 solutions (a lottery of G1 cubes), deduplicated by the
  // G1 cube's phase-2 coordinates — two sequences reaching the same G1 cube
  // are the same ticket twice.
  const candidates = [];
  const seenG1 = new Set();
  // Phase-1 depth is only lower-bounded by lb1; the minimal depth is usually
  // lb1+2 or lb1+3 and can be more, so keep deepening until solutions appear,
  // then collect two depths beyond the first success for extra tickets.
  // Collection stops at 30% of the budget once at least one ticket exists.
  // Six move orders, each starting with a different face, so the collected
  // phase-1 solutions sample the whole solution space instead of only the
  // corner the plain order reaches first.
  const MOVE_ORDERS = [];
  for (let r = 0; r < 6; r++) {
    const order = [];
    for (let k = 0; k < 6; k++) {
      const face = (r + k) % 6;
      order.push(face * 3, face * 3 + 1, face * 3 + 2);
    }
    MOVE_ORDERS.push(order);
  }
  const perRotation = Math.ceil(MAX_PER_DEPTH / MOVE_ORDERS.length);
  let d1 = lb1, foundDepth = -1;
  while (d1 <= 12 && candidates.length < MAX_CANDIDATES) {
    if (candidates.length > 0 && st.nodes > nodeBudget * 0.5) break;
    const sols = [];
    // Collect with each rotated order in turn; whatever a rotation finds
    // before its node cap is kept.
    for (const order of MOVE_ORDERS) {
      if (sols.length >= MAX_PER_DEPTH) break;
      if (candidates.length > 0 && st.nodes > nodeBudget * 0.5) break;
      const rot = [];
      st.attemptEnd = st.nodes + COLLECT_DEPTH_CAP;
      st.over = false;
      dfsP1(t0, f0, s0, 0, d1, -1, [], rot, perRotation, st, order);
      const globalOut = st.nodes >= st.limit;
      st.over = false;
      st.attemptEnd = Infinity;
      for (const p of rot) sols.push(p);
      if (globalOut) break;
    }
    const globalOut = st.nodes >= st.limit;
    if (sols.length > 0 && foundDepth < 0) foundDepth = d1;
    for (const p1 of sols) {
      const g1 = applyMoves(cube, p1);
      const key = cpIdx(g1.cp) + ',' + udIdx(g1.ep) + ',' + spIdx(g1.ep);
      if (seenG1.has(key)) continue;
      seenG1.add(key);
      candidates.push({ p1, d1, g1, lb2: p2LowerBound(g1) });
      if (candidates.length >= MAX_CANDIDATES) break;
    }
    if (globalOut) break;
    if (foundDepth >= 0 && d1 >= foundDepth + 4) break;
    d1++;
  }
  candidates.sort((a, b) => (a.d1 + a.lb2) - (b.d1 + b.lb2));
  let best = null, bestLen = 100;
  // Try phase 2 on the most promising candidates first, each with a small
  // node cap; keep the last quarter of the budget in reserve for the fallback.
  const attemptLimit = Math.floor(nodeBudget * 0.75);
  for (const c of candidates) {
    if (bestLen <= EARLY_STOP_LEN) break;
    if (st.nodes > attemptLimit) break;
    const cap = Math.min(bestLen - c.d1 - 1, 18);
    if (cap < c.lb2) continue;
    st.attemptEnd = st.nodes + ATTEMPT_CAP;
    st.over = false;
    const sol2 = solveP2(c.g1, cap, st);
    const globalOut = st.nodes >= st.limit;
    st.over = false;
    st.attemptEnd = Infinity;
    if (globalOut) break;
    if (sol2) {
      const total = c.d1 + sol2.length;
      if (total < bestLen) { bestLen = total; best = c.p1.concat(sol2); }
    }
  }
  // Fallback: if no attempt found anything, spend the remaining budget on
  // the most promising candidates with the full phase-2 depth range (a
  // solution within 18 phase-2 moves always exists from G1).
  if (!best) {
    for (const c of candidates) {
      if (st.nodes >= st.limit) break;
      st.over = false;
      st.attemptEnd = Infinity;
      const sol2 = solveP2(c.g1, 18, st);
      if (sol2) { best = c.p1.concat(sol2); bestLen = best.length; break; }
      if (st.nodes >= st.limit) break;
    }
  }
  if (!best) return null;
  return simplify(best);
}

// ---------------------------------------------------------------- driver
function main() {
  buildMoveTables();
  buildPruningTables();
  const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const ids = readdirSync(inputDir)
    .filter((d) => existsSync(join(inputDir, d, 'cube.txt')))
    .sort();
  for (const id of ids) {
    const text = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    if (text.length !== 54) throw new Error(id + ': cube.txt is not 54 chars');
    const cube = parseFacelets(text);
    if (faceletsFromCubie(cube) !== text) throw new Error(id + ': parse round-trip failed');
    let solution = solveCube(cube, PER_CUBE_NODES);
    if (!solution) {
      // Retry once with a quadrupled budget; a solution always exists.
      solution = solveCube(cube, PER_CUBE_NODES * 4);
    }
    if (!solution) throw new Error(id + ': no solution found');
    const check = applyMoves(cube, solution);
    if (!isSolved(check)) throw new Error(id + ': solution does not solve the cube');
    const outDir = join(outputDir, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'solution.txt'), solution.map(moveName).join(' ') + '\n', 'utf8');
  }
}

// Run main() only when executed directly (so tests can import the helpers).
const entry = process.argv[1] ? resolve(process.argv[1]) : '';
if (entry === fileURLToPath(import.meta.url)) main();

export {
  parseFacelets, faceletsFromCubie, applyMove, applyMoves, moveName, moveFromName,
  isSolved, identityCube, simplify, twistIdx, flipIdx, sliceIdx, cpIdx, udIdx, spIdx,
  twistCoFromIdx, flipEoFromIdx, slicePositionsFromIdx, permFromIdx, permIdx,
  buildMoveTables, buildPruningTables, solveCube, P2_MOVES,
};
export function getTables() {
  if (!TWIST_M) { buildMoveTables(); buildPruningTables(); }
  return {
    TWIST_M, FLIP_M, SLICE_M, CP_M, UD_M, SP_M,
    TWIST_D, FLIP_D, SLICE_D, CP_D, UD_D, SP_D,
    TF_D, TS_D, FS_D, CPSP_D, UDSP_D,
  };
}
