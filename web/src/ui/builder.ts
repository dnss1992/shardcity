// Cluster builder: the whole design as one document, editable as forms or JSON, validated as you type.
import type { App } from './app';
import { encodeSpec } from './app';
import type { Spec, NodePool, Role, Policy } from '../engine/types';
import { PRESETS, newPool, newTemplate, POLICIES } from '../engine/presets';
import { SETTINGS, SETTING_BY_KEY, coerce } from '../engine/settings';
import { validate } from '../engine/validate';
import { setSetting } from '../engine/faults';
import { $, esc, fmt } from './fmt';
import { presetOptions } from './rail';

const ROLES: Role[] = ['master', 'voting_only', 'data_hot', 'data_content', 'data_warm', 'data_cold', 'data_frozen', 'ingest', 'ml', 'transform', 'remote_cluster_client'];
const TABS: [string, string][] = [['pools', 'Node pools'], ['settings', 'Settings'], ['templates', 'Index templates'], ['policies', 'Lifecycle'], ['pipelines', 'Ingest pipelines'], ['workload', 'Workload'], ['json', 'JSON']];
let draft: Spec | null = null, tab = 'pools', sFilter = '', sChanged = false, jsonErr = '';
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function setPath(o: any, path: string, v: any) { const k = path.split('.'); for (let i = 0; i < k.length - 1; i++) o = o[k[i]] ?? (o[k[i]] = {}); if (v === undefined) delete o[k[k.length - 1]]; else o[k[k.length - 1]] = v }
function getPath(o: any, path: string) { for (const k of path.split('.')) o = o?.[k]; return o }
const inp = (p: string, t: string, v: any, extra = '') => t === 'bool' ? `<input type="checkbox" data-p="${p}" data-t="bool"${v ? ' checked' : ''}${extra}>` : `<input data-p="${p}" data-t="${t}" value="${esc(v ?? '')}"${t === 'int' || t === 'num' || t === 'opt' ? ' inputmode="decimal"' : ''}${extra}>`;
const sel = (p: string, opts: [string, string][], v: any) => `<select data-p="${p}" data-t="str">${opts.map(([k, l]) => `<option value="${esc(k)}"${String(v) === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const fld = (label: string, html: string, title = '') => `<label${title ? ` title="${esc(title)}"` : ''}>${label}${html}</label>`;

export function openBuilder(app: App) { if (!draft) draft = clone(app.spec) }
export function resetBuilder(app: App) { draft = clone(app.spec); sChanged = false; jsonErr = '' }
function vbox(): string {
  const v = validate(draft!), nodes = draft!.pools.reduce((a, p) => a + p.count, 0), auto = draft!.pools.reduce((a, p) => a + Math.max(0, (p.max || p.count) - p.count), 0);
  if (jsonErr) return `<div class="val err"><b>The JSON does not parse.</b> ${esc(jsonErr)}</div>`;
  let h = '';
  if (v.errors.length) h += `<div class="val err"><b>Elasticsearch would refuse this design (${v.errors.length})</b><ul>${v.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`;
  if (v.warnings.length) h += `<div class="val warn"><b>Runs, but watch out (${v.warnings.length})</b><ul>${v.warnings.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`;
  if (!v.errors.length && !v.warnings.length) h += `<div class="val ok">Valid: ${fmt(nodes)} nodes${auto ? ` (+${fmt(auto)} autoscale headroom)` : ''} in ${draft!.zones.length} zone${draft!.zones.length > 1 ? 's' : ''}.</div>`;
  return h;
}
function poolCard(p: NodePool, i: number, mode: string, zones: string[]) {
  const pp = `pools.${i}`, cal = !!(p.calib && (p.calib.writeDocsPerSec || p.calib.searchShardReqPerSec)), data = p.roles.some((r) => r.startsWith('data_'));
  let h = `<div class="pool"><div class="ph"><b>${esc(p.name)}</b><span class="badge ${cal ? 'cal' : 'ill'}">${cal ? 'calibrated' : 'illustrative'}</span><span style="flex:1"></span><button class="btn sm" data-dup="${i}" type="button">Duplicate</button><button class="btn sm warn" data-del="${i}" type="button">Remove</button></div>`;
  h += `<div class="f">${fld('Name', inp(pp + '.name', 'str', p.name))}${fld('Nodes', inp(pp + '.count', 'int', p.count))}${p.kind ? fld('Autoscale min', inp(pp + '.min', 'int', p.min ?? p.count)) + fld('Autoscale max', inp(pp + '.max', 'int', p.max ?? p.count)) + fld('Tier', sel(pp + '.kind', [['index', 'indexing'], ['search', 'search']], p.kind)) : ''}${fld('Version', inp(pp + '.version', 'str', p.version || '9.5.0'), 'Node version, for rolling-upgrade experiments: a replica cannot be allocated to a node older than its primary.')}</div>`;
  if (mode === 'stateful') h += `<div class="chips" aria-label="Roles">${ROLES.map((r) => `<span class="chip${p.roles.includes(r) ? ' on' : ''}" data-role="${i}:${r}" role="checkbox" aria-checked="${p.roles.includes(r)}" tabindex="0">${r}</span>`).join('')}${p.roles.length ? '' : '<span class="sub" style="font-size:12.5px;color:var(--mut)">no roles: coordinating only</span>'}</div>`;
  h += `<div class="chips" aria-label="Zones"><span style="font-size:12.5px;color:var(--mut);align-self:center">zones</span>${zones.map((z, zi) => `<span class="chip${!p.zones.length || p.zones.includes(zi) ? ' on' : ''}" data-zone="${i}:${zi}" role="checkbox" tabindex="0">${esc(z)}</span>`).join('')}</div>`;
  h += `<div class="f">${fld('Cores', inp(pp + '.hw.cores', 'int', p.hw.cores))}${fld('Heap GB', inp(pp + '.hw.heapGB', 'num', p.hw.heapGB))}${fld('RAM GB', inp(pp + '.hw.ramGB', 'num', p.hw.ramGB))}${data || p.kind ? fld('Disk GB (0 = auto)', inp(pp + '.hw.diskGB', 'num', p.hw.diskGB)) + fld('Disk type', sel(pp + '.hw.disk', [['nvme', 'local NVMe'], ['ssd', 'SSD'], ['network', 'network block'], ['hdd', 'HDD']], p.hw.disk)) : ''}${fld('Network Gbps', inp(pp + '.hw.netGbps', 'num', p.hw.netGbps))}`;
  if (data || p.kind) h += fld('Calibrated write docs/s', inp(pp + '.calib.writeDocsPerSec', 'opt', p.calib?.writeDocsPerSec ?? '', ' placeholder="from your benchmark"'), 'Per node, from your own benchmark. Leave empty for the illustrative estimate from cores and disk.') + fld('Calibrated shard searches/s', inp(pp + '.calib.searchShardReqPerSec', 'opt', p.calib?.searchShardReqPerSec ?? '', ' placeholder="from your benchmark"'), 'Shard-level query executions per second per node.');
  return h + '</div></div>';
}
function body(app: App): string {
  const d = draft!; let h = '';
  if (tab === 'pools') {
    h += d.pools.map((p, i) => poolCard(p, i, d.mode, d.zones)).join('');
    const kinds = d.mode === 'stateful' ? ['master', 'hot', 'warm', 'cold', 'frozen', 'coordinating', 'ingest'] : ['master', 'index', 'search'];
    h += `<div class="row">${kinds.map((k) => `<button class="btn sm" data-add="${k}" type="button">+ ${k === 'index' ? 'indexing' : k} pool</button>`).join('')}</div>`;
  } else if (tab === 'settings') {
    const f = sFilter.toLowerCase(), rows = SETTINGS.filter((s) => (!s.modes || s.modes.includes(d.mode)) && (!f || s.key.includes(f) || s.doc.toLowerCase().includes(f)));
    const live = app.E && app.spec && JSON.stringify(app.spec.pools) === JSON.stringify(d.pools) && app.spec.mode === d.mode;
    h += `<div class="row" style="margin-bottom:8px"><input class="inp" id="sFilter" placeholder="Filter: watermark, recovery, breaker…" value="${esc(sFilter)}" style="flex:1"><button class="btn sm${sChanged ? ' pri' : ''}" id="bLive" type="button"${live ? '' : ' disabled title="The running cluster has different node pools; apply the whole design instead."'}>Apply dynamic changes to the running cluster</button></div>`;
    h += `<table class="stbl"><thead><tr><th>Setting</th><th>Value</th><th>Default</th><th></th></tr></thead><tbody>` + rows.map((s) => {
      const v = d.settings[s.key] ?? s.def, chg = String(v) !== String(s.def);
      const ctl = s.type === 'enum' ? `<select data-s="${esc(s.key)}">${s.enum!.map((e) => `<option${String(v) === e ? ' selected' : ''}>${esc(e)}</option>`).join('')}</select>` : s.type === 'bool' ? `<select data-s="${esc(s.key)}"><option${v === true || v === 'true' ? ' selected' : ''}>true</option><option${v === false || v === 'false' ? ' selected' : ''}>false</option></select>` : `<input data-s="${esc(s.key)}" value="${esc(v)}">`;
      return `<tr${chg ? ' class="chg"' : ''}><td class="k">${esc(s.key)}<small>${esc(s.doc)}</small></td><td>${ctl}</td><td><code>${esc(s.def)}</code></td><td><span class="badge${s.dynamic ? '' : ' st'}">${s.dynamic ? 'dynamic' : 'static'}</span></td></tr>`;
    }).join('') + '</tbody></table><p class="sub" style="font-size:13px;color:var(--mut)">Dynamic settings can change on a running cluster (here, or with <code>PUT _cluster/settings</code> in Dev Tools). Static ones need a restart: apply the whole design.</p>';
  } else if (tab === 'templates') {
    const pols = d.policies.map((p) => [p.name, p.name] as [string, string]);
    h += d.templates.map((t, i) => { const p = `templates.${i}`; return `<div class="pool"><div class="ph"><b>${esc(t.name)}</b><span style="flex:1"></span><button class="btn sm warn" data-tdel="${i}" type="button">Remove</button></div><div class="f">${fld('Name', inp(p + '.name', 'str', t.name))}${fld('Data streams', inp(p + '.streams', 'int', t.streams), 'How many data streams use this template, e.g. one per service or tenant.')}${fld('Primary shards', inp(p + '.shards', 'int', t.shards))}${fld('Replicas', inp(p + '.replicas', 'int', t.replicas))}${fld('refresh_interval s', inp(p + '.refresh', 'num', t.refresh), '-1 turns periodic refresh off')}${fld('Translog durability', sel(p + '.durability', [['request', 'request (fsync per op)'], ['async', 'async (every 5 s)']], t.durability))}${fld('Routing skew', inp(p + '.skew', 'num', t.skew), '0 = even by _id; 0.8 = 80% of docs hash to shard 0')}${fld('Mapped fields', inp(p + '.fields', 'int', t.fields))}${fld('Doc bytes', inp(p + '.docBytes', 'int', t.docBytes))}${fld('Share of ingest', inp(p + '.weight', 'num', t.weight), 'Relative weight of this template in the ingest rate')}${fld('Lifecycle', sel(p + '.policy', pols, t.policy))}${fld('Searched', inp(p + '.searchable', 'bool', t.searchable))}</div></div>` }).join('');
    h += `<button class="btn sm" data-tadd type="button">+ template</button>`;
  } else if (tab === 'policies') {
    h += d.policies.map((P, i) => { const p = `policies.${i}`; const ph = (k: 'warm' | 'cold' | 'frozen') => `<label>${k}<span class="row"><input type="checkbox" data-ph="${i}:${k}"${P[k] ? ' checked' : ''}>${P[k] ? inp(`${p}.${k}.minAgeH`, 'num', P[k]!.minAgeH, ' style="width:80px" title="min_age in hours since rollover"') : ''}</span></label>`;
      return `<div class="pool"><div class="ph"><b>${esc(P.name)}</b><span style="flex:1"></span><button class="btn sm warn" data-pdel="${i}" type="button">Remove</button></div><div class="f">${fld('Name', inp(p + '.name', 'str', P.name))}${fld('Rollover max primary GB', inp(p + '.rollover.maxShardGB', 'num', P.rollover.maxShardGB))}${fld('Rollover max age h', inp(p + '.rollover.maxAgeH', 'num', P.rollover.maxAgeH))}${ph('warm')}${P.warm ? fld('Warm: force merge', inp(p + '.warm.forcemerge', 'bool', P.warm.forcemerge)) + fld('Warm: replicas', inp(p + '.warm.replicas', 'opt', P.warm.replicas ?? '')) : ''}${ph('cold')}${ph('frozen')}${fld('Delete after h (empty = never)', inp(p + '.deleteAfterH', 'opt', P.deleteAfterH ?? ''))}</div></div>` }).join('');
    h += `<button class="btn sm" data-padd type="button">+ policy</button>`;
  } else if (tab === 'pipelines') {
    h += d.pipelines.map((P, i) => `<div class="pool"><div class="ph"><b>${esc(P.name)}</b><span style="flex:1"></span><button class="btn sm" data-procadd="${i}" type="button">+ processor</button>${P.name === 'none' ? '' : `<button class="btn sm warn" data-pldel="${i}" type="button">Remove</button>`}</div><div class="f">${fld('Name', inp(`pipelines.${i}.name`, 'str', P.name))}${P.processors.map((q, j) => fld(`Processor ${j + 1}`, inp(`pipelines.${i}.processors.${j}.type`, 'str', q.type)) + fld('µs per doc', inp(`pipelines.${i}.processors.${j}.costUs`, 'num', q.costUs))).join('')}</div></div>`).join('') + `<button class="btn sm" data-pladd type="button">+ pipeline</button>`;
  } else if (tab === 'workload') {
    const w = d.workload, p = 'workload';
    h += `<div class="pool"><div class="f">${fld('Ingest docs/s', inp(p + '.ingestDocs', 'int', w.ingestDocs))}${fld('Bulk size (docs)', inp(p + '.bulkDocs', 'int', w.bulkDocs))}${fld('Retry on 429', sel(p + '.retry', [['backoff', 'exponential backoff'], ['aggressive', 'immediate, 3 times'], ['none', 'none']], w.retry))}${fld('Ingest pipeline', sel(p + '.pipeline', d.pipelines.map((x) => [x.name, x.name] as [string, string]), w.pipeline))}${fld('Searches/s', inp(p + '.searchQps', 'num', w.searchQps))}${fld('Time range', sel(p + '.range', [['24h', 'last 24 hours'], ['30d', 'last 30 days'], ['all', 'all time']], w.range))}${fld('Page (0 = search_after)', inp(p + '.page', 'int', w.page))}${fld('Aggregations', sel(p + '.aggs', [['none', 'none'], ['terms', 'terms'], ['high_card', 'high-cardinality terms']], w.aggs))}</div></div>`;
    if (d.mode === 'serverless') h += `<div class="pool"><div class="ph"><b>Serverless</b></div><div class="f">${fld('Search cache fraction', inp('serverless.cacheFrac', 'num', d.serverless?.cacheFrac ?? .55))}${fld('Autoscaling', inp('serverless.autoscale', 'bool', d.serverless?.autoscale ?? true))}</div></div>`;
  } else if (tab === 'json') {
    h += `<p class="sub" style="font-size:13px;color:var(--mut)">The whole design. Edit freely; it is validated as you type and nothing changes until you apply.</p><textarea class="code" id="bJson" spellcheck="false">${esc(JSON.stringify(d, null, 2))}</textarea>`;
  }
  return h;
}
export function renderBuilder(app: App, root: HTMLElement) {
  openBuilder(app); const d = draft!;
  root.innerHTML = `<div class="bhead">${fld('Start from', `<select id="bFrom"><option value="">—</option>${presetOptions(app, '')}</select>`)}${fld('Name', inp('name', 'str', d.name))}${fld('Mode', `<select id="bMode"><option value="stateful"${d.mode === 'stateful' ? ' selected' : ''}>stateful 8.x / 9.x</option><option value="serverless"${d.mode === 'serverless' ? ' selected' : ''}>Serverless</option></select>`)}${fld('Zones', `<input data-p="zones" data-t="csv" value="${esc(d.zones.join(', '))}" style="width:120px" title="Availability zone names, comma separated (1–6)">`)}${fld('Snapshot repo', inp('repo', 'bool', d.repo))}${fld('Seed', `<input id="bSeed" value="${app.seed}" style="width:70px" inputmode="numeric">`)}
   <span style="flex:1"></span><div class="row"><button class="btn pri" id="bApply" type="button">Build this cluster</button><button class="btn" id="bRevert" type="button">Revert</button></div></div>
   <div class="row" style="margin:-2px 0 10px"><button class="btn sm" id="bSave" type="button">Save in browser</button><button class="btn sm" id="bExport" type="button">Export JSON</button><button class="btn sm" id="bImport" type="button">Import JSON</button><button class="btn sm" id="bLink" type="button">Copy share link</button>${app.saved().length ? `<select id="bDelSaved" class="btn sm"><option value="">Delete a saved design…</option>${app.saved().map((s) => `<option>${esc(s.name)}</option>`).join('')}</select>` : ''}<input type="file" id="bFile" accept="application/json,.json" hidden></div>
   <div id="bVal">${vbox()}</div><nav class="tabs sub" id="bTabs">${TABS.map(([k, l]) => `<button type="button" data-bt="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</nav><div id="bBody" style="margin-top:10px">${body(app)}</div>`;
}
function rerender(app: App, root: HTMLElement) { const y = (root.parentElement as HTMLElement).scrollTop; renderBuilder(app, root); (root.parentElement as HTMLElement).scrollTop = y }
function refreshVal() { const v = document.getElementById('bVal'); if (v) v.innerHTML = vbox() }
function parseVal(t: string, raw: string, el: HTMLInputElement): any {
  if (t === 'bool') return el.checked; if (t === 'int') return Math.round(+raw); if (t === 'num') return +raw; if (t === 'opt') return raw.trim() === '' ? undefined : +raw;
  if (t === 'csv') return raw.split(',').map((x) => x.trim()).filter(Boolean); return raw;
}
export function bindBuilder(app: App, root: HTMLElement, onApplied: () => void) {
  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement; if (!draft) return;
    if (el.id === 'bJson') { try { draft = JSON.parse(el.value); jsonErr = '' } catch (x: any) { jsonErr = x.message } refreshVal(); return }
    if (el.id === 'sFilter') { sFilter = el.value; const b = document.getElementById('bBody')!; b.innerHTML = body(app); const f = document.getElementById('sFilter') as HTMLInputElement; f.focus(); f.setSelectionRange(f.value.length, f.value.length); return }
    if (el.dataset.s) { const def = SETTING_BY_KEY.get(el.dataset.s)!; const c = coerce(def, el.value); el.style.borderColor = c.ok ? '' : 'var(--r)'; if (c.ok) draft.settings[def.key] = c.value; sChanged = true; el.closest('tr')!.classList.toggle('chg', String(draft.settings[def.key]) !== String(def.def)); refreshVal(); return }
    if (el.dataset.p) { const v = parseVal(el.dataset.t!, el.value, el); if ((el.dataset.t === 'int' || el.dataset.t === 'num') && !isFinite(v)) { el.style.borderColor = 'var(--r)'; return } el.style.borderColor = ''; setPath(draft, el.dataset.p, v); if (el.dataset.p.endsWith('.calib.writeDocsPerSec') || el.dataset.p.endsWith('.calib.searchShardReqPerSec')) { const pi = +el.dataset.p.split('.')[1]; const c = draft.pools[pi].calib; if (c && !c.writeDocsPerSec && !c.searchShardReqPerSec) delete draft.pools[pi].calib } refreshVal() }
  });
  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement; if (!draft) return;
    if (el.id === 'bFrom' && el.value) { if (el.value.startsWith('saved:')) { const s = app.saved().find((x) => 'saved:' + x.name === el.value); if (s) draft = clone(s.spec) } else draft = PRESETS[el.value].make(); jsonErr = ''; rerender(app, root); return }
    if (el.id === 'bMode') { const sk = PRESETS[el.value === 'serverless' ? 'sl30' : 'n30'].make(); draft.mode = el.value as any; draft.pools = sk.pools; draft.workload.pipeline = sk.workload.pipeline; draft.serverless = sk.serverless; draft.templates.forEach((t) => { if (draft!.mode === 'serverless') t.replicas = 0 }); if (!draft.policies.some((p) => p.name === 'dsl')) draft.policies.push(clone(POLICIES.dsl)); rerender(app, root); return }
    if (el.dataset.ph) { const [i, k] = el.dataset.ph.split(':'); const P = draft.policies[+i] as Policy; if (el.checked) (P as any)[k] = { minAgeH: k === 'warm' ? 24 : k === 'cold' ? 72 : 168 }; else delete (P as any)[k]; rerender(app, root); return }
    if (el.id === 'bDelSaved' && el.value) { app.unsave(el.value); app.toast(`Deleted ${el.value}`); rerender(app, root); return }
    if (el.id === 'bFile' && el.files && el.files[0]) { el.files[0].text().then((t) => { try { draft = JSON.parse(t); jsonErr = ''; tab = 'pools' } catch (x: any) { jsonErr = x.message } rerender(app, root) }); return }
    if (el.dataset.p && (el.tagName === 'SELECT' || el.dataset.t === 'bool')) { setPath(draft, el.dataset.p, parseVal(el.dataset.t!, el.value, el)); if (el.dataset.p.includes('.kind') || el.dataset.p === 'repo') rerender(app, root); else refreshVal() }
    if (el.dataset.p === 'zones') rerender(app, root);
    if (el.dataset.p && /\.name$/.test(el.dataset.p)) rerender(app, root);
  });
  const chip = (t: HTMLElement) => {
    if (t.dataset.role) { const [i, r] = t.dataset.role.split(':'); const p = draft!.pools[+i]; p.roles = p.roles.includes(r as Role) ? p.roles.filter((x) => x !== r) : [...p.roles, r as Role]; return true }
    if (t.dataset.zone) { const [i, z] = t.dataset.zone.split(':').map(Number); const p = draft!.pools[i], all = draft!.zones.map((_, k) => k); let cur = p.zones.length ? [...p.zones] : all; cur = cur.includes(z) ? cur.filter((x) => x !== z) : [...cur, z].sort(); p.zones = cur.length === all.length ? [] : cur.length ? cur : [z]; return true }
    return false;
  };
  root.addEventListener('keydown', (e) => { const t = e.target as HTMLElement; if ((e.key === ' ' || e.key === 'Enter') && t.classList.contains('chip')) { e.preventDefault(); if (chip(t)) rerender(app, root) } });
  root.addEventListener('click', async (e) => {
    const t = (e.target as HTMLElement).closest('button,.chip') as HTMLElement | null; if (!t || !draft) return; const d = draft;
    if (chip(t)) { rerender(app, root); return }
    if (t.dataset.bt) { tab = t.dataset.bt; rerender(app, root); return }
    const uniq = (base: string, have: string[]) => { let k = base, i = 2; while (have.includes(k)) k = base + '-' + i++; return k };
    if (t.dataset.add) { const p = newPool(d.mode, t.dataset.add); p.id = p.name = uniq(t.dataset.add === 'coordinating' ? 'coordinating' : t.dataset.add, d.pools.map((x) => x.id)); d.pools.push(p); rerender(app, root); return }
    if (t.dataset.dup) { const p = clone(d.pools[+t.dataset.dup]); p.id = p.name = uniq(p.name, d.pools.map((x) => x.id)); d.pools.splice(+t.dataset.dup + 1, 0, p); rerender(app, root); return }
    if (t.dataset.del) { d.pools.splice(+t.dataset.del, 1); rerender(app, root); return }
    if (t.dataset.tadd !== undefined) { const x = newTemplate(); x.id = x.name = uniq('logs-new', d.templates.map((q) => q.id)); x.policy = d.policies[0]?.name || 'logs'; if (d.mode === 'serverless') x.replicas = 0; d.templates.push(x); rerender(app, root); return }
    if (t.dataset.tdel) { d.templates.splice(+t.dataset.tdel, 1); rerender(app, root); return }
    if (t.dataset.padd !== undefined) { const p = clone(POLICIES.logs); p.name = uniq('policy', d.policies.map((q) => q.name)); d.policies.push(p); rerender(app, root); return }
    if (t.dataset.pdel) { d.policies.splice(+t.dataset.pdel, 1); rerender(app, root); return }
    if (t.dataset.pladd !== undefined) { d.pipelines.push({ name: uniq('pipeline', d.pipelines.map((q) => q.name)), processors: [{ type: 'set', costUs: 2 }] }); rerender(app, root); return }
    if (t.dataset.pldel) { d.pipelines.splice(+t.dataset.pldel, 1); rerender(app, root); return }
    if (t.dataset.procadd) { d.pipelines[+t.dataset.procadd].processors.push({ type: 'rename', costUs: 2 }); rerender(app, root); return }
    switch (t.id) {
      case 'bApply': { if (jsonErr) return; const seed = Math.max(1, Math.round(+($('#bSeed') as HTMLInputElement).value) || 1); const r = app.load(clone(d), 'custom', seed); if (!r.ok) { refreshVal(); app.toast('Not built: fix the errors listed in red.'); return } sChanged = false; app.toast(`Built ${d.name}`); onApplied(); return }
      case 'bRevert': resetBuilder(app); rerender(app, root); return;
      case 'bLive': { let ok = 0; const msgs: string[] = []; for (const s of SETTINGS) { const nv = d.settings[s.key] ?? s.def, ov = app.E.spec.settings[s.key] ?? s.def; if (String(nv) === String(ov)) continue; const r = setSetting(app.E, s.key, nv); if (r.ok) { ok++; app.spec.settings[s.key] = nv } else msgs.push(r.msg) } sChanged = false; app.toast(`${ok} dynamic setting${ok === 1 ? '' : 's'} applied live${msgs.length ? `; ${msgs.length} static setting${msgs.length > 1 ? 's need' : ' needs'} a restart (Build this cluster)` : ''}`); rerender(app, root); return }
      case 'bSave': { const n = prompt('Save this design as', d.name); if (n) { app.save(n.trim(), clone(d)); app.toast(`Saved “${n.trim()}” in this browser`); rerender(app, root) } return }
      case 'bExport': { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })); a.download = (d.name || 'cluster').replace(/[^\w.-]+/g, '-') + '.shardcity.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); return }
      case 'bImport': ($('#bFile') as HTMLInputElement).click(); return;
      case 'bLink': { const url = location.href.split('#')[0] + '#spec=' + (await encodeSpec(d)); try { await navigator.clipboard.writeText(url); app.toast('Share link copied: it holds the whole design') } catch { prompt('Copy this link', url) } return }
    }
  });
}
export function builderDirty(app: App) { return !!draft && JSON.stringify(draft) !== JSON.stringify(app.spec) }
export { getPath };
