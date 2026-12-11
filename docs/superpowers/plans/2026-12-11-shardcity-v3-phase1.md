# Shard City v3 phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the single-file v2 with a spec-driven, deterministic engine plus builder, city, Diagnose and Dev Tools, deployable to GitHub Pages and the artifact.

**Architecture:** `web/src/engine` is DOM-free and seeded; `web/src/render` draws the city from engine state with instancing and LOD; `web/src/ui` edits the spec, shows Diagnose/Dev Tools/inspector, and drives faults. `main.ts` wires them and owns the frame loop.

**Tech Stack:** TypeScript 5.9, Vite 8, three.js 0.187, Vitest 5, vite-plugin-singlefile 2.

**Spec:** `docs/superpowers/specs/2026-12-11-shardcity-v3-design.md`

## Global Constraints

- Engine files import nothing from DOM, three.js or `web/src/ui`; all randomness through `Rng` (mulberry32).
- Real setting keys and defaults: watermarks 85/90/95%, `node_concurrent_recoveries` 2, `node_initial_primaries_recoveries` 4, `cluster_concurrent_rebalance` 2, `indices.recovery.max_bytes_per_sec` 40mb, `index.unassigned.node_left.delayed_timeout` 1m, `cluster.max_shards_per_node` 1000 (frozen 3000), `index.translog.flush_threshold_size` 10gb, `index.max_result_window` 10000, `pre_filter_shard_size` 128, `max_concurrent_shard_requests` 5, `indices.breaker.total.limit` 95%.
- One cluster clock in seconds; playback multiplier 0–600×.
- Source in `web/`; `npm run build` writes one self-contained `index.html` to the repo root. Pages already serves `main` / root, and the artifact publishes the same file. CI fails if the committed `index.html` is stale.

## Review Focus

- Editing a spec into something ES would refuse (no master, even masters, replicas > tier size, frozen without repo) must show an error and refuse to build, not crash. → Task 2 test `validate rejects…`.
- Changing a static setting live must say "restart required" and not apply. → Task 4 test `static setting rejected`.
- Same seed + same actions must give identical metrics. → Task 3 test `deterministic`.
- 1,000-node build and 60 s of cluster time must stay under 1.5 s headless. → Task 3 test `scale budget`.
- A zone loss with awareness on must never leave both copies of a shard in one zone and must reach green after restore. → Task 3 test `zone loss`.

---

### Task 1: Scaffold
**Files:** `package.json`, `tsconfig.json`, `vite.config.ts`, `web/index.html`, `web/src/main.ts`, `.github/workflows/ci.yml`; v2 moved to `legacy/v2.html`
- [ ] `npm run build`, `npm test`, `npm run typecheck`; CI runs typecheck, tests, and checks the built root `index.html` is current.
- [ ] Verify: `npm run build` exits 0. Commit.

### Task 2: Spec, settings, presets, validation, build
**Files:** `web/src/engine/{rng,types,settings,presets,validate,build}.ts`, `tests/build.test.ts`
**Produces:** `Spec`, `NodePool`, `Hardware`, `SETTINGS: SettingDef[]`, `PRESETS: Record<string, () => Spec>`, `validate(spec): {errors: string[], warnings: string[]}`, `buildModel(spec, seed): Model`.
- [ ] Tests: `presets build` (every preset validates with 0 errors and builds the stated node count); `no co-located copies`; `awareness spreads copies` (aware=on, 3 zones → no shard has two copies in one zone); `validate rejects no-master, even masters, replicas>tier, frozen-without-repo`.
- [ ] Implement, run, commit.

### Task 3: Simulation
**Files:** `web/src/engine/{engine,load,lucene,master,alloc,lifecycle,disk,faults}.ts`, `tests/sim.test.ts`
**Produces:** `class Engine { constructor(spec, seed); step(dt: number): void; act(action: Action): string; health(): 'green'|'yellow'|'red'; m: Metrics; log: LogEntry[] }`.
- [ ] Tests: `zone loss` (kill zone C at 1000-node preset: primaries promoted, never two copies in one zone, green ≤ 2 h cluster time after restore… on the 100-node preset); `awareness off can go red`; `forced awareness 2 zones stays yellow`; `flood stage blocks writes`; `deterministic`; `scale budget`.
- [ ] Implement, run, commit.

### Task 4: Dev Tools API
**Files:** `web/src/engine/api.ts`, `tests/api.test.ts`
**Produces:** `runRequest(engine, text): {status: number, body: unknown, text?: string}` for `GET _cluster/health`, `GET _cat/{health,nodes,shards,allocation,recovery,pending_tasks,indices,thread_pool}`, `GET|PUT _cluster/settings`, `GET _cluster/allocation/explain`, `POST _cluster/reroute?retry_failed`, `PUT /<index>`, `DELETE /<index>`, `PUT /<index>/_settings`, `POST /<stream>/_rollover`, `GET _ilm/policy`, `GET /<index>/_search` (model summary), `POST _nodes/<name>/_shutdown` (model).
- [ ] Tests: `health shape`; `dynamic setting applies`; `static setting rejected`; `cat shards text`.
- [ ] Implement, run, commit.

### Task 5: City renderer
**Files:** `web/src/render/{city,fx}.ts`
- [ ] Layout zones × pools; instanced body/band/roof; heat metrics; LOD shard tiles + segment towers; flows; pods; publication waves; labels; picking (node, copy, district, civic). Verified in Task 7 smoke test.

### Task 6: UI
**Files:** `web/src/ui/{shell,builder,diagnose,devtools,inspector,faults,tour,hud}.ts`, `web/src/style.css`
- [ ] Builder (pools, settings table with search, templates, policies, workload, JSON tab, presets, validate, save/load/export/import/URL); Diagnose tabs + heat-map; Dev Tools; inspector; right-click fault menu and fault panel; tour; command palette; HUD/log. Verified in Task 7.

### Task 7: Integrate, smoke test, ship
- [ ] Headless Playwright smoke: every preset loads without page errors; builder edit → rebuild; Dev Tools `GET _cat/health`; Diagnose renders; zone kill at 1,000 nodes.
- [ ] Build, commit root `index.html`, push (Pages serves it); republish the artifact from the same file.
