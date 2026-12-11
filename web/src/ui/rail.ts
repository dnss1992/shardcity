// Left rail: load a design, break things, select many nodes, change the load, change the view.
import type { App } from './app';
import type { Node } from '../engine/types';
import { PRESETS } from '../engine/presets';
import { COL } from '../render/city';
import { $, esc, fmt, kfmt } from './fmt';

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
export const LEGEND: [number, string][] = [[COL.write, 'bulk writes'], [COL.ingest, 'ingest pipeline'], [COL.rep, 'replication'], [COL.query, 'searches'], [COL.fetch, 'fetch phase'], [COL.ack, 'acks'], [COL.rej, 'rejections'], [COL.recov, 'recoveries'], [COL.move, 'ILM / rebalance moves'], [COL.tlog, 'translog upload'], [COL.obj, 'cache misses'], [COL.master, 'state publication'], [COL.seg, 'segments'], [COL.merge, 'merging']];
export function presetOptions(app: App, current: string) {
  const st = Object.entries(PRESETS).filter(([, p]) => p.mode === 'stateful'), sl = Object.entries(PRESETS).filter(([, p]) => p.mode === 'serverless'), sv = app.saved();
  return `${current === 'custom' ? `<option value="custom" selected>Your design (${esc(app.spec.name)})</option>` : ''}<optgroup label="Stateful 8.x / 9.x">${st.map(([k, p]) => `<option value="${k}"${k === current ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</optgroup><optgroup label="Serverless">${sl.map(([k, p]) => `<option value="${k}"${k === current ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</optgroup>${sv.length ? `<optgroup label="Saved in this browser">${sv.map((s) => `<option value="saved:${esc(s.name)}"${'saved:' + s.name === current ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>` : ''}`;
}
export function matchNodes(app: App, q: string): Node[] {
  const toks = q.trim().toLowerCase().split(/\s+/).filter(Boolean); if (!toks.length) return [];
  const E = app.E, glob = (g: string) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
  return E.nodes.filter((n) => n.active && toks.every((t) => {
    const [k, v] = t.includes(':') ? t.split(':', 2) : ['name', t];
    switch (k) {
      case 'tier': case 'group': return (n.group || (n.master ? 'master' : n.ingest ? 'ingest' : 'coordinating')) === v || (v === 'coord' && n.coord);
      case 'zone': return E.spec.zones[n.zone].toLowerCase() === v || String(n.zone) === v;
      case 'pool': { const p = E.spec.pools[n.pool]; return p.name.toLowerCase() === v || p.id.toLowerCase() === v }
      case 'role': return n.roles.includes(v as any) || (v === 'coordinating' && n.coord);
      case 'name': return v === 'down' ? !n.up || n.partitioned : v === 'up' ? n.up && !n.partitioned : glob(v.includes('*') || v.includes('?') ? v : '*' + v + '*').test(n.name.toLowerCase());
      default: return false;
    }
  }));
}
const SEL_ACTS: [string, string][] = [['kill', 'Kill'], ['restart', 'Start'], ['partition', 'Partition'], ['gc', 'GC pause'], ['slowDisk', 'Slow disk'], ['fixDisk', 'Fix disk'], ['drain', 'Drain'], ['undrain', 'Undrain']];
export function renderRail(app: App) {
  const E = app.E, s = E.spec, act = E.nodes.filter((n) => n.active).length;
  $('#kPreset').innerHTML = presetOptions(app, app.key);
  $('#specName').textContent = `${s.name} · ${s.mode === 'stateful' ? 'stateful' : 'Serverless'}`;
  const pools = s.pools.map((p) => `${p.count}×${p.name}`).join(' · ');
  $('#topoSum').innerHTML = `${fmt(act)} nodes · ${s.zones.length} zone${s.zones.length > 1 ? 's' : ''} · ${fmt(E.ix.filter((x) => !x.dead).length)} indices · ${fmt(E.copies.filter((c) => !c.dead).length)} copies<br>${esc(pools)}<br>${kfmt(s.workload.ingestDocs)} docs/s · ${fmt(s.workload.searchQps)} searches/s · seed ${app.seed}`;
  const zones = s.zones.map((z, i) => `<option value="${i}"${i === s.zones.length - 1 ? ' selected' : ''}>zone ${esc(z)}</option>`).join('');
  const tpls = s.templates.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  $('#breaks').innerHTML = `
  <div class="bgrp"><h4>A zone</h4><div class="row"><select id="bkZone" aria-label="Zone">${zones}</select><button class="btn sm warn" data-b="killZone" type="button">Kill</button><button class="btn sm warn" data-b="partitionZone" type="button">Partition</button><button class="btn sm warn" data-b="expireCerts" type="button">Expire certs</button></div></div>
  <div class="bgrp"><h4>The masters</h4><div class="row"><button class="btn sm warn" data-b="killMaster" type="button">Kill elected master</button><button class="btn sm warn" data-b="killMasters" type="button">Kill two masters</button></div></div>
  <div class="bgrp"><h4>The data</h4><div class="row"><select id="bkTpl" aria-label="Template">${tpls}</select><button class="btn sm warn" data-b="skew" type="button">Hot tenant</button><button class="btn sm warn" data-b="mapping" type="button">Mapping explosion</button></div>
   <div class="row" style="margin-top:5px"><button class="btn sm warn" data-b="tenants" type="button">Onboard 500 tenants</button><button class="btn sm" data-b="dropTenants" type="button">Drop tenants</button><button class="btn sm" data-b="rolloverAll" type="button">Roll over all</button></div>
   <div class="row" style="margin-top:5px"><span class="sum" style="margin:0;align-self:center">replicas</span>${[0, 1, 2].map((r) => `<button class="btn sm" data-b="replicas" data-v="${r}" type="button">${r}</button>`).join('')}</div></div>
  <div class="bgrp"><h4>Operator moves</h4><div class="row"><button class="btn sm" data-set="cluster.routing.allocation.enable" data-v="primaries" type="button">Allocation: primaries only</button><button class="btn sm" data-set="cluster.routing.allocation.enable" data-v="all" type="button">Allocation: all</button><button class="btn sm" data-fast type="button">Faster recoveries</button></div></div>
  <div class="bgrp"><h4>Recover</h4><div class="row"><button class="btn sm pri" data-b="restoreAll" type="button">Restore everything</button><button class="btn sm" data-b="renewCerts" type="button">Renew certs</button><button class="btn sm" data-b="freeDisk" type="button">Free all disks</button></div></div>
  <p class="sum">Right-click any building for node faults.</p>`;
  const w = s.workload;
  $('#loadKnobs').innerHTML = `
  <div class="knob"><label for="kIn">Ingest ×</label><output id="oIn">${E.surge}</output><input id="kIn" type="range" min="0" max="5" step="0.25" value="${E.surge}"></div>
  <div class="knob"><label for="kQs">Searches ×</label><output id="oQs">${E.qMul}</output><input id="kQs" type="range" min="0" max="5" step="0.25" value="${E.qMul}"></div>
  <div class="knob"><label for="kRange">Query time range</label><select id="kRange" data-w="range"><option value="24h">last 24 hours</option><option value="30d">last 30 days</option><option value="all">all time, frozen included</option></select></div>
  <div class="knob"><label for="kPage">Paging</label><select id="kPage" data-w="page"><option value="1">page 1</option><option value="500">page 500 (from 4,990)</option><option value="1001">page 1,001 (from 10,000)</option><option value="0">PIT + search_after</option></select></div>
  <div class="knob"><label for="kAgg">Aggregations</label><select id="kAgg" data-w="aggs"><option value="none">none</option><option value="terms">terms on a keyword</option><option value="high_card">terms on a high-cardinality field</option></select></div>
  <div class="knob"><label for="kRetry">Client retries on 429</label><select id="kRetry" data-w="retry"><option value="backoff">exponential backoff</option><option value="aggressive">immediate, 3 times</option><option value="none">no retries</option></select></div>
  <div class="knob"><label for="kRef">index.refresh_interval</label><select id="kRef"><option value="1">1s (default)</option><option value="5">5s</option><option value="30">30s</option><option value="-1">-1 (off)</option></select></div>`;
  ($('#kRange') as HTMLSelectElement).value = w.range; ($('#kPage') as HTMLSelectElement).value = String(w.page); ($('#kAgg') as HTMLSelectElement).value = w.aggs; ($('#kRetry') as HTMLSelectElement).value = w.retry; ($('#kRef') as HTMLSelectElement).value = String(s.templates[0]?.refresh ?? 1);
  const lg = LEGEND.map(([c, l]) => `<span><i style="background:${hex(c)}"></i>${l}</span>`).join(''); $('#legend').innerHTML = lg; $('#legend2').innerHTML = lg;
  $('#selAct').innerHTML = SEL_ACTS.map(([t, l]) => `<button class="btn sm${t === 'restart' || t === 'fixDisk' || t === 'undrain' ? '' : ' warn'}" data-sa="${t}" type="button">${l}</button>`).join('') + '<button class="btn sm" data-sa="clear" type="button">Clear</button>';
  updateSel(app);
}
function updateSel(app: App) {
  const q = ($('#kSel') as HTMLInputElement).value, ns = matchNodes(app, q); app.city.marked = new Set(ns.map((n) => n.i));
  $('#selSum').textContent = q.trim() ? `${fmt(ns.length)} node${ns.length === 1 ? '' : 's'} match${ns.length === 1 ? 'es' : ''}${ns.length ? ': ' + ns.slice(0, 3).map((n) => n.name).join(', ') + (ns.length > 3 ? '…' : '') : ''}` : 'Type a filter, then act on every node it matches.';
  ($('#selAct') as HTMLElement).style.display = ns.length ? '' : 'none';
}
export function bindRail(app: App) {
  $('#breaks').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null; if (!b) return; const E = app.E;
    if (b.dataset.set) { app.toast(app.act({ type: 'setting', key: b.dataset.set, value: b.dataset.v })); return }
    if (b.dataset.fast !== undefined) { for (const [k, v] of [['cluster.routing.allocation.node_concurrent_incoming_recoveries', 8], ['cluster.routing.allocation.node_concurrent_outgoing_recoveries', 8], ['indices.recovery.max_bytes_per_sec', '200mb']] as [string, any][]) app.act({ type: 'setting', key: k, value: v }); app.toast('Recoveries: 8 in and 8 out per node at 200 MB/s'); return }
    const t = b.dataset.b!, zone = +($('#bkZone') as HTMLSelectElement).value, tpl = ($('#bkTpl') as HTMLSelectElement).value, T = E.spec.templates.find((x) => x.id === tpl);
    const a: any = { type: t };
    if (t === 'killZone' || t === 'partitionZone' || t === 'expireCerts') a.zone = zone;
    if (t === 'skew') { a.tpl = tpl; a.value = T && T.skew ? 0 : .8 }
    if (t === 'mapping') { a.tpl = tpl; a.value = T && T.fields >= 5000 ? 400 : 12000 }
    if (t === 'replicas') { a.tpl = tpl; a.value = +b.dataset.v! }
    if (t === 'tenants') { a.value = 500; a.P = 5; a.R = E.spec.mode === 'stateful' ? 1 : 0 }
    app.toast(app.act(a)); renderRail(app);
  });
  $('#loadKnobs').addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement, E = app.E;
    if (el.id === 'kIn') { app.act({ type: 'surge', value: +el.value }); $('#oIn').textContent = el.value }
    else if (el.id === 'kQs') { app.act({ type: 'searchMul', value: +el.value }); $('#oQs').textContent = el.value }
    else if (el.id === 'kRef') { const v = +el.value; E.spec.templates.forEach((t) => (t.refresh = v)); E.say(`index.refresh_interval ${v > 0 ? v + 's' : '-1'} on every template's write indices`, 'master') }
    else if ((el as HTMLElement).dataset.w) { const k = (el as HTMLElement).dataset.w!; app.act({ type: 'workload', key: k, value: k === 'page' ? +el.value : el.value }) }
  });
  $('#kSel').addEventListener('input', () => updateSel(app));
  $('#selAct').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null; if (!b) return; const t = b.dataset.sa!;
    if (t === 'clear') { ($('#kSel') as HTMLInputElement).value = ''; updateSel(app); return }
    const ns = matchNodes(app, ($('#kSel') as HTMLInputElement).value);
    if (t === 'drain' || t === 'undrain') { const cur = new Set(app.E.cfg.exclude); ns.forEach((n) => (t === 'drain' ? cur.add(n.name) : cur.delete(n.name))); app.toast(app.act({ type: 'setting', key: 'cluster.routing.allocation.exclude._name', value: [...cur].join(',') })) }
    else { ns.forEach((n) => app.E.act({ type: t, node: n.i })); app.emit('act'); app.toast(`${t} on ${fmt(ns.length)} nodes`) }
  });
  $('#kHeat').addEventListener('change', (e) => { app.city.heat = (e.target as HTMLSelectElement).value as any });
  $('#bLabels').addEventListener('click', () => toggleLabels(app));
  $('#bTop').addEventListener('click', () => app.city.topDown());
  $('#bHome').addEventListener('click', () => app.city.home());
}
export function toggleLabels(app: App) { app.city.labelsOn = !app.city.labelsOn; document.body.classList.toggle('nolab', !app.city.labelsOn); $('#bLabels').textContent = app.city.labelsOn ? 'Hide labels' : 'Show labels' }
