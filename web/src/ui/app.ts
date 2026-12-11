// Application state shared by every panel: the engine, the city, playback, selection, saved designs.
import { Engine } from '../engine/engine';
import type { Spec } from '../engine/types';
import { PRESETS, DEFAULT_PRESET } from '../engine/presets';
import { validate } from '../engine/validate';
import type { Action } from '../engine/faults';
import { City } from '../render/city';
import type { Trace } from '../render/trace';
import { $ } from './fmt';

export const SPEEDS = [.25, .5, 1, 2, 5, 10, 30, 60, 120, 300, 600];
export interface Saved { name: string; at: number; spec: Spec }
const LS = 'shardcity.v3.saved';

export class App {
  E!: Engine; spec!: Spec; seed = 1; key = DEFAULT_PRESET; speed = 5; paused = false; sel: string | null = null; trace: Trace | null = null; lag = 1;
  private subs: Record<string, (() => void)[]> = {};
  constructor(public city: City) {}
  on(ev: 'rebuild' | 'select' | 'tick' | 'act', f: () => void) { (this.subs[ev] = this.subs[ev] || []).push(f) }
  emit(ev: string) { (this.subs[ev] || []).forEach((f) => f()) }
  /** Build a new cluster from a spec. Invalid specs are refused with the reasons; nothing is torn down. */
  load(spec: Spec, key = 'custom', seed = this.seed): { ok: boolean; errors: string[]; warnings: string[] } {
    let v: { errors: string[]; warnings: string[] };
    try { v = validate(spec) } catch (e: any) { return { ok: false, errors: ['The design could not be read: ' + (e?.message || e)], warnings: [] } }
    if (v.errors.length) return { ok: false, ...v };
    let E: Engine; try { E = new Engine(spec, seed) } catch (e: any) { return { ok: false, errors: ['The engine could not build this design: ' + (e?.message || e)], warnings: v.warnings } }
    this.E = E; this.spec = JSON.parse(JSON.stringify(spec)); this.key = key; this.seed = seed; this.sel = null; this.trace = null;
    this.city.sel = null; this.city.setEngine(E); this.emit('rebuild'); return { ok: true, ...v };
  }
  loadPreset(key: string) { const p = PRESETS[key]; if (!p) return; this.load(p.make(), key) }
  restart() { this.load(this.spec, this.key, this.seed) }
  act(a: Action): string { const r = this.E.act(a); this.emit('act'); return r }
  select(id: string | null) { this.sel = id; this.city.sel = id; this.emit('select') }
  setSpeed(i: number) { this.speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, i))]; this.emit('tick') }
  speedIdx() { const i = SPEEDS.indexOf(this.speed); return i < 0 ? 4 : i }
  toast(msg: string) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout((t as any)._h); (t as any)._h = setTimeout(() => t.classList.remove('show'), 4000) }
  // ---- saved designs and share links
  saved(): Saved[] { try { return JSON.parse(localStorage.getItem(LS) || '[]') } catch { return [] } }
  save(name: string, spec: Spec) { const all = this.saved().filter((s) => s.name !== name); all.unshift({ name, at: Date.now(), spec }); try { localStorage.setItem(LS, JSON.stringify(all.slice(0, 40))); return true } catch { return false } }
  unsave(name: string) { try { localStorage.setItem(LS, JSON.stringify(this.saved().filter((s) => s.name !== name))) } catch { /* storage unavailable */ } }
}
const b64u = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
const unb64u = (s: string) => { const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/')); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b };
async function pipe(data: Uint8Array, t: CompressionStream | DecompressionStream) { const s = new Blob([data as BlobPart]).stream().pipeThrough(t as any); return new Uint8Array(await new Response(s).arrayBuffer()) }
export async function encodeSpec(spec: Spec): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(spec));
  if (typeof CompressionStream !== 'undefined') return 'z' + b64u(await pipe(raw, new CompressionStream('deflate-raw')));
  return 'j' + b64u(raw);
}
export async function decodeSpec(s: string): Promise<Spec> {
  const kind = s[0], body = unb64u(s.slice(1));
  const raw = kind === 'z' ? await pipe(body, new DecompressionStream('deflate-raw')) : body;
  return JSON.parse(new TextDecoder().decode(raw));
}

/** Where share links point: this page when it is the public site or a local build, otherwise the public site. */
export function shareBase() { const h = location.hostname; return h.endsWith('github.io') || h === 'localhost' || h === '127.0.0.1' || location.protocol === 'file:' ? location.href.split('#')[0] : 'https://dnss1992.github.io/shardcity/' }
let dl: any = null; try { (window as any).claude?.use?.('downloads')?.then((x: any) => (dl = x), () => {}) } catch { /* not in the artifact viewer */ }
/** Offer a file: through the viewer's downloads capability when the page runs as an artifact, else a plain link. */
export async function saveFile(filename: string, text: string, type = 'application/json') {
  if (dl) { await dl.save({ filename, data: text }); return }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/** Copy to the clipboard, or show the text ready to copy where the clipboard is not allowed. */
export async function copyText(app: App, text: string, done: string) {
  try { await navigator.clipboard.writeText(text); app.toast(done); return } catch { /* sandboxed or denied */ }
  let box = document.getElementById('copyBox'); if (!box) { box = document.createElement('div'); box.id = 'copyBox'; box.className = 'pn'; box.innerHTML = '<label>Copy this link<input class="inp" readonly></label><button class="btn sm" type="button">Done</button>'; document.getElementById('app')!.appendChild(box); box.querySelector('button')!.addEventListener('click', () => (box!.hidden = true)) }
  box.hidden = false; const i = box.querySelector('input')!; i.value = text; i.focus(); i.select();
}
