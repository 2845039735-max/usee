// Rubik's Cube solver — make.fun "Build the best Rubik's Cube solver" entry.
// Node 22, standard library only. Single file, deterministic.
//
// Reads /input/<id>/cube.txt (54-letter facelet string, Kociemba order,
// faces U R F D L B) for i001..i010 and writes /output/<id>/solution.txt
// (moves separated by whitespace, half-turn metric) for each.
// Local use:  node main.ts --input <dir> --output <dir>
//
// Method: Kociemba two-phase search (IDA*) with a fixed node budget per
// cube, so two runs write identical bytes. No clock, no randomness, no
// network, no environment reads. The node budget, not the wall clock,
// bounds the work, which is what makes the output deterministic.
//
// Scoring (per instance): solved = 200 + 800 * min(1, par/moves)^2, where
// par = scramble length - 2 (14..16). Unsolved = 0. Scrambles are 16-18
// random face-turns, so a good two-phase solver lands around 19-21 moves.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces: U=0 R=1 F=2 D=3 L=4 B=5. Facelets: U1..U9, R1..R9, F1..F9,
// D1..D9, L1..L9, B1..B9, index 0..53.
// Corners: URF=0 UFL=1 ULB=2 UBR=3 DFR=4 DLF=5 DBL=6 DRB=7.
// Edges: UR=0 UF=1 UL=2 UB=3 DR=4 DF=5 DL=6 DB=7 FR=8 FL=9 BL=10 BR=11.

const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = [
  [0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1],
  [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5],
];
const EDGE_COLOR = [
  [0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2],
  [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1],
];

// Quarter-turn move cubes (Kociemba): cp, co, ep, eo for U R F D L B.
// newCp[i] = oldCp[cp[i]]; newCo[i] = (oldCo[cp[i]] + co[i]) % 3; same for edges mod 2.
const MOVE_CUBES = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const FACE_LETTER = ['U', 'R', 'F', 'D', 'L', 'B'];
// The 18 moves: for each face, quarter, half, inverse quarter.
const MOVES18 = [];
for (let f = 0; f < 6; f++) {
  MOVES18.push({ face: f, power: 1, name: FACE_LETTER[f] });
  MOVES18.push({ face: f, power: 2, name: FACE_LETTER[f] + '2' });
  MOVES18.push({ face: f, power: 3, name: FACE_LETTER[f] + "'" });
}
// Phase-2 moves only (G1): U D quarter/half/inverse, R L F B half turns.
const MOVES10 = MOVES18.filter((m) => (m.face === 0 || m.face === 3) || m.power === 2);

