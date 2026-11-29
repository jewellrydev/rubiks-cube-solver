# Rubik's Cube Solver

A Kociemba two-phase solver for the 3x3x3 Rubik's Cube, written from scratch
in a single file (`main.ts`, Node 22, standard library only, no dependencies).

## How it works

The solver works on the cubie model (corner/edge permutation + orientation)
parsed from the 54-letter Kociemba facelet string. It runs Herbert Kociemba's
two-phase algorithm:

- **Phase 1** searches (IDA\*) for a short sequence that brings the cube into
  the subgroup G1 — all corners and edges oriented and the E-slice edges in
  the E-slice — guided by BFS pruning tables over the twist (2187), flip
  (2048) and slice (495) coordinates, tightened by pair tables over
  (twist, flip), (twist, slice) and (flip, slice) that give the exact
  distance to solve each pair of coordinates jointly.
- **Phase 2** searches inside G1 with the restricted move set
  (U, U', U2, D, D', D2, R2, L2, F2, B2), guided by BFS pruning tables over
  the corner permutation (40320), UD-edge permutation (40320) and E-slice
  permutation (24) coordinates, tightened by pair tables over (corner perm,
  slice perm) and (UD-edge perm, slice perm).

All coordinate move tables and pruning tables are generated at runtime in
memory — the repository ships no lookup tables. To find short solutions the
solver collects many phase-1 solutions at the minimal depth (and a few
deeper), sampling with six rotated move orders so the tickets cover the
whole solution space, and runs phase 2 on each, keeping the shortest
complete solution. Search budgets are node counts, never the wall clock, so
two runs on the same set produce byte-identical outputs. Every solution is
replayed on the parsed cube and asserted solved before it is written.

## Running it locally

```sh
MAKEFUN_INPUT_DIR=<dir with i001..i010/cube.txt> \
MAKEFUN_OUTPUT_DIR=<output dir> \
node main.ts
```

It writes `<output dir>/<id>/solution.txt` for every instance found, creating
each output directory. One run answers the whole set of 10 cubes well inside
the 60-second wall budget.

## Practice score

Practice set (kit's `practice/`, 10 cubes), scored by the kit's own scorer
(`grade-local --driver process`): **662,198 of 1,000,000**, all 10 instances
answered and passed, two executions byte-identical. Per-cube move counts:
i001 16, i002 20, i003 20, i004 21, i005 19, i006 20, i007 20, i008 19,
i009 20, i010 20. The house baseline (make.fun's two-phase 1.0.0) scores
564,967 on the same set, so this entry beats it by 97,231 points. One run
takes about 11 seconds on this machine, well inside the 60-second budget.
