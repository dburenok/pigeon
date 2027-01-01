"""python train/train.py P H out.net data-prefix [more prefixes]: fit the evaluation net to self-play results."""
import sys, glob, json, subprocess, numpy as np, torch, torch.nn as nn, time, os
P, H, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
LAM, EPOCHS = float(os.environ.get('LAM', .6)), int(os.environ.get('EPOCHS', 12))
R = P * 10 + 8; N = 121
raw = np.concatenate([np.fromfile(f, np.uint8).reshape(-1, R) for p in sys.argv[4:] for f in sorted(glob.glob(p + '.*'))])
rot = np.array(json.loads(subprocess.check_output(['node', '-e', f"const G=require('{os.path.dirname(os.path.abspath(__file__))}/../src/engine.js');console.log(JSON.stringify([G.modes[{P}].rot.map(r=>[...r]),[...G.MIRROR]]))"]))[0]).astype(np.int64)
mirror = np.array(json.loads(subprocess.check_output(['node', '-e', f"console.log(JSON.stringify([...require('{os.path.dirname(os.path.abspath(__file__))}/../src/engine.js').MIRROR]))"]))).astype(np.int64)
rng = np.random.default_rng(1)
# hold out whole blocks so positions of one game stay on one side
block = (np.arange(len(raw)) // 2000); val = rng.random(block.max() + 1)[block] < .04
pos, stm, win = raw[:, :P*10].astype(np.int64), raw[:, P*10].astype(np.int64), raw[:, P*10+1].astype(np.int64)
score = raw[:, P*10+4:P*10+8].copy().view(np.float32)[:, 0]
feats = np.zeros((len(raw), P, P*10), np.int16)            # [pos, perspective q, features]
for q in range(P):
    for p in range(P):
        feats[:, q, p*10:p*10+10] = ((p - q) % P) * N + rot[q][pos[:, p*10:p*10+10]]
head = np.stack([(q - stm) % P for q in range(P)], 1)
dev = 'cpu'; torch.set_num_threads(int(os.environ.get('THREADS', 6)))
F, HD, ST, WN, SC = [torch.from_numpy(a) for a in (feats, head, stm, win, score)]
# left-right mirror; with three players it also swaps the two opponents and (approximately) the turn order
flip = torch.from_numpy(np.concatenate([mirror + (-s % P)*N if P == 3 else mirror + s*N for s in range(P)]))
class Net(nn.Module):
    def __init__(s):
        super().__init__()
        s.W = nn.EmbeddingBag(P*N, H, mode='sum'); s.psq = nn.EmbeddingBag(P*N, 1, mode='sum')
        nn.init.normal_(s.W.weight, 0, .08); nn.init.zeros_(s.psq.weight)
        s.B = nn.Parameter(torch.full((H,), .4) + torch.randn(H)*.2); s.V = nn.Parameter(torch.randn(P, H)*.02); s.hb = nn.Parameter(torch.zeros(P))
    def forward(s, f, hd):
        b = f.reshape(-1, f.shape[-1]); h = hd.reshape(-1)
        a = (s.W(b) + s.B).clamp(0, 1) ** 2
        return ((a * s.V[h]).sum(1) + s.psq(b)[:, 0] + s.hb[h]).reshape(-1, P)
net = Net()
INIT = os.environ.get('INIT')                              # 'hand' or a .net file to start from
if INIT:
    js = f"const L=require('{os.path.dirname(os.path.abspath(__file__))}/lib.js'),n=L.loadNet('{INIT}',{P});console.log(JSON.stringify([n.H,[...n.psq],[...n.hb],[...n.W],[...n.B],[...n.V]]))"
    h0, psq, hb, W0, B0, V0 = json.loads(subprocess.check_output(['node', '-e', js], cwd=os.getcwd()))
    with torch.no_grad():
        net.psq.weight[:, 0] = torch.tensor(psq); net.hb[:] = torch.tensor(hb)
        if h0 == H: net.W.weight[:] = torch.tensor(W0).reshape(P*N, H); net.B[:] = torch.tensor(B0); net.V[:] = torch.tensor(V0).reshape(P, H)
def loss_of(ix, train):
    f = F[ix].long()
    h = HD[ix]
    if train and torch.rand(()) < .5:
        f = flip[f]
        if P == 3: h = -h % 3
    v = net(f, h); lp = torch.log_softmax(v, 1); me = lp.gather(1, ST[ix, None])[:, 0]
    w = WN[ix]; known = w < P                                # 255: mixed-strength game, learn from the search only
    res = -lp.gather(1, w.clamp(max=P-1)[:, None])[:, 0]
    t = torch.sigmoid(SC[ix]); rest = torch.log(-torch.expm1(me.clamp(max=-1e-6)))
    sc = -(t * me + (1 - t) * rest)
    return torch.where(known, (1 - LAM) * res + LAM * sc, sc).mean(), res[known].mean(), (v.argmax(1) == w)[known].float().mean()
tr = torch.from_numpy(np.flatnonzero(~val)); va = torch.from_numpy(np.flatnonzero(val))
BS = 4096; steps = EPOCHS * (len(tr) // BS); opt = torch.optim.AdamW(net.parameters(), 2e-3, weight_decay=float(os.environ.get('WD', 1e-4)))
sched = torch.optim.lr_scheduler.OneCycleLR(opt, 5e-3, total_steps=steps + 1, pct_start=.1)
t0 = time.time()
for ep in range(EPOCHS):
    perm = tr[torch.randperm(len(tr))]
    for i in range(0, len(perm) - BS + 1, BS):
        l, _, _ = loss_of(perm[i:i+BS], True); opt.zero_grad(); l.backward(); opt.step(); sched.step()
        with torch.no_grad(): net.W.weight.clamp_(-1.9, 1.9)
    if ep % 4 == 3 or ep == EPOCHS - 1:
        with torch.no_grad(): m = [torch.stack([x if torch.is_tensor(x) else torch.tensor(x) for x in loss_of(c, False)]) for c in va.split(20000)]
        m = torch.stack(m).mean(0); print(f'  ep {ep+1} val loss {m[0]:.4f} result-loss {m[1]:.4f} picks winner {m[2]*100:.1f}%  {time.time()-t0:.0f}s', flush=True)
with open(out, 'wb') as f:
    np.array([P, H], np.int32).tofile(f)
    for a in (net.W.weight, net.B, net.psq.weight[:, 0], net.V, net.hb): a.detach().numpy().astype(np.float32).tofile(f)
print('saved', out, len(raw), 'positions')