// A cube as four arrays. Identity: cp[i]=i, co[i]=0, ep[i]=i, eo[i]=0.
function identityCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Apply one quarter-turn move cube (face f) to cube c, in place.
function applyQuarter(c, f) {
  const m = MOVE_CUBES[f];
  const ncp = new Array(8); const nco = new Array(8);
  const nep = new Array(12); const neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = c.cp[m.cp[i]]; nco[i] = (c.co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = c.ep[m.ep[i]]; neo[i] = (c.eo[m.ep[i]] + m.eo[i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

// Apply a move from MOVES18 (power 1, 2 or 3 quarter turns).
function applyMove(c, move) {
  for (let i = 0; i < move.power; i++) applyQuarter(c, move.face);
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// Facelet string (54 chars, letters U R F D L B) -> cubie cube.
function faceletToCube(facelets) {
  const f = facelets.trim();
  if (f.length !== 54) throw new Error('facelet string must be 54 chars, got ' + f.length);
  const col = new Array(54);
  for (let i = 0; i < 54; i++) {
    const idx = 'URFDLB'.indexOf(f[i]);
    if (idx < 0) throw new Error('bad facelet letter: ' + f[i]);
    col[i] = idx;
  }
  const c = identityCube();
  for (let i = 0; i < 8; i++) {
    let ori = -1;
    for (let o = 0; o < 3; o++) {
      const faceletCol = col[CORNER_FACELET[i][o]];
      // Find which cubie has this colour triple.
      for (let cub = 0; cub < 8; cub++) {
        if (CORNER_COLOR[cub][0] === faceletCol && CORNER_COLOR[cub][1] === col[CORNER_FACELET[i][(o + 1) % 3]] && CORNER_COLOR[cub][2] === col[CORNER_FACELET[i][(o + 2) % 3]]) {
          c.cp[i] = cub; ori = o; break;
        }
      }
      if (ori >= 0) break;
    }
    if (ori < 0) throw new Error('bad corner at position ' + i);
    c.co[i] = ori % 3;
  }
  for (let i = 0; i < 12; i++) {
    let ori = -1;
    for (let o = 0; o < 2; o++) {
      const faceletCol = col[EDGE_FACELET[i][o]];
      for (let cub = 0; cub < 12; cub++) {
        if (EDGE_COLOR[cub][0] === faceletCol && EDGE_COLOR[cub][1] === col[EDGE_FACELET[i][1 - o]]) {
          c.ep[i] = cub; ori = o; break;
        }
      }
      if (ori >= 0) break;
    }
    if (ori < 0) throw new Error('bad edge at position ' + i);
    c.eo[i] = ori % 2;
  }
  return c;
}

// Cubie cube -> facelet string (for testing round-trips).
function cubeToFacelet(c) {
  const f = new Array(54);
  // Centres never move: U5=0, R5=1, F5=2, D5=3, L5=4, B5=5.
  f[4] = 0; f[13] = 1; f[22] = 2; f[31] = 3; f[40] = 4; f[49] = 5;
  for (let i = 0; i < 8; i++) {
    const cub = c.cp[i]; const ori = c.co[i];
    for (let o = 0; o < 3; o++) f[CORNER_FACELET[i][o]] = CORNER_COLOR[cub][(o - ori + 3) % 3];
  }
  for (let i = 0; i < 12; i++) {
    const cub = c.ep[i]; const ori = c.eo[i];
    for (let o = 0; o < 2; o++) f[EDGE_FACELET[i][o]] = EDGE_COLOR[cub][(o - ori + 2) % 2];
  }
  return f.map((x) => 'URFDLB'[x]).join('');
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = (() => {
  const t = [];
  for (let n = 0; n <= 12; n++) {
    t[n] = [];
    for (let k = 0; k <= 12; k++) t[n][k] = (k > n) ? 0 : (k === 0 || k === n) ? 1 : t[n - 1][k - 1] + t[n - 1][k];
  }
  return t;
})();

function twistOf(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + c.co[i];
  return v;
}
function flipOf(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i];
  return v;
}
// Rank of the 8 U/D edges' positions among the 12 edge slots (colex).
// The solved cube has the U/D edges in slots 0..7, so its rank is 0.
// (Equivalently the complement of the slice edges' positions.)
function sliceOf(c) {
  const pos = [];
  for (let s = 0; s < 12; s++) if (c.ep[s] < 8) pos.push(s);
  let v = 0;
  for (let i = 0; i < 8; i++) v += Cnk[pos[i]][i + 1];
  return v;
}
function cornerPermOf(c) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) smaller++;
    v += smaller * FACT[7 - i];
  }
  return v;
}
// Lehmer code of the 8 U/D edges (cubies 0..7) in slots 0..7.
function edgePermOf(c) {
  let v = 0;
  for (let i = 0; i < 8; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 8; j++) if (c.ep[j] < c.ep[i]) smaller++;
    v += smaller * FACT[7 - i];
  }
  return v;
}
// Lehmer code of the 4 slice edges (cubies 8..11) in slots 8..11.
function slicePermOf(c) {
  let v = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (c.ep[8 + j] < c.ep[8 + i]) smaller++;
    v += smaller * FACT[3 - i];
  }
  return v;
}

// All six coordinates of a cube, as an array.
function coordsOf(c) {
  return [twistOf(c), flipOf(c), sliceOf(c), cornerPermOf(c), edgePermOf(c), slicePermOf(c)];
}

