# Pigeon

A Chinese checkers coach with its own engine, for 2 and 3 players. Open `pigeon.html` in a browser. It needs no install and no internet.

- **Show me** draws the best move before you play. **Test me** hides it, grades your move, and stops the game after a mistake so you can try again.
- Each opponent has its own strength slider, which you can move at any time, even while it is thinking.
- Options: show opponents' longest jump, let the coach play your side, enter opponents' moves yourself (to study a real game), coach thinking time.
- Space plays the best move, H gives a hint, U takes back, arrow keys look through the game.

## How it works

| File                                    | What it does                                                                                     |
| --------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `src/engine.js`                         | Rules, evaluation net, alpha-beta search. `simd.wat` is the source of its small WebAssembly part |
| `src/coach.js`                          | Endgame race solver, opponent levels, grades and explanations                                    |
| `src/worker.js`                         | Runs the engine off the page. The coach and the opponents each get their own                     |
| `src/app.js`, `style.css`, `index.html` | The interface                                                                                    |
| `src/nets.json`                         | Which trained nets and search settings are in use                                                |

## How strong it is

- Against `tt-pvs`, the strongest public non-JumpStar engine in [JumpStar's test kit](https://github.com/jphilleo/jumpstar-chinese-checkers-engine), under that kit's referee: 170 wins, 2 draws, 0 losses (100 ms a move).
- Against JumpStar on its website's unrated "Hard" level: 1 win, 3 losses. All four were close, but JumpStar is the stronger engine.
- Win chances assume both sides play about as well as Pigeon from here on.

With three players, each opponent is assumed to choose among the moves that look best for themselves, not to gang up on you.

## Working on it

```bash
npm install            # only Prettier; the app itself has no dependencies
npm run build          # pack src/ into pigeon.html
npm test               # rules, search, race solver, explanations
npm run format         # Prettier
```

`pigeon.html` is the built app. It is checked in so that anyone can download that one file and play.

## Training

```bash
npm run train -- --players 3                 # runs until you press Ctrl-C
npm run train -- --players 2 --minutes 60    # or for a set time
```

Training needs Python with PyTorch and NumPy. It works in rounds of about 15 minutes: the best net plays itself, two
new nets learn from those games, and both have to play the best one. A new net replaces it, and the app is rebuilt,
only if it wins twice. Stopping is safe at any point. Progress is in `train/work/`, which is not checked in.

| Tool                                         | What it answers                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------- |
| `node train/match.js 3 240 20 <netA> <netB>` | Which net is stronger? (20 ms a move; a negative number sets a fixed depth) |
| `node train/calibrate.js 2 120 30`           | Do the win chances match real results?                                      |
| `node train/levels.js 2 40`                  | Is each opponent level stronger than the one below?                         |
| `node train/ccp.js`                          | Runs Pigeon under JumpStar's public referee                                 |
