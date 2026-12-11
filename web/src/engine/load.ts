// Aggregate load model: who writes and searches where, how busy each node is, what gets rejected, and latency.
import type { Engine } from './engine';
import type { Copy, Index, Node } from './types';
import { ST } from './types';

const SVC: Record<string, number> = { hot: 3, warm: 6, cold: 12, frozen: 40, search: 4, index: 4 };
export const servable = (E: Engine, c: Copy) => c.n >= 0 && (c.st === ST.S || c.st === ST.R) && serving(E.nodes[c.n]) && (E.spec.mode === 'stateful' ? c.kind === 'data' : c.kind === 'search');
export const serving = (n: Node) => n.up && n.gc <= 0 && !n.partitioned;
export function inRange(E: Engine, ix: Index): boolean {
  const r = E.spec.workload.range; if (r === 'all') return true; const span = r === '24h' ? 86400 : 2592000;
  return ix.write || E.t - ix.rolledAt < span;
}
export function computeLoad(E: Engine, dt: number) {
  const N = E.nodes, m = E.m, Z = E.spec.zones.length, w = E.spec.workload;
  for (const n of N) { n.wl = 0; n.sl = 0; n.rej = 0; n.ws = 0 }
  const base = w.ingestDocs * E.surge;
  const amp = w.retry === 'aggressive' ? 1 + 3 * E.retryF : w.retry === 'backoff' ? 1 + .4 * E.retryF : 1;
  let R = base * amp; m.retryAmp = amp;
  // ingest pipeline capacity
  let pipeRej = 0;
  if (E.spec.mode === 'stateful' && w.pipeline !== 'none') {
    const pipe = E.spec.pipelines.find((p) => p.name === w.pipeline); const us = pipe ? pipe.processors.reduce((a, p) => a + p.costUs, 0) : 0;
    const ing = N.filter((n) => n.ingest && serving(n)); const cap = us > 0 ? ing.reduce((a, n) => a + E.spec.pools[n.pool].hw.cores, 0) * 1e6 / us * .7 : Infinity;
    if (!ing.length) pipeRej = R; else if (R > cap) pipeRej = R - cap;
    for (const n of ing) n.wl = Math.min(R, cap) / ing.length;
  }
  const repl = new Float64Array(Z * Z), zw = new Float64Array(Z); let unavail = 0, blocked = 0; const Rin = R - pipeRej;
  for (const st of E.streams) {
    const wi = st.wi; if (!wi || wi.dead) continue; const Rs = Rin * st.w, skew = st.tpl.skew;
    for (let sh = 0; sh < wi.P; sh++) {
      const r = skew > 0 && wi.P > 1 ? (sh === 0 ? Rs * skew : Rs * (1 - skew) / (wi.P - 1)) : Rs / wi.P; wi.rate[sh] = r;
      if (wi.blocked) { blocked += r; continue }
      const cs = wi.copies[sh]; let pr: Copy | null = null;
      for (const c of cs) if (c.p && c.kind !== 'search' && (c.st === ST.S || c.st === ST.R) && serving(N[c.n])) { pr = c; break }
      if (!pr) { unavail += r; continue }
      const pz = N[pr.n].zone; zw[pz] += r;
      for (const c of cs) { if (c.kind === 'search' || c.n < 0 || c.st === ST.U) continue; const n = N[c.n]; if (!serving(n)) continue; n.wl += r; if (c.st === ST.R && c.to >= 0) N[c.to].wl += r; if (c !== pr) repl[pz * Z + n.zone] += r }
      wi.sz[sh] += r * st.tpl.docBytes / 1e9 * dt;
    }
  }
  let excess = 0, wq = 0, wn = 0;
  for (const n of N) {
    if (n.group == null || n.group === 'search') { n.wu = 0; continue }
    if (!serving(n) || !n.active) { n.wu = 0; continue }
    const cap = n.capW * (n.throttle ? .6 : 1) / n.slow; n.wu = n.wl / Math.max(1, cap);
    if (n.wl > cap) { n.rej = n.wl - cap; excess += n.rej }
    if (n.wl > 0) { wq += 1 / (1 - Math.min(.9, n.wu)); wn++ }
  }
  const rejDocs = Math.min(Math.max(0, Rin - unavail - blocked), excess * (E.spec.mode === 'stateful' ? .55 : 1)) + pipeRej;
  m.R = R; m.ack = Math.max(0, R - unavail - blocked - rejDocs); m.rejW = (rejDocs + blocked) / w.bulkDocs; m.r503 = unavail / w.bulkDocs; m.unavail = unavail; m.blockedDocs = blocked;
  E.retryF = R > 0 ? Math.min(1, (rejDocs + blocked + unavail) / R) : 0;
  const durab = E.streams.some((s) => s.tpl.durability === 'request') ? 1.6 : .2;
  m.wlat = 2 + (wn ? wq / wn : 1) * 2.5 + (E.spec.mode === 'stateful' ? 1.2 + durab * 2 : 25);
  (E as any).repl = repl; (E as any).zw = zw;
  searchLoad(E);
  m.rej = m.rejW + m.rejS;
  // heap and GC pressure
  const qps = m.Q;
  for (const n of N) {
    if (n.group != null) {
      let shardMB = 0; for (const c of n.cs) shardMB += (c.ix.tier === 'frozen' ? .05 : .3) + c.ix.fields * .0015;
      const aggs = E.spec.workload.aggs === 'high_card' ? Math.min(.4, n.sl / Math.max(1, qps) * .004) : 0;
      n.heap = Math.min(1.2, .22 + shardMB / (n.heapGB * 1024) + Math.min(1.2, n.wu) * .15 + Math.min(1.2, n.su) * .1 + (n.recIn + n.recOut) * .02 + aggs);
      if (n.heap > E.cfg.brTotal && serving(n)) { E.once('brk' + n.i, `${n.name}: heap ${Math.round(n.heap * 100)}% is past the parent circuit breaker; requests to it fail with 429 circuit_breaking_exception`, 'bad', 30) }
      if (n.heap > 1.02 && serving(n) && n.gc <= 0) { n.gc = E.cfg.detectHang + 8; E.say(`${n.name}: out of heap, the JVM is stuck in back-to-back full GCs`, 'bad') }
    } else if (n.coord) n.heap = m.cHeap; else if (n.master) n.heap = Math.min(.98, .2 + E.stateMB / (n.heapGB * 1024) * 3 + E.q.length * .00002);
    if (n.gc > 0) { n.gc -= dt; if (n.gc <= 0 && n.up) E.say(`${n.name}: GC pause over`, 'good') }
  }
}
function searchLoad(E: Engine) {
  const N = E.nodes, m = E.m, w = E.spec.workload, Q = w.searchQps * E.qMul, cfg = E.cfg;
  const K = w.page > 0 ? w.page * 10 : 10; m.K = K; m.bad400 = w.page > 0 && K > cfg.maxWin;
  let targeted = 0, queried = 0, failed = 0, light = 0;
  const pre = E.streams.filter((s) => s.tpl.searchable);
  for (const st of pre) for (const ix of st.list) if (!ix.dead) targeted += ix.P;
  const prune = targeted > cfg.prefilter;
  for (const st of pre) for (const ix of st.list) {
    if (ix.dead) continue; const hit = inRange(E, ix); if (!hit && prune) continue;
    for (let sh = 0; sh < ix.P; sh++) {
      let k = 0; const cs = ix.copies[sh]; for (const c of cs) if (servable(E, c)) k++;
      if (!k) { failed++; continue } queried++; if (!hit) light++;
      const share = Q / k * (hit ? 1 : .2);
      for (const c of cs) if (servable(E, c)) { const n = N[c.n]; n.sl += share; if (c.kind === 'search' || c.ix.tier === 'frozen') n.ws += ix.sz[sh] * (c.kind === 'search' ? .25 : .05) }
    }
  }
  m.targeted = targeted; m.queried = queried; m.failedShards = failed; m.skipped = Math.max(0, targeted - queried - failed); m.Q = Q;
  const aggMul = w.aggs === 'high_card' ? 2.5 : w.aggs === 'terms' ? 1.3 : 1;
  let mx = 0, acc = 0, wsum = 0, shardRej = 0, miss = 0, active = 0;
  for (const n of N) {
    if (n.group == null) continue; n.su = 0; n.sms = 0; if (!n.sl || !serving(n) || !n.active) continue; active++;
    const cap = n.capS / n.slow; n.su = n.sl / Math.max(1, cap);
    if (n.group === 'search' || n.group === 'frozen') { const fit = n.ws > 0 ? Math.min(1, n.cacheCap / n.ws) : 1; n.hit = fit * (1 - .85 * n.cold); miss += n.sl * (1 - n.hit) }
    const pc = 1 + Math.min(2, Math.max(0, n.used / (n.pageCacheGB * 8) - 1));
    const f = 1 / (1 - Math.min(.83, n.su)), waves = Math.max(1, Math.ceil(n.sl / Math.max(Q, 1e-6) / cfg.mcsr));
    const svc = (SVC[n.group] || 4) * n.svcMul * pc * aggMul + (n.group === 'search' ? (1 - n.hit) * 25 : n.group === 'frozen' ? (1 - n.hit) * 150 : 0) + (K > 10 ? K * .0004 : 0);
    n.sms = svc * f * waves; if (n.sms > mx) mx = n.sms; acc += n.sms * n.sl; wsum += n.sl; if (n.su > 1) shardRej += n.sl - cap;
  }
  m.waves = active ? Math.max(1, Math.ceil(queried / active / cfg.mcsr)) : 1;
  const cm = prune ? 2 + targeted * .0008 : 0, red = queried * K * .00002 + (w.aggs === 'high_card' ? queried * .05 : 0);
  let p99 = queried ? 1.5 + cm + mx + red + 3 : 0, p50 = queried ? 1.5 + cm + (wsum ? acc / wsum : 0) + red + 2 : 0;
  m.partial = Q && queried ? Math.min(1, shardRej / (Q * queried)) : 0;
  if (cfg.timeout > 0 && p99 > cfg.timeout * 1000) { p99 = cfg.timeout * 1000; m.partial = Math.max(m.partial, .3) }
  m.p99 = p99; m.p50 = Math.min(p50, p99); m.cm = cm;
  const coordPool = N.filter((n) => n.coord && serving(n)); const coords = coordPool.length || Math.max(1, N.filter((n) => n.group && n.group !== 'index' && serving(n) && n.active).length);
  const heapGB = coordPool.length ? coordPool[0].heapGB : 31;
  const perGB = queried * K * 300 / 1e9 + (w.aggs === 'high_card' ? queried * .004 : 0), conc = Q * p99 / 1000 / coords;
  m.cHeap = Math.min(1.6, .25 + conc * perGB / heapGB); m.breaker = m.cHeap > cfg.brTotal ? Math.min(1, 1 - cfg.brTotal / m.cHeap + .05) : 0;
  const buckets = w.aggs === 'high_card' ? 120000 : w.aggs === 'terms' ? 500 : 0; const tooMany = buckets > cfg.maxBuckets;
  m.bad400 = m.bad400 || tooMany;
  m.sOK = m.bad400 ? 0 : Q * (1 - m.breaker); m.rejS = m.bad400 ? 0 : Q * m.breaker + (m.partial > .5 ? Q * .2 : 0); m.s400 = m.bad400 ? Q : 0;
  const hs = N.filter((n) => (n.group === 'search' || n.group === 'frozen') && n.sl > 0); const hw = hs.reduce((a, n) => a + n.sl, 0);
  m.hit = hw ? hs.reduce((a, n) => a + n.hit * n.sl, 0) / hw : 1; m.gets = miss;
  if (tooMany) E.once('buckets', `400 too_many_buckets_exception: the high-cardinality aggregation would return more than search.max_buckets (${cfg.maxBuckets})`, 'bad', 60);
}