// Build a cube from one coordinate (other coordinates identity/zero).
// Used only to derive move tables: the move's effect on a coordinate
// depends only on that coordinate, so a coordinate-only cube is enough.
function cubeFromTwist(v) {
  const c = identityCube();
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; v = Math.floor(v / 3); }
  let s = 0; for (let i = 0; i < 7; i++) s += c.co[i];
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
function cubeFromFlip(v) {
  const c = identityCube();
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; v = Math.floor(v / 2); }
  let s = 0; for (let i = 0; i < 11; i++) s += c.eo[i];
  c.eo[11] = s % 2;
  return c;
}
function cubeFromSlice(v) {
  const c = identityCube();
  // Unrank: positions of the 8 U/D edges, colex order.
  const pos = [];
  let rem = v;
  for (let i = 8; i >= 1; i--) {
    let p = i - 1;
    while (Cnk[p + 1][i] <= rem) p++;
    pos.unshift(p);
    rem -= Cnk[p][i];
  }
  const udCubies = [0, 1, 2, 3, 4, 5, 6, 7];
  const sliceCubies = [8, 9, 10, 11];
  let ui = 0; let si = 0;
  for (let s = 0; s < 12; s++) {
    if (pos.includes(s)) c.ep[s] = udCubies[ui++];
    else c.ep[s] = sliceCubies[si++];
  }
  return c;
}
function permFromIndex(v, n) {
  const items = [];
  for (let i = 0; i < n; i++) items.push(i);
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = Math.floor(v / f);
    v %= f;
    out.push(items.splice(idx, 1)[0]);
  }
  return out;
}
function cubeFromCornerPerm(v) {
  const c = identityCube();
  c.cp = permFromIndex(v, 8);
  return c;
}
function cubeFromEdgePerm(v) {
  const c = identityCube();
  const p = permFromIndex(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function cubeFromSlicePerm(v) {
  const c = identityCube();
  const p = permFromIndex(v, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

// ---------------------------------------------------------------- move tables
// coordMove[k][coord][move] = coord after applying move. Coordinates 0-2
// (twist, flip, slice) use all 18 moves (phase 0); coordinates 3-5
// (corner/edge/slice permutations) use only the 10 phase-2 moves, because
// they are only meaningful inside G1. Built once at startup by applying
// each move to a coordinate-only cube.

const COORD_SIZES = [2187, 2048, 495, 40320, 40320, 24];
const COORD_BUILDERS = [cubeFromTwist, cubeFromFlip, cubeFromSlice, cubeFromCornerPerm, cubeFromEdgePerm, cubeFromSlicePerm];
const COORD_GETTERS = [twistOf, flipOf, sliceOf, cornerPermOf, edgePermOf, slicePermOf];

function buildMoveTables() {
  const tab18 = [null, null, null];
  const tab10 = [null, null, null, null, null, null];
  for (let k = 0; k < 3; k++) {
    const size = COORD_SIZES[k];
    const t = new Int32Array(size * 18);
    for (let v = 0; v < size; v++) {
      for (let m = 0; m < 18; m++) {
        const c = COORD_BUILDERS[k](v);
        applyMove(c, MOVES18[m]);
        t[v * 18 + m] = COORD_GETTERS[k](c);
      }
    }
    tab18[k] = t;
  }
  for (let k = 3; k < 6; k++) {
    const size = COORD_SIZES[k];
    const t = new Int32Array(size * 10);
    for (let v = 0; v < size; v++) {
      for (let m = 0; m < 10; m++) {
        const c = COORD_BUILDERS[k](v);
        applyMove(c, MOVES10[m]);
        t[v * 10 + m] = COORD_GETTERS[k](c);
      }
    }
    tab10[k] = t;
  }
  return { tab18, tab10 };
}

// ---------------------------------------------------------------- pruning tables
// BFS depth from the solved coordinate (0) under the coordinate's moves.
function buildPruningTable(moveTab, size, nMoves) {
  const prun = new Int8Array(size).fill(-1);
  prun[0] = 0;
  let depth = 0;
  let frontier = [0];
  while (frontier.length > 0) {
    depth++;
    const next = [];
    for (const v of frontier) {
      for (let m = 0; m < nMoves; m++) {
        const w = moveTab[v * nMoves + m];
        if (prun[w] < 0) { prun[w] = depth; next.push(w); }
      }
    }
    frontier = next;
  }
  return prun;
}

// BFS pruning table over a PAIR of coordinates (index = x * sizeY + y).
// Pair tables are much stronger than single-coordinate tables: for
// phase 1, (flip,slice) and (twist,slice) jointly reach depth ~9-10,
// while the single tables only reach ~6-7. This is what makes the
// phase-1 enumeration affordable at the true phase-1 depth (9-10).
function buildPairPruningTable(tabX, sizeX, tabY, sizeY, numMoves) {
  const total = sizeX * sizeY;
  const dist = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0; let tail = 0;
  dist[0] = 0; queue[tail++] = 0;
  let maxD = 0;
  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx];
    const x = Math.floor(idx / sizeY); const y = idx % sizeY;
    for (let m = 0; m < numMoves; m++) {
      const nx = tabX[x * numMoves + m];
      const ny = tabY[y * numMoves + m];
      const nidx = nx * sizeY + ny;
      if (dist[nidx] === -1) {
        dist[nidx] = d + 1;
        if (d + 1 > maxD) maxD = d + 1;
        queue[tail++] = nidx;
      }
    }
  }
  return { dist, maxD, filled: tail };
}

// ---------------------------------------------------------------- search
// Two-phase search. The phases are searched separately, which is what
// makes the pruning effective: phase 1 is bounded by its own small depth
// (distance to G1), phase 2 by its own depth. A single IDA* over the
// total depth would barely prune in the upper levels, because the
// phase-1 heuristic only bounds the distance to G1.
//
//   enumG1: DFS over phase-1 moves to depth d1, yielding each G1 state
//           reached (first entry per branch), with a node cap.
//   dfs1:   IDA* inside G1 over the three phase-2 coordinates.
//   solveCube: pass 1 finds a first solution; pass 2 tries shorter totals.

const SEARCH = {
  tab10: null, prun: null, prunSF: null, prunST: null, prunCS: null, prunES: null,
  nodes: 0, cap: 0, aborted: false,
};

function initTables() {
  if (SEARCH.tab10) return;
  const { tab18, tab10 } = buildMoveTables();
  const prun = [
    buildPruningTable(tab18[0], 2187, 18),
    buildPruningTable(tab18[1], 2048, 18),
    buildPruningTable(tab18[2], 495, 18),
    buildPruningTable(tab10[3], 40320, 10),
    buildPruningTable(tab10[4], 40320, 10),
    buildPruningTable(tab10[5], 24, 10),
  ];
  SEARCH.tab10 = tab10;
  SEARCH.prun = prun;
  // Pair tables for the phase-1 heuristic (stronger than single tables).
  SEARCH.prunSF = buildPairPruningTable(tab18[1], 2048, tab18[2], 495, 18).dist;
  SEARCH.prunST = buildPairPruningTable(tab18[0], 2187, tab18[2], 495, 18).dist;
  // Pair tables for the phase-2 heuristic.
  SEARCH.prunCS = buildPairPruningTable(tab10[3], 40320, tab10[5], 24, 10).dist;
  SEARCH.prunES = buildPairPruningTable(tab10[4], 40320, tab10[5], 24, 10).dist;
}

// Phase-1 heuristic: distance to G1, from the two pair tables.
function h1(tw, fl, sl) {
  const a = SEARCH.prunSF[fl * 495 + sl];
  const b = SEARCH.prunST[tw * 495 + sl];
  return a > b ? a : b;
}

// Phase-2 heuristic: distance to solved inside G1, from the two pair tables.
function h2(corner, edge, slicePerm) {
  const a = SEARCH.prunCS[corner * 24 + slicePerm];
  const b = SEARCH.prunES[edge * 24 + slicePerm];
  return a > b ? a : b;
}

// Phase 1 (inside G1): coords are [cornerPerm, edgePerm, slicePerm].
// Returns the move-name list when solved, null otherwise.
function dfs1(state, depth, target, lastFace, path) {
  if (SEARCH.aborted) return null;
  if (++SEARCH.nodes > SEARCH.cap) { SEARCH.aborted = true; return null; }
  if (state[0] === 0 && state[1] === 0 && state[2] === 0) return path.slice();
  if (depth >= target) return null;
  const rem = target - depth;
  if (h2(state[0], state[1], state[2]) > rem) return null;
  for (let m = 0; m < 10; m++) {
    const mv = MOVES10[m];
    if (mv.face === lastFace) continue;
    const ns = [
      SEARCH.tab10[3][state[0] * 10 + m],
      SEARCH.tab10[4][state[1] * 10 + m],
      SEARCH.tab10[5][state[2] * 10 + m],
    ];
    path.push(mv.name);
    const r = dfs1(ns, depth + 1, target, mv.face, path);
    path.pop();
    if (r) return r;
    if (SEARCH.aborted) return null;
  }
  return null;
}

// Enumerate G1 states reachable in at most d1 phase-1 moves.
// Calls onG1(cube, path) for each state found, at most maxStates times.
// Returns the number of states yielded. Nodes counted in SEARCH.nodes.
function enumG1(cube, d1, maxStates, onG1) {
  let yielded = 0;
  function rec(c, depth, lastFace, path) {
    if (SEARCH.aborted || yielded >= maxStates) return;
    if (++SEARCH.nodes > SEARCH.cap) { SEARCH.aborted = true; return; }
    const tw = twistOf(c); const fl = flipOf(c); const sl = sliceOf(c);
    if (tw === 0 && fl === 0 && sl === 0) {
      yielded++;
      onG1(c, path.slice());
      return; // do not extend a branch that already reached G1
    }
    if (depth >= d1) return;
    const rem = d1 - depth;
    if (h1(tw, fl, sl) > rem) return;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES18[m];
      if (mv.face === lastFace) continue;
      const nc = cloneCube(c);
      applyMove(nc, mv);
      path.push(mv.name);
      rec(nc, depth + 1, mv.face, path);
      path.pop();
      if (SEARCH.aborted || yielded >= maxStates) return;
    }
  }
  if (isSolved(cube)) { yielded++; onG1(cube, []); return yielded; }
  rec(cube, 0, -1, []);
  return yielded;
}

// Try phase 2 on one G1 state, increasing depth, within a node cap that
// is shared across the depth iterations. Returns the full move list
// (prefix + phase-2 moves) or null.
function tryPhase2(g1cube, prefix, maxD2, cap) {
  const state = [cornerPermOf(g1cube), edgePermOf(g1cube), slicePermOf(g1cube)];
  const lb2 = h2(state[0], state[1], state[2]);
  const lastFace = prefix.length ? MOVES18.find((m) => m.name === prefix[prefix.length - 1]).face : -1;
  SEARCH.nodes = 0; SEARCH.cap = cap; SEARCH.aborted = false;
  for (let d2 = lb2; d2 <= maxD2; d2++) {
    const r = dfs1(state.slice(), 0, d2, lastFace, []);
    if (r) return prefix.concat(r);
    if (SEARCH.aborted) return null;
  }
  return null;
}

// Solve one cube (facelet string). Returns the move list.
// nodeBudget bounds all the work for this cube (deterministic).
function solveCube(facelets, nodeBudget) {
  initTables();
  const cube = faceletToCube(facelets);
  if (isSolved(cube)) return [];
  let best = null;
  let spent = 0;
  const lb1 = h1(twistOf(cube), flipOf(cube), sliceOf(cube));

  // Pass 1: first solution. d1 from lb1 upward; a few G1 states per d1;
  // phase 2 to increasing depth with a per-state cap.
  // True phase-1 depth for 16-18 move scrambles is typically 9-10
  // (verified against cubejs), but a few need 11 (rarely 12), so d1 runs to 12.
  // Finding ANY solution outranks improving one, so pass 1 may spend the
  // whole budget; pass 2 only uses what is left.
  // Two sub-passes: A sweeps every d1 with a modest per-state cap (most
  // solvable states need well under it); B retries the states that hit
  // the cap, with a bigger cap. B runs only after A, so a few hard states
  // at a low d1 cannot eat the budget before higher d1 is tried.
  const abortedStates = [];
  outer: for (let d1 = lb1; d1 <= 12 && !best; d1++) {
    if (nodeBudget - spent < 100000) break;
    const d1Cap = d1 >= 11 ? 3000000 : d1 >= 9 ? 1500000 : 200000;
    SEARCH.nodes = 0; SEARCH.cap = Math.min(d1Cap, nodeBudget - spent); SEARCH.aborted = false;
    const states = [];
    enumG1(cloneCube(cube), d1, 30, (g1, path) => states.push([g1, path]));
    spent += SEARCH.nodes;
    const enumAborted = SEARCH.aborted;
    for (const [g1, path] of states) {
      if (nodeBudget - spent < 50000) break outer;
      const r = tryPhase2(g1, path, 14, Math.min(200000, nodeBudget - spent));
      spent += SEARCH.nodes;
      if (r) { best = r; break outer; }
      if (SEARCH.aborted) abortedStates.push([g1, path]);
    }
    if (states.length === 0 && enumAborted) break;
  }
  if (!best) {
    for (const [g1, path] of abortedStates.slice(0, 10)) {
      if (nodeBudget - spent < 200000) break;
      const r = tryPhase2(g1, path, 14, Math.min(1000000, nodeBudget - spent));
      spent += SEARCH.nodes;
      if (r) { best = r; break; }
    }
  }
  if (!best) return null;

  // Pass 2: improve. Try shorter totals with the remaining budget.
  let remaining = nodeBudget - spent;
  for (let total = best.length - 1; total >= lb1 && remaining > 30000; total--) {
    let improved = false;
    for (let d1 = Math.max(lb1, total - 14); d1 <= Math.min(12, total) && remaining > 30000; d1++) {
      const d2 = total - d1;
      SEARCH.nodes = 0; SEARCH.cap = d1 >= 11 ? 2000000 : d1 >= 9 ? 1000000 : 150000; SEARCH.aborted = false;
      const states = [];
      enumG1(cloneCube(cube), d1, 40, (g1, path) => states.push([g1, path]));
      const enumNodes = SEARCH.nodes;
      remaining -= enumNodes; spent += enumNodes;
      for (const [g1, path] of states) {
        if (remaining <= 20000) break;
        SEARCH.nodes = 0; SEARCH.cap = Math.min(remaining, 120000); SEARCH.aborted = false;
        const lastFace = path.length ? MOVES18.find((m) => m.name === path[path.length - 1]).face : -1;
        const state = [cornerPermOf(g1), edgePermOf(g1), slicePermOf(g1)];
        const r = dfs1(state.slice(), 0, d2, lastFace, []);
        const used = SEARCH.nodes;
        remaining -= used; spent += used;
        if (r) { best = path.concat(r); improved = true; break; }
        if (SEARCH.aborted) break;
      }
      if (improved) break;
    }
    if (!improved) {
      // No shorter solution at this total; keep trying shorter ones only
      // while budget remains (the loop continues to total-1).
    }
  }
  return best;
}

// ---------------------------------------------------------------- main
// Node budget per cube. Calibrated so 10 cubes finish well inside the
// grader's 60 s wall on one CPU (measured locally, see README).
const NODES_PER_CUBE = 4000000;

function argValue(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1];
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}

