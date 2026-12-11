import './style.css';
import { City } from './render/city';
import { traceIndex, traceSearch } from './render/trace';
import { App, decodeSpec, encodeSpec } from './ui/app';
import { PRESETS, DEFAULT_PRESET } from './engine/presets';
import { hud } from './ui/hud';
import { renderInspector, bindInspector } from './ui/inspector';
import { renderRail, bindRail } from './ui/rail';
import { renderBuilder, bindBuilder, resetBuilder, builderDirty } from './ui/builder';
import { renderDiagnose, bindDiagnose, tickDiagnose, focusExplain } from './ui/diagnose';
import { renderDev, bindDev, runDev } from './ui/devtools';
import { bindMenus, contextFor, type Hooks } from './ui/menus';
import { $, $$ } from './ui/fmt';

const bootP = $('#boot p');
let city: City;
try { city = new City($('#stage'), $('#labels')) } catch (e) { bootP.textContent = 'This city needs WebGL, and this browser could not start it.'; throw e }
const app = new App(city);
(window as any).shardcity = app;

// ---- workbench sheet: Build, Diagnose, Dev Tools
const sb = $('#sheetBody'); sb.innerHTML = '<div id="sbBuild"></div><div id="sbDiag"></div><div id="sbDev"></div>';
const panes: Record<string, HTMLElement> = { build: $('#sbBuild'), diag: $('#sbDiag'), dev: $('#sbDev') };
let sheet: string | null = null;
function renderSheet() { if (!sheet) return; for (const k in panes) panes[k].hidden = k !== sheet; $$('#sheetTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === sheet)); if (sheet === 'build') renderBuilder(app, panes.build); else if (sheet === 'diag') renderDiagnose(app, panes.diag); else renderDev(app, panes.dev) }
function openSheet(tab: string) { sheet = tab; $('#sheet').hidden = false; document.body.classList.remove('railopen'); renderSheet() }
function closeSheet() { sheet = null; $('#sheet').hidden = true }
$('#sheetTabs').addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button') as HTMLElement | null; if (b?.dataset.tab) openSheet(b.dataset.tab) });
$('#bSheetX').addEventListener('click', closeSheet);
const runApi = (req: string) => { openSheet('dev'); runDev(app, req, panes.dev) };
const H: Hooks = {
  openSheet, closeSheet, sheetOpen: () => !!sheet, runApi,
  traceSearch: () => { const T = traceSearch(city, app.E, (t) => { if (app.trace === t) renderInspector(app) }); if (T) { app.trace = T; app.select(null) } },
  traceIndex: () => { const T = traceIndex(city, app.E, (t) => { if (app.trace === t) renderInspector(app) }); if (T) { app.trace = T; app.select(null) } },
  explain: (id) => { focusExplain(id); openSheet('diag') },
};
bindBuilder(app, panes.build, () => { closeSheet() }); bindDiagnose(app, panes.diag); bindDev(app, panes.dev);
bindInspector(app, runApi); bindRail(app); bindMenus(app, H);
city.onPick = (id) => { app.trace = null; app.select(id) };
city.onContext = (id, x, y) => contextFor(app, H, id, x, y);

// ---- rail and top bar
$('#kPreset').addEventListener('change', (e) => { const v = (e.target as HTMLSelectElement).value; if (v.startsWith('saved:')) { const s = app.saved().find((x) => 'saved:' + x.name === v); if (s) { const r = app.load(s.spec, v); if (!r.ok) app.toast('That saved design no longer validates: ' + r.errors[0]) } } else if (v !== 'custom') app.loadPreset(v) });
for (const id of ['#bBuild', '#bBuild2']) $(id).addEventListener('click', () => { if (!builderDirty(app)) resetBuilder(app); openSheet('build') });
$('#bDiag').addEventListener('click', () => openSheet('diag')); $('#bDev').addEventListener('click', () => openSheet('dev'));
$('#bRestart').addEventListener('click', () => { app.restart(); app.toast('Restarted from the design: clock, faults and load changes reset') });
$('#bShare').addEventListener('click', async () => { const url = location.href.split('#')[0] + (app.key in PRESETS ? '#preset=' + app.key : '#spec=' + (await encodeSpec(app.spec))); try { await navigator.clipboard.writeText(url); app.toast('Link copied') } catch { prompt('Copy this link', url) } });
$('#bQuery').addEventListener('click', H.traceSearch); $('#bIndex').addEventListener('click', H.traceIndex);
$('#bPause').addEventListener('click', () => { app.paused = !app.paused; hud(app) }); $('#bSlow').addEventListener('click', () => app.setSpeed(app.speedIdx() - 1)); $('#bFast').addEventListener('click', () => app.setSpeed(app.speedIdx() + 1));
$('#bRail').addEventListener('click', () => document.body.classList.toggle('railopen'));
let inspHover = false; $('#insp').addEventListener('pointerenter', () => (inspHover = true)); $('#insp').addEventListener('pointerleave', () => (inspHover = false));

app.on('rebuild', () => { renderRail(app); resetBuilder(app); renderInspector(app); hud(app); if (sheet && sheet !== 'build') renderSheet(); if (sheet === 'build') renderSheet(); history.replaceState(null, '', app.key in PRESETS ? '#preset=' + app.key : location.pathname + location.search) });
app.on('select', () => renderInspector(app));
app.on('act', () => setTimeout(() => renderInspector(app), 50));
app.on('tick', () => hud(app));

// ---- main loop: the cluster clock runs at the chosen speed, within a frame budget
let last = performance.now(), lastHud = 0, lastInsp = 0, lastDiag = 0, tickMs = 2;
function loop(now: number) {
  const dt = Math.min(.1, (now - last) / 1000); last = now; const E = app.E;
  if (E && !app.paused) {
    E.quantum = app.speed <= 10 ? .5 : app.speed <= 60 ? 1 : 2;
    const want = dt * app.speed, maxTicks = Math.max(1, 26 / Math.max(.05, tickMs)), sim = Math.min(want, maxTicks * E.quantum), t0 = performance.now();
    E.step(sim); const el = performance.now() - t0, nt = Math.max(1, sim / E.quantum); tickMs = tickMs * .85 + (el / nt) * .15; app.lag = app.lag * .9 + (want > 0 ? sim / want : 1) * .1;
  }
  if (E) {
    city.frame(dt);
    if (now - lastHud > 250) { lastHud = now; hud(app) }
    if (now - lastInsp > 700 && !inspHover && (app.sel || app.trace)) { lastInsp = now; renderInspector(app) }
    if (sheet === 'diag' && now - lastDiag > 1000) { lastDiag = now; tickDiagnose(app, panes.diag) }
  }
  requestAnimationFrame(loop);
}
function resize() { city.resize() }
window.addEventListener('resize', resize);

// ---- boot: a share link, a preset link, or the default
(async () => {
  const hs = new URLSearchParams(location.hash.slice(1)); let ok = false;
  if (hs.get('spec')) { try { const r = app.load(await decodeSpec(hs.get('spec')!), 'custom'); ok = r.ok; if (!r.ok) app.toast('The shared design does not validate: ' + r.errors[0]) } catch { app.toast('That share link is damaged; loading the default cluster.') } }
  if (!ok) app.loadPreset(hs.get('preset') && PRESETS[hs.get('preset')!] ? hs.get('preset')! : DEFAULT_PRESET);
  resize(); $('#boot').classList.add('off'); requestAnimationFrame(loop);
})();
