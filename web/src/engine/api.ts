// Dev Tools: Elasticsearch API requests executed against the model. Responses are ES-shaped and labelled as model output.
import type { Engine } from './engine';
import { ST } from './types';
import { SETTINGS, SETTING_BY_KEY } from './settings';
import { setSetting } from './faults';
import { explain } from './alloc';
import { serving } from './load';
import { makeIndex, newCopy, newLuc } from './build';
import { delIndex, rollover, setReplicas, shardLimit } from './lifecycle';

export interface ApiResult { status: number; body?: unknown; text?: string }
const err = (status: number, type: string, reason: string): ApiResult => ({ status, body: { error: { root_cause: [{ type, reason }], type, reason }, status } });
const gbs = (x: number) => x >= 1024 ? (x / 1024).toFixed(1) + 'tb' : x >= 1 ? x.toFixed(1) + 'gb' : Math.round(x * 1024) + 'mb';
function table(rows: (string | number)[][], head: string[], v: boolean, limit = 2000): string {
  const all = v ? [head, ...rows.slice(0, limit)] : rows.slice(0, limit); const w = head.map((_, i) => Math.max(...all.map((r) => String(r[i] ?? '').length)));
  let out = all.map((r) => r.map((c, i) => String(c ?? '').padEnd(w[i])).join(' ').trimEnd()).join('\n');
  if (rows.length > limit) out += `\n… ${(rows.length - limit).toLocaleString('en-US')} more rows (the model prints the first ${limit})`; return out;
}
const STN = ['STARTED', 'INITIALIZING', 'RELOCATING', 'UNASSIGNED'];
export function health(E: Engine) {
  const c = E.census(); let ap = 0, as = 0; for (const x of E.copies) if (!x.dead && (x.st === ST.S || x.st === ST.R)) { as++; if (x.p) ap++ }
  return { cluster_name: E.spec.name, status: E.health(), timed_out: false, number_of_nodes: E.nodes.filter((n) => n.active && !n.left && serving(n)).length, number_of_data_nodes: E.nodes.filter((n) => n.group && n.active && !n.left && serving(n)).length,
    active_primary_shards: ap, active_shards: as, relocating_shards: c.rel, initializing_shards: c.ini, unassigned_shards: c.ua, delayed_unassigned_shards: c.delayed, number_of_pending_tasks: E.q.length,
    active_shards_percent_as_number: Math.round(as / Math.max(1, c.alive) * 1000) / 10 };
}
export function runRequest(E: Engine, text: string): ApiResult {
  const lines = text.trim().split('\n'); const first = (lines.shift() || '').trim(); const m = first.match(/^(GET|PUT|POST|DELETE|HEAD)\s+(\S+)$/i);
  if (!m) return err(400, 'parse_exception', 'Expected a request line like GET _cluster/health');
  let body: any = null; const rest = lines.join('\n').trim(); if (rest) { try { body = JSON.parse(rest) } catch (e: any) { return err(400, 'json_parse_exception', String(e.message || e)) } }
  const method = m[1].toUpperCase(); const [rawPath, qs] = m[2].split('?'); const path = rawPath.replace(/^\/+/, ''); const q = new URLSearchParams(qs || ''); const v = q.has('v');
  const seg = path.split('/');
  if (path === '' && method === 'GET') return { status: 200, body: { name: E.nodes[Math.max(0, E.master)].name, cluster_name: E.spec.name, version: { number: '9.5.0', build_flavor: E.spec.mode === 'serverless' ? 'serverless' : 'default', note: 'Shard City model, not a real cluster' }, tagline: 'You Know, for Search' } };
  if (path === '_cluster/health') return { status: 200, body: health(E) };
  if (path === '_cluster/settings') {
    if (method === 'GET') { const pers: Record<string, any> = {}; for (const [k, val] of Object.entries(E.spec.settings)) if (SETTING_BY_KEY.get(k)?.def !== val) pers[k] = val; const out: any = { persistent: pers, transient: {} }; if (q.get('include_defaults') === 'true') out.defaults = Object.fromEntries(SETTINGS.map((s) => [s.key, s.def])); return { status: 200, body: out } }
    if (method === 'PUT') { const src = { ...(body?.persistent || {}), ...(body?.transient || {}) }; if (!Object.keys(src).length) return err(400, 'action_request_validation_exception', 'no settings to update');
      const flat: Record<string, any> = {}; const walk = (o: any, p: string) => { for (const [k, val] of Object.entries(o)) { const key = p ? p + '.' + k : k; if (val && typeof val === 'object') walk(val, key); else flat[key] = val } }; walk(src, '');
      for (const [k, val] of Object.entries(flat)) { const d = SETTING_BY_KEY.get(k); if (!d) return err(400, 'illegal_argument_exception', `persistent setting [${k}], not recognized (or not modelled)`); if (!d.dynamic) return err(400, 'illegal_argument_exception', `persistent setting [${k}], not dynamically updateable`) }
      const done: Record<string, any> = {}; for (const [k, val] of Object.entries(flat)) { const r = setSetting(E, k, val); if (!r.ok) return err(400, 'illegal_argument_exception', r.msg); done[k] = E.spec.settings[k] }
      return { status: 200, body: { acknowledged: true, persistent: done, transient: {} } } }
  }
  if (path === '_cluster/allocation/explain') {
    let c = E.copies.find((x) => !x.dead && x.st === ST.U);
    if (body?.index) { const ix = E.ix.find((x) => !x.dead && x.name === body.index); if (!ix) return err(404, 'index_not_found_exception', `no such index [${body.index}]`); const sh = ix.copies[body.shard || 0]; if (!sh) return err(400, 'illegal_argument_exception', 'no such shard'); c = sh.find((x) => !x.dead && x.p === !!body.primary) || sh[0] }
    if (!c) return err(400, 'illegal_argument_exception', 'There are no unassigned shards in this cluster to explain. Specify an assigned shard in the request body to explain it.');
    return { status: 200, body: explain(E, c) };
  }
  if (path === '_cluster/reroute' && method === 'POST') { let k = 0; if (q.get('retry_failed') === 'true') for (const c of E.copies) if (c.fails) { c.fails = 0; k++ } E.uaDirty = true; E.enqueue('reroute', null); return { status: 200, body: { acknowledged: true, note: `${k} copies reset for retry` } } }
  if (path === '_cluster/pending_tasks') return { status: 200, body: { tasks: E.q.slice(0, 200).map((t, i) => ({ insert_order: E.csv + i, priority: t.type === 'node-left' ? 'IMMEDIATE' : t.type === 'shard-started' ? 'URGENT' : 'HIGH', source: t.type, time_in_queue_millis: Math.round((E.t - t.t) * 1000) })) } };
  if (seg[0] === '_cat') {
    const what = seg[1], f = seg[2];
    switch (what) {
      case 'health': { const h = health(E); return { status: 200, text: table([[Math.round(E.t), E.spec.name, h.status, h.number_of_nodes, h.number_of_data_nodes, h.active_shards, h.active_primary_shards, h.relocating_shards, h.initializing_shards, h.unassigned_shards, h.number_of_pending_tasks, h.active_shards_percent_as_number + '%']], ['epoch', 'cluster', 'status', 'node.total', 'node.data', 'shards', 'pri', 'relo', 'init', 'unassign', 'pending_tasks', 'active_shards_percent'], v) } }
      case 'master': return { status: 200, text: E.master >= 0 ? table([[E.nodes[E.master].name, E.nodes[E.master].name, E.spec.zones[E.nodes[E.master].zone]]], ['id', 'node', 'zone'], v) : '' };
      case 'nodes': return { status: 200, text: table(E.nodes.filter((n) => n.active && !n.left).map((n) => [n.name, Math.round(n.heap * 100), n.group ? Math.round(n.disk * 100) : '-', Math.round(Math.max(n.wu, n.su) * 100), n.roles.map((r) => ({ master: 'm', voting_only: 'v', data_hot: 'h', data_warm: 'w', data_cold: 'c', data_frozen: 'f', data_content: 's', ingest: 'i', ml: 'l', transform: 't', remote_cluster_client: 'r' } as any)[r]).join('') || '-', E.master === n.i ? '*' : '-', E.spec.zones[n.zone]]), ['name', 'heap.percent', 'disk.percent', 'load', 'node.role', 'master', 'zone'], v) };
      case 'shards': { const rows = E.copies.filter((c) => !c.dead && (!f || c.ix.name.startsWith(f.replace('*', '')))).map((c) => [c.ix.name, c.sh, c.p ? 'p' : 'r', STN[c.st], gbs(c.ix.sz[c.sh]), c.n >= 0 ? E.nodes[c.n].name + (c.st === ST.R ? ' -> ' + E.nodes[c.to].name : '') : '', c.st === ST.U ? (c.last >= 0 ? 'NODE_LEFT' : c.fresh ? 'INDEX_CREATED' : 'ALLOCATION_FAILED') : '']); return { status: 200, text: table(rows, ['index', 'shard', 'prirep', 'state', 'store', 'node', 'unassigned.reason'], v) } }
      case 'allocation': return { status: 200, text: table(E.nodes.filter((n) => n.group && n.active && !n.left).map((n) => [n.cs.size, gbs(n.used), gbs(n.cap - n.used), gbs(n.cap), Math.round(n.disk * 100), n.name]), ['shards', 'disk.used', 'disk.avail', 'disk.total', 'disk.percent', 'node'], v) };
      case 'recovery': return { status: 200, text: table([...E.rec].filter((c) => !c.dead).map((c) => [c.ix.name, c.sh, c.rt === 'peer' || c.rt === 'ops' ? 'peer' : c.rt === 'local' ? 'existing_store' : c.rt === 'snap' ? 'snapshot' : c.rt === 'new' ? 'empty_store' : c.rt, c.st === ST.R ? 'relocation' : 'index', c.src >= 0 ? E.nodes[c.src].name : 'n/a', E.nodes[c.st === ST.R ? c.to : c.n]?.name || '', Math.round(Math.max(0, 1 - c.rb / Math.max(.001, c.ix.sz[c.sh] + .05)) * 100) + '%']), ['index', 'shard', 'type', 'stage', 'source_node', 'target_node', 'bytes_percent'], v) };
      case 'pending_tasks': return { status: 200, text: table(E.q.map((t, i) => [E.csv + i, Math.round((E.t - t.t) * 1000) + 'ms', t.type === 'node-left' ? 'IMMEDIATE' : t.type === 'shard-started' ? 'URGENT' : 'HIGH', t.type]), ['insertOrder', 'timeInQueue', 'priority', 'source'], v, 500) };
      case 'indices': return { status: 200, text: table(E.ix.filter((x) => !x.dead && (!f || x.name.startsWith(f.replace('*', '')))).map((x) => { let un = 0, un_p = 0; x.copies.forEach((a) => a.forEach((c) => { if (!c.dead && c.st === ST.U) { un++; if (c.p) un_p++ } })); return [un_p ? 'red' : un ? 'yellow' : 'green', x.blocked ? 'read_only' : 'open', x.name, x.P, x.R, gbs(x.sz.reduce((a, b) => a + b, 0) * (1 + x.R)), x.tier] }), ['health', 'status', 'index', 'pri', 'rep', 'store.size', 'tier'], v) };
      case 'thread_pool': return { status: 200, text: table(E.nodes.filter((n) => n.group && n.active && !n.left).flatMap((n) => [[n.name, 'write', Math.round(Math.min(1, n.wu) * 100) + '%', Math.round(Math.max(0, n.wu - .8) * 40000), Math.round(n.rej)], [n.name, 'search', Math.round(Math.min(1, n.su) * 100) + '%', Math.round(Math.max(0, n.su - .8) * 4000), Math.round(Math.max(0, n.sl - n.capS))]]), ['node_name', 'name', 'active', 'queue', 'rejected/s'], v) };
      default: return err(400, 'illegal_argument_exception', `the model supports _cat/{health,master,nodes,shards,allocation,recovery,pending_tasks,indices,thread_pool}`);
    }
  }
  if (path === '_ilm/policy' || path === '_data_stream') return { status: 200, body: path === '_ilm/policy' ? Object.fromEntries(E.spec.policies.map((p) => [p.name, { policy: p }])) : { data_streams: E.streams.filter((s) => !s.tenant).map((s) => ({ name: s.name, generation: s.gen, indices: s.list.filter((x) => !x.dead).map((x) => ({ index_name: x.name, tier: x.tier })), template: s.tpl.name, ilm_policy: s.tpl.policy })) } };
  if (seg[0] === '_nodes' && seg[2] === 'shutdown' && method === 'PUT') { const n = E.nodes.find((x) => x.name === seg[1]); if (!n) return err(404, 'resource_not_found_exception', `node [${seg[1]}] not found`); const type = body?.type || 'restart'; if (type === 'remove') { E.act({ type: 'drain', node: n.i }); return { status: 200, body: { acknowledged: true, note: `${n.name}: shards will move away (modelled as allocation exclusion)` } } } E.act({ type: 'kill', node: n.i }); E.after(60, () => E.act({ type: 'restart', node: n.i })); return { status: 200, body: { acknowledged: true, note: `${n.name}: stopping for 60 s; replicas wait for it` } } }
  const name = seg[0];
  if (seg.length === 1 && method === 'PUT' && name) {
    if (E.ix.some((x) => !x.dead && x.name === name)) return err(400, 'resource_already_exists_exception', `index [${name}] already exists`);
    const P = +(body?.settings?.number_of_shards ?? body?.settings?.index?.number_of_shards ?? 1), R = +(body?.settings?.number_of_replicas ?? body?.settings?.index?.number_of_replicas ?? 1);
    const L = shardLimit(E); if (L.open + P * (1 + R) > L.limit) return err(400, 'validation_exception', `Validation Failed: 1: this action would add [${P * (1 + R)}] shards, but this cluster currently has [${L.open}]/[${L.limit}] maximum normal shards open;`);
    E.enqueue('create-index', () => { const ix = makeIndex(E, null, null, 'hot', P, R, false, E.t, name); ix.rolledAt = E.t; for (let sh = 0; sh < P; sh++) { ix.sz[sh] = .01; const p = newCopy(E, ix, sh, true, E.spec.mode === 'stateful' ? 'data' : 'index'); p.fresh = true; if (E.spec.mode === 'stateful') for (let r = 0; r < R; r++) newCopy(E, ix, sh, false, 'data'); else newCopy(E, ix, sh, false, 'search') } });
    return { status: 200, body: { acknowledged: true, shards_acknowledged: false, index: name, note: 'queued at the master' } };
  }
  const idx = E.ix.filter((x) => !x.dead && (x.name === name || (name.endsWith('*') && x.name.startsWith(name.slice(0, -1))) || x.st?.name === name));
  if (seg.length === 1 && method === 'DELETE') { if (!idx.length) return err(404, 'index_not_found_exception', `no such index [${name}]`); idx.forEach((x) => E.enqueue('delete-index', () => delIndex(E, x))); return { status: 200, body: { acknowledged: true, indices: idx.length } } }
  if (seg[1] === '_settings' && method === 'PUT') { const R = body?.number_of_replicas ?? body?.index?.number_of_replicas; if (R == null) return err(400, 'illegal_argument_exception', 'the model applies index.number_of_replicas only'); if (!idx.length) return err(404, 'index_not_found_exception', `no such index [${name}]`); idx.forEach((x) => setReplicas(E, x, +R)); E.enqueue('settings', null); return { status: 200, body: { acknowledged: true } } }
  if (seg[1] === '_rollover' && method === 'POST') { const st = E.streams.find((s) => s.name === name); if (!st) return err(400, 'illegal_argument_exception', `rollover target [${name}] does not exist`); st.rolling = true; E.enqueue('create-index', () => rollover(E, st, 'manual _rollover')); return { status: 200, body: { acknowledged: true, old_index: st.wi?.name, rolled_over: true, note: 'queued at the master' } } }
  if (seg[1] === '_search') { const m = E.m; return { status: m.bad400 ? 400 : 200, body: m.bad400 ? { error: { type: m.K > E.cfg.maxWin ? 'illegal_argument_exception' : 'too_many_buckets_exception', reason: m.K > E.cfg.maxWin ? `Result window is too large, from + size must be less than or equal to: [${E.cfg.maxWin}] but was [${m.K}]` : 'Trying to create too many buckets' }, status: 400 } : { took: Math.round(m.p50), timed_out: m.partial > .2, _shards: { total: m.targeted, successful: m.queried, skipped: m.skipped, failed: m.failedShards }, hits: { total: { value: 10000, relation: 'gte' } }, note: 'modelled summary of the search app’s query, not real hits' } } }
  return err(400, 'unsupported_operation', `The model does not implement ${method} /${path}. Try GET _cluster/health, GET _cat/shards?v, PUT _cluster/settings, GET _cluster/allocation/explain.`);
}
export const EXAMPLES = ['GET _cluster/health', 'GET _cat/nodes?v', 'GET _cat/shards?v', 'GET _cat/allocation?v', 'GET _cat/recovery?v', 'GET _cat/pending_tasks?v', 'GET _cat/indices?v', 'GET _cat/thread_pool?v', 'GET _cluster/allocation/explain',
  'PUT _cluster/settings\n{\n  "persistent": {\n    "cluster.routing.allocation.node_concurrent_incoming_recoveries": 8,\n    "cluster.routing.allocation.node_concurrent_outgoing_recoveries": 8,\n    "indices.recovery.max_bytes_per_sec": "200mb"\n  }\n}',
  'PUT _cluster/settings\n{\n  "persistent": { "cluster.routing.allocation.enable": "primaries" }\n}', 'POST _cluster/reroute?retry_failed=true', 'PUT my-index\n{\n  "settings": { "number_of_shards": 6, "number_of_replicas": 1 }\n}', 'GET _ilm/policy', 'GET _data_stream', 'GET logs-*/_search'];
