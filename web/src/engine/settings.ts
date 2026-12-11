// Registry of the Elasticsearch settings the model honours: real keys, real defaults, dynamic vs static.
import type { Mode } from './types';
export type SType = 'pct' | 'bytes' | 'int' | 'time' | 'enum' | 'bool' | 'str';
export interface SettingDef { key: string; def: string | number | boolean; type: SType; dynamic: boolean; scope: 'cluster' | 'index' | 'node'; doc: string; enum?: string[]; modes?: Mode[]; min?: number; max?: number }
const S = (key: string, def: any, type: SType, dynamic: boolean, scope: SettingDef['scope'], doc: string, extra: Partial<SettingDef> = {}): SettingDef => ({ key, def, type, dynamic, scope, doc, ...extra });
export const SETTINGS: SettingDef[] = [
  S('cluster.routing.allocation.enable', 'all', 'enum', true, 'cluster', 'Which shards may be allocated: all, primaries, new_primaries or none. Set to primaries during a rolling restart.', { enum: ['all', 'primaries', 'new_primaries', 'none'] }),
  S('cluster.routing.rebalance.enable', 'all', 'enum', true, 'cluster', 'Which shards may be rebalanced between nodes.', { enum: ['all', 'primaries', 'replicas', 'none'] }),
  S('cluster.routing.allocation.cluster_concurrent_rebalance', 2, 'int', true, 'cluster', 'Shard moves for balance allowed at once across the cluster.', { min: 0, max: 1000 }),
  S('cluster.routing.allocation.node_concurrent_incoming_recoveries', 2, 'int', true, 'cluster', 'Recoveries a node may receive at once.', { min: 1, max: 100 }),
  S('cluster.routing.allocation.node_concurrent_outgoing_recoveries', 2, 'int', true, 'cluster', 'Recoveries a node may send at once.', { min: 1, max: 100 }),
  S('cluster.routing.allocation.node_initial_primaries_recoveries', 4, 'int', true, 'cluster', 'Primaries recovering from local disk at once per node.', { min: 1, max: 100 }),
  S('cluster.routing.allocation.awareness.attributes', 'zone', 'str', true, 'cluster', 'Node attributes to spread shard copies across. Empty disables awareness.'),
  S('cluster.routing.allocation.awareness.force.zone.values', '', 'str', true, 'cluster', 'Forced awareness: comma-separated zone names. Copies stay unassigned rather than pile into surviving zones.'),
  S('cluster.routing.allocation.exclude._name', '', 'str', true, 'cluster', 'Comma-separated node names to drain: their shards move away.'),
  S('cluster.routing.allocation.disk.threshold_enabled', true, 'bool', true, 'cluster', 'Whether disk watermarks are enforced.'),
  S('cluster.routing.allocation.disk.watermark.low', '85%', 'pct', true, 'cluster', 'No new shard copies are allocated to a node above this.'),
  S('cluster.routing.allocation.disk.watermark.high', '90%', 'pct', true, 'cluster', 'Shards are relocated away from a node above this.'),
  S('cluster.routing.allocation.disk.watermark.flood_stage', '95%', 'pct', true, 'cluster', 'Indices with a shard on a node above this get index.blocks.read_only_allow_delete.'),
  S('cluster.routing.allocation.total_shards_per_node', -1, 'int', true, 'cluster', 'Hard cap on shard copies per node; -1 is unlimited.', { min: -1, max: 100000 }),
  S('cluster.max_shards_per_node', 1000, 'int', true, 'cluster', 'Cluster-wide limit is this × non-frozen data nodes; creating more shards is refused.', { min: 1, max: 100000 }),
  S('cluster.max_shards_per_node.frozen', 3000, 'int', true, 'cluster', 'Same limit for frozen data nodes.', { min: 1, max: 100000 }),
  S('indices.recovery.max_bytes_per_sec', '40mb', 'bytes', true, 'cluster', 'Total inbound and outbound recovery traffic per node.'),
  S('cluster.fault_detection.follower_check.interval', '1s', 'time', false, 'cluster', 'How often the master checks each node (static).'),
  S('cluster.fault_detection.follower_check.timeout', '10s', 'time', false, 'cluster', 'How long each check may take before it fails (static).'),
  S('cluster.fault_detection.follower_check.retry_count', 3, 'int', false, 'cluster', 'Consecutive failed checks before a node is removed (static).', { min: 1, max: 20 }),
  S('cluster.follower_lag.timeout', '90s', 'time', true, 'cluster', 'A node that has not applied a published state within this is removed.'),
  S('cluster.publish.timeout', '30s', 'time', true, 'cluster', 'How long the master waits for a publication to be committed.'),
  S('indices.breaker.total.limit', '95%', 'pct', true, 'cluster', 'Parent circuit breaker on real heap usage.'),
  S('indices.breaker.request.limit', '60%', 'pct', true, 'cluster', 'Breaker for per-request structures such as aggregations.'),
  S('indices.breaker.fielddata.limit', '40%', 'pct', true, 'cluster', 'Breaker for fielddata.'),
  S('indices.lifecycle.poll_interval', '10m', 'time', true, 'cluster', 'How often ILM checks each managed index.'),
  S('search.max_buckets', 65536, 'int', true, 'cluster', 'Aggregation buckets allowed in one response.', { min: 1, max: 10000000 }),
  S('search.default_search_timeout', '-1', 'time', true, 'cluster', 'Default search timeout; -1 means none. With a timeout, slow shards return partial results.'),
  S('search.max_open_scroll_context', 500, 'int', true, 'cluster', 'Open scroll contexts allowed per node.', { min: 1, max: 100000 }),
  S('cluster.routing.use_adaptive_replica_selection', true, 'bool', true, 'cluster', 'Route searches to the copy expected to answer fastest.'),
  S('action.search.pre_filter_shard_size', 128, 'int', true, 'cluster', 'Above this many target shards, a can_match round trip prunes shards that cannot match (request default).', { min: 1, max: 100000 }),
  S('action.search.max_concurrent_shard_requests', 5, 'int', true, 'cluster', 'Shard requests of one search running at once per node (request default).', { min: 1, max: 256 }),
  S('search.batched_reduce_size', 512, 'int', true, 'cluster', 'Shard results reduced at once on the coordinating node (request default).', { min: 2, max: 100000 }),
  S('indexing_pressure.memory.limit', '10%', 'pct', false, 'node', 'Heap share for in-flight indexing bytes; beyond it writes are rejected with 429 (static).'),
  S('thread_pool.write.queue_size', 10000, 'int', false, 'node', 'Write thread pool queue (static).', { min: 1, max: 1000000 }),
  S('thread_pool.search.queue_size', 1000, 'int', false, 'node', 'Search thread pool queue (static).', { min: 1, max: 1000000 }),
  S('indices.memory.index_buffer_size', '10%', 'pct', false, 'node', 'Heap shared by all shards’ indexing buffers on a node (static).'),
  S('index.unassigned.node_left.delayed_timeout', '1m', 'time', true, 'index', 'How long a replica lost with its node waits before being rebuilt elsewhere.'),
  S('index.translog.flush_threshold_size', '10gb', 'bytes', true, 'index', 'Translog size that triggers a flush (Lucene commit).'),
  S('index.merge.policy.max_merged_segment', '5gb', 'bytes', true, 'index', 'Largest segment a normal merge produces.'),
  S('index.merge.policy.segments_per_tier', 10, 'int', true, 'index', 'Segments allowed per tier before merging.', { min: 2, max: 100 }),
  S('index.max_result_window', 10000, 'int', true, 'index', 'from + size limit for a search.', { min: 1, max: 10000000 }),
  S('index.allocation.max_retries', 5, 'int', true, 'index', 'Failed allocation attempts before a copy stays unassigned until _cluster/reroute?retry_failed.', { min: 1, max: 100 }),
  S('index.routing.allocation.total_shards_per_node', -1, 'int', true, 'index', 'Per-index cap on copies per node; -1 is unlimited.', { min: -1, max: 10000 }),
  S('index.mapping.total_fields.limit', 1000, 'int', true, 'index', 'Fields allowed per index; past it, new dynamic fields are refused.', { min: 1, max: 1000000 }),
  S('serverless.search.cache_fraction', '55%', 'pct', true, 'cluster', 'Share of a search node’s disk used as the object-store cache.', { modes: ['serverless'] }),
  S('serverless.autoscaling.enabled', true, 'bool', true, 'cluster', 'Whether the autoscaler adds and removes nodes within each tier’s bounds.', { modes: ['serverless'] }),
];
export const SETTING_BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

