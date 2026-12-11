// The simulation: one cluster clock in seconds, advanced in fixed quanta so the same seed and actions give the same run.
import type { Spec, Node, Index, Copy, Stream, Task, LogEntry, Metrics, Policy, Tier } from './types';
import { ST } from './types';
import { Rng } from './rng';
import { SETTINGS, parsePct, parseBytesMB, parseTimeS } from './settings';
import { build } from './build';
import { computeLoad } from './load';
import { lucTick } from './lucene';
import { masterTick, detectTick, election, stateMB } from './master';
import { recTick, reroute } from './alloc';
import { ilmTick, compact } from './lifecycle';
import { diskTick } from './disk';
import { autoTick, act, type Action } from './faults';

export interface Cfg {
  low: number; high: number; flood: number; diskOn: boolean; recGBs: number; concIn: number; concOut: number; initPrim: number; rebal: number;
  aware: boolean; forced: Set<number>; exclude: Set<string>; totalPerNode: number; maxShards: number; maxFrozen: number; delay: number;
  flushGB: number; maxSegGB: number; segTier: number; maxWin: number; maxRetries: number; idxTotalPerNode: number; fieldsLimit: number;
  brTotal: number; brReq: number; poll: number; maxBuckets: number; timeout: number; ars: boolean; prefilter: number; mcsr: number; brs: number;
  ipLimit: number; detectHang: number; lag: number; enable: string; rebalance: string; cacheFrac: number; autoscale: boolean;
}
export class Engine {
  spec: Spec; rng: Rng; seed: number; t = 0; quantum = .5; acc = 0;
  nodes: Node[] = []; streams: Stream[] = []; ix: Index[] = []; copies: Copy[] = []; byId = new Map<number, Copy>(); cid = 0; ixN = 0;
  master = -1; term = 7; csv = 4810; q: Task[] = []; busy = 0; pubDur = 0; pubs = 0; lastType = ''; lastBatch = 0; stateMB = 0; elect = 0; lastMaster = -1; lastRR = 0; lastRB = 0;
  rec = new Set<Copy>(); ua: Copy[] = []; uaDirty = true; wc: Copy[] = []; wcDirty = true; misplaced = new Set<Copy>();
  detect: { i: number; at: number }[] = []; timers: { at: number; fn: () => void }[] = []; tk: Record<string, number> = {};
  log: LogEntry[] = []; logV = 0; lastOnce: Record<string, number> = {}; flash: Record<string, number> = {}; rolls = 0;
  cfg!: Cfg; m: Metrics; autoDisk: Record<number, number> = {}; poolsDirty = true; private _pg: Record<string, Node[]> = {}; private _zp: Record<string, Node[][]> = {};
  forceRoll = false; surge = 1; qMul = 1; fill = new Set<number>(); retryF = 0; autoI = 0; autoS = 0; highNodes: Node[] = []; tStream: Stream | null = null; zoneDown = new Set<number>();
  hist: { t: number; ack: number; rej: number; p99: number; ua: number; rec: number; q: number; health: number }[] = [];

