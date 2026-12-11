// Ready-made cluster specs. Every one of them can be edited in the builder or as JSON.
import type { Spec, NodePool, Hardware, Template, Policy, Role, Mode, Pipeline } from './types';
import { defaults } from './settings';

const HW: Record<string, Hardware> = {
  master: { cores: 4, heapGB: 8, ramGB: 16, diskGB: 100, disk: 'ssd', netGbps: 10 },
  mixed: { cores: 8, heapGB: 16, ramGB: 32, diskGB: 0, disk: 'ssd', netGbps: 10 },
  hot: { cores: 16, heapGB: 31, ramGB: 64, diskGB: 0, disk: 'nvme', netGbps: 25 },
  warm: { cores: 8, heapGB: 31, ramGB: 64, diskGB: 0, disk: 'ssd', netGbps: 10 },
  cold: { cores: 8, heapGB: 31, ramGB: 64, diskGB: 0, disk: 'hdd', netGbps: 10 },
  frozen: { cores: 8, heapGB: 31, ramGB: 64, diskGB: 0, disk: 'ssd', netGbps: 25 },
  coord: { cores: 8, heapGB: 16, ramGB: 32, diskGB: 100, disk: 'ssd', netGbps: 25 },
  ingest: { cores: 32, heapGB: 16, ramGB: 64, diskGB: 100, disk: 'ssd', netGbps: 10 },
  index: { cores: 16, heapGB: 31, ramGB: 64, diskGB: 0, disk: 'nvme', netGbps: 25 },
  search: { cores: 16, heapGB: 31, ramGB: 64, diskGB: 0, disk: 'nvme', netGbps: 25 },
};
export const HW_PROFILES = HW;
const pool = (id: string, count: number, roles: Role[], hw: string, extra: Partial<NodePool> = {}): NodePool =>
  ({ id, name: id, count, roles, zones: [], hw: { ...HW[hw] }, ...extra });
const tpl = (name: string, streams: number, shards: number, replicas: number, weight: number, policy: string, searchable: boolean, extra: Partial<Template> = {}): Template =>
  ({ id: name, name, streams, shards, replicas, refresh: 1, durability: 'request', skew: 0, fields: 400, docBytes: 500, weight, policy, searchable, ...extra });