export function parsePct(v: any): number { if (typeof v === 'number') return v > 1 ? v / 100 : v; const m = String(v).trim().match(/^([\d.]+)\s*%?$/); return m ? +m[1] / 100 : NaN }
export function parseBytesMB(v: any): number { const m = String(v).trim().toLowerCase().match(/^([\d.]+)\s*(b|kb|mb|gb|tb)?$/); if (!m) return NaN; const k = { b: 1 / 1048576, kb: 1 / 1024, mb: 1, gb: 1024, tb: 1048576 }[m[2] || 'b']; return +m[1] * k }
export function parseTimeS(v: any): number { const s = String(v).trim().toLowerCase(); if (s === '-1') return -1; const m = s.match(/^([\d.]+)\s*(ms|s|m|h|d)?$/); if (!m) return NaN; return +m[1] * ({ ms: .001, s: 1, m: 60, h: 3600, d: 86400 }[m[2] || 's']) }
export function coerce(def: SettingDef, v: any): { ok: boolean; value?: any; err?: string } {
  const s = typeof v === 'string' ? v.trim() : v;
  switch (def.type) {
    case 'pct': { const x = parsePct(s); return isFinite(x) && x > 0 && x <= 1 ? { ok: true, value: Math.round(x * 1000) / 10 + '%' } : { ok: false, err: 'expected a percentage like 85%' } }
    case 'bytes': { const x = parseBytesMB(s); return isFinite(x) && x > 0 ? { ok: true, value: String(s).toLowerCase() } : { ok: false, err: 'expected a size like 40mb or 10gb' } }
    case 'time': { const x = parseTimeS(s); return isFinite(x) ? { ok: true, value: String(s) } : { ok: false, err: 'expected a time like 1m or 30s' } }
    case 'int': { const x = Number(s); if (!Number.isInteger(x)) return { ok: false, err: 'expected an integer' }; if (def.min != null && x < def.min || def.max != null && x > def.max) return { ok: false, err: `must be between ${def.min} and ${def.max}` }; return { ok: true, value: x } }
    case 'bool': { if (s === true || s === 'true') return { ok: true, value: true }; if (s === false || s === 'false') return { ok: true, value: false }; return { ok: false, err: 'expected true or false' } }
    case 'enum': return def.enum!.includes(String(s)) ? { ok: true, value: String(s) } : { ok: false, err: 'one of ' + def.enum!.join(', ') };
    default: return { ok: true, value: String(s ?? '') };
  }
}
export function defaults(): Record<string, any> { const o: Record<string, any> = {}; for (const s of SETTINGS) o[s.key] = s.def; return o }
