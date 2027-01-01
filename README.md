# Pigeon

A Chinese checkers coach with its own engine, for 2 and 3 players. Open `pigeon.html` in a browser. It needs no install and no internet.

- **Show me** draws the best move before you play. **Test me** hides it, grades your move, and stops the game after a mistake so you can try again.
- Each opponent has its own strength slider, which you can move at any time, even while it is thinking.
- Options: show opponents' longest jump, let the coach play your side, enter opponents' moves yourself (to study a real game), coach thinking time.
- Space plays the best move, H gives a hint, U takes back, arrow keys look through the game.

## How it works

| File | What it does |
|---|---|
| `src/engine.js` | Rules, evaluation net, alpha-beta search. `simd.wat` is the source of its small WebAssembly part |
| `src/coach.js` | Endgame race solver, opponent levels, grades and explanations |
| `src/worker.js` | Runs the engine off the page. The coach and the opponents each get their own |
| `src/app.js`, `style.css`, `index.html` | The interface |
| `src/nets.json` | Which trained nets and search settings are in use |

## How strong it is

- Against `tt-pvs`, the strongest public non-JumpStar engine in [JumpStar's test kit](https://github.com/jphilleo/jumpstar-chinese-checkers-engine), under that kit's referee: 170 wins, 2 draws, 0 losses (100 ms a move).
- Against JumpStar on its website's unrated "Hard" level: 1 win, 3 losses. All four were close, but JumpStar is the stronger engine.
- Win chances assume both sides play about as well as Pigeon from here on.

With three players, each opponent is assumed to choose among the moves that look best for themselves, not to gang up on you.

## Working on it

```
node build.js                                    # pack src/ into pigeon.html
node --test                                      # rules, search, race solver, explanations
./train/loop.sh 2 a 4 600000 <net> 64            # self-play rounds; a new net is kept only if it wins its match
node train/match.js 2 240 -4 <netA> <netB>       # fixed-depth match (positive number = ms per move)
node train/calibrate.js 2 120 30                 # do the win chances match real results?
node train/levels.js 2 40                        # is each opponent level stronger than the last?
node train/ccp.js                                # Pigeon as an engine for JumpStar's public CCP referee
```

Training needs Python with PyTorch and NumPy. The app itself needs nothing.
