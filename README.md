# Shard City

An explorable 3D model of Elasticsearch internals. Design any cluster, from 3 mixed nodes to 1,600 across up to six zones, stateful or Serverless, then break it and watch what the cluster does about it.

**Live:** https://dnss1992.github.io/shardcity/

Districts are availability zones × data tiers. Every building is a node: its height is disk used (cache for Serverless search nodes), its roof colour is load (or write, search, disk, shards, heap, recoveries), its band is its tier. Traffic flows between districts as streams whose density follows the rate. Zoom into a district and each node's roof shows its shard copies; copies of indices still being written carry segment towers that grow at each refresh and fold together in merges.

## What you can do

- **Design a cluster (Build).** The whole cluster is one document: node pools (any role mix, zones, cores, heap, RAM, disk size and type, network, version), about fifty real settings with their real defaults, index templates, lifecycle policies, ingest pipelines and the workload. Edit it as forms or as JSON; it is validated as you type, and designs Elasticsearch would refuse are flagged and not built. Save designs in the browser, export or import them as files, or copy a link that carries the whole design.
- **Change settings live.** Dynamic settings apply to the running cluster (from the builder, or `PUT _cluster/settings`); static ones are refused with "not dynamically updateable" and need a rebuild, as a real cluster needs a restart.
- **Break things**
  - *Nodes* (right-click a building): kill, partition, long GC pause, slow disk, fill disk, drain.
  - *Zones:* kill or partition a zone, or expire its transport certificates so restarted nodes can't rejoin.
  - *Masters:* kill the elected master, or two of three master-eligible nodes and lose quorum.
  - *Data:* a hot tenant with skewed routing, a mapping explosion, 500 tenant indices at once (until `cluster.max_shards_per_node` refuses), roll over every stream, change replicas.
  - *Load:* ingest and search multipliers, time range, deep paging, high-cardinality aggregations, aggressive client retries.
  - *Many at once:* select nodes with a filter such as `tier:hot zone:b` and act on all of them.
- **Diagnose** with `_cat` tables, allocation explain grouped by reason, a nodes × indices shard heat-map, and trends.
- **Dev Tools:** a console that takes Elasticsearch requests (`GET _cluster/health`, `GET _cat/shards?v`, `PUT _cluster/settings`, `GET _cluster/allocation/explain`, `POST _cluster/reroute?retry_failed=true`, `PUT /<index>`, `POST /<stream>/_rollover`, `PUT _nodes/<name>/shutdown` and more) and answers with ES-shaped JSON from the model.
- **Trace** a single search or index request step by step.

## Controls

| Input | Action |
| --- | --- |
| drag / right-drag or Shift+drag / wheel | pan / orbit / zoom |
| W A S D or arrows | move |
| click · double-click · right-click | inspect · fly to · break it |
| / or Ctrl+K | command palette |
| B · G · C | build · diagnose · Dev Tools console |
| 1–9 | jump to a district |
| T · Enter · I | tour · trace a search · trace an index op |
| K or P · , . | pause · slower / faster |
| L · H · O | labels · home · top-down |

## How much to trust it

This is a model, not an emulator: no Elasticsearch code runs. Mechanisms follow Elasticsearch 8.x/9.x and Elastic Cloud Serverless with real setting names, defaults and API shapes: allocation deciders (awareness, forced awareness, disk watermarks, shard limits, filters, node version, throttling), delayed allocation, peer and snapshot recoveries with their concurrency and bandwidth limits, the master's batched task queue and publication, fault detection, ILM rollover and tier moves, Lucene refresh, flush and merges, search fan-out with can_match and `max_concurrent_shard_requests`, circuit breakers and indexing rejections.

Capacities and latencies are illustrative: they are estimated from a node's hardware. Give a node pool calibration numbers from your own benchmarks (write docs/s, shard searches/s per node) and that pool is labelled calibrated. The cluster clock runs at a speed you choose; the simulation is deterministic for a given design and seed.

## Running and building

The published site is the single self-contained `index.html` at the repository root. To work on it:

```sh
npm install
npm run dev        # local server with reload
npm test           # engine tests (vitest)
npm run typecheck
npm run build      # rebuilds index.html
```

The engine (`web/src/engine`) has no DOM dependencies; the city (`web/src/render`) uses three.js; the panels are in `web/src/ui`. The previous single-file version is kept in `legacy/v2.html`.

## Credits

Inspired by [PGSimCity](https://nikolays.github.io/PGSimCity/), the PostgreSQL city.

An independent educational project, not affiliated with or endorsed by Elastic. Elastic and Elasticsearch are trademarks of their owner.
