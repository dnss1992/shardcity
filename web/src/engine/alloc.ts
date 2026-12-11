// Shard allocation: deciders, recoveries with throttles, relocations (ILM, drain, disk, balance) and allocation explain.
import type { Engine } from './engine';
import type { Copy, Node } from './types';
import { ST } from './types';
import { attach, detach } from './build';
import { serving } from './load';

export interface Decision { decider: string; decision: 'YES' | 'NO' | 'THROTTLE'; explanation: string }
const want = (c: Copy) => c.kind === 'data' ? c.ix.tier : c.kind;
function zoneCount(E: Engine, c: Copy, z: number) { let k = 0; for (const x of c.ix.copies[c.sh]) { if (x === c || x.dead) continue; const ni = x.st === ST.R && x.to >= 0 ? x.to : x.n; if (ni >= 0 && E.nodes[ni].zone === z) k++ } return k }
function liveZones(E: Engine, g: string) { const s = new Set<number>(); for (const n of E.groupPools()[g] || []) if (n.up && !n.left) s.add(n.zone); return s.size }
export function decide(E: Engine, c: Copy, n: Node, o: { ignoreDisk?: boolean; isNew?: boolean } = {}, all = false): Decision[] {
  const out: Decision[] = [], cfg = E.cfg; const no = (d: string, e: string) => { out.push({ decider: d, decision: 'NO', explanation: e }); return !all };
  if ((!n.up || n.left || !n.active || n.partitioned) && no('node_in_cluster', 'the node is not part of the cluster')) return out;
  if (n.excluded && no('filter', `node matches cluster.routing.allocation.exclude._name [${n.name}]`)) return out;
  if (n.group !== want(c) && no('data_tier', `the index prefers the ${want(c)} tier and this node is ${n.group || 'not a data node'}`)) return out;
  for (const x of c.ix.copies[c.sh]) if (x !== c && !x.dead && (x.n === n.i || x.to === n.i)) { if (no('same_shard', 'a copy of this shard is already allocated to this node')) return out; break }
  if (c.kind === 'data' && cfg.aware && 1 + c.ix.R > 1) {
    const zs = cfg.forced.size ? cfg.forced.size : liveZones(E, want(c)), lim = Math.ceil((1 + c.ix.R) / Math.max(1, zs)), have = zoneCount(E, c, n.zone);
    if (cfg.forced.size && !cfg.forced.has(n.zone)) { if (no('awareness', `zone ${E.spec.zones[n.zone]} is not one of the forced awareness values`)) return out }
    else if (have + 1 > lim && no('awareness', `there are already ${have} copies of this shard in zone ${E.spec.zones[n.zone]}; awareness allows ${lim}`)) return out;
  }
  if (cfg.diskOn && E.spec.mode === 'stateful' && n.tier !== 'frozen' && !o.ignoreDisk && (n.used + n.inGB + E.copyDisk(c)) / n.cap >= cfg.low && no('disk_threshold', `the node is above the low disk watermark (${Math.round(cfg.low * 100)}%)`)) return out;
  if (cfg.totalPerNode >= 0 && n.cs.size >= cfg.totalPerNode && no('shards_limit', `node has ${n.cs.size} copies, cluster.routing.allocation.total_shards_per_node is ${cfg.totalPerNode}`)) return out;
  if (cfg.idxTotalPerNode >= 0) { let k = 0; for (const x of n.cs) if (x.ix === c.ix) k++; if (k >= cfg.idxTotalPerNode && no('shards_limit', `node has ${k} copies of this index, index.routing.allocation.total_shards_per_node is ${cfg.idxTotalPerNode}`)) return out }
  if (!c.p) { const pr = c.ix.copies[c.sh].find((x) => x.p && !x.dead && x.n >= 0); if (pr && E.nodes[pr.n].version > n.version && no('node_version', 'cannot allocate a replica on a node running an older version than its primary')) return out }
  const conc = E.spec.mode === 'stateful' ? cfg.concIn : cfg.concIn * 2;
  if (o.isNew && c.p && n.recPrim >= cfg.initPrim) { out.push({ decider: 'throttling', decision: 'THROTTLE', explanation: `node already has ${n.recPrim} initial primary recoveries (node_initial_primaries_recoveries ${cfg.initPrim})` }); if (!all) return out }
  if (!o.isNew && n.recIn >= conc) { out.push({ decider: 'throttling', decision: 'THROTTLE', explanation: `node already has ${n.recIn} incoming recoveries (node_concurrent_incoming_recoveries ${conc})` }); if (!all) return out }
  if (!out.length || all && !out.some((d) => d.decision !== 'YES')) out.push({ decider: 'all', decision: 'YES', explanation: 'every decider allows this node' });
  return out;
}
export const canHost = (E: Engine, c: Copy, n: Node, o: { ignoreDisk?: boolean; isNew?: boolean } = {}) => { const d = decide(E, c, n, o); return d.length === 1 && d[0].decision === 'YES' };
export function pickTarget(E: Engine, c: Copy, g: string, isNew = false): Node | null {
  const pool = E.groupPools()[g]; if (!pool || !pool.length) return null; const n = pool.length, all = n <= 40, tries = all ? n : 30; let best: Node | null = null, bs = 1e18;
  for (let i = 0; i < tries; i++) { const nd = all ? pool[i] : pool[E.rng.int(n)]; if (!canHost(E, c, nd, { isNew })) continue; const s = nd.cs.size + nd.disk * 40 + nd.recIn * 4 + nd.cold * 6 + (c.ix.write ? nd.wu * 30 : 0) + E.rng.next() * .5; if (s < bs) { bs = s; best = nd } }
  return best;
}
export function startRec(E: Engine, c: Copy, n: Node, type: string, src: number) {
  attach(E, c, n); c.st = ST.I; c.why = ''; c.rt = type; c.src = src; c.on = true; const sz = c.ix.sz[c.sh];
  c.rb = type === 'new' ? .001 : type === 'ops' ? sz * .04 + .2 : type === 'local' ? sz * .08 + .3 : type === 'snap' ? sz * .02 + .3 : type === 'open' ? .2 : type === 'obj' ? sz * .5 + .3 : sz + .05;
  n.recIn++; if (c.p && (type === 'new' || type === 'local' || type === 'snap')) { n.recPrim++; (c as any).ip = true } if (src >= 0) E.nodes[src].recOut++; E.rec.add(c); E.uaDirty = true; if (c.kind === 'search') n.cold = Math.min(1, n.cold + 2 / Math.max(4, n.cs.size));
}
export function relocate(E: Engine, c: Copy, t: Node, why: string) {
  c.st = ST.R; c.to = t.i; c.rt = why; c.src = c.n; c.on = true; const sz = c.ix.sz[c.sh];
  c.rb = (c.kind === 'search' ? .25 : E.spec.mode === 'stateful' ? sz : sz * .5) + .05; t.recIn++; E.nodes[c.n].recOut++; t.inGB += E.copyDisk(c); E.rec.add(c);
  if (c.kind === 'search') t.cold = Math.min(1, t.cold + 2 / Math.max(4, t.cs.size));
}
export function endRec(E: Engine, c: Copy) {
  if (!c.on) return; c.on = false; const N = E.nodes, tg = c.st === ST.R ? N[c.to] : c.n >= 0 ? N[c.n] : null;
  if (tg) { tg.recIn = Math.max(0, tg.recIn - 1); if ((c as any).ip) { tg.recPrim = Math.max(0, tg.recPrim - 1); (c as any).ip = false } if (c.st === ST.R) tg.inGB = Math.max(0, tg.inGB - E.copyDisk(c)) }
  if (c.src >= 0) N[c.src].recOut = Math.max(0, N[c.src].recOut - 1); E.rec.delete(c); c.pend = false;
}
export function finishRec(E: Engine, c: Copy) {
  if (c.dead || !c.on) return; const wasR = c.st === ST.R; endRec(E, c);
  if (wasR) { const t = E.nodes[c.to]; detach(E, c); attach(E, c, t); c.to = -1 }
  c.st = ST.S; c.fresh = false; c.last = -1; c.snap = false; c.src = -1; c.fails = 0;
}
export function recTick(E: Engine, dt: number) {
  const N = E.nodes; let gbs = 0;
  for (const c of E.rec) {
    if (c.dead) { E.rec.delete(c); continue } if (c.pend) continue;
    const tg = c.st === ST.R ? N[c.to] : N[c.n]; if (!tg || !serving(tg)) continue; const src = c.src >= 0 ? N[c.src] : null; if (src && !serving(src)) continue;
    const obj = E.spec.mode === 'serverless' || c.rt === 'snap' || c.rt === 'open'; const bw = (obj ? E.cfg.recGBs * 10 : E.cfg.recGBs) / tg.slow;
    const share = bw / Math.max(1, tg.recIn, (!obj && src) ? src.recOut : 1); c.rb -= share * dt; gbs += share;
    if (c.rb <= 0) { c.pend = true; E.enqueue('shard-started', () => finishRec(E, c)) }
  }
  E.m.recGBs = gbs;
}
function allowedByEnable(E: Engine, c: Copy) { const e = E.cfg.enable; return e === 'all' || (e === 'primaries' && c.p) || (e === 'new_primaries' && c.p && c.fresh) }
function tryAlloc(E: Engine, c: Copy): boolean {
  const N = E.nodes, ix = c.ix; if (!allowedByEnable(E, c)) { c.why = `cluster.routing.allocation.enable is ${E.cfg.enable}`; return false }
  if (c.fails >= E.cfg.maxRetries) { c.why = `allocation failed ${c.fails} times (index.allocation.max_retries); run POST _cluster/reroute?retry_failed`; return false }
  const go = (t: Node | null, type: string, src: number) => { if (!t) return false; startRec(E, c, t, type, src); return true };
  if (c.kind === 'search') return go(pickTarget(E, c, 'search'), 'open', -1);
  if (c.kind === 'index') return go(pickTarget(E, c, 'index', c.fresh), c.fresh ? 'new' : 'obj', -1);
  if (c.p) {
    if (c.snap || ix.tier === 'frozen') { if (!E.spec.repo) { c.why = 'no snapshot repository'; return false } return go(pickTarget(E, c, ix.tier, true), 'snap', -1) }
    if (c.fresh) return go(pickTarget(E, c, ix.tier, true), 'new', -1);
    if (c.last >= 0) { const n = N[c.last]; if (n.up && !n.left && canHost(E, c, n, { ignoreDisk: true, isNew: true })) return go(n, 'local', -1) }
    c.why = 'no valid shard copy: the node holding the last in-sync copy is gone'; return false;
  }
  const pr = ix.copies[c.sh].find((x) => x.p && !x.dead && (x.st === ST.S || x.st === ST.R) && serving(N[x.n])); if (!pr) { c.why = 'primary is not active'; return false }
  if (c.last >= 0) { const n = N[c.last]; if (n.up && !n.left && canHost(E, c, n)) return go(n, 'ops', -1) }
  if (N[pr.n].recOut >= E.cfg.concOut) { c.why = 'primary’s node is at node_concurrent_outgoing_recoveries'; return false }
  if (E.t < c.until) { c.why = `delayed: index.unassigned.node_left.delayed_timeout has ${Math.ceil(c.until - E.t)} s left`; return false }
  const t = pickTarget(E, c, ix.tier); if (!t) { c.why = 'no node passes every decider (see allocation explain)'; return false }
  return go(t, c.fresh ? 'new' : 'peer', pr.n);
}
export function reroute(E: Engine) {
  if (E.uaDirty) { E.ua = E.copies.filter((c) => !c.dead && c.st === ST.U); E.uaDirty = false }
  let budget = E.spec.mode === 'stateful' ? 3000 : 6000; const N = E.nodes;
  for (const pass of [true, false]) for (const c of E.ua) { if (budget <= 0) break; if (c.dead || c.st !== ST.U || c.p !== pass) continue; budget--; tryAlloc(E, c) }
  E.ua = E.ua.filter((c) => !c.dead && c.st === ST.U);
  if (E.cfg.enable !== 'all') return;
  for (const c of E.misplaced) { if (budget <= 0) break; if (c.dead || c.n < 0) { E.misplaced.delete(c); continue } if (c.st !== ST.S) continue; const n = N[c.n]; if (n.group === want(c) && !n.excluded) { E.misplaced.delete(c); continue } if (n.recOut >= E.cfg.concOut || !serving(n)) continue; budget--; const t = pickTarget(E, c, want(c) as string); if (t) { relocate(E, c, t, n.excluded ? 'drain' : 'ilm'); E.misplaced.delete(c) } }
  for (const n of E.highNodes) { if (n.recOut >= E.cfg.concOut) continue; let pick: Copy | null = null; for (const c of n.cs) if (c.st === ST.S && (!pick || c.ix.sz[c.sh] > pick.ix.sz[pick.sh])) pick = c; if (!pick) continue; const t = pickTarget(E, pick, want(pick) as string); if (t) relocate(E, pick, t, 'disk'); else E.once('nodisk', `${n.name} is over the high watermark but no node can take a shard without crossing the low watermark`, 'warn', 120) }
  rebalance(E);
}
export function imbalance(E: Engine) {
  if (E.ua.length || E.t - E.lastRB < 1.5 || E.cfg.rebalance === 'none') return false; const P = E.groupPools();
  for (const g in P) { let mn = 1e9, mx = 0; for (const n of P[g]) { if (!n.up || n.left || n.excluded) continue; const k = n.cs.size; if (k < mn) mn = k; if (k > mx) mx = k } if (mx - mn >= Math.max(2, mx * .25)) return true }
  return false;
}
export function rebalance(E: Engine) {
  if (E.ua.length || E.cfg.rebalance === 'none') return; E.lastRB = E.t; let moving = 0; for (const c of E.rec) if (c.st === ST.R && c.rt === 'rebalance') moving++;
  const limit = E.spec.mode === 'stateful' ? E.cfg.rebal : Math.max(4, Math.round(E.nodes.filter((n) => n.active).length * .05)); if (moving >= limit) return; const P = E.groupPools();
  for (const g in P) {
    if (moving >= limit) break; const up = P[g].filter((n) => n.up && !n.left && !n.excluded); if (up.length < 2) continue; up.sort((a, b) => a.cs.size - b.cs.size);
    for (let k = 0; k < 4 && moving < limit; k++) { const lo = up[k], hi = up[up.length - 1 - k]; if (!lo || !hi || lo === hi || hi.cs.size - lo.cs.size < Math.max(2, hi.cs.size * .25)) break; if (hi.recOut >= E.cfg.concOut) continue;
      let pick: Copy | null = null; for (const c of hi.cs) if (c.st === ST.S && (E.cfg.rebalance === 'all' || (E.cfg.rebalance === 'primaries') === c.p) && canHost(E, c, lo)) { pick = c; if (!c.p) break } if (pick) { relocate(E, pick, lo, 'rebalance'); moving++ } }
  }
}
export function needsReroute(E: Engine) { if (E.uaDirty || E.misplaced.size || E.highNodes.length) return true; return E.ua.some((c) => !c.dead && c.st === ST.U && (c.kind !== 'data' || c.p || E.t >= c.until || c.last >= 0)) || imbalance(E) }
export function explain(E: Engine, c: Copy) {
  const pool = E.groupPools()[want(c) as string] || []; const sample = pool.length <= 12 ? pool : pool.filter((_, i) => i % Math.ceil(pool.length / 12) === 0);
  return { index: c.ix.name, shard: c.sh, primary: c.p, current_state: ['started', 'initializing', 'relocating', 'unassigned'][c.st], current_node: c.n >= 0 ? E.nodes[c.n].name : null,
    unassigned_info: c.st === ST.U ? { reason: c.last >= 0 ? 'NODE_LEFT' : c.fresh ? 'INDEX_CREATED' : 'ALLOCATION_FAILED', failed_allocation_attempts: c.fails, last_node: c.last >= 0 ? E.nodes[c.last].name : undefined } : undefined,
    allocate_explanation: c.st === ST.U ? (c.why || 'waiting for the next reroute') : 'the shard copy is assigned',
    node_allocation_decisions: sample.map((n) => { const d = decide(E, c, n, {}, true); const fin = d.some((x) => x.decision === 'NO') ? 'no' : d.some((x) => x.decision === 'THROTTLE') ? 'throttled' : 'yes'; return { node_name: n.name, zone: E.spec.zones[n.zone], node_decision: fin, deciders: d.filter((x) => x.decision !== 'YES' || fin === 'yes') } }) };
}