  constructor(spec: Spec, seed = 1) {
    this.spec = JSON.parse(JSON.stringify(spec)); this.seed = seed; this.rng = new Rng(seed);
    this.m = { R: 0, ack: 0, rejW: 0, rejS: 0, rej: 0, r503: 0, unavail: 0, blockedDocs: 0, Q: 0, sOK: 0, s400: 0, p50: 0, p99: 0, targeted: 0, queried: 0, skipped: 0, failedShards: 0, waves: 1, cm: 0, K: 10, cHeap: .25, breaker: 0, partial: 0, hit: 1, gets: 0, bad400: false, recGBs: 0, promo: 0, wlat: 0, retryAmp: 1 };
    this.applySettings(); build(this);
    this.master = this.nodes.findIndex((n) => n.master && !n.votingOnly); if (this.master < 0) this.master = this.nodes.findIndex((n) => n.master);
    this.stateMB = stateMB(this); computeLoad(this, 0);
    const nn = this.nodes.filter((n) => n.active).length;
    this.say(`${this.spec.name}: ${nn.toLocaleString('en-US')} nodes in ${this.spec.zones.length} zone${this.spec.zones.length > 1 ? 's' : ''}, ${this.ix.length.toLocaleString('en-US')} indices, ${this.copies.length.toLocaleString('en-US')} shard copies.`, 'master');
  }
  // ---- settings
  setting(k: string): any { return this.spec.settings[k] ?? SETTINGS.find((s) => s.key === k)?.def }
  applySettings() {
    const g = (k: string) => this.setting(k), z = this.spec.zones;
    const forced = String(g('cluster.routing.allocation.awareness.force.zone.values') || '').split(',').map((x) => z.indexOf(x.trim())).filter((i) => i >= 0);
    this.cfg = {
      low: parsePct(g('cluster.routing.allocation.disk.watermark.low')), high: parsePct(g('cluster.routing.allocation.disk.watermark.high')), flood: parsePct(g('cluster.routing.allocation.disk.watermark.flood_stage')),
      diskOn: g('cluster.routing.allocation.disk.threshold_enabled') !== false, recGBs: parseBytesMB(g('indices.recovery.max_bytes_per_sec')) / 1024,
      concIn: +g('cluster.routing.allocation.node_concurrent_incoming_recoveries'), concOut: +g('cluster.routing.allocation.node_concurrent_outgoing_recoveries'), initPrim: +g('cluster.routing.allocation.node_initial_primaries_recoveries'),
      rebal: +g('cluster.routing.allocation.cluster_concurrent_rebalance'), aware: String(g('cluster.routing.allocation.awareness.attributes') || '').trim() !== '' && z.length > 1,
      forced: new Set(forced), exclude: new Set(String(g('cluster.routing.allocation.exclude._name') || '').split(',').map((x) => x.trim()).filter(Boolean)),
      totalPerNode: +g('cluster.routing.allocation.total_shards_per_node'), maxShards: +g('cluster.max_shards_per_node'), maxFrozen: +g('cluster.max_shards_per_node.frozen'),
      delay: Math.max(0, parseTimeS(g('index.unassigned.node_left.delayed_timeout'))), flushGB: parseBytesMB(g('index.translog.flush_threshold_size')) / 1024, maxSegGB: parseBytesMB(g('index.merge.policy.max_merged_segment')) / 1024,
      segTier: +g('index.merge.policy.segments_per_tier'), maxWin: +g('index.max_result_window'), maxRetries: +g('index.allocation.max_retries'), idxTotalPerNode: +g('index.routing.allocation.total_shards_per_node'),
      fieldsLimit: +g('index.mapping.total_fields.limit'), brTotal: parsePct(g('indices.breaker.total.limit')), brReq: parsePct(g('indices.breaker.request.limit')), poll: Math.max(1, parseTimeS(g('indices.lifecycle.poll_interval'))),
      maxBuckets: +g('search.max_buckets'), timeout: parseTimeS(g('search.default_search_timeout')), ars: g('cluster.routing.use_adaptive_replica_selection') !== false, prefilter: +g('action.search.pre_filter_shard_size'),
      mcsr: +g('action.search.max_concurrent_shard_requests'), brs: +g('search.batched_reduce_size'), ipLimit: parsePct(g('indexing_pressure.memory.limit')),
      detectHang: parseTimeS(g('cluster.fault_detection.follower_check.retry_count')) * (parseTimeS(g('cluster.fault_detection.follower_check.interval')) + parseTimeS(g('cluster.fault_detection.follower_check.timeout'))),
      lag: parseTimeS(g('cluster.follower_lag.timeout')), enable: String(g('cluster.routing.allocation.enable')), rebalance: String(g('cluster.routing.rebalance.enable')),
      cacheFrac: parsePct(g('serverless.search.cache_fraction')), autoscale: g('serverless.autoscaling.enabled') !== false,
    };
    for (const n of this.nodes) { n.excluded = this.cfg.exclude.has(n.name); if (n.group === 'search') n.cacheCap = n.cap * this.cfg.cacheFrac }
    this.uaDirty = true;
  }
  // ---- helpers
  policy(name: string): Policy { return this.spec.policies.find((p) => p.name === name) || this.spec.policies[0] }
  tierAvail(t: Tier): Tier { if (this.spec.mode === 'serverless') return 'hot'; const ord: Tier[] = ['frozen', 'cold', 'warm', 'hot']; let i = ord.indexOf(t); while (i < 3 && !this.nodes.some((n) => n.tier === ord[i] && n.active)) i++; return ord[i] }
  groupPools(): Record<string, Node[]> { if (this.poolsDirty) this.rebuildPools(); return this._pg }
  zonePools(): Record<string, Node[][]> { if (this.poolsDirty) this.rebuildPools(); return this._zp }
  private rebuildPools() { const P: Record<string, Node[]> = {}, Z: Record<string, Node[][]> = {}; for (const n of this.nodes) { if (n.group == null || !n.active) continue; (P[n.group] = P[n.group] || []).push(n); (Z[n.group] = Z[n.group] || this.spec.zones.map(() => [] as Node[]))[n.zone].push(n) } this._pg = P; this._zp = Z; this.poolsDirty = false }
  copyDisk(c: Copy): number { const s = c.ix.sz[c.sh]; return c.kind === 'search' ? s * .25 : c.kind === 'index' ? s * .1 : c.ix.tier === 'frozen' ? s * .05 : s }
  say(msg: string, cls = '') { this.log.push({ t: this.t, msg, cls }); if (this.log.length > 400) this.log.splice(0, 100); this.logV++ }
  once(k: string, msg: string, cls: string, gap: number) { const l = this.lastOnce[k]; if (l != null && this.t - l < gap) return; this.lastOnce[k] = this.t; this.say(msg, cls) }
  enqueue(type: string, fn: (() => void) | null) { this.q.push({ type, fn, t: this.t }) }
  after(s: number, fn: () => void) { this.timers.push({ at: this.t + s, fn }) }
  health(): 'green' | 'yellow' | 'red' {
    if (this.master < 0) return 'red'; let y = false;
    for (const c of this.copies) { if (c.dead) continue; if (c.st === ST.U || c.st === ST.I) { if (this.redPrimary(c)) return 'red'; y = true } }
    return y ? 'yellow' : 'green';
  }
  // ES getInactivePrimaryHealth: an inactive primary recovering from an empty store or a snapshot is yellow unless a decider said NO or allocation failed; otherwise red
  redPrimary(c: Copy) { if (!c.p || c.kind === 'search') return false; const soft = (c.fresh || c.snap || c.ix.tier === 'frozen' || c.kind === 'index') && !c.fails && !(c.st === ST.U && c.why); return !soft }
  census() { let ua = 0, uaP = 0, ini = 0, rel = 0, alive = 0, nonFrozen = 0, frozen = 0, delayed = 0, maxDelay = 0, retryStuck = 0; for (const c of this.copies) { if (c.dead) continue; alive++; if (c.ix.tier === 'frozen') frozen++; else nonFrozen++; if (c.st === ST.U) { ua++; if (this.redPrimary(c)) uaP++; if (!c.p && c.until > this.t) { delayed++; maxDelay = Math.max(maxDelay, c.until - this.t) } if (c.fails >= this.cfg.maxRetries) retryStuck++ } else if (c.st === ST.I) ini++; else if (c.st === ST.R) rel++ } return { ua, uaP, ini, rel, alive, nonFrozen, frozen, delayed, maxDelay, retryStuck } }
  act(a: Action): string { const r = act(this, a); return r }
  // ---- clock
  step(dt: number) { this.acc += dt; while (this.acc >= this.quantum - 1e-9) { this.acc -= this.quantum; this.tick(this.quantum) } }
  private every(p: number, k: string, fn: () => void, dt: number) { this.tk[k] = (this.tk[k] || 0) + dt; if (this.tk[k] >= p) { this.tk[k] = 0; fn() } }
  tick(dt: number) {
    this.t += dt;
    if (this.timers.length) { const due = this.timers.filter((x) => x.at <= this.t); if (due.length) { this.timers = this.timers.filter((x) => x.at > this.t); due.forEach((x) => x.fn()) } }
    detectTick(this); election(this); masterTick(this, dt);
    computeLoad(this, dt); lucTick(this, dt); recTick(this, dt);
    this.every(1, 'disk', () => diskTick(this), dt); this.every(this.cfg.poll, 'ilm', () => ilmTick(this), dt); this.every(2, 'auto', () => autoTick(this), dt);
    this.every(30, 'compact', () => compact(this), dt);
    this.every(Math.max(1, dt), 'hist', () => { const c = this.census(), h = this.health(); this.hist.push({ t: this.t, ack: this.m.ack, rej: this.m.rej, p99: this.m.p99, ua: c.ua, rec: c.ini + c.rel, q: this.q.length, health: h === 'green' ? 0 : h === 'yellow' ? 1 : 2 }); if (this.hist.length > 4000) this.hist.splice(0, 1000) }, dt);
  }
  reroute() { reroute(this) }
}
