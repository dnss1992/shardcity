// Inside each copy of a write index: indexing buffer, translog, refresh into segments, tiered merges, flush, merge throttling.
import type { Engine } from './engine';
import { ST } from './types';
import { serving } from './load';

export function lucTick(E: Engine, dt: number) {
  if (E.wcDirty) { E.wc = E.copies.filter((c) => c.luc && !c.dead); E.wcDirty = false }
  const cfg = E.cfg, budget = new Map<number, number>(), behind = new Set<number>();
  for (const c of E.wc) {
    if (c.dead || c.n < 0 || c.st === ST.U || !c.luc) continue; const n = E.nodes[c.n]; if (!serving(n)) continue; const L = c.luc;
    const rate = c.ix.rate[c.sh], g = rate * (c.ix.tpl?.docBytes || 500) / 1e9;
    L.buf += g * dt; L.tlog += g * dt; L.seq += Math.round(rate * dt);
    const refresh = c.ix.tpl ? c.ix.tpl.refresh : 1;
    const forced = L.buf > Math.max(.05, n.heapGB * .1 / Math.max(1, n.cs.size));
    if (refresh > 0) L.rT += dt;
    if ((refresh > 0 && L.rT >= refresh) || forced) {
      const k = refresh > 0 ? Math.max(1, Math.floor(L.rT / refresh)) : 1; if (refresh > 0) L.rT -= Math.min(L.rT, k * refresh);
      if (L.buf > 1e-7) { const parts = Math.min(k, 3); for (let i = 0; i < parts; i++) L.segs.push(L.buf / parts); L.buf = 0; L.refreshes += k; L.refSeq = L.seq; if (E.spec.mode === 'serverless') L.tlog = 0 }
    }
    if (E.spec.mode === 'stateful' && L.tlog >= cfg.flushGB) { L.tlog = 0; L.flushes++ }
    // merge I/O credit per node accrues with time (so a large merge can happen once enough has built up) and is capped
    let b = budget.has(c.n) ? budget.get(c.n)! : (n.mc = Math.min(cfg.maxSegGB * 1.2, n.mc + .25 * dt / (n.svcMul * n.slow)));
    const half = cfg.maxSegGB / 2; let merges = 0;
    while (merges < 6) {
      let small = 0; for (const s of L.segs) if (s < half) small++;
      if (small < cfg.segTier) break;
      L.segs.sort((a, x) => a - x); let sum = 0, k = 0; while (k < L.segs.length && k < cfg.segTier && L.segs[k] < half && sum + L.segs[k] <= cfg.maxSegGB) { sum += L.segs[k]; k++ }
      if (k < 2 || sum > b) break; b -= sum; L.segs = L.segs.slice(k); L.segs.push(sum * .97); L.merging = 1.5; merges++;
    }
    budget.set(c.n, b); n.mc = b; if (L.merging > 0) L.merging -= dt;
    let small = 0; for (const s of L.segs) if (s < half) small++; if (small >= cfg.segTier * 2.2) behind.add(c.n);
    if (L.segs.length > 80) L.segs.splice(0, L.segs.length - 80);
  }
  for (const n of E.nodes) { const th = behind.has(n.i); if (th !== n.throttle) { n.throttle = th; if (th) E.once('thr', `${n.name}: now throttling indexing, merges are falling behind`, 'warn', 30) } }
}