export const POLICIES: Record<string, Policy> = {
  logs: { name: 'logs', rollover: { maxShardGB: 50, maxAgeH: 24 }, warm: { minAgeH: 24, forcemerge: true }, cold: { minAgeH: 48 }, frozen: { minAgeH: 120 }, deleteAfterH: 336 },
  metrics: { name: 'metrics', rollover: { maxShardGB: 50, maxAgeH: 24 }, warm: { minAgeH: 24, forcemerge: true }, cold: { minAgeH: 72 }, deleteAfterH: 240 },
  short: { name: 'short', rollover: { maxShardGB: 50, maxAgeH: 24 }, deleteAfterH: 72 },
  catalog: { name: 'catalog', rollover: { maxShardGB: 100000, maxAgeH: 1e6 } },
  dsl: { name: 'dsl', rollover: { maxShardGB: 50, maxAgeH: 24 }, deleteAfterH: 336 },
};
const PIPES: Pipeline[] = [
  { name: 'logs-default', processors: [{ type: 'grok', costUs: 40 }, { type: 'date', costUs: 5 }, { type: 'geoip', costUs: 15 }, { type: 'set', costUs: 2 }] },
  { name: 'none', processors: [] },
];
function base(name: string, mode: Mode, zones: number, pools: NodePool[], templates: Template[], ingestDocs: number, searchQps: number, policies: string[]): Spec {
  return {
    v: 3, name, mode, zones: ['a', 'b', 'c'].slice(0, zones), pools, settings: defaults(), templates,
    policies: policies.map((p) => JSON.parse(JSON.stringify(POLICIES[p]))), pipelines: JSON.parse(JSON.stringify(PIPES)),
    workload: { ingestDocs, searchQps, range: '24h', page: 1, aggs: 'terms', bulkDocs: 1000, retry: 'backoff', pipeline: mode === 'stateful' ? 'logs-default' : 'none' },
    repo: true, serverless: mode === 'serverless' ? { cacheFrac: .55, autoscale: true } : undefined,
  };
}
const tiered = (m: number, hot: number, warm: number, cold: number, frozen: number, coord: number, ingest: number): NodePool[] => [
  pool('masters', m, ['master'], 'master'), pool('hot', hot, ['data_hot', 'data_content'], 'hot'), pool('warm', warm, ['data_warm'], 'warm'),
  pool('cold', cold, ['data_cold'], 'cold'), pool('frozen', frozen, ['data_frozen'], 'frozen'), pool('coordinating', coord, [], 'coord'), pool('ingest', ingest, ['ingest'], 'ingest'),
].filter((p) => p.count > 0);
const sl = (idx: number, srch: number, idxMax: number, srchMax: number): NodePool[] => [
  pool('masters', 3, ['master'], 'master'), pool('indexing', idx, ['data_hot'], 'index', { kind: 'index', min: idx, max: idxMax }), pool('search', srch, ['data_hot'], 'search', { kind: 'search', min: srch, max: srchMax }),
];
export const PRESETS: Record<string, { label: string; mode: Mode; make: () => Spec }> = {
  dev3: { label: 'Dev · 3 mixed nodes', mode: 'stateful', make: () => { const s = base('dev-3', 'stateful', 1, [pool('all-in-one', 3, ['master', 'data_hot', 'data_content', 'ingest'], 'mixed')], [tpl('logs-app', 1, 1, 1, 1, 'short', true)], 4000, 3, ['short']); return s } },
  demo14: { label: 'Demo · 14 nodes, all tiers', mode: 'stateful', make: () => base('demo-14', 'stateful', 3, tiered(3, 3, 3, 2, 1, 1, 1), [tpl('logs-app', 2, 3, 1, 1, 'logs', true)], 30000, 8, ['logs']) },
  n30: { label: '30 nodes', mode: 'stateful', make: () => base('logs-30', 'stateful', 3, tiered(3, 12, 6, 3, 3, 2, 1), [tpl('logs', 6, 6, 1, 1, 'logs', true)], 150000, 20, ['logs']) },
  n100: { label: '100 nodes', mode: 'stateful', make: () => base('logs-100', 'stateful', 3, tiered(3, 45, 24, 12, 9, 4, 3), [tpl('logs', 14, 12, 1, .7, 'logs', true), tpl('metrics', 4, 6, 1, .2, 'metrics', false), tpl('traces', 2, 6, 1, .1, 'short', false)], 600000, 40, ['logs', 'metrics', 'short']) },
  n1000: { label: '1,000 nodes', mode: 'stateful', make: () => base('logs-1000', 'stateful', 3, tiered(3, 533, 240, 120, 60, 24, 20), [tpl('logs', 40, 24, 1, .7, 'logs', true), tpl('metrics', 12, 12, 1, .2, 'metrics', false), tpl('traces', 8, 12, 1, .1, 'short', false)], 6000000, 120, ['logs', 'metrics', 'short']) },
  search30: { label: 'E-commerce search · 30 nodes', mode: 'stateful', make: () => { const s = base('catalog-30', 'stateful', 3, [pool('masters', 3, ['master'], 'master'), pool('content', 24, ['data_content', 'data_hot'], 'hot'), pool('coordinating', 3, [], 'coord')], [tpl('products', 1, 12, 2, 1, 'catalog', true, { docBytes: 4000, fields: 900 })], 2000, 600, ['catalog']); s.workload.range = 'all'; s.workload.pipeline = 'none'; return s } },
  saas100: { label: 'Multi-tenant SaaS · 100 nodes', mode: 'stateful', make: () => base('saas-100', 'stateful', 3, tiered(3, 60, 24, 0, 0, 8, 5), [tpl('tenant', 300, 1, 1, .6, 'short', true, { fields: 1500 }), tpl('logs', 6, 12, 1, .4, 'metrics', true)], 400000, 60, ['short', 'metrics']) },
  sl14: { label: 'Serverless · demo', mode: 'serverless', make: () => base('serverless-demo', 'serverless', 3, sl(3, 3, 6, 6), [tpl('logs-app', 2, 3, 0, 1, 'dsl', true)], 30000, 8, ['dsl']) },
  sl30: { label: 'Serverless · 30 nodes', mode: 'serverless', make: () => base('serverless-30', 'serverless', 3, sl(12, 15, 24, 30), [tpl('logs', 6, 6, 0, 1, 'dsl', true)], 150000, 20, ['dsl']) },
  sl100: { label: 'Serverless · 100 nodes', mode: 'serverless', make: () => base('serverless-100', 'serverless', 3, sl(40, 57, 80, 114), [tpl('logs', 14, 12, 0, .8, 'dsl', true), tpl('metrics', 6, 6, 0, .2, 'dsl', false)], 600000, 40, ['dsl']) },
  sl1000: { label: 'Serverless · 1,000 nodes', mode: 'serverless', make: () => base('serverless-1000', 'serverless', 3, sl(400, 597, 600, 900), [tpl('logs', 40, 24, 0, .8, 'dsl', true), tpl('metrics', 20, 12, 0, .2, 'dsl', false)], 6000000, 120, ['dsl']) },
};
export const DEFAULT_PRESET = 'n100';
export const newPool = (mode: Mode, kind: string): NodePool => kind === 'master' ? pool('masters-2', 3, ['master'], 'master') : mode === 'serverless' ? pool(kind + '-2', 3, ['data_hot'], kind === 'search' ? 'search' : 'index', { kind: kind === 'search' ? 'search' : 'index', min: 3, max: 6 }) : pool('pool-' + kind, 3, kind === 'coordinating' ? [] : [('data_' + kind) as Role], ['hot', 'warm', 'cold', 'frozen'].includes(kind) ? kind : 'coord');
export const newTemplate = (): Template => tpl('logs-new', 1, 3, 1, .1, 'logs', true);
