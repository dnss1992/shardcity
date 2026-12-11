# Shard City v3 — design

Approved in chat on 2026-12-11 as the feature list "everything PGSimCity has that maps to Elasticsearch, plus a cluster builder and experiments".

## Intent

Turn Shard City from a fixed set of presets into a sandbox: design any Elasticsearch cluster (stateful 9.5 or Serverless), edit every part of it, break it with faults and load, at up to 1,000 nodes, and learn what happens and why. Teaching first; per-pool calibration lets a user plug in their own benchmark numbers so runs can inform sizing.

## Goals

- **Cluster spec** as the single source of truth: node pools (count, roles, tier, zones, attributes, hardware profile, calibration overrides), cluster settings (real keys, defaults, dynamic vs static), index templates / data streams (shards, replicas, refresh, durability, routing, field count, doc size, ingest weight, lifecycle policy), ILM and data stream lifecycle policies, ingest pipelines, workload. Editable as forms or JSON, validated, saved locally, exported/imported, shareable by URL.
- **Engine** rewritten as a DOM-free, deterministic (seeded) TypeScript module on one honest cluster clock (cluster seconds; playback multiplier). Runs on the main thread live and in a Web Worker headless (phase 2).
- **Mechanics:** coordination (elections, quorum, fault detection, batched master queue, publication cost from node count and state size), allocation deciders incl. awareness/forced, filters, disk, throttles, total_shards_per_node, tier preference, allocation.enable; recovery (peer, ops-based, local, snapshot, reuse after delayed timeout); write path, search path (can_match, ARS, max_concurrent_shard_requests, reduce, breakers), JVM/GC, watermarks, ILM tiers, searchable snapshots, Serverless tiers/object store/autoscaler.
- **Views:** 3D city with LOD (heat far, shard tiles and pods near); Diagnose (_cat tables, allocation explain, shard heat-map); Dev Tools console executing ES API calls against the model; inspector; tour; command palette; context menu with faults.
- **Experiments (phase 2):** load profiles and mixes, client retry policies, full fault catalogue, timeline scripts with pass/fail checks, headless fast-forward, charts, replay/rewind, A/B compare, JSON/CSV export.
- **Depth (phase 3):** query lab and profiler, walk/fly, day/night, challenges, PNG export, a second cluster for CCS/CCR.
- **Scale:** 1,000 nodes and ~250k shard copies smooth in the browser; headless ≥100× real time.

## Non-goals / anti-goals

Running real Elasticsearch; claiming sizing accuracy without calibration; security/RBAC beyond an expired transport-certificate fault; Kibana; ML internals; analytics. Failure would be: numbers presented as measurements, edits that silently produce combinations ES would refuse, or a 1,000-node city too slow to use.

## Approach (decided)

TypeScript + Vite + three.js, like PGSimCity. Engine DOM-free so the same code runs live and in a worker. Deterministic RNG everywhere in the engine. Vitest for engine invariants. GitHub Actions deploys GitHub Pages; the claude.ai artifact is republished from a single-file build.

Rejected: keep extending the single HTML file (sim and render are entangled, no headless runs, untestable); engine-in-worker for live view too (per-frame state streaming of ~250k copies costs more than it saves at this scale).

## Left to the builder

Visual layout details, exact model coefficients (documented in code, editable as calibration), which settings beyond the ~60 core ones to expose.
