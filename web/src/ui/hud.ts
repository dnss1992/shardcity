import type { App } from './app';
import { $, fmt, kfmt, clock, esc } from './fmt';

let lastLogV = -1, lastE: unknown = null;
export function hud(app: App) {
  const E = app.E, m = E.m, c = E.census(), h = E.health();
  const hh = $('#hHealth'); hh.dataset.h = h; hh.querySelector('span')!.textContent = h;
  $('#hHealthWhy').textContent = E.master < 0 ? 'no master' : c.uaP ? `${fmt(c.uaP)} primar${c.uaP === 1 ? 'y' : 'ies'} down` : c.ua ? `${fmt(c.ua)} unassigned` : c.ini ? `${fmt(c.ini)} initializing` : '';
  $('#hAck').textContent = kfmt(m.ack) + '/s';
  const rj = $('#hRej'); rj.textContent = m.rej + m.r503 > .5 ? kfmt(m.rej + m.r503) + ' req/s' : '0'; rj.style.color = m.rej + m.r503 > .5 ? 'var(--r)' : '';
  const p = $('#hP99'); p.textContent = m.bad400 ? '400' : m.Q ? (m.p99 >= 1000 ? (m.p99 / 1000).toFixed(1) + ' s' : Math.round(m.p99) + ' ms') : '–'; p.style.color = m.bad400 || m.p99 > 1000 ? 'var(--r)' : '';
  $('#hUa').textContent = fmt(c.ua) + (c.delayed ? ` (${fmt(c.delayed)} delayed)` : '');
  $('#hRec').textContent = fmt(c.ini + c.rel) + (m.recGBs > .01 ? ` · ${(m.recGBs * 1024).toFixed(0)} MB/s` : '');
  $('#hQ').textContent = fmt(E.q.length); $('#hCs').textContent = E.stateMB >= 100 ? Math.round(E.stateMB) + ' MB' : E.stateMB.toFixed(1) + ' MB';
  $('#hT').textContent = clock(E.t); $('#hSp').textContent = (app.paused ? 'paused' : (app.speed < 1 ? app.speed : app.speed) + '×') + (app.lag < .97 && !app.paused ? '*' : '');
  $('#hSp').title = app.lag < .97 ? `Cluster seconds per real second. Running at about ${Math.round(app.speed * app.lag)}× because this browser can’t keep up.` : 'Cluster seconds per real second';
  $('#bPause').textContent = app.paused ? 'Play' : 'Pause';
  if (E.logV !== lastLogV || E !== lastE) {
    lastLogV = E.logV; lastE = E; const L = $('#log'), atBottom = L.scrollTop + L.clientHeight >= L.scrollHeight - 4;
    L.innerHTML = E.log.slice(-160).map((l) => `<div class="${l.cls}"><time>${clock(l.t)}</time>${esc(l.msg)}</div>`).join(''); if (atBottom) L.scrollTop = L.scrollHeight;
    const last = E.log[E.log.length - 1], t = $('#toast'); if (last && !t.classList.contains('show')) t.textContent = last.msg;
  }
}
