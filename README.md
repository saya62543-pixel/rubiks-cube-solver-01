[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/saya62543-pixel/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/saya62543-pixel/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver — make.fun bounty rubiks-cube-solver-01-run-20261206

An original implementation of Herbert Kociemba's two-phase algorithm, written
from scratch for this bounty. It solves each scrambled 3x3x3 cube in about
20 moves on the practice set (practice score 649,939; house baseline 585,405).

## How it works

- **Cubie model.** Corners (permutation + orientation) and edges (permutation +
  orientation), with the facelet string parsed in Kociemba's order (U, R, F, D,
  L, B). The six face turns are the task's move spec.
- **Phase 1** drives the cube into the subgroup H (corners and edges oriented,
  UD-slice edges inside the slice) using any of the 18 moves. Its coordinates
  are corner twist (2187), edge flip (2048) and UD-slice (495).
- **Phase 2** solves the cube from inside H using only U/D quarter turns and
  half turns of every face. Its coordinates are corner permutation (40320),
  U/D edge permutation (40320) and slice permutation (24).
- **Pruning tables, generated at startup by BFS** — nothing is shipped as a
  lookup table, so the entry stays small (~23 KB). Phase 1 uses the joint
  (twist, flip) and (slice, flip) tables; phase 2 uses the joint
  (corner perm, slice perm) and (edge perm, slice perm) tables, which are much
  stronger than the three separate tables (about a 20x node reduction).
- **Search.** Phase-1 solutions are enumerated once per depth and cached
  (each with its phase-2 start coordinates and lower bound); every total depth
  then reuses them instead of re-exploring the phase-1 trees. Total solution
  length is searched in increasing order, so the first solution found is the
  shortest reachable from the stored phase-1 solutions. A rescue pass with
  generous budgets runs if the stored solutions hold no completion, so every
  cube always gets a valid solving sequence.

## Determinism

The search is budgeted purely by node counts — no clock reads, no randomness,
no environment-dependent variation. Two runs on the same input produce
byte-identical outputs (verified with `diff -r`).

## Run

```
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Reads `<input>/<id>/cube.txt` for each instance and writes
`<output>/<id>/solution.txt` (moves space-separated, trailing newline).
Node 22+ (erasable TypeScript only; plain JavaScript in a `.ts` file, only
`node:fs` / `node:path` imports). No network, no files outside the input,
output and the program itself.

## Practice result

| instance | length | points |
|----------|--------|--------|
| i001 | 21 | 664,399 |
| i002 | 20 | 592,000 |
| i003 | 20 | 650,000 |
| i004 | 21 | 555,556 |
| i005 | 19 | 767,313 |
| i006 | 20 | 592,000 |
| i007 | 21 | 664,399 |
| i008 | 18 | 755,556 |
| i009 | 20 | 650,000 |
| i010 | 21 | 608,163 |

Score **649,939** (10/10 answered, all valid), wall time ~8 s for the whole
set on this machine (grader limit 60 s).
