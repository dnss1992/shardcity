// Single-request traces drawn as pods with a step-by-step explanation, like a slow-motion _profile.
import type { Engine } from '../engine/engine';
import type { Node } from '../engine/types';
import { ST } from '../engine/types';
import { City, COL } from './city';
import { fmt, pct } from '../ui/fmt';

export interface Trace { kind: 'search' | 'index'; title: string; steps: string[]; done: boolean }
export function traceIndex(city: City, E: Engine, onUpdate: (t: Trace) => void): Trace | null {
  const N = E.nodes, cl = E.spec.mode === 'stateful', Zn = (n: Node) => E.spec.zones[n.zone];
  const ls = E.streams.filter((s) => s.wi && !s.wi.dead && !s.tenant); if (!ls.length) return null;
  let r = Math.random(), st = ls[0]; for (const s of ls) { r -= s.w; if (r <= 0) { st = s; break } }
  const wi = st.wi!, skew = st.tpl.skew, sh = skew > 0 && Math.random() < skew ? 0 : (Math.random() * wi.P) | 0, id = Math.random().toString(36).slice(2, 12);
  const T: Trace = { kind: 'index', title: `Index one document into ${st.name}`, steps: [], done: false };
  const say = (s: string) => { T.steps.push(s); onUpdate(T) }, end = () => { T.done = true; onUpdate(T) };
  const up = (f: (n: Node) => boolean) => { const l = N.filter((n) => f(n) && n.up && !n.partitioned && n.active); return l.length ? l[(Math.random() * l.length) | 0] : null };
  const co = up((n) => n.coord) || (cl ? up((n) => !!n.group) : null), ing = cl && E.spec.workload.pipeline !== 'none' ? up((n) => n.ingest) : null, front = co || city.civP('coord');
  say(`The shipper sends <code>POST /_bulk</code> (${fmt(E.spec.workload.bulkDocs)} docs per request) with this doc for <code>${st.name}</code> to ${co ? co.name : 'the proxy'}.`);
  city.trip(city.civP('cliW'), front, COL.write, 1.8, () => {
    say(`The data stream’s write index is <code>${wi.name}</code>, ${wi.P} primaries. <code>_id</code> “${id}” hashes to shard <b>${sh}</b>${skew ? ` (custom routing sends ${pct(skew)} of this stream to shard 0)` : ''}.`);
    const go = () => {
      const pr = wi.copies[sh].find((c) => c.p && !c.dead && c.kind !== 'search' && (c.st === ST.S || c.st === ST.R) && N[c.n].up && !N[c.n].partitioned);
      if (wi.blocked) { say('<b>429</b> <code>cluster_block_exception</code>: the index has a <code>read_only_allow_delete</code> block from the flood-stage disk watermark.'); end(); return }
      if (!pr) { say(`<b>Shard ${sh} has no active primary.</b> The request waits up to 1m for one, then fails with <code>unavailable_shards_exception</code> (503).`); end(); return }
      const pn = N[pr.n];
      city.trip(ing || front, pn, COL.write, 1.8, () => {
        if (pn.gc > 0) { say(`${pn.name} is in a stop-the-world GC pause: the op waits on the primary until the pause ends.`) }
        if (pn.wu > 1) { say(`<b>429</b> <code>es_rejected_execution_exception</code> from ${pn.name}: it is at ${pct(pn.wu)} of its indexing capacity, so the write queue is full and indexing pressure rejects the op. The client retries${E.spec.workload.retry === 'aggressive' ? ' immediately, which adds more load' : ' with backoff'}.`); city.trip(pn, city.civP('cliW'), COL.rej, 1.8, end); return }
        const q = Math.round(Math.max(0, pn.wu - .7) * 40);
        say(`Primary on <b>${pn.name}</b> (zone ${Zn(pn)}, ${pct(pn.wu)} busy${q ? `, ~${q} ms queued` : ''}) adds the doc to Lucene’s in-memory buffer and appends it to the translog${cl ? (st.tpl.durability === 'request' ? ', fsynced before the ack' : ', fsynced every 5 s (async durability)') : ''}.`);
        const ack = () => { const ms = E.m.wlat; city.trip(pn, front, COL.ack, 1.4, () => city.trip(front, city.civP('cliW'), COL.ack, 1.4, () => { say(`<code>201 created</code> after about ${Math.round(ms)} ms (modelled). Searchable after the next refresh of shard ${sh} (<code>refresh_interval</code> ${st.tpl.refresh > 0 ? st.tpl.refresh + 's' : '-1: only a full buffer writes a segment'}).`); end() })) };
        if (cl) { const reps = wi.copies[sh].filter((c) => !c.p && !c.dead && c.n >= 0 && c.st !== ST.U && N[c.n].up && !N[c.n].partitioned);
          if (!reps.length) { say('No replica is active right now, so the primary acks alone: this doc has one copy until a replica recovers.'); ack() }
          else { let need = reps.length; reps.forEach((rc) => { const rn = N[rc.n]; city.trip(pn, rn, COL.rep, 1.6, () => { say(`Replica on ${rn.name} (zone ${Zn(rn)}${rn.zone !== pn.zone ? ', across zones' : ', <b>same zone</b>: losing this zone loses both copies'}) indexes the same op, ordered by its sequence number.`); city.trip(rn, pn, COL.rep, 1.1, () => { if (--need <= 0) { say(`All in-sync copies answered; the primary advances the global checkpoint.`); ack() } }) }) }) } }
        else { say(`${pn.name} batches the translog with other ops and uploads it to the object store; only then can it ack.`); city.trip(pn, city.civP('obj').setX(pn.x), COL.tlog, 1.6, ack) }
      });
    };
    if (ing && co) city.trip(co, ing, COL.ingest, 1.6, () => { const p = E.spec.pipelines.find((x) => x.name === E.spec.workload.pipeline); say(`${ing.name} runs the <code>${E.spec.workload.pipeline}</code> ingest pipeline (${p ? p.processors.map((x) => '<code>' + x.type + '</code>').join(', ') : ''}) and forwards the doc to the primary.`); go() });
    else go();
  });
  return T;
}
export function traceSearch(city: City, E: Engine, onUpdate: (t: Trace) => void): Trace | null {
  const N = E.nodes, m = E.m, cl = E.spec.mode === 'stateful', w = E.spec.workload, Zn = (n: Node) => E.spec.zones[n.zone];
  const T: Trace = { kind: 'search', title: `Search · ${w.range === '24h' ? 'last 24 hours' : w.range === '30d' ? 'last 30 days' : 'all time'}`, steps: [], done: false };
  const say = (s: string) => { T.steps.push(s); onUpdate(T) }, end = () => { T.done = true; onUpdate(T) };
  const up = (f: (n: Node) => boolean) => { const l = N.filter((n) => f(n) && n.up && !n.partitioned && n.active); return l.length ? l[(Math.random() * l.length) | 0] : null };
  const co = up((n) => n.coord) || up((n) => n.group === (cl ? 'hot' : 'search')) || up((n) => !!n.group); if (!co) { say('No node can coordinate the search.'); end(); return T }
  const idx = E.streams.filter((s) => s.tpl.searchable).map((s) => s.name.split('-')[0] + '-*'); const pat = [...new Set(idx)].join(',') || '*';
  say(`The search app sends <code>GET /${pat}/_search</code> sorted by <code>@timestamp</code>, ${w.page === 0 ? 'with a point in time and <code>search_after</code>' : `<code>from: ${fmt(m.K - 10)}</code>, <code>size: 10</code>`}${w.aggs !== 'none' ? `, with a ${w.aggs === 'high_card' ? 'high-cardinality' : ''} <code>terms</code> aggregation` : ''}, to ${co.name}.`);
  city.trip(city.civP('cliR'), co, COL.query, 1.8, () => {
    if (m.bad400) { say(m.K > E.cfg.maxWin ? `<b>400</b>: <code>Result window is too large, from + size must be less than or equal to: [${fmt(E.cfg.maxWin)}] but was [${fmt(m.K)}]</code>. Use <code>search_after</code> with a point in time.` : `<b>400</b> <code>too_many_buckets_exception</code>: the aggregation would create more than <code>search.max_buckets</code> (${fmt(E.cfg.maxBuckets)}).`); city.trip(co, city.civP('cliR'), COL.rej, 1.8, end); return }
    say(`The pattern expands to ${fmt(m.targeted)} shards.${m.targeted > E.cfg.prefilter ? ` That is over <code>pre_filter_shard_size</code> (${E.cfg.prefilter}), so a <b>can_match</b> round trip prunes ${fmt(m.skipped)} shards whose <code>@timestamp</code> range can’t match (≈${m.cm.toFixed(0)} ms).` : ' Under <code>pre_filter_shard_size</code>, so no can_match pre-filter: every shard is queried, the ones out of range cheaply.'} ${fmt(m.queried)} shards are queried${m.failedShards ? `; <b>${m.failedShards}</b> have no active copy and count as failed` : ''}.`);
    const hot = N.filter((n) => n.sl > 0 && n.up && !n.partitioned).sort((a, b) => b.sms - a.sms), tail = hot[0];
    const sample = hot.length <= 24 ? hot : [...hot.slice(0, 6), ...hot.slice(6).sort(() => Math.random() - .5).slice(0, 18)];
    say(`Query phase on ${fmt(hot.length)} nodes${E.cfg.ars ? ', each shard copy chosen by adaptive replica selection' : ''}. A node runs at most ${E.cfg.mcsr} shard requests of this search at once (<code>max_concurrent_shard_requests</code>), so a node holding many target shards works through them in waves${m.waves > 1 ? ` (about ${m.waves} here)` : ''}.${hot.length > 24 ? ` Drawing ${sample.length} of them.` : ''}`);
    let left = sample.length; if (!left) { end(); return }
    sample.forEach((n) => city.trip(co, n, COL.query, 1.4, () => city.trip(n, co, COL.query, 1.1 + Math.min(1.4, m.K / 6000), () => {
      if (--left > 0) return;
      if (tail) say(`The slowest node sets the pace: <b>${tail.name}</b> (${tail.group}, zone ${Zn(tail)}) took ≈${tail.sms.toFixed(0)} ms at ${pct(Math.min(1.5, tail.su))} of its search capacity.${tail.group === 'frozen' ? ' Frozen shards read from the snapshot repository on cache misses.' : tail.group === 'search' && tail.hit < .9 ? ` Its cache hit rate is ${pct(tail.hit)}; misses read from the object store.` : ''}`);
      if (m.breaker > 0) { say(`<b>429</b> <code>circuit_breaking_exception</code>: reducing ${fmt(m.queried)} × ${fmt(m.K)} candidates would push ${co.name} past the parent circuit breaker (${pct(E.cfg.brTotal)} of heap).`); city.trip(co, city.civP('cliR'), COL.rej, 1.8, end); return }
      say(`${co.name} reduces ${fmt(m.queried)} × ${fmt(m.K)} candidates to the top 10, ${fmt(E.cfg.brs)} shard results at a time (<code>batched_reduce_size</code>); coordinator heap is at ${pct(m.cHeap)}.`);
      const f = sample.slice(0, 3); let fl = f.length; say('Fetch phase: only the shards that own the final 10 docs load <code>_source</code>.');
      f.forEach((n2) => city.trip(co, n2, COL.fetch, 1.2, () => city.trip(n2, co, COL.fetch, 1.2, () => { if (--fl > 0) return; city.trip(co, city.civP('cliR'), COL.ack, 1.6, () => { say(`Response after ≈${Math.round(m.p99 * .8 + m.p50 * .2)} ms (modelled). <code>_shards</code>: total ${fmt(m.targeted)}, skipped ${fmt(m.skipped)}, failed ${fmt(m.failedShards)}${m.partial > .05 ? `; ${pct(m.partial)} partial results` : ''}.`); end() }) })));
    })));
  });
  return T;
}
