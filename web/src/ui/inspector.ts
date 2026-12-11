// Right-hand inspector: whatever is selected in the city, with the actions that apply to it.
import type { App } from './app';
import type { Node, Copy } from '../engine/types';
import { ST } from '../engine/types';
import { explain } from '../engine/alloc';
import { GROUP_LABEL } from '../render/city';
import { $, esc, fmt, pct, gb, kfmt } from './fmt';

const STN = ['started', 'initializing', 'relocating', 'unassigned'];
const bar = (label: string, v: number, txt: string, warn = .85) => `<span>${label}</span><i><b style="width:${Math.min(100, v * 100).toFixed(1)}%;background:${v > 1 ? 'var(--r)' : v > warn ? '#e2a800' : 'var(--acc)'}"></b></i><span>${txt}</span>`;
export const NODE_ACTS: [string, string, (n: Node) => boolean][] = [
  ['kill', 'Kill process', (n) => n.up], ['restart', 'Start', (n) => !n.up || n.partitioned || n.gc > 0], ['partition', 'Partition from cluster', (n) => n.up && !n.partitioned],
  ['gc', 'Long GC pause', (n) => n.up && n.gc <= 0], ['slowDisk', 'Slow disk ×4', (n) => !!n.group && n.slow <= 1], ['fixDisk', 'Fix disk', (n) => n.slow > 1],
  ['fillDisk', 'Fill disk', (n) => !!n.group && n.group !== 'search' && n.group !== 'index'], ['freeDisk', 'Free disk', (n) => n.extra > 0], ['drain', 'Drain shards away', (n) => !!n.group && !n.excluded], ['undrain', 'Stop draining', (n) => n.excluded],
];
function nodeView(app: App, n: Node) {
  const E = app.E, pool = E.spec.pools[n.pool], cal = !!(pool.calib && (pool.calib.writeDocsPerSec || pool.calib.searchShardReqPerSec));
  const state = !n.active ? 'not running (autoscaler headroom)' : !n.up ? 'down' : n.partitioned ? 'partitioned' : n.gc > 0 ? `in a GC pause (${Math.ceil(n.gc)} s left)` : n.left ? 'left the cluster' : 'up';
  const role = n.roles.length ? n.roles.join(', ') : 'coordinating only';
  const cs = [...n.cs].sort((a, b) => (b.luc ? 2 : 0) + (b.p ? 1 : 0) - ((a.luc ? 2 : 0) + (a.p ? 1 : 0)) || b.ix.born - a.ix.born);
  let h = `<h2>${esc(n.name)}</h2><p class="sub">${esc(role)} · pool <code>${esc(pool.name)}</code> · zone ${esc(E.spec.zones[n.zone])} · ${state}${E.master === n.i ? ' · <b>elected master</b>' : ''}</p>`;
  h += `<p class="sub">${pool.hw.cores} cores · ${pool.hw.heapGB} GB heap · ${pool.hw.ramGB} GB RAM · ${n.group ? gb(n.cap) + ' ' + pool.hw.disk : 'no data'} <span class="badge ${cal ? 'cal' : 'ill'}">${cal ? 'calibrated' : 'illustrative'}</span></p>`;
  if (n.group) {
    h += `<div class="bars">${bar('Write', n.wu, kfmt(n.wl) + ' docs/s')}${bar('Search', n.su, kfmt(n.sl) + ' shard req/s')}${bar('Heap', n.heap, pct(n.heap), E.cfg.brTotal)}${bar('Disk', n.disk, pct(n.disk), E.cfg.low)}</div>`;
    const flags = [n.excluded && 'drained (allocation exclusion)', n.slow > 1 && `disk ${n.slow}× slow`, n.throttle && 'indexing throttled by merges', n.certExpired && 'transport certificate expired', n.extra > 0 && `${gb(n.extra)} of non-index files`, n.disk >= E.cfg.flood && 'past flood stage', n.recIn + n.recOut > 0 && `${n.recIn} incoming, ${n.recOut} outgoing recoveries`, n.group === 'search' && `cache hit ${pct(n.hit)}`].filter(Boolean);
    if (flags.length) h += `<p class="note">${flags.join(' · ')}</p>`;
    h += `<h4>${fmt(cs.length)} shard copies</h4><table class="tbl">` + cs.slice(0, 14).map((c) => `<tr><td><a href="#" data-sel="c:${c.id}">${esc(c.ix.name)}[${c.sh}]</a> ${c.p ? 'P' : 'R'}${c.luc ? ' · writing' : ''}</td><td>${STN[c.st]} · ${gb(c.ix.sz[c.sh])}</td></tr>`).join('') + '</table>' + (cs.length > 14 ? `<p class="sub">and ${fmt(cs.length - 14)} more. Diagnose → Shards lists all.</p>` : '');
  } else if (n.coord) h += `<div class="bars">${bar('Heap', n.heap, pct(n.heap), E.cfg.brTotal)}</div><p class="sub">Coordinates searches and bulk requests: fans out, gathers, reduces.</p>`;
  else if (n.master) h += `<div class="bars">${bar('Heap', n.heap, pct(n.heap))}</div><p class="sub">Master-eligible${n.votingOnly ? ', voting only' : ''}. Holds a copy of the ${E.stateMB.toFixed(1)} MB cluster state.</p>`;
  h += `<h4>Do something to it</h4><div class="acts">` + NODE_ACTS.filter(([, , ok]) => n.active && ok(n)).map(([t, l]) => `<button class="btn sm${t === 'restart' || t === 'fixDisk' || t === 'freeDisk' || t === 'undrain' ? '' : ' warn'}" data-act="${t}" data-node="${n.i}" type="button">${l}</button>`).join('') + '</div>';
  return h;
}
function copyView(app: App, c: Copy) {
  const E = app.E, n = c.n >= 0 ? E.nodes[c.n] : null, ix = c.ix;
  let h = `<h2>${esc(ix.name)} [${c.sh}]</h2><p class="sub">${c.kind === 'search' ? 'search shard' : c.kind === 'index' ? 'indexing shard' : c.p ? 'primary' : 'replica'} · ${STN[c.st]} · ${gb(ix.sz[c.sh])} · ${ix.tier} tier${ix.write ? ' · write index' : ''}${ix.blocked ? ' · <b>read-only block</b>' : ''}</p>`;
  h += `<table class="tbl"><tr><td>Node</td><td>${n ? `<a href="#" data-sel="n:${n.i}">${esc(n.name)}</a> (zone ${esc(E.spec.zones[n.zone])})` : '–'}</td></tr>`;
  if (c.st === ST.I || c.st === ST.R) h += `<tr><td>Recovery</td><td>${esc(c.rt)}${c.st === ST.R ? ' → ' + esc(E.nodes[c.to]?.name || '') : ''}, ${pct(Math.max(0, 1 - c.rb / Math.max(.001, ix.sz[c.sh] + .05)))}</td></tr>`;
  h += `<tr><td>Other copies</td><td>${ix.copies[c.sh].filter((x) => x !== c && !x.dead).map((x) => `<a href="#" data-sel="c:${x.id}">${x.p ? 'P' : 'R'} ${x.n >= 0 ? esc(E.nodes[x.n].name) : 'unassigned'}</a>`).join('<br>') || 'none'}</td></tr>`;
  if (c.luc) { const L = c.luc; h += `<tr><td>Buffer · translog</td><td>${(L.buf * 1024).toFixed(0)} MB · ${gb(L.tlog)}</td></tr><tr><td>Segments</td><td>${L.segs.length}${L.merging > 0 ? ', merging' : ''}</td></tr><tr><td>Refreshes · flushes</td><td>${fmt(L.refreshes)} · ${fmt(L.flushes)}</td></tr>` }
  h += '</table>';
  if (c.luc) { const mx = Math.max(.05, ...c.luc.segs); h += `<div class="segs" aria-label="segment sizes">${c.luc.segs.slice(0, 40).map((s) => `<i style="height:${Math.max(4, (Math.sqrt(s / mx)) * 100)}%"></i>`).join('')}</div>` }
  const x = explain(E, c) as any; h += `<h4>Allocation explain</h4><p>${esc(x.allocate_explanation)}${c.fails ? ` (${c.fails} failed attempts)` : ''}</p>`;
  if (c.st === ST.U || app.sel === 'c:' + c.id) h += `<table class="tbl dec">` + x.node_allocation_decisions.slice(0, 8).map((d: any) => `<tr><td>${esc(d.node_name)}</td><td class="${d.node_decision === 'no' ? 'NO' : d.node_decision === 'throttled' ? 'THROTTLE' : 'YES'}">${d.node_decision}${d.deciders.length && d.node_decision !== 'yes' ? ': ' + esc(d.deciders[0].decider + ', ' + d.deciders[0].explanation) : ''}</td></tr>`).join('') + '</table>';
  if (c.fails >= E.cfg.maxRetries) h += `<div class="acts"><button class="btn sm" data-api="POST _cluster/reroute?retry_failed=true" type="button">Retry failed allocations</button></div>`;
  return h;
}
function districtView(app: App, key: string) {
  const E = app.E, [g, z] = key.split(':'), ns = E.nodes.filter((n) => n.group === g && n.zone === +z), act = ns.filter((n) => n.active);
  const up = act.filter((n) => n.up && !n.partitioned).length, cs = act.reduce((a, n) => a + n.cs.size, 0), used = act.reduce((a, n) => a + n.used, 0), cap = act.reduce((a, n) => a + n.cap, 0);
  let h = `<h2>Zone ${esc(E.spec.zones[+z])} · ${GROUP_LABEL[g]}</h2><p class="sub">${up} of ${act.length} nodes up${ns.length > act.length ? `, ${ns.length - act.length} more the autoscaler can start` : ''} · ${fmt(cs)} shard copies · ${gb(used)} of ${gb(cap)}</p>`;
  const wu = act.length ? act.reduce((a, n) => a + n.wu, 0) / act.length : 0, su = act.length ? act.reduce((a, n) => a + n.su, 0) / act.length : 0;
  h += `<div class="bars">${bar('Write', wu, pct(wu))}${bar('Search', su, pct(su))}${bar('Disk', cap ? used / cap : 0, pct(cap ? used / cap : 0), E.cfg.low)}</div>`;
  h += `<h4>Break this zone</h4><div class="acts"><button class="btn sm warn" data-act="killZone" data-zone="${z}" type="button">Kill zone ${esc(E.spec.zones[+z])}</button><button class="btn sm warn" data-act="partitionZone" data-zone="${z}" type="button">Partition it</button><button class="btn sm warn" data-act="expireCerts" data-zone="${z}" type="button">Expire its certificates</button><button class="btn sm" data-act="restoreAll" type="button">Restore everything</button></div>`;
  return h;
}
function civicView(app: App, id: string) {
  const E = app.E, m = E.m;
  if (id === 'masters') { const mn = E.master >= 0 ? E.nodes[E.master] : null, el = E.nodes.filter((n) => n.master); return `<h2>Master hill</h2><p class="sub">${mn ? `elected: <a href="#" data-sel="n:${mn.i}">${esc(mn.name)}</a>` : '<b>no elected master</b>'} · term ${E.term} · state version ${fmt(E.csv)}</p><table class="tbl"><tr><td>Master-eligible</td><td>${el.filter((n) => n.up && !n.partitioned).length} of ${el.length} up</td></tr><tr><td>Pending tasks</td><td>${fmt(E.q.length)}</td></tr><tr><td>Cluster state</td><td>${E.stateMB.toFixed(1)} MB</td></tr><tr><td>Last publication</td><td>${esc(E.lastType || '–')}, ${fmt(E.lastBatch)} tasks, ${(E.pubDur * 1000).toFixed(0)} ms</td></tr></table><p class="note">Every change to the cluster (a shard starting, a node leaving, an index created) is a task here. The master batches tasks of one kind and publishes a new state to every node; each violet ring is one publication.</p><div class="acts"><button class="btn sm warn" data-act="killMaster" type="button">Kill the elected master</button><button class="btn sm warn" data-act="killMasters" type="button">Kill two master-eligible nodes</button><button class="btn sm" data-act="restoreAll" type="button">Restore everything</button></div>` }
  if (id === 'coord') return `<h2>${E.spec.mode === 'serverless' ? 'Proxy' : 'Coordinating nodes'}</h2><table class="tbl"><tr><td>Searches</td><td>${fmt(m.Q)}/s, p50 ${fmt(m.p50)} ms, p99 ${fmt(m.p99)} ms</td></tr><tr><td>Shards per search</td><td>${fmt(m.targeted)} targeted, ${fmt(m.skipped)} skipped, ${fmt(m.queried)} queried</td></tr><tr><td>Coordinator heap</td><td>${pct(m.cHeap)}${m.breaker ? ', breaker tripping' : ''}</td></tr><tr><td>Bulk</td><td>${kfmt(m.R)} docs/s in, ${kfmt(m.ack)} acked, write latency ≈${Math.round(m.wlat)} ms</td></tr></table>`;
  if (id === 'ingest') return `<h2>Ingest nodes</h2><p class="sub">Pipeline <code>${esc(E.spec.workload.pipeline)}</code></p><p>Each bulk passes through the ingest pipeline before it reaches the primaries. When pipeline capacity runs out, bulks are rejected here.</p>`;
  if (id === 'repo') return `<h2>Snapshot repository</h2><p>Frozen indices are partially mounted searchable snapshots: the data lives here and frozen nodes cache what queries touch. Losing a frozen node costs no data; its shards remount elsewhere.</p>`;
  if (id === 'ilm') return `<h2>ILM tower</h2><p class="sub">poll interval ${E.cfg.poll} s · ${fmt(E.rolls)} rollovers so far</p><table class="tbl">${E.spec.policies.map((p) => `<tr><td><code>${esc(p.name)}</code></td><td>rollover ${p.rollover.maxShardGB} GB / ${p.rollover.maxAgeH} h${p.warm ? ` · warm ${p.warm.minAgeH} h` : ''}${p.cold ? ` · cold ${p.cold.minAgeH} h` : ''}${p.frozen ? ` · frozen ${p.frozen.minAgeH} h` : ''}${p.deleteAfterH ? ` · delete ${p.deleteAfterH} h` : ''}</td></tr>`).join('')}</table><div class="acts"><button class="btn sm" data-act="rolloverAll" type="button">Roll over every stream</button></div>`;
  if (id === 'obj') return `<h2>Object store</h2><p>The source of truth in Serverless: commits, translog and cluster state. Indexing nodes ack only after the translog is uploaded; search nodes read new commits from here and keep a cache of what they touch (hit rate ${pct(m.hit)}).</p>`;
  if (id === 'cliW') return `<h2>Shippers</h2><p>${kfmt(E.spec.workload.ingestDocs)} docs/s in bulks of ${fmt(E.spec.workload.bulkDocs)}, retry policy <code>${E.spec.workload.retry}</code>. Retries amplify load by ×${m.retryAmp.toFixed(2)} right now.</p>`;
  if (id === 'cliR') return `<h2>Search apps</h2><p>${fmt(E.spec.workload.searchQps)} searches/s over the ${E.spec.workload.range === 'all' ? 'whole history' : 'last ' + E.spec.workload.range}, ${E.spec.workload.page === 0 ? 'paging with search_after' : 'page ' + E.spec.workload.page}, aggregations ${E.spec.workload.aggs}.</p>`;
  return `<h2>${esc(id)}</h2>`;
}
export function renderInspector(app: App) {
  const id = app.sel, box = $('#insp'), ib = $('#ib');
  if (app.trace && (!id || id === 'trace')) { const T = app.trace; box.hidden = false; ib.innerHTML = `<div class="trace"><h2>${esc(T.title)}</h2><p class="sub">${T.done ? '<span class="tag">done</span>' : '<span class="tag run">running</span>'} · steps are modelled, not measured</p><ol>${T.steps.map((s) => `<li>${s}</li>`).join('')}</ol></div>`; return }
  if (!id) { box.hidden = true; return }
  const E = app.E; let h = '';
  if (id.startsWith('n:')) { const n = E.nodes[+id.slice(2)]; h = n ? nodeView(app, n) : '' }
  else if (id.startsWith('c:')) { const c = E.byId.get(+id.slice(2)); h = c && !c.dead ? copyView(app, c) : '<h2>Gone</h2><p>This shard copy no longer exists (its index was deleted or the copy was rebuilt elsewhere).</p>' }
  else if (id.startsWith('d:')) h = districtView(app, id.slice(2));
  else h = civicView(app, id);
  box.hidden = false; ib.innerHTML = h;
}
export function bindInspector(app: App, runApi: (req: string) => void) {
  $('#bClose').addEventListener('click', () => { app.trace = null; app.select(null) });
  $('#ib').addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('[data-sel],[data-act],[data-api]') as HTMLElement | null; if (!t) return; e.preventDefault();
    if (t.dataset.sel) { app.trace = null; app.select(t.dataset.sel); return }
    if (t.dataset.api) { runApi(t.dataset.api); return }
    const a: any = { type: t.dataset.act }; if (t.dataset.node) a.node = +t.dataset.node; if (t.dataset.zone) a.zone = +t.dataset.zone; app.toast(app.act(a)); renderInspector(app);
  });
}
