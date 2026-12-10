# Shard City

An explorable 3D city that models how Elasticsearch works inside, from a 14-node demo cluster to 1,000 nodes across three availability zones.

**Live:** https://dnss1992.github.io/shardcity/

Districts are availability zones × data tiers (hot, warm, cold, frozen). Every building is a node: its height is disk used, its roof colour is load (or disk, shards, heap, recoveries), its band is its tier. Traffic flows between districts as streams whose density follows the rate. Zoom into a district and each node's roof shows its shard copies; copies of indices still being written carry segment towers that grow at each refresh and fold together in merges.

There is a second city for the stateless architecture used by Elastic Cloud Serverless: an indexing tier and a search tier per zone, with an object store between them as the source of truth and an autoscaler that fills empty lots.

## What you can do

- **Trace** a single search or index request step by step: routing, ingest pipeline, primary and replica, translog, refresh; or can_match pruning, query-phase waves, reduce and fetch.
- **Change the topology:** presets for 14, 30, 100 and 1,000 nodes, or a custom city with zones, allocation awareness (off / on / forced), tier sizes, coordinating and ingest nodes, data streams and primaries.
- **Break things**
  - *Lose a zone:* replica promotion, delayed allocation, then a recovery storm throttled by `node_concurrent_recoveries` and `indices.recovery.max_bytes_per_sec`. With awareness off some shards lose both copies.
  - *Indexing surge:* nodes past capacity reject with 429; merges fall behind and throttle indexing.
  - *Search fan-out:* widen the time range on `logs-*`, page deep with from/size, or skew routing; watch shards queried, waves per node, tail latency and the coordinator's circuit breaker.
  - *Oversharding:* create hundreds of tenant indices and watch the master's task queue, the cluster-state size and publication time grow until `cluster.max_shards_per_node` refuses more.
  - *Disk and ILM:* push a node past the 85 / 90 / 95% watermarks, or roll every stream over and watch indices move down the tiers to searchable snapshots.
  - *Serverless:* zone loss recovered from the object store, autoscaling under a surge, cache pressure on the search tier.

## Controls

| Input | Action |
| --- | --- |
| drag / Shift+drag / wheel | pan / orbit / zoom |
| W A S D or arrows | move |
| click, double-click | inspect, fly to |
| 1–8 | jump to a district |
| T · Enter · I | tour · trace a search · trace an index op |
| K or P · , . | pause · slower / faster |
| M · L · H · O · R | stateful ⇄ serverless · labels · home · top-down · reset |

## How much to trust it

This is a model, not an emulator: no Elasticsearch code runs. Mechanisms follow Elasticsearch 9.5 (stateful) and Elastic Cloud Serverless (stateless) with real setting names and defaults, but storage growth, recoveries and ILM run about 60× faster than real time, single requests are slowed so you can follow them, and latencies, rates and per-node capacities are modelled, not measured.

## Running it

It is a single self-contained `index.html`. Open it in a browser, or serve the folder:

```sh
python3 -m http.server 8000
```

It loads three.js r147 from jsDelivr and fonts from Google Fonts.

## Credits

Inspired by [PGSimCity](https://nikolays.github.io/PGSimCity/), the PostgreSQL city.

An independent educational project, not affiliated with or endorsed by Elastic. Elastic and Elasticsearch are trademarks of their owner.
