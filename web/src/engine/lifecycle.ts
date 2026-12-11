// ILM / data stream lifecycle: rollover, tier moves, searchable snapshots, deletes; plus index operations.
import type { Engine } from './engine';
import type { Index, Stream, Copy, Tier } from './types';
import { ST } from './types';
import { makeIndex, newCopy, newLuc, detach, tierForAge } from './build';
import { endRec } from './alloc';

export function ilmTick(E: Engine) {
  for (const st of E.streams) {
    const wi = st.wi; if (!wi || wi.dead || st.rolling || st.tenant) continue; const p = E.policy(st.tpl.policy);
    let mx = 0; for (let i = 0; i < wi.P; i++) mx = Math.max(mx, wi.sz[i]);
    const age = E.t - wi.born, bySize = mx >= p.rollover.maxShardGB, byAge = age >= p.rollover.maxAgeH * 3600;
    if (bySize || byAge || E.forceRoll) { st.rolling = true; const why = bySize ? `max_primary_shard_size ${p.rollover.maxShardGB}gb` : byAge ? `max_age ${p.rollover.maxAgeH}h` : 'manual _rollover'; E.enqueue('create-index', () => rollover(E, st, why)) }
  }
  E.forceRoll = false;
  for (const ix of E.ix) {
    if (ix.dead || ix.write || !ix.tpl || ix.phase === 'deleting') continue; const p = E.policy(ix.tpl.policy), age = E.t - ix.rolledAt;
    if (p.deleteAfterH && age >= p.deleteAfterH * 3600) { ix.phase = 'deleting'; E.flash.del = E.t; E.enqueue('delete-index', () => delIndex(E, ix)); continue }
    if (E.spec.mode !== 'stateful') continue;
    const t = E.tierAvail(tierForAge(p, age)); if (t === ix.tier || (ix.tier === 'frozen')) continue;
    if (t === 'frozen') { if (E.spec.repo) toFrozen(E, ix) } else moveTier(E, ix, t);
  }
}
export function rollover(E: Engine, st: Stream, why: string) {
  st.rolling = false; const old = st.wi; if (!old || old.dead) return; old.write = false; old.rolledAt = E.t; old.copies.forEach((a) => a.forEach((c) => (c.luc = null)));
  const ix = makeIndex(E, st, st.tpl, 'hot', st.tpl.shards, st.tpl.replicas, true, E.t);
  for (let sh = 0; sh < ix.P; sh++) {
    if (E.spec.mode === 'stateful') { const p = newCopy(E, ix, sh, true, 'data'); p.fresh = true; p.luc = newLuc(() => E.rng.next(), true); for (let r = 0; r < ix.R; r++) { const c = newCopy(E, ix, sh, false, 'data'); c.fresh = true; c.luc = newLuc(() => E.rng.next(), true) } }
    else { const p = newCopy(E, ix, sh, true, 'index'); p.fresh = true; p.luc = newLuc(() => E.rng.next(), true); const s = newCopy(E, ix, sh, false, 'search'); s.fresh = true }
  }
  E.wcDirty = true; E.rolls++; E.flash.hot = E.t;
  E.once('roll', `${E.spec.mode === 'stateful' ? 'ILM' : 'Lifecycle'} rollover (${why}): ${st.name} now writes to ${ix.name}${E.streams.length > 6 ? '; other streams roll over on their own schedule' : ''}`, '', E.streams.length > 6 ? 600 : 0);
}
export function moveTier(E: Engine, ix: Index, t: Tier) { ix.tier = t; ix.phase = t; E.flash[t] = E.t; ix.copies.forEach((a) => a.forEach((c) => { if (c.n >= 0) E.misplaced.add(c) })); E.uaDirty = true }
export function toFrozen(E: Engine, ix: Index) {
  E.flash.frozen = E.t; ix.copies.forEach((a) => a.forEach((c) => killCopy(E, c))); ix.copies = [...Array(ix.P)].map(() => []); ix.R = 0; ix.tier = 'frozen'; ix.phase = 'frozen'; ix.frozen = true;
  for (let sh = 0; sh < ix.P; sh++) { const c = newCopy(E, ix, sh, true, 'data'); c.snap = true }
}
export function delIndex(E: Engine, ix: Index) { if (ix.dead) return; ix.dead = true; ix.copies.forEach((a) => a.forEach((c) => killCopy(E, c))); if (ix.st && ix.st.wi === ix) ix.st.wi = null }
export function killCopy(E: Engine, c: Copy) { if (c.dead) return; c.dead = true; if (c.st === ST.I || c.st === ST.R) endRec(E, c); detach(E, c); E.misplaced.delete(c); E.uaDirty = true; E.wcDirty = true }
export function compact(E: Engine) {
  E.copies = E.copies.filter((c) => !c.dead); E.byId = new Map(E.copies.map((c) => [c.id, c])); E.ix = E.ix.filter((x) => !x.dead); E.streams.forEach((st) => (st.list = st.list.filter((x) => !x.dead)));
}
export function shardLimit(E: Engine) {
  const nf = E.nodes.filter((n) => n.group && n.group !== 'frozen' && n.up && n.active).length, fr = E.nodes.filter((n) => n.group === 'frozen' && n.up).length;
  let open = 0, ofr = 0; for (const c of E.copies) if (!c.dead) { if (c.ix.tier === 'frozen') ofr++; else open++ }
  return { open, limit: E.cfg.maxShards * nf, frozen: ofr, frozenLimit: E.cfg.maxFrozen * fr };
}
/** Creates n small indices through the master queue, refusing past cluster.max_shards_per_node like Elasticsearch does. */
export function createIndices(E: Engine, n: number, P: number, R: number, fields: number, prefix = 'tenant'): string {
  const L = shardLimit(E), per = P * (1 + R); let open = L.open + E.q.filter((t) => t.type === 'create-index').length * per, made = 0, refused = 0;
  if (!E.tStream) { const tpl = { id: prefix, name: prefix, streams: 0, shards: P, replicas: R, refresh: 1, durability: 'request' as const, skew: 0, fields, docBytes: 500, weight: 0, policy: E.spec.policies[0].name, searchable: false }; E.tStream = { id: 9999, name: prefix, tpl, w: 0, list: [], gen: 0, wi: null, rolling: false, tenant: true }; E.streams.push(E.tStream) }
  const st = E.tStream;
  for (let i = 0; i < n; i++) {
    if (open + per > L.limit) { refused++; continue } open += per; made++;
    E.enqueue('create-index', () => { const ix = makeIndex(E, st, st.tpl, 'hot', P, R, false, E.t, `${prefix}-${String(st.gen + 1).padStart(5, '0')}`); ix.tenant = true; ix.rolledAt = E.t; ix.fields = fields; ix.phase = 'hot'; for (let sh = 0; sh < P; sh++) { ix.sz[sh] = .1; const p = newCopy(E, ix, sh, true, E.spec.mode === 'stateful' ? 'data' : 'index'); p.fresh = true; if (E.spec.mode === 'stateful') for (let r = 0; r < R; r++) newCopy(E, ix, sh, false, 'data'); else newCopy(E, ix, sh, false, 'search') } });
  }
  let msg = made ? `PUT ${made} indices (${P} primaries, ${R} replica${R === 1 ? '' : 's'}, ${fields} fields): ${(made * per).toLocaleString('en-US')} shard copies queued at the master. ` : '';
  if (refused) msg += `validation_exception: this action would add [${per}] shards, but this cluster currently has [${open.toLocaleString('en-US')}]/[${L.limit.toLocaleString('en-US')}] maximum normal shards open; ${refused} creations refused.`;
  E.say(msg.trim(), refused ? 'bad' : 'warn'); return msg.trim();
}
export function dropIndices(E: Engine): string { const st = E.tStream; if (!st) return 'No tenant indices.'; const l = st.list.filter((x) => !x.dead); l.forEach((ix) => E.enqueue('delete-index', () => delIndex(E, ix))); E.say(`DELETE ${l.length} tenant indices`, 'good'); return `Deleting ${l.length} indices.` }
export function setReplicas(E: Engine, ix: Index, R: number) {
  if (E.spec.mode !== 'stateful' || ix.tier === 'frozen') return; ix.R = R;
  for (let sh = 0; sh < ix.P; sh++) { const reps = ix.copies[sh].filter((c) => !c.p && !c.dead); for (let k = reps.length; k < R; k++) { const c = newCopy(E, ix, sh, false, 'data'); if (ix.write) c.luc = newLuc(() => E.rng.next(), true) } for (let k = reps.length - 1; k >= R; k--) killCopy(E, reps[k]) }
  E.wcDirty = true;
}
