// Dev Tools console: Elasticsearch requests against the running model.
import type { App } from './app';
import { runRequest, EXAMPLES } from '../engine/api';
import { $, esc } from './fmt';

let text = 'GET _cluster/health', out = '', status = '', hist: string[] = [];
export function renderDev(app: App, root: HTMLElement) {
  root.innerHTML = `<div class="dev"><div><div class="ex">${EXAMPLES.map((x, i) => `<button type="button" data-ex="${i}" title="${esc(x)}">${esc(x.split('\n')[0])}</button>`).join('')}</div><textarea class="code" id="dvIn" spellcheck="false" aria-label="Request">${esc(text)}</textarea><div class="row" style="margin-top:6px"><button class="btn pri" id="dvRun" type="button">Run ▸</button><span class="sum" style="margin:0;align-self:center">Ctrl/Cmd + Enter</span>${hist.length ? `<select id="dvHist" class="btn sm"><option value="">History…</option>${hist.map((h, i) => `<option value="${i}">${esc(h.split('\n')[0])}</option>`).join('')}</select>` : ''}</div></div>
  <div><div class="st"><span id="dvSt">${esc(status) || 'Response'}</span><small>model output, not a real Elasticsearch cluster</small></div><pre id="dvOut">${esc(out)}</pre></div></div>`;
}
export function runDev(app: App, req: string, root?: HTMLElement) {
  text = req; const r = runRequest(app.E, req); status = `${r.status} ${r.status < 300 ? 'OK' : r.status === 404 ? 'Not Found' : r.status === 429 ? 'Too Many Requests' : 'Bad Request'}`;
  out = r.text != null ? r.text : JSON.stringify(r.body, null, 2); hist = [req, ...hist.filter((h) => h !== req)].slice(0, 20); app.emit('act');
  if (root) renderDev(app, root);
}
export function bindDev(app: App, root: HTMLElement) {
  root.addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null; if (!t) return; if (t.dataset.ex) { text = EXAMPLES[+t.dataset.ex]; runDev(app, text, root) } else if (t.id === 'dvRun') runDev(app, ($('#dvIn') as HTMLTextAreaElement).value, root) });
  root.addEventListener('input', (e) => { const el = e.target as HTMLTextAreaElement; if (el.id === 'dvIn') text = el.value });
  root.addEventListener('change', (e) => { const el = e.target as HTMLSelectElement; if (el.id === 'dvHist' && el.value) { text = hist[+el.value]; renderDev(app, root) } });
  root.addEventListener('keydown', (e) => { const el = e.target as HTMLTextAreaElement; if (el.id !== 'dvIn') return; if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runDev(app, el.value, root) } else if (e.key === 'Tab') { e.preventDefault(); const s = el.selectionStart; el.setRangeText('  ', s, el.selectionEnd, 'end'); text = el.value } });
}
