// Disk usage and the three watermarks: low stops allocation, high moves shards away, flood stage blocks writes.
import type { Engine } from './engine';

export function diskTick(E: Engine) {
  const N = E.nodes, cfg = E.cfg;
  for (const n of N) {
    if (n.group == null || !n.active) continue; let u = 0; for (const c of n.cs) u += E.copyDisk(c);
    if (E.fill.has(n.i) && n.up) n.extra = Math.max(0, Math.min(n.extra + n.cap * .02, n.cap * .995 - u - n.inGB));
    n.used = u + n.extra + n.inGB; n.disk = n.used / n.cap;
    if (n.group === 'search') n.cold = Math.max(0, n.cold - .04);
  }
  E.highNodes = [];
  if (E.spec.mode !== 'stateful' || !cfg.diskOn) { for (const ix of E.ix) if (ix.blocked) ix.blocked = false; return }
  const data = N.filter((n) => n.group && n.group !== 'frozen' && n.up && n.active);
  const lows = data.filter((n) => n.disk >= cfg.low).length, highs = data.filter((n) => n.disk >= cfg.high); E.highNodes = highs;
  if (lows) E.once('low', `low disk watermark [${Math.round(cfg.low * 100)}%] exceeded on ${lows} node${lows > 1 ? 's' : ''}: no new shard copies go there`, 'warn', 600);
  if (highs.length) E.once('high', `high disk watermark [${Math.round(cfg.high * 100)}%] exceeded on ${highs.length} node${highs.length > 1 ? 's' : ''}: shards will be relocated away`, 'warn', 600);
  const bl = new Set<any>(); for (const n of data) if (n.disk >= cfg.flood) n.cs.forEach((c) => bl.add(c.ix));
  const hi = new Set(highs.map((n) => n.i)); let nb = 0, rel = 0;
  for (const ix of E.ix) { if (ix.dead) continue;
    if (bl.has(ix) && !ix.blocked) { ix.blocked = true; nb++ }
    else if (ix.blocked && !bl.has(ix)) { let still = false; ix.copies.forEach((a) => a.forEach((c) => { if (c.n >= 0 && hi.has(c.n)) still = true })); if (!still) { ix.blocked = false; rel++ } } }
  if (nb) { E.say(`flood-stage watermark [${Math.round(cfg.flood * 100)}%]: ${nb} ind${nb > 1 ? 'ices' : 'ex'} with a shard on a full node got index.blocks.read_only_allow_delete; writes now fail with 429`, 'bad'); E.enqueue('settings', null) }
  if (rel) { E.say(`read-only block removed from ${rel} ind${rel > 1 ? 'ices' : 'ex'}: no copy is left on a node above the high watermark`, 'good'); E.enqueue('settings', null) }
}
