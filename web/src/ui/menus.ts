// Context menu, command palette, tour, help and keyboard shortcuts.
import type { App } from './app';
import { SPEEDS } from './app';
import { PRESETS } from '../engine/presets';
import { EXAMPLES } from '../engine/api';
import { NODE_ACTS } from './inspector';
import { toggleLabels } from './rail';
import { $, esc, fmt } from './fmt';

export interface Hooks { openSheet: (tab: string) => void; closeSheet: () => void; sheetOpen: () => boolean; traceSearch: () => void; traceIndex: () => void; runApi: (req: string) => void; explain: (copyId: number) => void }
type Item = { label: string; run: () => void; warn?: boolean } | { head: string };
function showMenu(items: Item[], x: number, y: number) {
  const m = $('#ctx'); m.innerHTML = items.map((it, i) => 'head' in it ? `<h4>${esc(it.head)}</h4>` : `<button type="button" role="menuitem" data-i="${i}"${it.warn ? ' style="color:#a3271a"' : ''}>${esc(it.label)}</button>`).join('');
  m.hidden = false; const r = m.getBoundingClientRect(); m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px'; m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  (m as any)._items = items; (m.querySelector('button') as HTMLElement | null)?.focus();
}
export function hideMenu() { $('#ctx').hidden = true }
export function contextFor(app: App, H: Hooks, id: string | null, x: number, y: number) {
  const E = app.E, it: Item[] = [], act = (a: any) => () => { app.toast(app.act(a)) };
  if (id?.startsWith('n:')) { const n = E.nodes[+id.slice(2)]; it.push({ head: n.name }); NODE_ACTS.filter(([, , ok]) => n.active && ok(n)).forEach(([t, l]) => it.push({ label: l, run: act({ type: t, node: n.i }), warn: !['restart', 'fixDisk', 'freeDisk', 'undrain'].includes(t) })); it.push({ label: 'Inspect', run: () => app.select(id) }, { label: `Select every node in pool ${E.spec.pools[n.pool].name}`, run: () => { const k = $('#kSel') as HTMLInputElement; k.value = 'pool:' + E.spec.pools[n.pool].name; k.dispatchEvent(new Event('input')) } }) }
  else if (id?.startsWith('d:')) { const z = +id.split(':')[2]; it.push({ head: `Zone ${E.spec.zones[z]}` }, { label: 'Kill this zone', run: act({ type: 'killZone', zone: z }), warn: true }, { label: 'Partition this zone', run: act({ type: 'partitionZone', zone: z }), warn: true }, { label: 'Expire its certificates', run: act({ type: 'expireCerts', zone: z }), warn: true }, { label: 'Restore everything', run: act({ type: 'restoreAll' }) }) }
  else if (id?.startsWith('c:')) { const c = E.byId.get(+id.slice(2)); if (c) it.push({ head: `${c.ix.name} [${c.sh}] ${c.p ? 'P' : 'R'}` }, { label: 'Inspect', run: () => app.select(id) }, { label: 'Allocation explain', run: () => H.explain(c.id) }, { label: 'Kill the node holding it', run: act({ type: 'kill', node: c.n }), warn: true }) }
  else if (id === 'masters') it.push({ head: 'Masters' }, { label: 'Kill the elected master', run: act({ type: 'killMaster' }), warn: true }, { label: 'Kill two master-eligible nodes', run: act({ type: 'killMasters' }), warn: true }, { label: 'Restore everything', run: act({ type: 'restoreAll' }) });
  else { it.push({ head: 'Cluster' }, { label: 'Trace a search', run: H.traceSearch }, { label: 'Trace an index op', run: H.traceIndex }, { label: 'Restore everything', run: act({ type: 'restoreAll' }) }, { label: 'Home view', run: () => app.city.home() }) }
  showMenu(it, x, y);
}
// ---------------------------------------------------------------- palette
interface Cmd { label: string; hint?: string; run: () => void }
function commands(app: App, H: Hooks, q: string): Cmd[] {
  const E = app.E, act = (a: any) => () => { app.toast(app.act(a)) }, C: Cmd[] = [];
  if (/^(tier|zone|pool|name|role):/i.test(q.trim()) || /\b(tier|zone|pool|role):/.test(q)) C.push({ label: `Select nodes: ${q.trim()}`, hint: 'select many', run: () => { const k = $('#kSel') as HTMLInputElement; k.value = q.trim(); k.dispatchEvent(new Event('input')); $('#kSel').scrollIntoView({ block: 'center' }) } });
  if (/^(GET|PUT|POST|DELETE)\s/i.test(q.trim())) C.push({ label: `Run ${q.trim()}`, hint: 'Dev Tools', run: () => H.runApi(q.trim()) });
  C.push({ label: 'Trace a search', hint: 'Enter', run: H.traceSearch }, { label: 'Trace an index op', hint: 'I', run: H.traceIndex }, { label: 'Start the tour', hint: 'T', run: () => startTour(app, H) },
    { label: 'Build: edit this cluster', hint: 'B', run: () => H.openSheet('build') }, { label: 'Diagnose', hint: 'G', run: () => H.openSheet('diag') }, { label: 'Dev Tools console', hint: 'C', run: () => H.openSheet('dev') },
    { label: app.paused ? 'Play' : 'Pause', hint: 'K', run: () => { app.paused = !app.paused } }, { label: 'Home view', hint: 'H', run: () => app.city.home() }, { label: 'Top-down view', hint: 'O', run: () => app.city.topDown() }, { label: 'Toggle labels', hint: 'L', run: () => toggleLabels(app) },
    { label: 'Restore everything', run: act({ type: 'restoreAll' }) }, { label: 'Kill the elected master', run: act({ type: 'killMaster' }) }, { label: 'Roll over every data stream', run: act({ type: 'rolloverAll' }) }, { label: 'Onboard 500 tenant indices', run: act({ type: 'tenants', value: 500, P: 5, R: E.spec.mode === 'stateful' ? 1 : 0 }) }, { label: 'Drop tenant indices', run: act({ type: 'dropTenants' }) }, { label: 'Restart the cluster from its design', run: () => app.restart() });
  E.spec.zones.forEach((z, i) => C.push({ label: `Kill zone ${z}`, run: act({ type: 'killZone', zone: i }) }, { label: `Partition zone ${z}`, run: act({ type: 'partitionZone', zone: i }) }));
  [1, 2, 3, 5].forEach((v) => C.push({ label: `Ingest ×${v}`, run: act({ type: 'surge', value: v }) }));
  SPEEDS.forEach((s, i) => C.push({ label: `Speed ${s}×`, run: () => app.setSpeed(i) }));
  Object.entries(PRESETS).forEach(([k, p]) => C.push({ label: `Load ${p.label}`, hint: p.mode, run: () => app.loadPreset(k) }));
  ['load', 'write', 'search', 'disk', 'shards', 'heap', 'rec'].forEach((h) => C.push({ label: `Roof colour: ${h}`, run: () => { app.city.heat = h as any; ($('#kHeat') as HTMLSelectElement).value = h } }));
  EXAMPLES.forEach((x) => C.push({ label: x.split('\n')[0], hint: 'Dev Tools', run: () => H.runApi(x) }));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length) { const ns = E.nodes.filter((n) => n.name.includes(words[0])).slice(0, 8); ns.forEach((n) => C.push({ label: `Go to ${n.name}`, hint: 'node', run: () => { app.select('n:' + n.i); app.city.focus('n:' + n.i) } })) }
  return words.length ? C.filter((c) => words.every((w) => (c.label + ' ' + (c.hint || '')).toLowerCase().includes(w)) || c.label.startsWith('Select nodes') || c.label.startsWith('Run ')) : C;
}
let palSel = 0, palCmds: Cmd[] = [];
function renderPal(app: App, H: Hooks) { const q = ($('#palIn') as HTMLInputElement).value; palCmds = commands(app, H, q).slice(0, 60); palSel = Math.min(palSel, Math.max(0, palCmds.length - 1)); $('#palList').innerHTML = palCmds.map((c, i) => `<div role="option" data-i="${i}" class="${i === palSel ? 'on' : ''}" aria-selected="${i === palSel}"><span>${esc(c.label)}</span><small>${esc(c.hint || '')}</small></div>`).join('') || '<div>No command matches.</div>'; ($('#palList .on') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }) }
export function openPal(app: App, H: Hooks) { $('#pal').hidden = false; const i = $('#palIn') as HTMLInputElement; i.value = ''; palSel = 0; renderPal(app, H); i.focus() }
const closePal = () => ($('#pal').hidden = true);
// ---------------------------------------------------------------- tour
type Step = { t: string; b: string; sel?: string; cam?: 'home'; act?: () => void; btn?: [string, () => void] };
let tour: Step[] = [], ti = 0;
function steps(app: App, H: Hooks): Step[] {
  const E = app.E, nn = fmt(E.nodes.filter((n) => n.active).length), z = E.spec.zones, last = z.length - 1;
  const writer = () => E.nodes.find((x) => x.group && x.up && [...x.cs].some((c) => c.luc));
  if (E.spec.mode === 'stateful') return [
    { t: `A ${nn}-node cluster`, cam: 'home', b: `Every building is a node. Districts are availability zones (columns) × data tiers (rows). Height is disk used, roof colour is load, streams are traffic: white bulk writes, lime replication between zones, blue searches. ${fmt(E.copies.length)} shard copies of ${fmt(E.ix.length)} indices live here.` },
    { t: 'You designed this', sel: 'coord', b: 'Everything comes from one design document: node pools with roles, zones and hardware, about fifty real settings, index templates, lifecycle policies, ingest pipelines and the workload. <b>Build</b> opens it; change anything and rebuild, or change dynamic settings live.', act: () => {} },
    { t: 'Master hill', sel: E.nodes.some((n) => !n.group && n.master) ? 'masters' : undefined, b: 'One elected master changes the cluster state; everything else waits in its task queue. Each violet ring is one publication reaching every node. State size and node count make each publication slower, so batching is what keeps a big cluster moving.' },
    { t: 'Inside a hot node', act: () => { const n = writer(); if (n) { app.select('n:' + n.i); app.city.focus('n:' + n.i) } H.traceIndex() }, b: 'Zoomed in, the roof shows one tile per shard copy. Dark teal tiles are primaries of write indices, with segment towers that grow at each refresh and fold together in merges. A traced write is running: follow it in the panel.' },
    { t: 'Search fan-out', sel: 'cliR', act: () => H.traceSearch(), b: `A search over the data streams expands to every backing index. Past ${E.cfg.prefilter} shards a can_match round trip prunes those whose time range can’t match; each node runs at most ${E.cfg.mcsr} shard requests of the search at once, and the slowest node sets the latency.` },
    { t: 'Diagnose it like production', b: '<b>Diagnose</b> has _cat tables, allocation explain grouped by reason, and a nodes × indices shard heat-map. <b>Dev Tools</b> takes real requests: try <code>PUT _cluster/settings</code> or <code>GET _cat/recovery?v</code>.', act: () => H.openSheet('diag') },
    { t: 'Break it', sel: 'd:' + (E.nodes.find((n) => n.group)?.group || 'hot') + ':' + last, act: () => H.closeSheet(), b: `Right-click any building for node faults, or use Break things on the left. Losing zone ${z[last]} promotes replicas elsewhere, then every lost replica is rebuilt ${E.cfg.concIn} at a time per node at ${E.setting('indices.recovery.max_bytes_per_sec')}.`, btn: [`Kill zone ${z[last]}`, () => { app.toast(app.act({ type: 'killZone', zone: last })); $('#tour').hidden = true; app.city.home() }] },
  ];
  return [
    { t: 'Same API, different machine', cam: 'home', b: `Serverless runs Elasticsearch stateless: an indexing tier and a search tier per zone, with the object store between them as the source of truth. ${nn} nodes now; grey lots are where the autoscaler can add more.` },
    { t: 'Indexing tier', act: () => { const n = E.nodes.find((x) => x.group === 'index' && x.up && x.active && x.cs.size); if (n) { app.select('n:' + n.i); app.city.focus('n:' + n.i) } H.traceIndex() }, b: 'Indexing shards are the only writable copy. Acks wait until the translog reaches the object store, uploads batched per node. A traced write is running.' },
    { t: 'The object store', sel: 'obj', b: 'Commits, translog and cluster state live here. Amber streams are translog uploads; grey-blue streams are search nodes reading what their cache misses.' },
    { t: 'Search tier', sel: 'd:search:0', act: () => H.traceSearch(), b: 'Search shards never index. They open new commits and read through a cache; height here is cache used.' },
    { t: 'Losing a zone', sel: 'd:index:' + last, b: 'No replica to promote and no peer copy: lost indexing shards rebuild from the object store on surviving nodes, many at once, and the autoscaler refills capacity.', btn: [`Kill zone ${z[last]}`, () => { app.toast(app.act({ type: 'killZone', zone: last })); $('#tour').hidden = true; app.city.home() }] },
  ];
}
export function startTour(app: App, H: Hooks) { tour = steps(app, H); ti = 0; $('#tour').hidden = false; goTour(app, 0) }
function goTour(app: App, i: number) {
  ti = Math.max(0, Math.min(tour.length - 1, i)); const c = tour[ti];
  $('#tT').textContent = c.t; $('#tB').innerHTML = c.b; $('#tN').textContent = `${ti + 1} / ${tour.length}`; ($('#tPrev') as HTMLButtonElement).disabled = !ti;
  $('#tNext').textContent = c.btn ? c.btn[0] : ti === tour.length - 1 ? 'Finish' : 'Next'; $('#tInsp').style.display = c.sel ? '' : 'none';
  if (c.sel) { app.city.sel = c.sel; app.city.focus(c.sel) } else if (c.cam === 'home') app.city.home(); if (c.act) c.act();
}
// ---------------------------------------------------------------- bind
export function bindMenus(app: App, H: Hooks) {
  $('#ctx').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button[data-i]') as HTMLElement | null; if (!b) return; const it = ($('#ctx') as any)._items[+b.dataset.i!]; hideMenu(); it.run() });
  $('#ctx').addEventListener('keydown', (e) => { const bs = [...$('#ctx').querySelectorAll('button')] as HTMLElement[], i = bs.indexOf(document.activeElement as HTMLElement); if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length]?.focus() } if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length]?.focus() } });
  document.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('#ctx')) hideMenu() });
  $('#palIn').addEventListener('input', () => { palSel = 0; renderPal(app, H) });
  $('#palIn').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); palSel = Math.min(palCmds.length - 1, palSel + 1); renderPal(app, H) } else if (e.key === 'ArrowUp') { e.preventDefault(); palSel = Math.max(0, palSel - 1); renderPal(app, H) } else if (e.key === 'Enter') { e.preventDefault(); const c = palCmds[palSel]; closePal(); c?.run() } else if (e.key === 'Escape') closePal() });
  $('#palList').addEventListener('click', (e) => { const d = (e.target as HTMLElement).closest('[data-i]') as HTMLElement | null; if (!d) return; const c = palCmds[+d.dataset.i!]; closePal(); c?.run() });
  $('#pal').addEventListener('pointerdown', (e) => { if (e.target === $('#pal')) closePal() });
  $('#tNext').addEventListener('click', () => { const c = tour[ti]; if (c.btn) c.btn[1](); else if (ti >= tour.length - 1) $('#tour').hidden = true; else goTour(app, ti + 1) });
  $('#tPrev').addEventListener('click', () => goTour(app, ti - 1)); $('#tX').addEventListener('click', () => ($('#tour').hidden = true)); $('#tInsp').addEventListener('click', () => { const c = tour[ti]; if (c.sel) app.select(c.sel) });
  $('#bTour').addEventListener('click', () => startTour(app, H)); $('#bHelp').addEventListener('click', () => ($('#help').hidden = false)); $('#hX').addEventListener('click', () => ($('#help').hidden = true));
  $('#help').addEventListener('pointerdown', (e) => { if (e.target === $('#help')) $('#help').hidden = true });
  window.addEventListener('keydown', (e) => {
    const typing = (e.target as HTMLElement).closest('input,textarea,select,[contenteditable]');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPal(app, H); return }
    if (e.key === 'Escape') { if (!$('#pal').hidden) closePal(); else if (!$('#ctx').hidden) hideMenu(); else if (!$('#help').hidden) $('#help').hidden = true; else if (!$('#tour').hidden) $('#tour').hidden = true; else if (H.sheetOpen()) H.closeSheet(); else { app.trace = null; app.select(null) } return }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === '/') { e.preventDefault(); openPal(app, H) } else if (k === '?') $('#help').hidden = !$('#help').hidden;
    else if (k === 'Enter') H.traceSearch(); else if (k === 'i') H.traceIndex(); else if (k === 't') startTour(app, H);
    else if (k === 'k' || k === 'p') app.paused = !app.paused; else if (k === ',') app.setSpeed(app.speedIdx() - 1); else if (k === '.') app.setSpeed(app.speedIdx() + 1);
    else if (k === 'h') app.city.home(); else if (k === 'o') app.city.topDown(); else if (k === 'l') toggleLabels(app);
    else if (k === 'b') H.openSheet('build'); else if (k === 'g') H.openSheet('diag'); else if (k === 'c') H.openSheet('dev');
    else if (/^[1-9]$/.test(k)) { const d = app.city.L.D.filter((x) => x.n.length)[+k - 1]; if (d) { app.select('d:' + d.key); app.city.focus('d:' + d.key) } }
  });
}
