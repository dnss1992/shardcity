// Checks a spec the way Elasticsearch would: errors refuse to build, warnings build but tell you what will happen.
import type { Spec, Tier } from './types';
import { SETTINGS, coerce } from './settings';

export const tierOfRoles = (roles: string[]): Tier | null => roles.includes('data_hot') || roles.includes('data_content') ? 'hot' : roles.includes('data_warm') ? 'warm' : roles.includes('data_cold') ? 'cold' : roles.includes('data_frozen') ? 'frozen' : null;
export function validate(s: Spec): { errors: string[]; warnings: string[] } {
  const E: string[] = [], W: string[] = [];
  if (!s || s.v !== 3) return { errors: ['Not a Shard City v3 spec (missing "v": 3).'], warnings: [] };
  if (!Array.isArray(s.zones) || s.zones.length < 1 || s.zones.length > 6) E.push('zones: between 1 and 6 zones.');
  const total = s.pools.reduce((a, p) => a + (p.kind ? Math.max(p.count, p.max || 0) : p.count), 0);
  if (total > 1600) E.push(`${total} nodes (counting autoscaling maximums): the browser model is capped at 1,600.`);
  if (!s.pools.length) E.push('No node pools.');
  const ids = new Set<string>();
  for (const p of s.pools) {
    if (ids.has(p.id)) E.push(`Pool id "${p.id}" is used twice.`); ids.add(p.id);
    if (!(p.count >= 0) || !Number.isInteger(p.count)) E.push(`Pool ${p.name}: count must be a whole number.`);
    if (p.roles.includes('voting_only') && !p.roles.includes('master')) E.push(`Pool ${p.name}: voting_only requires the master role.`);
    if (p.zones.some((z) => z < 0 || z >= s.zones.length)) E.push(`Pool ${p.name}: zone index out of range.`);
    if (p.hw.heapGB > p.hw.ramGB * .75) W.push(`Pool ${p.name}: heap ${p.hw.heapGB} GB leaves little RAM for the page cache (keep heap ≤ half of RAM).`);
    if (p.hw.heapGB > 31) W.push(`Pool ${p.name}: heap above ~31 GB loses compressed object pointers.`);
    if (p.kind && (p.min! > p.count || p.count > p.max!)) E.push(`Pool ${p.name}: autoscaling needs min ≤ count ≤ max.`);
  }
  const masters = s.pools.filter((p) => p.roles.includes('master')).reduce((a, p) => a + p.count, 0);
  if (masters === 0) E.push('No master-eligible node: the cluster can never elect a master.');
  else if (masters % 2 === 0) W.push(`${masters} master-eligible nodes: an even count tolerates no more failures than ${masters - 1}; Elasticsearch leaves one out of the voting configuration.`);
  else if (masters === 1) W.push('One master-eligible node: losing it stops all cluster-state changes.');
  if (masters > 7) W.push(`${masters} master-eligible nodes: publications must reach a majority of them, so more is slower, not safer.`);
  const tierNodes: Record<string, number> = { hot: 0, warm: 0, cold: 0, frozen: 0 };
  const tierZones: Record<string, Set<number>> = { hot: new Set(), warm: new Set(), cold: new Set(), frozen: new Set() };
  for (const p of s.pools) { const t = p.kind ? 'hot' : tierOfRoles(p.roles); if (t) { tierNodes[t] += p.count; (p.zones.length ? p.zones : s.zones.map((_, i) => i)).forEach((z) => tierZones[t].add(z)) } }
  if (s.mode === 'stateful' && !tierNodes.hot) E.push('No hot or content data node: new indices have nowhere to go.');
  if (s.mode === 'serverless') { if (!s.pools.some((p) => p.kind === 'index' && p.count > 0)) E.push('Serverless needs an indexing pool.'); if (!s.pools.some((p) => p.kind === 'search' && p.count > 0)) E.push('Serverless needs a search pool.') }
  if (tierNodes.frozen && !s.repo) E.push('Frozen nodes need a snapshot repository (searchable snapshots live there).');
  const pol = new Map(s.policies.map((p) => [p.name, p]));
  for (const t of s.templates) {
    if (!(t.shards >= 1) || !(t.replicas >= 0)) E.push(`Template ${t.name}: shards ≥ 1 and replicas ≥ 0.`);
    if (!(t.streams >= 1)) E.push(`Template ${t.name}: at least one data stream.`);
    const p = pol.get(t.policy); if (!p) { E.push(`Template ${t.name}: lifecycle policy "${t.policy}" does not exist.`); continue }
    if (s.mode === 'stateful') {
      if (t.replicas + 1 > tierNodes.hot) W.push(`Template ${t.name}: ${t.replicas + 1} copies per shard but only ${tierNodes.hot} hot nodes; some replicas will stay unassigned (yellow).`);
      if (s.zones.length > 1 && t.replicas >= 1 && tierZones.hot.size < 2) W.push(`Template ${t.name}: hot nodes sit in one zone, so a zone loss loses every copy.`);
      if (p.frozen && !tierNodes.frozen) W.push(`Policy ${p.name} has a frozen phase but there are no frozen nodes; indices will wait in cold.`);
      if (p.frozen && !s.repo) E.push(`Policy ${p.name} has a frozen phase but no snapshot repository.`);
      for (const [ph, t2] of [['warm', 'warm'], ['cold', 'cold']] as const) if ((p as any)[ph] && !tierNodes[t2]) W.push(`Policy ${p.name}: no ${t2} nodes, so the ${ph} phase keeps data on the next tier up.`);
    }
    if (t.fields > Number(s.settings['index.mapping.total_fields.limit'] ?? 1000)) W.push(`Template ${t.name}: ${t.fields} fields is over index.mapping.total_fields.limit; new fields would be refused. The model lets them in so you can watch the heap and cluster-state cost.`);
  }
  if (s.workload.pipeline !== 'none' && s.mode === 'stateful' && !s.pools.some((p) => p.roles.includes('ingest') && p.count > 0)) E.push(`Workload uses pipeline "${s.workload.pipeline}" but no node has the ingest role; those bulks would fail.`);
  if (s.workload.pipeline !== 'none' && !s.pipelines.some((p) => p.name === s.workload.pipeline)) E.push(`Pipeline "${s.workload.pipeline}" does not exist.`);
  const forced = String(s.settings['cluster.routing.allocation.awareness.force.zone.values'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const f of forced) if (!s.zones.includes(f)) E.push(`Forced awareness value "${f}" is not one of the zones (${s.zones.join(', ')}).`);
  for (const [k, v] of Object.entries(s.settings)) { const d = SETTINGS.find((x) => x.key === k); if (!d) { W.push(`Setting ${k} is not modelled and is ignored.`); continue } const c = coerce(d, v); if (!c.ok) E.push(`${k}: ${c.err}.`) }
  const lo = parseFloat(String(s.settings['cluster.routing.allocation.disk.watermark.low'])), hi = parseFloat(String(s.settings['cluster.routing.allocation.disk.watermark.high'])), fl = parseFloat(String(s.settings['cluster.routing.allocation.disk.watermark.flood_stage']));
  if (!(lo <= hi && hi <= fl)) E.push('Disk watermarks must satisfy low ≤ high ≤ flood_stage.');
  return { errors: E, warnings: W };
}
