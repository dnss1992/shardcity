// The elected master: fault detection, elections, and one queue of cluster-state tasks published in batches.
import type { Engine } from './engine';
import { reroute, needsReroute } from './alloc';
import { nodeLeft } from './faults';

const BATCH: Record<string, number> = { 'shard-started': 1500, 'node-left': 400, 'node-join': 400, 'create-index': 25, 'delete-index': 50, settings: 50, mapping: 50, reroute: 1 };
export function stateMB(E: Engine): number { let ix = 0; for (const x of E.ix) if (!x.dead) ix += 1 + x.fields / 2000; return .4 + E.nodes.length * .004 + ix * .04 + E.copies.length * .0012 }
export function voters(E: Engine) { const all = E.nodes.filter((n) => n.master && n.active); const v = all.length % 2 === 0 && all.length > 1 ? all.slice(0, all.length - 1) : all; return v }
export function detectTick(E: Engine) {
  if (!E.detect.length) return; const due = E.detect.filter((d) => d.at <= E.t); if (!due.length) return;
  E.detect = E.detect.filter((d) => d.at > E.t);
  for (const d of due) { const n = E.nodes[d.i]; if (!n.up || n.partitioned || n.gc > 0) E.enqueue('node-left', () => nodeLeft(E, n)) }
}
export function election(E: Engine) {
  const cur = E.master >= 0 ? E.nodes[E.master] : null;
  if (cur && (!cur.up || cur.partitioned || cur.gc > 0)) { E.lastMaster = cur.i; E.master = -1; E.busy = 0; E.elect = E.t + 3; E.say(`elected master ${cur.name} stopped answering leader checks; the others start an election`, 'warn') }
  if (E.master >= 0 || !E.elect || E.t < E.elect) return;
  const v = voters(E), up = v.filter((n) => n.up && !n.partitioned && n.gc <= 0), need = Math.floor(v.length / 2) + 1;
  const cand = up.filter((n) => !n.votingOnly);
  if (up.length >= need && cand.length) { const c = cand.find((n) => n.i !== E.lastMaster) || cand[0]; E.master = c.i; E.term++; E.elect = 0; E.say(`${c.name} elected master for term ${E.term} with ${up.length} of ${v.length} votes (quorum ${need})`, 'good'); E.enqueue('settings', null) }
  else { E.elect = E.t + 2; E.once('nq', `No quorum: ${up.length} of ${v.length} voting master-eligible nodes reachable, ${need} needed. No master, so no cluster-state change can happen.`, 'bad', 30) }
}
export function masterTick(E: Engine, dt: number) {
  let budget = dt;
  while (budget > 0) {
    if (E.master < 0) return;
    if (E.busy > 0) { const d = Math.min(budget, E.busy); E.busy -= d; budget -= d; if (E.busy <= 1e-9) { E.busy = 0; E.csv++; E.pubs++ } continue }
    if (!E.q.length) { if (E.t - E.lastRR > 1 && needsReroute(E)) { E.lastRR = E.t; E.q.push({ type: 'reroute', fn: null, t: E.t }) } else return }
    const type = E.q[0].type, cap = BATCH[type] || 50, batch = [], rest = [];
    for (const t of E.q) { if (t.type === type && batch.length < cap) batch.push(t); else rest.push(t) }
    E.q = rest; for (const t of batch) if (t.fn) t.fn();
    reroute(E); E.stateMB = stateMB(E);
    const up = E.nodes.reduce((a, n) => a + (n.up && n.active && !n.left ? 1 : 0), 0);
    const dur = .05 + up * .0005 + E.stateMB * .008 + (type === 'create-index' ? batch.length * .02 : batch.length * .0002);
    E.busy = dur; E.pubDur = dur; E.lastType = type; E.lastBatch = batch.length; E.flash.pub = E.t;
    if (type === 'node-left') E.say(`cluster state v${E.csv + 1}: ${batch.length} node${batch.length > 1 ? 's' : ''} removed; ${E.m.promo} replicas promoted so far, ${E.ua.length.toLocaleString('en-US')} copies unassigned`, 'master');
    else if (type === 'node-join') E.say(`cluster state v${E.csv + 1}: ${batch.length} node${batch.length > 1 ? 's' : ''} joined`, 'master');
    else if (type === 'shard-started' && batch.length >= 200) E.once('ss', `cluster state v${E.csv + 1}: ${batch.length.toLocaleString('en-US')} shard-started tasks in one publication (${dur.toFixed(2)} s to reach ${up.toLocaleString('en-US')} nodes)`, 'master', 60);
    else if (type === 'create-index' && E.q.some((t) => t.type === 'create-index')) E.once('ci', `master: ${E.q.filter((t) => t.type === 'create-index').length} index creations still queued, ${batch.length} per publication`, 'master', 60);
  }
}