function main() {
  const inputDir = argValue('input', '/input');
  const outputDir = argValue('output', '/output');
  const ids = readdirSync(inputDir).filter((d) => /^i\d{3}$/.test(d)).sort();
  if (ids.length === 0) throw new Error('no instances under ' + inputDir);
  for (const id of ids) {
    const cubeFile = join(inputDir, id, 'cube.txt');
    if (!existsSync(cubeFile)) throw new Error('missing ' + cubeFile);
    const facelets = readFileSync(cubeFile, 'utf8');
    const solution = solveCube(facelets, NODES_PER_CUBE);
    if (!solution) throw new Error('no solution found for ' + id);
    const outDir = join(outputDir, id);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'solution.txt'), solution.join(' ') + '\n', 'utf8');
  }
}

// Run main only when executed directly (node main.ts), not when imported
// by a test harness.
if (process.argv[1] && process.argv[1].endsWith('main.ts')) main();

export {
  solveCube, faceletToCube, cubeToFacelet, applyMove, applyQuarter,
  identityCube, cloneCube, isSolved, coordsOf, initTables, MOVES18, MOVES10,
  dfs1, enumG1, tryPhase2, SEARCH, twistOf, flipOf, sliceOf, cornerPermOf, edgePermOf, slicePermOf,
};
