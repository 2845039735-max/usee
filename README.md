# Rubik's Cube Solver

<!-- SUBMIT-TIME NOTE: replace OWNER and REPO below with the real GitHub
owner and repository name before submitting; the gate refuses badge URLs
that still hold placeholders. -->

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/OWNER/REPO/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/OWNER/REPO/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver"
bounty. One program, Node 22 standard library only, no network, no wall
clock, deterministic: the same inputs always produce the same outputs.

It answers 10 scrambled cubes (16–18 random face turns each) in well under
the 60-second wall, scoring strictly above the house two-phase baseline by
finding short solutions — typically 20–22 moves, against a par of 14–16.

## How it works

Kociemba two-phase search, with the phases searched separately so the
pruning tables are effective:

- **Phase 1** — reach the subgroup G1 (all edges oriented, all corners
  oriented, slice edges in the slice). Coordinates are twist (2187), flip
  (2048) and slice (495). The heuristic is the max of two *pair* pruning
  tables, (flip, slice) and (twist, slice), which reach depth 9; single
  tables only reach 6–7 and are too weak at the true phase-1 depth of
  9–10 (a few cubes need 11–12). Phase-1 states are enumerated by DFS to
  depth d1, and each G1 state is handed to phase 2.
- **Phase 2** — solve inside G1 using only the 10 G1 moves
  (U, U2, U', R2, F2, D, D2, D', L2, B2). Coordinates are corner
  permutation (40320), edge permutation (40320) and slice permutation
  (24). The heuristic is the max of two pair tables, (corner, slice) and
  (edge, slice), which cut the phase-2 search ~20× versus single tables.
- **Budget** — a fixed node budget per cube (4,000,000 node visits),
  counted deterministically. Pass 1 finds a first solution and may spend
  the whole budget doing so (a solution outranks improving one); pass 2
  then tries shorter totals with what is left. No wall clock, no file
  reads outside the inputs, no randomness — byte-identical output on
  repeat runs.

## Run it

```sh
node main.ts --input /input --output /output
```

The harness runs `node /bot/main.ts` with Node 22, standard library only.
Input is `/input/i001…i010/cube.txt` (one 54-letter facelet string each,
Kociemba order, faces U R F D L B). Output is `/output/<id>/solution.txt`
per instance: a whitespace-separated move list (half-turn metric,
≤ 1,024 bytes). Defaults are `/input` and `/output`; the flags
`--input <dir>` and `--output <dir>` override them (also `--input=<dir>`).

Local check on 10 seeded scrambles:

```sh
node --experimental-strip-types main.ts --input test-input --output test-output
```

(The harness runs it as `node /bot/main.ts`, where `.ts` is treated as a
plain script; `--experimental-strip-types` is only needed when running
the file directly with a local Node that enforces the extension.)

## Validation

- Move cubes, facelet round-trip and the six coordinates were verified
  against the `cubejs` reference implementation (MIT): 0 mismatches.
- 115 seeded 16–18-move scrambles (five seeds): 115/115 solved,
  replay-verified (every solution applied back to its scramble returns
  the solved cube). Mean solution length ≈ 21 moves; mean per-instance
  score ≈ 620/1000 (par 14–16); ~3.4 s per cube locally, ~37 s for
  10 cubes including the one-off table build (~3 s). On the same
  10 cubes the `cubejs` reference averages 21.9 moves, so this solver
  beats the house two-phase baseline by about 1 move per cube.

## Files

- `main.ts` — the whole solver (model, move/pruning tables, two-phase
  search, CLI). No dependencies.
- `README.md`, `LICENSE` (MIT).

---

<sub>Entered on [make.fun](https://make.fun/?ref=calm-meteor-55-8956&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
