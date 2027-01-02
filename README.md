# Pigeon

Chinese checkers engine and coach for 2 and 3 players. Vanilla JS, no runtime dependencies, works offline: open
`pigeon.html`.

## Engine

- **Search:** iterative-deepening PVS in a Web Worker, with a transposition table, killer/history ordering, LMR and
  multi-PV.
- **Eval:** one-hidden-layer net (2p 242→64, 3p 363→16) plus piece-square terms, run per player in a rotated frame.
  Incremental accumulators, WASM SIMD kernels (`src/simd.wat`) with a JS fallback.
- **3 players:** a separate engine (`src/shape.js`). A 4-layer, 32-channel hex-convolution net (49k weights) outputs move
  priors and a correction to the small net's win chances, and drives PUCT search in which each player maximizes their own
  value. Opponents below full strength, and browsers without WASM SIMD, use the small net with PVS.
- **2-player endgame:** once the sides have passed, a beam search counts the turns each needs.

**Rules:** adjacent hops only. A piece that lands in the goal stays there, even mid-chain. A full goal wins if at least
five of its pieces are yours.

## Strength

3 players: the shape engine won 63 of 96 games (65.6%) against the PVS engine at 1 s a move, seats split evenly.

2 players:

| Opponent                                                                                     | W–D–L   |                                    |
| -------------------------------------------------------------------------------------------- | ------- | ---------------------------------- |
| `tt-pvs` ([JumpStar test kit](https://github.com/jphilleo/jumpstar-chinese-checkers-engine)) | 170–2–0 | kit's referee, 100 ms, earlier net |
| JumpStar "Hard" ([web practice](https://chinesecheckers.ai/chinese-checkers-vs-computer))    | 1–0–3   | 1.2 s, Pigeon first each game      |

## Development

```bash
npm install      # Prettier only
npm run build    # src/ + nets/ -> pigeon.html (generated, don't edit)
npm test
npm run train -- --players 2 [--minutes 60]
```

Training needs PyTorch and NumPy. Each round runs self-play, fits two candidate nets to search score and game result,
and promotes one only if it beats the current net in two matches. Safe to interrupt; state is in `train/work/`.

`train/` also has `match.js` (net vs net), `calibrate.js` (win-chance accuracy), `levels.js` (opponent level spacing) and
`ccp.js` (adapter for JumpStar's referee).
