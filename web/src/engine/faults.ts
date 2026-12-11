// Everything you can do to the cluster: faults, operator actions, load changes, setting changes.
import type { Engine } from './engine';
import type { Node, Copy } from './types';
import { ST } from './types';
import { SETTINGS, coerce } from './settings';
import { endRec } from './alloc';
import { detach } from './build';
import { serving } from './load';
import { createIndices, dropIndices, setReplicas, ilmTick } from './lifecycle';

export interface Action { type: string; node?: number; zone?: number; value?: any; key?: string; tpl?: string; P?: number; R?: number; fields?: number }
export const FAULTS: { type: string; label: string; scope: 'node' | 'zone' | 'cluster'; modes?: string[] }[] = [
  { type: 'kill', label: 'Kill process', scope: 'node' }, { type: 'restart', label: 'Restart', scope: 'node' },
  { type: 'partition', label: 'Network partition', scope: 'node' }, { type: 'gc', label: 'Long GC pause (45 s)', scope: 'node' },
  { type: 'slowDisk', label: 'Slow disk (×4)', scope: 'node' }, { type: 'fillDisk', label: 'Fill disk', scope: 'node', modes: ['stateful'] }, { type: 'freeDisk', label: 'Free disk', scope: 'node', modes: ['stateful'] },
  { type: 'drain', label: 'Drain (exclude._name)', scope: 'node' }, { type: 'undrain', label: 'Undrain', scope: 'node' },
  { type: 'killZone', label: 'Kill zone', scope: 'zone' }, { type: 'partitionZone', label: 'Partition zone', scope: 'zone' }, { type: 'expireCerts', label: 'Expire transport TLS certs', scope: 'zone' },
  { type: 'killMaster', label: 'Kill elected master', scope: 'cluster' }, { type: 'killMasters', label: 'Kill two master-eligible nodes', scope: 'cluster' },
  { type: 'restoreAll', label: 'Restore and heal everything', scope: 'cluster' }, { type: 'renewCerts', label: 'Renew certificates', scope: 'cluster' },
];
function kill(E: Engine, n: Node, how: 'crash' | 'partition' | 'gc', secs = 45) {
  if (!n.active || (!n.up && how === 'crash')) return;
  if (how === 'crash') { n.up = false; n.downAt = E.t; if (n.group || n.coord || n.ingest) E.detect.push({ i: n.i, at: E.t + 2 }) }
  else if (how === 'partition') { n.partitioned = true; n.downAt = E.t; if (n.group || n.coord || n.ingest) E.detect.push({ i: n.i, at: E.t + E.cfg.detectHang }) }
  else { n.gc = secs; if (secs > E.cfg.detectHang && (n.group || n.coord || n.ingest)) E.detect.push({ i: n.i, at: E.t + E.cfg.detectHang }) }
}
export function nodeLeft(E: Engine, n: Node) {
  if (serving(n) || n.left) return; n.left = true; E.poolsDirty = true;
  for (const c of [...E.rec]) { if (c.dead) continue; if (c.st === ST.R && c.to === n.i) { endRec(E, c); c.st = ST.S; c.to = -1; c.src = -1; c.fails++; continue } if (c.st === ST.I && c.src === n.i && c.n !== n.i) { endRec(E, c); detach(E, c); c.st = ST.U; c.until = 0; c.fails++; E.uaDirty = true } }
  for (const c of [...n.cs]) lostCopy(E, c, n); n.recIn = 0; n.recPrim = 0; n.recOut = 0; n.inGB = 0;
}
function lostCopy(E: Engine, c: Copy, n: Node) {
  const N = E.nodes, live = c.st === ST.S || c.st === ST.R; if (c.st === ST.I) c.fails++; if (c.on) endRec(E, c); c.to = -1; detach(E, c); E.uaDirty = true;
  if (c.kind !== 'data') { c.st = ST.U; c.until = 0; return }
  if (c.p && live) { const r = c.ix.copies[c.sh].find((x) => x !== c && !x.dead && !x.p && x.st === ST.S && serving(N[x.n])); if (r) { r.p = true; c.p = false; E.m.promo++; if (!r.luc && c.luc) r.luc = c.luc } }
  c.st = ST.U; c.last = n.i; c.until = c.p ? 0 : E.t + E.cfg.delay; if (c.ix.tier === 'frozen') { c.snap = true; c.last = -1 }
}
export function setSetting(E: Engine, key: string, value: any, live = true): { ok: boolean; msg: string } {
  const d = SETTINGS.find((s) => s.key === key); if (!d) return { ok: false, msg: `unknown or unmodelled setting [${key}]` };
  if (value === null) value = d.def; const c = coerce(d, value); if (!c.ok) return { ok: false, msg: `failed to parse [${key}]: ${c.err}` };
  if (live && !d.dynamic) return { ok: false, msg: `[${key}] is a static setting: it can only be changed in the spec and applied with a rebuild (in a real cluster, a rolling restart)` };
  E.spec.settings[key] = c.value; E.applySettings(); E.enqueue('settings', null); E.say(`PUT _cluster/settings ${key}: ${c.value}`, 'master');
  if (key === 'cluster.routing.allocation.exclude._name') for (const n of E.nodes) if (n.excluded) n.cs.forEach((x) => E.misplaced.add(x));
  return { ok: true, msg: `${key} = ${c.value}` };
}
export function scaleTier(E: Engine, kind: 'index' | 'search', k: number): number {
  const lots = E.nodes.filter((n) => n.group === kind && !n.active); if (!lots.length) { E.once('max' + kind, `autoscaler: the ${kind === 'index' ? 'indexing' : 'search'} tier is at its maximum`, 'warn', 300); return 0 }
  const upZ = E.spec.zones.map(() => 0); E.nodes.forEach((n) => { if (n.group === kind && n.active && n.up) upZ[n.zone]++ });
  lots.sort((a, b) => upZ[a.zone] - upZ[b.zone] || a.i - b.i);
  const add = lots.filter((n) => !E.zoneDown.has(n.zone)).slice(0, k); add.forEach((n) => { n.active = true; n.up = true; n.left = false; n.riseAt = E.t }); E.poolsDirty = true;
  if (add.length) { E.say(`autoscaler: +${add.length} ${kind === 'index' ? 'indexing' : 'search'} node${add.length > 1 ? 's' : ''}; shards move to them through the object store`, 'good'); E.enqueue('node-join', null) }
  return add.length;
}
export function autoTick(E: Engine) {
  for (const n of E.nodes) if (n.left && n.up && !n.partitioned && n.gc <= 0 && n.active && !(n as any).joining) {
    if (n.certExpired) { E.once('cert' + n.i, `${n.name} cannot rejoin: TLS handshake failed, the transport certificate has expired`, 'bad', 120); continue }
    (n as any).joining = true; E.enqueue('node-join', () => { n.left = false; (n as any).joining = false; E.poolsDirty = true; E.uaDirty = true });
  }
  if (E.spec.mode !== 'serverless' || !E.cfg.autoscale) return; const P = E.groupPools(), m = E.m;
  const ix = (P.index || []).filter((n) => n.up && !n.left), sr = (P.search || []).filter((n) => n.up && !n.left);
  const wu = ix.length ? ix.reduce((a, n) => a + n.wu, 0) / ix.length : 2, su = sr.length ? sr.reduce((a, n) => a + n.su, 0) / sr.length : 2;
  E.autoI = (wu > .75 || m.rejW > .5) ? E.autoI + 1 : Math.max(0, E.autoI - 1); E.autoS = (su > .7 || m.hit < .7) ? E.autoS + 1 : Math.max(0, E.autoS - 1);
  if (E.autoI >= 3) { E.autoI = 0; scaleTier(E, 'index', Math.max(1, Math.ceil(ix.length * .15))) }
  if (E.autoS >= 3) { E.autoS = 0; scaleTier(E, 'search', Math.max(1, Math.ceil(sr.length * .15))) }
}
export function act(E: Engine, a: Action): string {
  const N = E.nodes, n = a.node != null ? N[a.node] : null, zn = (z: number) => E.spec.zones[z];
  const inZone = (z: number) => N.filter((x) => x.zone === z && x.active);
  switch (a.type) {
    case 'kill': if (!n) return 'no node'; kill(E, n, 'crash'); E.say(`${n.name}: process killed`, 'bad'); return `${n.name} killed`;
    case 'restart': if (!n) return 'no node'; n.up = true; n.partitioned = false; n.gc = 0; E.say(`${n.name}: started`, 'good'); return `${n.name} restarting`;
    case 'partition': if (!n) return 'no node'; kill(E, n, 'partition'); E.say(`${n.name}: cut off by a network partition; the master notices after ${E.cfg.detectHang} s of failed follower checks`, 'bad'); return 'partitioned';
    case 'gc': if (!n) return 'no node'; kill(E, n, 'gc', a.value || 45); E.say(`${n.name}: ${a.value || 45} s stop-the-world GC pause`, 'warn'); return 'GC pause';
    case 'slowDisk': if (!n) return 'no node'; n.slow = a.value || 4; E.say(`${n.name}: disk is ${n.slow}× slower`, 'warn'); return 'slow disk';
    case 'fixDisk': if (n) n.slow = 1; return 'disk ok';
    case 'fillDisk': if (!n) return 'no node'; E.fill.add(n.i); E.say(`${n.name}: heap dumps and logs start filling the data volume`, 'warn'); return 'filling';
    case 'freeDisk': if (n) { E.fill.delete(n.i); n.extra = 0; E.say(`${n.name}: data volume cleaned`, 'good') } else { E.fill.clear(); N.forEach((x) => (x.extra = 0)) } return 'freed';
    case 'drain': case 'undrain': { if (!n) return 'no node'; const cur = new Set(E.cfg.exclude); a.type === 'drain' ? cur.add(n.name) : cur.delete(n.name); return setSetting(E, 'cluster.routing.allocation.exclude._name', [...cur].join(',')).msg }
    case 'killZone': { const z = a.zone ?? E.spec.zones.length - 1, ns = inZone(z).filter((x) => x.up); E.zoneDown.add(z); ns.forEach((x) => kill(E, x, 'crash')); E.say(`zone ${zn(z)} is down: ${ns.length} nodes stopped at once`, 'bad'); return `zone ${zn(z)} down` }
    case 'partitionZone': { const z = a.zone ?? E.spec.zones.length - 1, ns = inZone(z).filter((x) => x.up && !x.partitioned); E.zoneDown.add(z); ns.forEach((x) => kill(E, x, 'partition')); E.say(`zone ${zn(z)} is partitioned from the others: ${ns.length} nodes unreachable`, 'bad'); return `zone ${zn(z)} partitioned` }
    case 'expireCerts': { const ns = a.zone != null ? inZone(a.zone) : N.filter((x) => x.active); ns.forEach((x) => (x.certExpired = true)); E.say(`transport TLS certificates expired on ${ns.length} nodes; open connections keep working, but a node that restarts cannot rejoin`, 'warn'); return 'certificates expired' }
    case 'renewCerts': N.forEach((x) => (x.certExpired = false)); E.say('transport certificates renewed', 'good'); return 'renewed';
    case 'killMaster': { if (E.master < 0) return 'no elected master'; const m = N[E.master]; kill(E, m, 'crash'); E.say(`elected master ${m.name} killed`, 'bad'); return `${m.name} killed` }
    case 'killMasters': { const ms = N.filter((x) => x.master && x.up).slice(0, a.value || 2); ms.forEach((x) => kill(E, x, 'crash')); E.say(`${ms.length} master-eligible nodes killed`, 'bad'); return 'masters killed' }
    case 'restoreAll': { let k = 0; for (const x of N) { if (!x.active) continue; if (!x.up || x.partitioned || x.gc > 0) { x.up = true; x.partitioned = false; x.gc = 0; k++ } x.slow = 1 } E.zoneDown.clear(); E.fill.clear(); E.detect = []; if (E.master < 0) E.elect = E.t + 1; E.say(`${k} node${k === 1 ? '' : 's'} back; they rejoin through the master`, 'good'); return 'restored' }
    case 'surge': E.surge = a.value ?? 3; E.say(E.surge === 1 ? 'ingest back to normal' : `ingest ×${E.surge}`, E.surge > 1 ? 'warn' : 'good'); return 'ok';
    case 'searchMul': E.qMul = a.value ?? 1; return 'ok';
    case 'skew': { const t = E.spec.templates.find((x) => x.id === a.tpl) || E.spec.templates[0]; t.skew = a.value ?? .8; E.say(t.skew ? `${t.name}: routing by tenant, ${Math.round(t.skew * 100)}% of each stream’s docs hash to shard 0` : `${t.name}: routing back to _id`, t.skew ? 'warn' : 'good'); return 'ok' }
    case 'mapping': { const t = E.spec.templates.find((x) => x.id === a.tpl) || E.spec.templates[0]; t.fields = a.value; E.ix.forEach((x) => { if (x.tpl === t && x.write) x.fields = a.value }); E.enqueue('mapping', null); E.say(`${t.name}: mapping now has ${Number(a.value).toLocaleString('en-US')} fields${a.value > E.cfg.fieldsLimit ? ' (over index.mapping.total_fields.limit; the model lets them in so you can see the cost)' : ''}`, 'warn'); return 'ok' }
    case 'tenants': return createIndices(E, a.value || 500, a.P || 5, a.R ?? 1, a.fields || 1500);
    case 'dropTenants': return dropIndices(E);
    case 'rolloverAll': E.forceRoll = true; ilmTick(E); E.say('POST <stream>/_rollover on every data stream', ''); return 'rolling over';
    case 'replicas': { const t = E.spec.templates.find((x) => x.id === a.tpl) || E.spec.templates[0]; t.replicas = a.value; E.ix.forEach((x) => { if (x.tpl === t && !x.dead && x.tier !== 'frozen') setReplicas(E, x, a.value) }); E.enqueue('settings', null); E.say(`${t.name}: number_of_replicas ${a.value}`, 'master'); return 'ok' }
    case 'setting': return setSetting(E, a.key!, a.value).msg;
    case 'workload': (E.spec.workload as any)[a.key!] = a.value; return 'ok';
    default: return `unknown action ${a.type}`;
  }
}
