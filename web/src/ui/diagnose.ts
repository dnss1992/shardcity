// Diagnose: what an operator would look at. _cat tables, allocation explain, a nodes × indices heat-map, and trends.
import type { App } from './app';
import type { Copy, Node } from '../engine/types';
import { ST } from '../engine/types';
import { runRequest, health } from '../engine/api';
import { explain } from '../engine/alloc';
import { $, esc, fmt, kfmt, clock } from './fmt';

const CATS = ['health', 'nodes', 'shards', 'allocation', 'recovery', 'pending_tasks', 'indices', 'thread_pool'];
let sub = 'overview', cat = 'shards', filter = '', exId: number | null = null;
function spark(vals: number[], color: string) {
  if (vals.length < 2) return '<svg viewBox="0 0 200 46"></svg>'; const mx = Math.max(1e-9, ...vals), n = vals.length;
  const pts = vals.map((v, i) => `${((i / (n - 1)) * 200).toFixed(1)},${(44 - (v / mx) * 40).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 200 46" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}
function overview(app: App) {
  const E = app.E, H = E.hist.slice(-600), last = H[H.length - 1], hb = health(E);
  const S: [string, (x: typeof last) => number, string, (v: number) => string][] = [['Ingest acked /s', (x) => x.ack, '#23995f', kfmt], ['Rejected req/s', (x) => x.rej, '#d23b2a', kfmt], ['Search p99 ms', (x) => x.p99, '#3d6bff', (v) => fmt(v)], ['Unassigned copies', (x) => x.ua, '#c98d00', fmt], ['Recoveries', (x) => x.rec, '#ff6a3d', fmt], ['Master queue', (x) => x.q, '#a274ff', fmt]];
  let h = `<div class="spark">${S.map(([l, f, c, fm]) => `<div><small><span>${l}</span><b>${last ? fm(f(last)) : '–'}</b></small>${spark(H.map(f), c)}</div>`).join('')}</div>`;
  h += `<p class="sub" style="font-size:13px;color:var(--mut)">Last ${H.length ? clock(H[H.length - 1].t - H[0].t) : '0:00'} of cluster time. Health bands: ${H.length ? ['green', 'yellow', 'red'].map((k, i) => `${k} ${Math.round((H.filter((x) => x.health === i).length / H.length) * 100)}%`).join(', ') : ''}.</p>`;
  h += `<h4 style="margin:10px 0 4px;font:600 13px 'IBM Plex Sans';color:var(--mut)">GET _cluster/health <span class="badge ill">model output</span></h4><pre class="cat">${esc(JSON.stringify(hb, null, 2))}</pre>`;
  return h;
}
function catView(app: App) {
  const path = `_cat/${cat}${filter && (cat === 'shards' || cat === 'indices') ? '/' + filter : ''}?v`, r = runRequest(app.E, 'GET ' + path);
  return `<div class="row" style="margin-bottom:8px">${CATS.map((c) => `<button class="btn sm${c === cat ? ' pri' : ''}" data-cat="${c}" type="button">${c}</button>`).join('')}${cat === 'shards' || cat === 'indices' ? `<input class="inp" id="dFilter" placeholder="index prefix, e.g. .ds-logs-00" value="${esc(filter)}" style="width:240px">` : ''}</div><p class="sub" style="font-size:13px;color:var(--mut);margin:0 0 6px"><code>GET ${esc(path)}</code> <span class="badge ill">model output</span></p><pre class="cat">${esc(r.text ?? JSON.stringify(r.body, null, 2))}</pre>`;
}
function explainView(app: App) {
  const E = app.E, ua = E.copies.filter((c) => !c.dead && c.st === ST.U), byWhy = new Map<string, Copy[]>();
  ua.forEach((c) => { const k = (c.p ? 'primary: ' : 'replica: ') + (c.why || 'waiting for the next reroute'); (byWhy.get(k) || byWhy.set(k, []).get(k)!).push(c) });
  let h = ua.length ? `<p>${fmt(ua.length)} unassigned shard copies, grouped by why:</p><table class="tbl">${[...byWhy.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 12).map(([k, l]) => `<tr><td><a href="#" data-ex="${l[0].id}">${esc(k)}</a></td><td>${fmt(l.length)}</td></tr>`).join('')}</table>` : '<p>Every shard copy is assigned. Pick a copy in the city (zoom into a building and click a tile) to explain why it sits where it does.</p>';
  const c = exId != null ? E.byId.get(exId) : ua[0] || (app.sel?.startsWith('c:') ? E.byId.get(+app.sel.slice(2)) : undefined);
  if (c) h += `<h4 style="margin:12px 0 4px;font:600 13px 'IBM Plex Sans';color:var(--mut)">GET _cluster/allocation/explain · ${esc(c.ix.name)} [${c.sh}] ${c.p ? 'primary' : 'replica'} <span class="badge ill">model output</span></h4><pre class="cat">${esc(JSON.stringify(explain(E, c), null, 2))}</pre>`;
  return h;
}
const TIERO: Record<string, number> = { hot: 0, warm: 1, cold: 2, frozen: 3, index: 0, search: 1 };
let hm: { nodes: Node[]; rows: { name: string; copies: Copy[][] }[]; cw: number; ch: number } | null = null;
function heatView(app: App) {
  const E = app.E, nodes = E.nodes.filter((n) => n.group && n.active).sort((a, b) => TIERO[a.group!] - TIERO[b.group!] || a.zone - b.zone || a.i - b.i);
  const ix = E.ix.filter((x) => !x.dead).sort((a, b) => +b.write - +a.write || b.born - a.born).slice(0, 500);
  const cw = Math.max(1, Math.min(10, Math.floor(940 / Math.max(1, nodes.length + 1)))), ch = Math.max(2, Math.min(10, Math.floor(640 / Math.max(1, ix.length))));
  hm = { nodes, rows: ix.map((x) => ({ name: x.name, copies: x.copies })), cw, ch };
  return `<p class="sub" style="font-size:13px;color:var(--mut);margin:0 0 6px">Columns are ${fmt(nodes.length)} data nodes (by tier, then zone); rows are the ${fmt(ix.length)} newest indices, write indices first. Dark teal: primary · light teal: replica · orange: recovering · red column at the left: unassigned. Hover for names, click to inspect.</p><div class="heatwrap"><canvas id="hmC" width="${(nodes.length + 1) * cw}" height="${ix.length * ch}"></canvas></div>`;
}
function drawHeat(app: App) {
  const cv = document.getElementById('hmC') as HTMLCanvasElement | null; if (!cv || !hm) return; const g = cv.getContext('2d')!, { nodes, rows, cw, ch } = hm, col = new Map(nodes.map((n, i) => [n.i, i + 1]));
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  for (let j = 0; j < nodes.length; j++) if (j && nodes[j].zone !== nodes[j - 1].zone) { g.fillStyle = '#eee6da'; g.fillRect((j + 1) * cw - 1, 0, 1, cv.height) }
  rows.forEach((r, y) => r.copies.forEach((a) => a.forEach((c) => {
    if (c.dead) return; let x = c.st === ST.U ? 0 : col.get(c.n); if (x == null) return; g.fillStyle = c.st === ST.U ? '#d23b2a' : c.st === ST.I || c.st === ST.R ? '#f07a3a' : c.kind === 'search' ? '#5f86c7' : c.p ? '#0f6b6e' : '#8fb1a6';
    g.fillRect(x * cw, y * ch, Math.max(1, cw - (cw > 3 ? 1 : 0)), Math.max(1, ch - (ch > 3 ? 1 : 0)));
    if (c.st === ST.R && c.to >= 0) { x = col.get(c.to); if (x != null) { g.fillStyle = '#f07a3a'; g.fillRect(x * cw, y * ch, Math.max(1, cw - 1), Math.max(1, ch - 1)) } }
  })));
}
export function renderDiagnose(app: App, root: HTMLElement) {
  const tabs: [string, string][] = [['overview', 'Overview'], ['cat', '_cat'], ['explain', 'Allocation explain'], ['heat', 'Shard heat-map']];
  root.innerHTML = `<nav class="tabs sub" id="dTabs">${tabs.map(([k, l]) => `<button type="button" data-dt="${k}" class="${k === sub ? 'on' : ''}">${l}</button>`).join('')}<span style="flex:1"></span><button class="btn sm" id="dRefresh" type="button">Refresh</button></nav><div id="dBody" style="margin-top:10px">${sub === 'overview' ? overview(app) : sub === 'cat' ? catView(app) : sub === 'explain' ? explainView(app) : heatView(app)}</div>`;
  if (sub === 'heat') drawHeat(app);
}
/** Live views refresh themselves; tables only on demand so they don't jump while you read. */
export function tickDiagnose(app: App, root: HTMLElement) { if (sub === 'overview') { const b = document.getElementById('dBody'); if (b) b.innerHTML = overview(app) } else if (sub === 'heat') drawHeat(app) }
export function bindDiagnose(app: App, root: HTMLElement) {
  root.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest('[data-dt],[data-cat],[data-ex],#dRefresh') as HTMLElement | null; if (!t) return; e.preventDefault();
    if (t.dataset.dt) sub = t.dataset.dt; if (t.dataset.cat) cat = t.dataset.cat; if (t.dataset.ex) exId = +t.dataset.ex; renderDiagnose(app, root);
  });
  root.addEventListener('input', (e) => { const el = e.target as HTMLInputElement; if (el.id === 'dFilter') { filter = el.value.trim(); const b = document.getElementById('dBody')!; const pos = el.selectionStart; b.innerHTML = catView(app); const f = document.getElementById('dFilter') as HTMLInputElement; f.focus(); f.setSelectionRange(pos, pos) } });
  const tip = document.createElement('div'); tip.id = 'heatTip'; tip.hidden = true; document.body.appendChild(tip);
  const at = (e: MouseEvent) => { const cv = e.target as HTMLCanvasElement; if (cv.id !== 'hmC' || !hm) return null; const r = cv.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / hm.cw), y = Math.floor((e.clientY - r.top) / hm.ch); const row = hm.rows[y]; if (!row) return null; const node = x > 0 ? hm.nodes[x - 1] : null; let c: Copy | undefined; for (const a of row.copies) for (const q of a) if (!q.dead && (node ? q.n === node.i || q.to === node.i : q.st === ST.U)) c = c || q; return { row, node, c } };
  root.addEventListener('mousemove', (e) => { const h = at(e); if (!h) { tip.hidden = true; return } tip.hidden = false; tip.style.left = e.clientX + 12 + 'px'; tip.style.top = e.clientY + 12 + 'px'; tip.textContent = `${h.row.name}${h.c ? ` [${h.c.sh}] ${h.c.p ? 'P' : 'R'}` : ''} · ${h.node ? h.node.name : 'unassigned'}` });
  root.addEventListener('mouseleave', () => (tip.hidden = true));
  root.addEventListener('click', (e) => { const h = at(e); if (h) { tip.hidden = true; app.select(h.c ? 'c:' + h.c.id : h.node ? 'n:' + h.node.i : null); if (h.c && h.c.n >= 0) app.city.focus('c:' + h.c.id) } });
}
export function focusExplain(copyId: number) { sub = 'explain'; exId = copyId }
