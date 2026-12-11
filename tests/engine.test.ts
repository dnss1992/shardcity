import { describe, it, expect } from 'vitest';
import { PRESETS } from '../web/src/engine/presets';
import { validate } from '../web/src/engine/validate';
import { Engine } from '../web/src/engine/engine';
import { ST } from '../web/src/engine/types';
import { runRequest } from '../web/src/engine/api';

const run = (E: Engine, secs: number, q = 1) => { E.quantum = q; E.step(secs) };
function coLocated(E: Engine) { for (const ix of E.ix) for (const a of ix.copies) { const ns = a.filter((c) => !c.dead && c.n >= 0).map((c) => c.n); if (new Set(ns).size !== ns.length) return true } return false }
function sameZone(E: Engine) { let bad = 0; for (const ix of E.ix) { if (ix.dead || ix.R < 1) continue; for (const a of ix.copies) { const zs = a.filter((c) => !c.dead && c.n >= 0 && c.st !== ST.U).map((c) => E.nodes[c.n].zone); if (zs.length > 1 && new Set(zs).size < zs.length) bad++ } } return bad }

describe('build', () => {
  it('every preset validates and builds its node count', () => {
    for (const [k, p] of Object.entries(PRESETS)) {
      const s = p.make(); const v = validate(s); expect(v.errors, k).toEqual([]);
      const E = new Engine(s, 7); const want = s.pools.reduce((a, x) => a + x.count, 0);
      expect(E.nodes.filter((n) => n.active).length, k).toBe(want); expect(coLocated(E), k).toBe(false);
      expect(E.copies.every((c) => c.st === ST.S), k + ' all copies placed').toBe(true);
    }
  });
  it('awareness spreads copies across zones', () => { const E = new Engine(PRESETS.n100.make(), 3); expect(sameZone(E)).toBe(0) });
  it('validate rejects impossible clusters', () => {
    const s = PRESETS.demo14.make();
    expect(validate({ ...s, pools: s.pools.filter((p) => !p.roles.includes('master')) }).errors.join()).toMatch(/master/);
    expect(validate({ ...s, repo: false }).errors.join()).toMatch(/repository/);
    const even = JSON.parse(JSON.stringify(s)); even.pools[0].count = 2; expect(validate(even).warnings.join()).toMatch(/even/);
    const many = JSON.parse(JSON.stringify(s)); many.templates[0].replicas = 5; expect(validate(many).warnings.join()).toMatch(/unassigned/);
    const vo = JSON.parse(JSON.stringify(s)); vo.pools[1].roles.push('voting_only'); expect(validate(vo).errors.join()).toMatch(/voting_only/);
  });
});
describe('simulation', () => {
  it('zone loss: promote, never two copies in one zone, green after restore', () => {
    const E = new Engine(PRESETS.n30.make(), 5); run(E, 30);
    E.act({ type: 'killZone', zone: 2 }); run(E, 60);
    expect(E.m.promo).toBeGreaterThan(0); expect(E.health()).not.toBe('red'); expect(sameZone(E)).toBe(0);
    E.act({ type: 'restoreAll' }); run(E, 6 * 3600, 5);
    expect(E.health()).toBe('green'); expect(coLocated(E)).toBe(false);
  });
  it('awareness off can lose both copies in one zone: red', () => {
    const s = PRESETS.n30.make(); s.settings['cluster.routing.allocation.awareness.attributes'] = ''; const E = new Engine(s, 11);
    E.act({ type: 'killZone', zone: 0 }); run(E, 120); expect(E.health()).toBe('red');
  });
  it('forced awareness with two zones keeps replicas unassigned', () => {
    const s = PRESETS.n30.make(); s.zones = ['a', 'b']; s.settings['cluster.routing.allocation.awareness.force.zone.values'] = 'a,b'; const E = new Engine(s, 2);
    E.act({ type: 'killZone', zone: 1 }); run(E, 4 * 3600, 5); expect(E.health()).toBe('yellow'); expect(sameZone(E)).toBe(0);
  });
  it('flood stage blocks writes', () => {
    const E = new Engine(PRESETS.demo14.make(), 4); const n = E.nodes.find((x) => x.tier === 'hot')!;
    E.act({ type: 'fillDisk', node: n.i }); run(E, 120); expect(E.ix.some((x) => x.blocked)).toBe(true); expect(E.m.blockedDocs).toBeGreaterThan(0);
  });
  it('deterministic', () => {
    const a = new Engine(PRESETS.n100.make(), 9), b = new Engine(PRESETS.n100.make(), 9);
    for (const E of [a, b]) { run(E, 20); E.act({ type: 'killZone', zone: 1 }); run(E, 600, 2) }
    expect(JSON.stringify(a.m)).toBe(JSON.stringify(b.m)); expect(a.census()).toEqual(b.census());
  });
  it('scale budget: 1,000 nodes build plus 60 s under 2 s', () => {
    const t0 = performance.now(); const E = new Engine(PRESETS.n1000.make(), 1); run(E, 60, 1); const ms = performance.now() - t0;
    expect(E.nodes.filter((n) => n.active).length).toBe(1000); expect(ms).toBeLessThan(2000);
  });
  it('serverless zone loss recovers from the object store', () => {
    const E = new Engine(PRESETS.sl100.make(), 3); E.act({ type: 'killZone', zone: 2 }); run(E, 900, 1);
    expect(E.health()).toBe('green'); expect(E.m.promo).toBe(0);
  });
});
describe('api', () => {
  const E = new Engine(PRESETS.demo14.make(), 1);
  it('health shape', () => { const r = runRequest(E, 'GET _cluster/health'); expect(r.status).toBe(200); expect((r.body as any).status).toBe('green'); expect((r.body as any).number_of_nodes).toBe(14) });
  it('dynamic setting applies', () => { const r = runRequest(E, 'PUT _cluster/settings\n{"persistent":{"cluster.routing.allocation.node_concurrent_incoming_recoveries":8}}'); expect(r.status).toBe(200); expect(E.cfg.concIn).toBe(8) });
  it('static setting rejected', () => { const r = runRequest(E, 'PUT _cluster/settings\n{"persistent":{"thread_pool.write.queue_size":5}}'); expect(r.status).toBe(400); expect(JSON.stringify(r.body)).toMatch(/not dynamically updateable/) });
  it('cat shards text', () => { const r = runRequest(E, 'GET _cat/shards?v'); expect(r.text!.split('\n')[0]).toMatch(/^index\s+shard\s+prirep\s+state/) });
});
