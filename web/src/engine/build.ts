// Turns a spec into nodes, data streams, indices and placed shard copies, with history already aged through the tiers.
import type { Engine } from './engine';
import type { Node, NodePool, Index, Copy, Stream, Template, Tier, Group, Luc, Policy } from './types';
import { ST } from './types';
import { tierOfRoles } from './validate';

const DISK_MUL = { nvme: 1, ssd: .85, network: .6, hdd: .35 };
const SVC_MUL = { nvme: 1, ssd: 1.15, network: 1.6, hdd: 2.5 };
const PER_CORE: Record<string, number> = { hot: 95, warm: 50, cold: 25, frozen: 10, search: 95, index: 30 };
const SUFFIX = ['app', 'nginx', 'k8s', 'auth', 'payments', 'cdn', 'db', 'queue', 'api', 'web', 'edge', 'batch'];
export const p3 = (n: number) => String(n).padStart(3, '0');
export const verNum = (v?: string) => { const m = String(v || '9.5.0').split('.').map(Number); return m[0] * 10000 + (m[1] || 0) * 100 + (m[2] || 0) };

export function makeNode(E: Engine, pool: NodePool, pi: number, k: number, zone: number, name: string): Node {
  const roles = pool.roles, group: Group | null = pool.kind ? pool.kind : tierOfRoles(roles), hw = pool.hw;
  const tier: Tier | null = pool.kind ? 'hot' : tierOfRoles(roles);
  const data = group != null;
  return {
    i: E.nodes.length, name, pool: pi, roles: [...roles], group, tier, zone, master: roles.includes('master'), votingOnly: roles.includes('voting_only'),
    coord: roles.length === 0, ingest: roles.includes('ingest'), up: true, left: false, active: pool.kind ? k < pool.count : true, cs: new Set(),
    capW: data ? (pool.calib?.writeDocsPerSec || hw.cores * 2500 * DISK_MUL[hw.disk]) : 0,
    capS: data ? (pool.calib?.searchShardReqPerSec || hw.cores * (PER_CORE[group!] || 60)) : 0,
    cap: hw.diskGB, heapGB: hw.heapGB, pageCacheGB: Math.max(1, hw.ramGB - hw.heapGB), svcMul: SVC_MUL[hw.disk], cacheCap: 0,
    wl: 0, sl: 0, wu: 0, su: 0, heap: .3, used: 0, extra: 0, inGB: 0, disk: 0, recIn: 0, recPrim: 0, mc: 0, recOut: 0, throttle: false, cold: 0, hit: 1, sms: 0, ws: 0,
    gc: 0, slow: 1, partitioned: false, certExpired: false, excluded: false, version: verNum(pool.version), rej: 0,
    x: 0, z: 0, w: 0, d: 0, h: 0, riseAt: -1e9, downAt: 0,
  };
}
export function newLuc(rng: () => number, fresh = false): Luc {
  const segs: number[] = []; if (!fresh) { const k = 4 + Math.floor(rng() * 6); for (let i = 0; i < k; i++) segs.push(i < 2 ? 2.6 + rng() * 2.2 : .1 + rng() * 1.7) }
  return { buf: fresh ? 0 : rng() * .05, tlog: fresh ? 0 : rng() * 6, segs, merging: 0, rT: rng(), flushes: 0, refreshes: 0, refSeq: 0, seq: 0 };
}
export function newCopy(E: Engine, ix: Index, sh: number, p: boolean, kind: Copy['kind']): Copy {
  const c: Copy = { id: E.cid++, ix, sh, p, kind, n: -1, st: ST.U, to: -1, rb: 0, rt: '', src: -1, last: -1, until: 0, fresh: false, snap: false, luc: null, dead: false, pend: false, on: false, fails: 0 };
  ix.copies[sh].push(c); E.copies.push(c); E.byId.set(c.id, c); E.uaDirty = true; return c;
}
export function attach(E: Engine, c: Copy, n: Node) { c.n = n.i; n.cs.add(c) }
export function detach(E: Engine, c: Copy) { if (c.n >= 0) E.nodes[c.n].cs.delete(c); c.n = -1 }
const dname = (t: number) => { const d = new Date(Date.UTC(2026, 11, 11) + t * 1000); return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}` };
export function makeIndex(E: Engine, st: Stream | null, tpl: Template | null, tier: Tier, P: number, R: number, write: boolean, born: number, name?: string): Index {
  if (st) st.gen++;
  const ix: Index = {
    id: E.ixN++, name: name || `.ds-${st!.name}-${dname(born)}-${String(st!.gen).padStart(6, '0')}`, st, tpl, tier: E.tierAvail(tier), P, R: E.spec.mode === 'serverless' ? 0 : R,
    sz: new Float64Array(P), rate: new Float64Array(P), copies: [...Array(P)].map(() => []), write, blocked: false, dead: false, born, rolledAt: write ? Infinity : born, phase: 'hot', fields: tpl ? tpl.fields : 100,
  };
  E.ix.push(ix); if (st) { st.list.push(ix); if (write) st.wi = ix }
  return ix;
}
export function tierForAge(p: Policy | undefined, ageS: number): Tier {
  if (!p) return 'hot'; const h = ageS / 3600;
  if (p.frozen && h >= p.frozen.minAgeH) return 'frozen'; if (p.cold && h >= p.cold.minAgeH) return 'cold'; if (p.warm && h >= p.warm.minAgeH) return 'warm'; return 'hot';
}
export function shardGBs(E: Engine, st: Stream, P: number): number { return E.spec.workload.ingestDocs * st.w / P * st.tpl.docBytes / 1e9 }

export function build(E: Engine) {
  const s = E.spec, Z = s.zones.length, cnt: Record<string, number> = {};
  s.pools.forEach((p, pi) => {
    const n = p.kind ? Math.max(p.count, p.max || p.count) : p.count;
    for (let k = 0; k < n; k++) {
      const z = p.zones.length ? p.zones[k % p.zones.length] : k % Z, key = p.id + z; cnt[key] = (cnt[key] || 0) + 1;
      E.nodes.push(makeNode(E, p, pi, k, z, `${p.id}-${s.zones[z]}-${p3(cnt[key])}`));
    }
  });
  E.poolsDirty = true;
  // data streams with weights: each template's share split across its streams, a little skewed
  let sid = 0;
  for (const t of s.templates) {
    const ws: number[] = []; for (let i = 0; i < t.streams; i++) ws.push(1 / (1 + i * .03)); const tot = ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < t.streams; i++) {
      const nm = t.streams === 1 ? t.name : t.streams > SUFFIX.length ? `${t.name}-${String(i + 1).padStart(3, '0')}` : `${t.name}-${SUFFIX[i]}`;
      E.streams.push({ id: sid++, name: nm, tpl: t, w: t.weight * ws[i] / tot, list: [], gen: 0, wi: null, rolling: false });
    }
  }
  const wsum = E.streams.reduce((a, x) => a + x.w, 0) || 1; E.streams.forEach((x) => x.w /= wsum);
  const cap = E.streams.length > 120 ? 4 : E.streams.length > 40 ? 30 : 40;
  for (const st of E.streams) {
    const p = E.policy(st.tpl.policy), g = shardGBs(E, st, st.tpl.shards);
    const interval = Math.max(600, Math.min(p.rollover.maxAgeH * 3600, g > 0 ? p.rollover.maxShardGB / g : 1e9));
    const keep = p.deleteAfterH ? p.deleteAfterH * 3600 : interval * 6, n = p.rollover.maxShardGB > 50000 ? 1 : Math.max(1, Math.min(cap, Math.ceil(keep / interval)));
    const f = E.rng.range(.05, .85);
    for (let k = n - 1; k >= 0; k--) {
      const write = k === 0, rolledAt = write ? Infinity : -f * interval - (k - 1) * interval, born = write ? -f * interval : rolledAt - interval;
      const tier = s.mode === 'serverless' ? 'hot' : tierForAge(p, write ? 0 : -rolledAt);
      const R = tier === 'frozen' ? 0 : tier === 'warm' && p.warm?.replicas != null ? p.warm.replicas : tier === 'cold' && p.cold?.replicas != null ? p.cold.replicas : st.tpl.replicas;
      const ix = makeIndex(E, st, st.tpl, tier, st.tpl.shards, R, write, born); ix.phase = ix.tier; if (ix.tier === 'frozen') ix.frozen = true;
      const full = Math.min(p.rollover.maxShardGB, g * interval) || p.rollover.maxShardGB * .5;
      for (let sh = 0; sh < ix.P; sh++) ix.sz[sh] = write ? Math.max(.05, g * f * interval) * E.rng.range(.95, 1.05) : full * E.rng.range(.85, 1);
      if (!write) ix.rolledAt = rolledAt;
    }
  }
  placeAll(E);
  E.copies.forEach((c) => { if (c.ix.write && c.kind !== 'search') c.luc = newLuc(() => E.rng.next()) });
  sizeDisks(E);
}
// Initial placement. Write indices go first and are spread by forecast write load (as the desired-balance
// allocator's write-load weight does); everything else round-robins by count within its tier and zone.
function placeAll(E: Engine) {
  const Z = E.spec.zones.length, cur: Record<string, number> = {}, P = E.zonePools(), aware = E.cfg.aware, wl = new Float64Array(E.nodes.length);
  const pick = (g: string, z: number, avoid: Node[], w: number) => {
    const zs = P[g]; if (!zs) return null;
    for (let t = 0; t < Z; t++) { const zz = (z + t) % Z, list = zs[zz]; if (!list || !list.length) continue;
      if (w > 0) { let best: Node | null = null, bw = 1e18; for (const n of list) if (!avoid.includes(n) && wl[n.i] + n.cs.size * 1e-9 < bw) { bw = wl[n.i] + n.cs.size * 1e-9; best = n } if (best) { wl[best.i] += w; return best } continue }
      const k = g + zz; for (let j = 0; j < list.length; j++) { cur[k] = ((cur[k] ?? -1) + 1) % list.length; const n = list[cur[k]]; if (!avoid.includes(n)) return n } }
    return null;
  };
  const order = [...E.ix.filter((x) => x.write), ...E.ix.filter((x) => !x.write)];
  for (const ix of order) for (let sh = 0; sh < ix.P; sh++) {
    const zp = (ix.id * 7 + sh) % Z, st = ix.st, w = ix.write && st ? st.w * (st.tpl.skew && ix.P > 1 ? (sh === 0 ? st.tpl.skew : (1 - st.tpl.skew) / (ix.P - 1)) : 1 / ix.P) : 0;
    if (E.spec.mode === 'stateful') {
      const p = newCopy(E, ix, sh, true, 'data'), pn = pick(ix.tier, zp, [], w); if (pn) { attach(E, p, pn); p.st = ST.S }
      const used: Node[] = pn ? [pn] : [];
      for (let r = 0; r < ix.R; r++) { const c = newCopy(E, ix, sh, false, 'data'); const zr = aware && Z > 1 ? (zp + 1 + ((ix.id + sh + r) % (Z - 1))) % Z : E.rng.int(Z); const n = pick(ix.tier, zr, used, w); if (n) { attach(E, c, n); c.st = ST.S; used.push(n) } }
    } else {
      if (ix.write) { const p = newCopy(E, ix, sh, true, 'index'), n = pick('index', zp, [], w); if (n) { attach(E, p, n); p.st = ST.S } }
      const c = newCopy(E, ix, sh, false, 'search'), n = pick('search', (zp + 1) % Z, [], 0); if (n) { attach(E, c, n); c.st = ST.S }
    }
  }
}
export function sizeDisks(E: Engine) {
  const by: Record<number, number[]> = {};
  for (const n of E.nodes) { if (n.group == null || !n.active) continue; let u = 0; n.cs.forEach((c) => u += E.copyDisk(c)); n.used = u; (by[n.pool] = by[n.pool] || []).push(u) }
  E.spec.pools.forEach((p, pi) => {
    const a = by[pi]; let capGB = p.hw.diskGB;
    if (!capGB) { const avg = a ? a.reduce((x, y) => x + y, 0) / a.length : 100, mx = a ? Math.max(...a) : 100; capGB = Math.max(200, Math.ceil(Math.max(avg / .5, mx / .72) / 100) * 100); E.autoDisk[pi] = capGB }
    for (const n of E.nodes) if (n.pool === pi) { n.cap = capGB; n.cacheCap = n.group === 'search' ? capGB * E.cfg.cacheFrac : n.group === 'frozen' ? capGB : 0; n.disk = n.used / n.cap }
  });
}
