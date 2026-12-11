// Shard City engine types. The engine is DOM-free and deterministic (all randomness via Rng).
export type Mode = 'stateful' | 'serverless';
export type Role = 'master' | 'voting_only' | 'data_hot' | 'data_warm' | 'data_cold' | 'data_frozen' | 'data_content' | 'ingest' | 'ml' | 'transform' | 'remote_cluster_client';
export type Tier = 'hot' | 'warm' | 'cold' | 'frozen';
export type Group = Tier | 'index' | 'search';
export type DiskType = 'nvme' | 'ssd' | 'network' | 'hdd';

export interface Hardware { cores: number; heapGB: number; ramGB: number; diskGB: number; disk: DiskType; netGbps: number }
/** Calibration from your own benchmarks. Empty = illustrative defaults derived from hardware. */
export interface Calib { writeDocsPerSec?: number; searchShardReqPerSec?: number }

export interface NodePool {
  id: string; name: string; count: number; roles: Role[];
  /** zone indexes to spread over; empty = all zones */
  zones: number[];
  hw: Hardware; calib?: Calib;
  /** serverless tiers: 'index' | 'search'; autoscaling bounds */
  kind?: 'index' | 'search'; min?: number; max?: number;
  attrs?: Record<string, string>;
  version?: string;
}
export interface Template {
  id: string; name: string; streams: number; shards: number; replicas: number;
  refresh: number; durability: 'request' | 'async';
  /** 0 = even routing by _id; 0.8 = 80% of one stream's docs hash to shard 0 */
  skew: number; fields: number; docBytes: number; weight: number; policy: string; searchable: boolean;
}
export interface Policy {
  name: string;
  rollover: { maxShardGB: number; maxAgeH: number };
  warm?: { minAgeH: number; forcemerge?: boolean; replicas?: number };
  cold?: { minAgeH: number; replicas?: number };
  frozen?: { minAgeH: number };
  deleteAfterH?: number;
}
export interface Pipeline { name: string; processors: { type: string; costUs: number }[]; failRate?: number }
export interface Workload {
  ingestDocs: number; searchQps: number;
  range: '24h' | '30d' | 'all';
  page: number; // 1 = first page; >1 uses from/size; 0 = search_after
  aggs: 'none' | 'terms' | 'high_card';
  bulkDocs: number; retry: 'backoff' | 'aggressive' | 'none';
  pipeline: string;
}
export interface Spec {
  v: 3; name: string; mode: Mode; zones: string[];
  pools: NodePool[]; settings: Record<string, string | number | boolean>;
  templates: Template[]; policies: Policy[]; pipelines: Pipeline[];
  workload: Workload; repo: boolean;
  serverless?: { cacheFrac: number; autoscale: boolean };
}

export const ST = { S: 0, I: 1, R: 2, U: 3 } as const;
export type CopyState = 0 | 1 | 2 | 3;

export interface Luc { buf: number; tlog: number; segs: number[]; merging: number; rT: number; flushes: number; refreshes: number; refSeq: number; seq: number }
export interface Copy {
  id: number; ix: Index; sh: number; p: boolean; kind: 'data' | 'index' | 'search';
  n: number; st: CopyState; to: number; rb: number; rt: string; src: number; last: number; until: number;
  fresh: boolean; snap: boolean; luc: Luc | null; dead: boolean; pend: boolean; on: boolean; fails: number; why?: string;
}
export interface Stream { id: number; name: string; tpl: Template; w: number; list: Index[]; gen: number; wi: Index | null; rolling: boolean; tenant?: boolean }
export interface Index {
  id: number; name: string; st: Stream | null; tpl: Template | null; tier: Tier; P: number; R: number;
  sz: Float64Array; rate: Float64Array; copies: Copy[][]; write: boolean; blocked: boolean; dead: boolean;
  born: number; rolledAt: number; phase: string; fields: number; tenant?: boolean; frozen?: boolean;
}
export interface Node {
  i: number; name: string; pool: number; roles: Role[]; group: Group | null; tier: Tier | null; zone: number;
  master: boolean; votingOnly: boolean; coord: boolean; ingest: boolean;
  up: boolean; left: boolean; active: boolean; cs: Set<Copy>;
  capW: number; capS: number; cap: number; heapGB: number; pageCacheGB: number; svcMul: number; cacheCap: number;
  wl: number; sl: number; wu: number; su: number; heap: number; used: number; extra: number; inGB: number; disk: number;
  recIn: number; recPrim: number; mc: number; recOut: number; throttle: boolean; cold: number; hit: number; sms: number; ws: number;
  gc: number; slow: number; partitioned: boolean; certExpired: boolean; excluded: boolean; version: number; rej: number;
  x: number; z: number; w: number; d: number; h: number; riseAt: number; downAt: number;
}
export interface LogEntry { t: number; msg: string; cls: string }
export interface Task { type: string; fn: (() => void) | null; t: number }
export interface Metrics {
  R: number; ack: number; rejW: number; rejS: number; rej: number; r503: number; unavail: number; blockedDocs: number;
  Q: number; sOK: number; s400: number; p50: number; p99: number; targeted: number; queried: number; skipped: number; failedShards: number;
  waves: number; cm: number; K: number; cHeap: number; breaker: number; partial: number; hit: number; gets: number; bad400: boolean;
  recGBs: number; promo: number; wlat: number; retryAmp: number;
}
