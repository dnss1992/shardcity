// The 3D city: layout from the engine's nodes, instanced buildings, shard tiles near the camera, traffic flows, request pods.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Engine } from '../engine/engine';
import type { Node, Copy } from '../engine/types';
import { ST } from '../engine/types';

export const COL = { write: 0xfffaf0, ack: 0x4fdc72, rej: 0xff2f22, ingest: 0xff8a24, query: 0x3d6bff, fetch: 0xffcf2e, rep: 0xb6f03c, master: 0xa274ff, recov: 0xff6a3d, move: 0xc4813a, tlog: 0xffae12, seg: 0x21d4ea, obj: 0x9cb8d3, merge: 0xe04cff };
export const TCOL: Record<string, number> = { hot: 0xdf5636, warm: 0xc4863c, cold: 0x4f9fd4, frozen: 0x9a86e0, index: 0xdf5636, search: 0x3b78d6 };
const TGROUND: Record<string, number> = { hot: 0xe8c2ad, warm: 0xe6cfa8, cold: 0xc9d6df, frozen: 0xd6d0e6, index: 0xe8c2ad, search: 0xc8d3e6 };
export const GROUP_LABEL: Record<string, string> = { hot: 'hot tier', warm: 'warm tier', cold: 'cold tier', frozen: 'frozen tier', index: 'indexing tier', search: 'search tier' };
export type Heat = 'load' | 'write' | 'search' | 'disk' | 'shards' | 'heap' | 'rec';
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const G = { box: new THREE.BoxGeometry(1, 1, 1), cyl: new THREE.CylinderGeometry(1, 1, 1, 20), hex: new THREE.CylinderGeometry(1, 1, 1, 6), sph: new THREE.SphereGeometry(1, 14, 10), pod: new THREE.SphereGeometry(.55, 8, 6), cone: new THREE.ConeGeometry(1, 1, 7), oct: new THREE.OctahedronGeometry(1), dome: new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), tor: new THREE.TorusGeometry(1, .05, 8, 56), pyr: new THREE.ConeGeometry(1, 1, 4), ring: new THREE.RingGeometry(.985, 1, 96) };
const MC: Record<string, THREE.Material> = {};
function mt(c: number, o: { e?: number; op?: number; r?: number; m?: number } = {}) {
  const k = `${c}|${o.e || 0}|${o.op ?? 1}|${o.r || .85}|${o.m || 0}`; if (MC[k]) return MC[k];
  const m = new THREE.MeshStandardMaterial({ color: c, roughness: o.r || .85, metalness: o.m || 0 });
  if (o.e) { m.emissive = new THREE.Color(c); m.emissiveIntensity = o.e } if (o.op != null && o.op < 1) { m.transparent = true; m.opacity = o.op; m.depthWrite = false }
  return (MC[k] = m);
}
function M(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, sh = true) { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.scale.set(sx, sy, sz); o.castShadow = sh; o.receiveShadow = true; return o }
const CC: Record<number, THREE.Color> = {}; export const col = (h: number) => CC[h] || (CC[h] = new THREE.Color(h));
const RAMP = [0x2bb39a, 0xa7d36a, 0xf2c94c, 0xf2994a, 0xe04848].map((h) => new THREE.Color(h));
export function heatC(v: number, out: THREE.Color) { v = Math.max(0, Math.min(1, v)) * 4; const i = Math.min(3, Math.floor(v)); return out.copy(RAMP[i]).lerp(RAMP[i + 1], v - i) }

interface District { key: string; g: string; zone: number; x: number; z: number; w: number; d: number; n: Node[] }
export interface Layout { U: number; W: number; D: District[]; civ: Record<string, { x: number; z: number; w?: number; d?: number }>; cx: number; cz: number; r: number; minX: number; maxX: number; minZ: number; maxZ: number; groups: string[] }
interface Trip { p0: THREE.Vector3; p1: THREE.Vector3; p2: THREE.Vector3; t: number; dur: number; c: THREE.Color; size: number; cb?: () => void }
interface Flow { a: THREE.Vector3; b: THREE.Vector3; c: number; v: number }
interface Lbl { id: string; el: HTMLButtonElement; pos: THREE.Vector3; b: HTMLElement; sm: HTMLElement }
const MAXP = 1100, MAXF = 6000, MAXT = 6000, MAXW = 4000;

export class City {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(40, 1, 1, 8000); controls: OrbitControls; sun: THREE.DirectionalLight;
  world: THREE.Group | null = null; L!: Layout; E!: Engine; heat: Heat = 'load'; sel: string | null = null; marked = new Set<number>(); labelsOn = true;
  trips: Trip[] = []; flows: Flow[] = []; waves: { t: number; dur: number }[] = []; clock = 0; lastPubs = 0;
  onPick: (id: string | null) => void = () => {}; onContext: (id: string | null, x: number, y: number) => void = () => {};
  private labels: Lbl[] = []; private nodeLbl: Lbl[] = []; private B: Node[] = []; private detail: Node[] = []; private tileMap: Copy[] = []; private camD = 300;
  private body!: THREE.InstancedMesh; private band!: THREE.InstancedMesh; private roof!: THREE.InstancedMesh; private lot: THREE.InstancedMesh | null = null; private lotN: Node[] = [];
  private civic: { n: Node; mesh: THREE.Mesh; kind: string }[] = []; private masters: { n: Node; t: THREE.Mesh; cr: THREE.Mesh; h: THREE.Mesh }[] = []; private lamps: { l: THREE.Mesh; on: THREE.Material; off: THREE.Material }[] = [];
  private pod: THREE.InstancedMesh; private flow: THREE.InstancedMesh; private tile: THREE.InstancedMesh; private tow: THREE.InstancedMesh; private ring: THREE.Mesh; private crown: THREE.Mesh; private waveM: THREE.Mesh[]; private ground: THREE.Mesh; private markMesh: THREE.InstancedMesh;
  private tm = new THREE.Matrix4(); private tq = new THREE.Quaternion(); private ts = V(1, 1, 1); private tp = V(0, 0, 0); private tc = new THREE.Color(); private pv = V(0, 0, 0);
  private ray = new THREE.Raycaster(); private keys = new Set<string>(); private flyTo: { p: THREE.Vector3; t: THREE.Vector3; k: number } | null = null;

  constructor(private stage: HTMLElement, private labelsEl: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    stage.appendChild(this.renderer.domElement);
    const s = this.scene; s.fog = new THREE.Fog(0xf0c39a, 300, 900);
    const c = (this.controls = new OrbitControls(this.camera, this.renderer.domElement));
    c.enableDamping = true; c.dampingFactor = .09; c.maxPolarAngle = 1.42; c.minDistance = 10; c.screenSpacePanning = false;
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE }; c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    s.add(new THREE.HemisphereLight(0xfff4e8, 0x7a6c60, 1.9)); this.sun = new THREE.DirectionalLight(0xffd6ae, 2.6); s.add(this.sun, this.sun.target);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -.0006; s.add(new THREE.AmbientLight(0xffe4c8, .45));
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number) => { const m = new THREE.InstancedMesh(geo, mat, n); m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.setColorAt(0, new THREE.Color(1, 1, 1)); m.count = 0; s.add(m); return m };
    this.pod = inst(G.pod, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), MAXP * 3);
    this.flow = inst(G.pod, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, transparent: true, opacity: .9 }), MAXF);
    this.tile = inst(G.box, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .8 }), MAXT);
    this.tow = inst(G.box, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .6, emissive: new THREE.Color(0x0a3c44), emissiveIntensity: .35 }), MAXW);
    this.markMesh = inst(new THREE.TorusGeometry(1, .06, 6, 40), new THREE.MeshBasicMaterial({ color: 0x0d6a6e, fog: false }), 1600);
    this.tile.castShadow = this.tow.castShadow = true;
    this.ring = M(new THREE.TorusGeometry(1, .02, 6, 72), new THREE.MeshBasicMaterial({ color: 0x0d6a6e, fog: false }), 0, .5, 0, 1, 1, 1, false); this.ring.rotation.x = Math.PI / 2; this.ring.visible = false; s.add(this.ring);
    this.crown = M(G.oct, mt(COL.master, { e: .9 }), 0, 0, 0, 1, 1.3, 1); this.crown.visible = false; s.add(this.crown);
    this.waveM = [0, 1].map(() => { const w = new THREE.Mesh(G.ring, new THREE.MeshBasicMaterial({ color: COL.master, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false })); w.rotation.x = -Math.PI / 2; w.visible = false; s.add(w); return w });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mt(0xcdc2a8, { r: 1 })); this.ground.rotation.x = -Math.PI / 2; this.ground.receiveShadow = true; s.add(this.ground);
    this.bindInput();
  }
  // ---------------------------------------------------------------- layout
  private layout() {
    const E = this.E, N = E.nodes, Z = E.spec.zones.length, tot = N.filter((n) => n.active).length;
    const U = tot <= 20 ? 2.2 : tot <= 60 ? 1.5 : 1, bw = 9 * U, bd = 7 * U, cx = 13 * U, cz = 11 * U;
    const order = E.spec.mode === 'stateful' ? ['hot', 'warm', 'cold', 'frozen'] : ['index', 'search'];
    const groups = order.filter((g) => N.some((n) => n.group === g));
    const per: Record<string, Node[][]> = {}; groups.forEach((g) => (per[g] = E.spec.zones.map(() => [])));
    N.forEach((n) => { if (n.group) per[n.group][n.zone].push(n) });
    const maxPZ = Math.max(1, ...groups.map((g) => Math.max(...per[g].map((a) => a.length))));
    const C = Math.max(2, Math.ceil(Math.sqrt(maxPZ * 1.7))), zoneW = C * cx, gapZ = 18 * U, W = Z * zoneW + (Z - 1) * gapZ, x0 = -W / 2;
    let zc = 0; const D: District[] = [];
    groups.forEach((g, gi) => {
      const rows = Math.max(1, ...per[g].map((a) => Math.ceil(a.length / C))), depth = rows * cz;
      for (let z = 0; z < Z; z++) { const dx = x0 + z * (zoneW + gapZ); per[g][z].forEach((n, i) => { n.x = dx + ((i % C) + .5) * cx; n.z = zc + (Math.floor(i / C) + .5) * cz; n.w = bw; n.d = bd }); D.push({ key: g + ':' + z, g, zone: z, x: dx + zoneW / 2, z: zc + depth / 2, w: zoneW + 5 * U, d: depth + 5 * U, n: per[g][z] }) }
      zc += depth + (E.spec.mode === 'stateful' ? 16 * U : gi === 0 ? 44 * U : 16 * U);
    });
    const zEnd = zc - 16 * U, civZ = -30 * U - Math.min(60, W * .04);
    const civ: Layout['civ'] = { coord: { x: -W * .12, z: civZ }, ingest: { x: -W * .34, z: civZ }, masters: { x: W * .22, z: civZ - 4 * U }, cliW: { x: -W * .12 - 22 * U, z: civZ - 46 * U }, cliR: { x: -W * .12 + 22 * U, z: civZ - 46 * U } };
    const grid = (list: Node[], c: { x: number; z: number }, sp: number) => { const cols = Math.max(1, Math.ceil(Math.sqrt(list.length * 2.5))); list.forEach((n, i) => { n.x = c.x + ((i % cols) - (cols - 1) / 2) * sp; n.z = c.z + (Math.floor(i / cols) - .5) * sp; n.w = n.d = 4 * U }) };
    grid(N.filter((n) => !n.group && !n.master && !n.ingest), civ.coord, 8 * U); grid(N.filter((n) => !n.group && !n.master && n.ingest), civ.ingest, 8 * U);
    const ms = N.filter((n) => !n.group && n.master); ms.forEach((n, k) => { n.x = civ.masters.x + (k - (ms.length - 1) / 2) * 9 * U; n.z = civ.masters.z + (k % 2 ? 5 * U : -2 * U); n.w = n.d = 4 * U });
    const first = groups[0], last = groups[groups.length - 1];
    if (E.spec.mode === 'stateful') { civ.repo = { x: W / 2 + 34 * U, z: (D.find((d) => d.g === last)?.z ?? 0) - 8 * U }; civ.ilm = { x: -W / 2 - 26 * U, z: (D.find((d) => d.g === first)?.z ?? 0) } }
    else { const ixEnd = D.filter((d) => d.g === 'index').reduce((a, d) => Math.max(a, d.z + d.d / 2), 0); civ.obj = { x: 0, z: ixEnd + 17 * U, w: W, d: 24 * U } }
    const minX = -W / 2 - 46 * U, maxX = W / 2 + 56 * U, minZ = civZ - 56 * U, maxZ = zEnd + 10 * U;
    this.L = { U, W, D, civ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, r: Math.max(maxX - minX, maxZ - minZ) / 2, minX, maxX, minZ, maxZ, groups };
  }
  civP(k: string) { const c = this.L.civ[k] || this.L.civ.coord, U = this.L.U; return V(c.x, k === 'cliW' || k === 'cliR' ? 22 * U : 6 * U, c.z) }
  distP(g: string, z: number) { const d = this.L.D.find((x) => x.key === g + ':' + z); return d ? V(d.x, 7 * this.L.U, d.z) : V(0, 5, 0) }
  topOf(n: Node) { return V(n.x, (n.h || 6) + 1.5 * this.L.U, n.z) }
  // ---------------------------------------------------------------- build
  setEngine(E: Engine) { this.E = E; this.trips = []; this.waves = []; this.lastPubs = E.pubs; this.marked.clear(); this.layout(); this.build() }
  private grp(id: string) { const g = new THREE.Group(); g.userData.pick = id; this.world!.add(g); return g }
  private addLabel(id: string, name: string, pos: THREE.Vector3, cls = '') {
    const el = document.createElement('button'); el.type = 'button'; el.className = 'lbl ' + cls; el.innerHTML = '<b></b><small></small>'; const b = el.querySelector('b')!; b.textContent = name;
    const L: Lbl = { id, el, pos, b, sm: el.querySelector('small')! }; el.addEventListener('click', (e) => { e.stopPropagation(); if (L.id) this.onPick(L.id) }); this.labelsEl.appendChild(el); this.labels.push(L); return L;
  }
  private build() {
    const s = this.scene; if (this.world) { s.remove(this.world); this.world.traverse((o: any) => { if (o.isInstancedMesh && o.userData.own) o.dispose() }) }
    this.labelsEl.innerHTML = ''; this.labels = []; this.civic = []; this.masters = []; this.lamps = []; this.world = new THREE.Group(); s.add(this.world);
    const L = this.L, U = L.U, E = this.E, N = E.nodes, cl = E.spec.mode === 'stateful', w = this.world;
    this.ground.scale.set(L.r * 12, L.r * 12, 1); this.ground.position.set(L.cx, 0, L.cz);
    const f = s.fog as THREE.Fog; f.near = L.r * 1.3; f.far = L.r * 5; this.controls.maxDistance = L.r * 4.2; this.camera.far = L.r * 14; this.camera.updateProjectionMatrix();
    const sc = this.sun.shadow.camera; sc.left = sc.bottom = -L.r * 1.15; sc.right = sc.top = L.r * 1.15; sc.near = 10; sc.far = L.r * 5; sc.updateProjectionMatrix(); this.sun.position.set(L.cx - L.r * 1.1, L.r * .9, L.cz + L.r * .6); this.sun.target.position.set(L.cx, 0, L.cz);
    { // trees around the edge
      const n = Math.min(500, 120 + Math.round(L.r * .6)), cone = new THREE.InstancedMesh(G.cone, mt(0x6d8c48), n); cone.userData.own = true; let sd = 11; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      for (let i = 0; i < n; i++) { const a = r() * Math.PI * 2, d = L.r * (1.18 + r() * .6), x = L.cx + Math.cos(a) * d * 1.05, z = L.cz + Math.sin(a) * d * .85, h = (5 + r() * 7) * Math.max(1, U * .8), ww = h * .35; this.tm.compose(V(x, h / 2, z), this.tq, V(ww, h, ww)); cone.setMatrixAt(i, this.tm) }
      cone.castShadow = true; cone.frustumCulled = false; w.add(cone);
    }
    for (const d of L.D) { if (!d.n.length) continue; const p = M(G.box, mt(TGROUND[d.g], { r: 1 }), d.x, .1, d.z, d.w, .2, d.d, false); p.userData.pick = 'd:' + d.key; w.add(p); this.addLabel('d:' + d.key, `Zone ${E.spec.zones[d.zone]} · ${GROUP_LABEL[d.g]}`, V(d.x, 3 * U, d.z - d.d / 2), 'dist') }
    const road = (x1: number, z1: number, x2: number, z2: number) => { const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz); const o = M(G.box, mt(0x5c5752, { r: .95 }), (x1 + x2) / 2, .13, (z1 + z2) / 2, len, .06, 3.4 * U, false); o.rotation.y = -Math.atan2(dz, dx); w.add(o) };
    if (L.D.length) { const zs = [...new Set(L.D.map((d) => d.zone))].sort((a, b) => a - b), xs = zs.map((z) => L.D.find((e) => e.zone === z)!.x), halfW = L.D[0].w / 2;
      for (let i = 0; i < xs.length - 1; i++) { const x = (xs[i] + halfW + xs[i + 1] - halfW) / 2; road(x, L.civ.coord.z - 20 * U, x, L.maxZ - 8 * U) }
      road(L.minX + 20 * U, L.civ.coord.z + 16 * U, L.maxX - 20 * U, L.civ.coord.z + 16 * U);
      L.groups.forEach((g, i) => { if (i === L.groups.length - 1) return; const a = L.D.find((d) => d.g === g)!, b = L.D.find((d) => d.g === L.groups[i + 1])!; if (cl || i > 0) road(L.minX + 20 * U, (a.z + a.d / 2 + b.z - b.d / 2) / 2, L.maxX - 20 * U, (a.z + a.d / 2 + b.z - b.d / 2) / 2) }) }
    // data buildings: one instanced mesh each for body, tier band and roof
    const B = (this.B = N.filter((n) => n.group));
    const mk = (mat: THREE.Material) => { const m = new THREE.InstancedMesh(G.box, mat, Math.max(1, B.length)); m.userData.own = true; m.userData.pickB = true; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.setColorAt(0, new THREE.Color(1, 1, 1)); w.add(m); return m };
    this.body = mk(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .85 })); this.band = mk(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .7 })); this.roof = mk(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .6, emissive: new THREE.Color(0x221100), emissiveIntensity: .15 }));
    this.lotN = B.filter((n) => E.spec.pools[n.pool].kind); this.lot = null;
    if (this.lotN.length) { this.lot = new THREE.InstancedMesh(G.box, mt(0xb3a690, { r: 1 }), this.lotN.length); this.lot.userData.own = true; this.lot.frustumCulled = false; w.add(this.lot) }
    // masters, coordinating and ingest nodes
    const ms = N.filter((n) => !n.group && n.master);
    if (ms.length) { const mg = this.grp('masters'); ms.forEach((n) => { const t = M(G.cyl, mt(0xf1ebe3), n.x, 6 * U, n.z, 1.8 * U, 12 * U, 1.8 * U); t.userData.pick = 'n:' + n.i; mg.add(t); mg.add(M(G.cyl, mt(0x8a62e4), n.x, 11.6 * U, n.z, 2 * U, .6 * U, 2 * U)); const cr = M(G.oct, mt(0xcbb8f0), n.x, 13.8 * U, n.z, 1.5 * U, 1.9 * U, 1.5 * U); cr.userData.pick = 'n:' + n.i; mg.add(cr); const h = M(G.tor, mt(COL.master, { e: 1 }), n.x, 13.8 * U, n.z, 2.8 * U, 2.8 * U, 2.8 * U, false); h.rotation.x = Math.PI / 2; mg.add(h); n.h = 14 * U; this.masters.push({ n, t, cr, h }) }); this.addLabel('masters', 'Master hill', V(L.civ.masters.x, 20 * U, L.civ.masters.z)) }
    const cn = N.filter((n) => !n.group && !n.master && !n.ingest), inn = N.filter((n) => !n.group && !n.master && n.ingest);
    if (cn.length) { const cg = this.grp('coord'); cn.forEach((n) => { cg.add(M(G.cyl, mt(0xe9e1d3), n.x, .35 * U, n.z, 3.4 * U, .7 * U, 3.4 * U)); const d = M(G.dome, mt(0xc9def3, { r: .35, m: .15 }), n.x, .7 * U, n.z, 2.6 * U, 2.6 * U, 2.6 * U); d.userData.pick = 'n:' + n.i; cg.add(d); n.h = 3.4 * U; this.civic.push({ n, mesh: d, kind: 'coord' }) }); this.addLabel('coord', 'Coordinating nodes', V(L.civ.coord.x, 8 * U, L.civ.coord.z - 6 * U)) }
    if (inn.length) { const ig = this.grp('ingest'); inn.forEach((n) => { const b = M(G.box, mt(0xefe7da), n.x, 1.6 * U, n.z, 4 * U, 3.2 * U, 3.4 * U); b.userData.pick = 'n:' + n.i; ig.add(b); ig.add(M(G.box, mt(0xee8a2e), n.x, 3.3 * U, n.z, 4.1 * U, .4 * U, 3.5 * U)); ig.add(M(G.cyl, mt(0xb8a993), n.x + 1.2 * U, 4 * U, n.z - .8 * U, .35 * U, 3 * U, .35 * U)); n.h = 3.6 * U; this.civic.push({ n, mesh: b, kind: 'ingest' }) }); this.addLabel('ingest', 'Ingest nodes', V(L.civ.ingest.x, 8 * U, L.civ.ingest.z - 6 * U)) }
    if (cl) {
      if (E.spec.repo) { const r = L.civ.repo, rg = this.grp('repo'); rg.add(M(G.box, mt(0xd3dce4), r.x, 3 * U, r.z, 16 * U, 6 * U, 10 * U)); for (const sgn of [-1, 1]) { const p = M(G.box, mt(0x6f8eab), r.x, 7.4 * U, r.z + sgn * 2.6 * U, 16.4 * U, .4 * U, 6.2 * U); p.rotation.x = sgn * .55; rg.add(p) } w.add(M(G.box, mt(0x5d9db4, { r: .3, m: .1 }), r.x + 40 * U, .12, r.z, 50 * U, .1, 90 * U, false)); this.addLabel('repo', 'Snapshot repository', V(r.x, 12 * U, r.z)) }
      const t = L.civ.ilm, tg = this.grp('ilm'); tg.add(M(G.box, mt(0xe9e0d0), t.x, 9 * U, t.z, 5 * U, 18 * U, 5 * U)); tg.add(M(G.pyr, mt(0x8a62e4), t.x, 19.5 * U, t.z, 4 * U, 3 * U, 4 * U));
      this.lamps = [0xdf5636, 0xc4863c, 0x4f9fd4, 0x9a86e0, 0x7d7570].map((c, i) => { const l = M(G.sph, mt(c, { e: .12 }), t.x + 2.7 * U, 3 * U + i * 2.6 * U, t.z, .6 * U, .6 * U, .6 * U, false); tg.add(l); return { l, on: mt(c, { e: 1.1 }), off: mt(c, { e: .12 }) } }); this.addLabel('ilm', 'ILM tower', V(t.x, 24 * U, t.z));
    } else {
      const o = L.civ.obj, og = this.grp('obj'); og.add(M(G.box, mt(0xdfe6ec), o.x, 3 * U, o.z, o.w!, 6 * U, o.d!)); og.add(M(G.box, mt(0x6f8eab), o.x, 5.8 * U, o.z, o.w! + .6 * U, .7 * U, o.d! + .6 * U)); og.add(M(G.box, mt(0xbcd9ea, { r: .25, m: .2 }), o.x, 6.5 * U, o.z, o.w! - 2 * U, .5 * U, o.d! - 2 * U)); this.addLabel('obj', 'Object store', V(o.x, 12 * U, o.z - o.d! / 2));
      if (!cn.length) { const p = L.civ.coord, pg = this.grp('coord'); pg.add(M(G.cyl, mt(0xe9e1d3), p.x, .35 * U, p.z, 10 * U, .7 * U, 10 * U)); pg.add(M(G.dome, mt(0xc9def3, { r: .35, m: .15 }), p.x, .7 * U, p.z, 6.6 * U, 6.6 * U, 6.6 * U)); this.addLabel('coord', 'Proxy', V(p.x, 10 * U, p.z)) }
    }
    for (const k of ['cliW', 'cliR']) { const c = L.civ[k], g = this.grp(k), y = 22 * U, cc = k === 'cliW' ? 0xfff3d6 : COL.query; g.add(M(G.hex, mt(0xf6f0e4), c.x, y, c.z, 7 * U, U, 7 * U)); g.add(M(G.hex, mt(cc, { e: .35 }), c.x, y - .75 * U, c.z, 6.2 * U, .5 * U, 6.2 * U, false)); g.add(M(G.box, mt(0xe7dfd0), c.x, y + 2.3 * U, c.z, 3.4 * U, 3.6 * U, 3.4 * U)); g.add(M(G.cyl, mt(cc, { op: .16 }), c.x, y / 2, c.z, .4 * U, y, .4 * U, false)); this.addLabel(k, k === 'cliW' ? 'Shippers' : 'Search apps', V(c.x, y + 8 * U, c.z)) }
    this.nodeLbl = [...Array(6)].map(() => { const l = this.addLabel('', '', V(0, 0, 0), 'node'); l.el.style.display = 'none'; return l });
    this.home(true);
  }
  // ---------------------------------------------------------------- camera
  home(instant = false) { const L = this.L, off = this.stage.clientWidth > 760 ? L.r * .14 : 0; this.go(V(L.cx + L.r * .15 - off, L.r * 1.05, L.cz + L.r * 1.55), V(L.cx - off, 0, L.cz + L.r * .12), instant) }
  topDown() { const L = this.L; this.go(V(L.cx, L.r * 2.3, L.cz + 1), V(L.cx, 0, L.cz), false) }
  go(p: THREE.Vector3, t: THREE.Vector3, instant = false) { if (instant) { this.camera.position.copy(p); this.controls.target.copy(t); this.controls.update(); this.flyTo = null } else this.flyTo = { p, t, k: 0 } }
  focus(id: string) { const c = this.centerOf(id); if (!c) return; const r = Math.max(c.r * 2.6, 30 * this.L.U); this.go(V(c.x + r * .25, c.y + r * .9, c.z + r * 1.25), V(c.x, c.y * .4, c.z)) }
  centerOf(id: string): { x: number; y: number; z: number; r: number } | null {
    const L = this.L, U = L.U, E = this.E;
    if (id.startsWith('n:')) { const n = E.nodes[+id.slice(2)]; return n ? { x: n.x, y: n.h || 5, z: n.z, r: Math.max(n.w, n.d) * .85 } : null }
    if (id.startsWith('d:')) { const d = L.D.find((x) => x.key === id.slice(2)); return d ? { x: d.x, y: 4, z: d.z, r: Math.max(d.w, d.d) * .6 } : null }
    if (id.startsWith('c:')) { const c = E.byId.get(+id.slice(2)); if (!c || c.n < 0) return null; const n = E.nodes[c.n]; return { x: n.x, y: n.h, z: n.z, r: Math.max(n.w, n.d) * .85 } }
    if (id.startsWith('i:')) return null;
    const c = L.civ[id]; return c ? { x: c.x, y: 6 * U, z: c.z, r: id === 'obj' ? (c.w || 0) * .55 : 14 * U } : null;
  }
  resize() { const w = this.stage.clientWidth, h = this.stage.clientHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / Math.max(1, h); this.camera.updateProjectionMatrix() }
  // ---------------------------------------------------------------- input
  private bindInput() {
    const el = this.renderer.domElement; let down: { x: number; y: number; t: number } | null = null;
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() } });
    el.addEventListener('pointerup', (e) => { if (!down || e.button !== 0) return; const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y); down = null; if (moved < 6) this.onPick(this.pickAt(e.clientX, e.clientY)) });
    el.addEventListener('dblclick', (e) => { const id = this.pickAt(e.clientX, e.clientY); if (id) this.focus(id) });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); this.onContext(this.pickAt(e.clientX, e.clientY), e.clientX, e.clientY) });
    window.addEventListener('keydown', (e) => { if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return; this.keys.add(e.key.toLowerCase()) });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase())); window.addEventListener('blur', () => this.keys.clear());
  }
  pickAt(x: number, y: number): string | null {
    const r = this.renderer.domElement.getBoundingClientRect(), p = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(p, this.camera); [this.body, this.roof, this.band, this.tile].forEach((m) => m.computeBoundingSphere());
    const hits = this.ray.intersectObjects([this.tile, ...(this.world ? this.world.children : [])], true);
    for (const h of hits) {
      const o: any = h.object;
      if (o === this.tile && h.instanceId != null) { const c = this.tileMap[h.instanceId]; if (c) return 'c:' + c.id; continue }
      if (o.userData.pickB && h.instanceId != null) { const n = this.B[h.instanceId]; if (n) return 'n:' + n.i; continue }
      if (o.userData.pick) return o.userData.pick; let q = o.parent; while (q) { if (q.userData && q.userData.pick) return q.userData.pick; q = q.parent }
    }
    return null;
  }
  // ---------------------------------------------------------------- pods and flows
  trip(a: Node | THREE.Vector3, b: Node | THREE.Vector3, c: number, size = 1, cb?: () => void, dur?: number) {
    const p0 = a instanceof THREE.Vector3 ? a.clone() : this.topOf(a), p2 = b instanceof THREE.Vector3 ? b.clone() : this.topOf(b), d = p0.distanceTo(p2), U = this.L.U;
    if (d < .5) { if (cb) setTimeout(cb, 100); return } const p1 = p0.clone().add(p2).multiplyScalar(.5); p1.y += 3 * U + d * .18;
    this.trips.push({ p0, p1, p2, t: 0, dur: dur || .5 + Math.min(3.2, d / (46 * U)), c: col(c), size: size * U, cb });
  }
  private upOf(f: (n: Node) => boolean) { const l = this.E.nodes.filter((n) => f(n) && n.up && n.active && !n.partitioned); return l.length ? l[(Math.random() * l.length) | 0] : null }
  private sampledPods(dt: number) {
    const D = this.detail, E = this.E; if (!D.length || this.trips.length > 700) return; const N = E.nodes, cl = E.spec.mode === 'stateful';
    const from = cl ? this.upOf((n) => !n.group && n.ingest) || this.upOf((n) => n.coord) : null, qfrom = cl ? this.upOf((n) => n.coord) : null;
    for (const n of D) { if (!n.up) continue;
      if (n.wl > 0 && Math.random() < Math.min(.9, (n.wl / Math.max(1, n.capW)) * 2.4 * dt)) { this.trip(from || this.civP('coord'), n, COL.write, .8);
        for (const c of n.cs) if (c.luc && c.p && c.st === ST.S) { const r = c.ix.copies[c.sh].find((x) => !x.p && x.n >= 0 && !x.dead); if (r && Math.random() < .5) setTimeout(() => { if (r.n >= 0) this.trip(n, N[r.n], COL.rep, .7) }, 600); break }
        if (!cl && Math.random() < .4) this.trip(n, this.civP('obj').setX(n.x), COL.tlog, .6) }
      if (n.sl > 0 && Math.random() < Math.min(.9, (n.sl / Math.max(1, n.capS)) * 2 * dt)) this.trip(qfrom || this.civP('coord'), n, COL.query, .75, () => this.trip(n, qfrom || this.civP('coord'), COL.query, .6));
      if (n.recIn > 0 && Math.random() < .5 * dt * n.recIn) for (const c of n.cs) if (c.on) { const s = c.src >= 0 ? N[c.src] : null; this.trip(s || (cl ? this.civP('repo') : this.civP('obj')), n, COL.recov, .9); break }
    }
  }
  private computeFlows() {
    const F: Flow[] = [], E = this.E, Z = E.spec.zones.length, m = E.m, cl = E.spec.mode === 'stateful', N = E.nodes, w = E.spec.workload;
    const add = (a: THREE.Vector3, b: THREE.Vector3, c: number, v: number) => { if (v > .01 && isFinite(v)) F.push({ a, b, c, v: Math.min(2.5, v) }) };
    const Rb = Math.max(1, w.ingestDocs), Qb = Math.max(1, w.searchQps), per = Math.max(1, m.R / Z), zw: Float64Array = (E as any).zw || new Float64Array(Z), repl: Float64Array = (E as any).repl || new Float64Array(Z * Z);
    const front = cl && N.some((n) => n.coord) ? 'coord' : 'coord', hasIng = cl && N.some((n) => !n.group && n.ingest);
    add(this.civP('cliW'), this.civP(front), COL.write, m.R / Rb); add(this.civP('cliR'), this.civP(front), COL.query, m.Q / Qb);
    const wg = cl ? (this.L.groups.includes('hot') ? 'hot' : this.L.groups[0]) : 'index';
    if (cl) { const src = hasIng ? 'ingest' : 'coord'; if (hasIng) add(this.civP('coord'), this.civP('ingest'), COL.ingest, m.R / Rb); for (let z = 0; z < Z; z++) add(this.civP(src), this.distP(wg, z), COL.write, zw[z] / per);
      for (let i = 0; i < Z; i++) for (let j = 0; j < Z; j++) if (i !== j) add(this.distP(wg, i), this.distP(wg, j), COL.rep, (repl[i * Z + j] / per) * 1.4) }
    else for (let z = 0; z < Z; z++) { add(this.civP('coord'), this.distP('index', z), COL.write, zw[z] / per); add(this.distP('index', z), this.civP('obj').setX(this.distP('index', z).x), COL.tlog, zw[z] / per) }
    const ds: Record<string, number> = {}; let mx = 0; for (const n of N) { if (!n.group || !n.sl) continue; const k = n.group + ':' + n.zone; ds[k] = (ds[k] || 0) + n.sl; if (ds[k] > mx) mx = ds[k] }
    for (const k in ds) { const [g, z] = k.split(':'); add(this.civP('coord'), this.distP(g, +z), COL.query, (ds[k] / mx) * (m.Q / Qb)) }
    if (!cl && m.gets > 0) { const sz: Record<number, number> = {}; for (const n of N) if (n.group === 'search' && n.sl) sz[n.zone] = (sz[n.zone] || 0) + n.sl * (1 - n.hit); for (const z in sz) add(this.civP('obj').setX(this.distP('search', +z).x), this.distP('search', +z), COL.obj, sz[z] / Math.max(1, m.Q * 20)) }
    const rf: Record<string, number> = {}; for (const c of E.rec) { if (c.dead || c.pend) continue; const tg = c.st === ST.R ? N[c.to] : N[c.n]; if (!tg || !tg.group) continue; const s = c.src >= 0 ? N[c.src] : null;
      const a = s && s.group ? s.group + ':' + s.zone : cl ? 'repo' : 'obj', key = a + '>' + tg.group + ':' + tg.zone + '>' + (c.rt === 'ilm' || c.rt === 'rebalance' || c.rt === 'drain' ? 'm' : 'r'); rf[key] = (rf[key] || 0) + 1 }
    for (const key in rf) { const [a, b, t] = key.split('>'); const [g, z] = b.split(':'), pb = this.distP(g, +z); let pa: THREE.Vector3; if (a === 'repo') pa = this.civP(E.spec.repo ? 'repo' : 'coord'); else if (a === 'obj') pa = this.civP('obj').setX(pb.x); else { const [ga, za] = a.split(':'); pa = this.distP(ga, +za) } add(pa, pb, t === 'm' ? COL.move : COL.recov, Math.min(2, .25 + rf[key] / 12)) }
    this.flows = F;
  }
  // ---------------------------------------------------------------- per frame
  private heatV(n: Node) { switch (this.heat) { case 'disk': return (n.disk - .3) / .65; case 'shards': { const a = this.avgCS || 1; return n.cs.size / (a * 2) } case 'heap': return (n.heap - .25) / .7; case 'rec': return (n.recIn + n.recOut) / 4; case 'write': return n.wu * .9; case 'search': return n.su * .9; default: return Math.max(n.wu || 0, n.su || 0) * .9 } }
  private avgCS = 1;
  private updateNodes() {
    const B = this.B, U = this.L.U, tm = this.tm, tp = this.tp, ts = this.ts, tq = this.tq, tc = this.tc; let tot = 0, k = 0; for (const n of B) if (n.active) { tot += n.cs.size; k++ } this.avgCS = k ? tot / k : 1;
    const pulse = .5 + .5 * Math.sin(this.clock * 6); let li = 0, mi = 0;
    const down = col(0x5f5853), dark = col(0x2a2522), conc = col(0xefe7da), part = col(0x6b5a7a), gc = col(0xe7b9c8), slow = col(0x8b6b4a), rec = col(0xff6a3d), thr = col(0xe04cff), exc = col(0xb9b2a8);
    B.forEach((n, i) => {
      let h: number; if (!n.active) h = .05; else if (n.group === 'index') h = U * (3 + 4 * Math.min(1.2, n.wu)); else h = U * (2.5 + 9 * Math.min(1, n.disk));
      if (n.active && n.riseAt > 0 && this.E.t - n.riseAt < 4) h *= Math.min(1, Math.max(.03, (this.E.t - n.riseAt) / 4)); n.h = h;
      tp.set(n.x, h / 2, n.z); ts.set(n.w, h, n.d); tm.compose(tp, tq, ts); this.body.setMatrixAt(i, tm);
      this.body.setColorAt(i, !n.up ? down : n.partitioned ? part : n.gc > 0 ? gc : conc);
      tp.y = h - .5 * U; ts.set(n.w + .25 * U, .8 * U, n.d + .25 * U); tm.compose(tp, tq, ts); this.band.setMatrixAt(i, tm);
      this.band.setColorAt(i, !n.up ? dark : n.recIn + n.recOut > 0 ? tc.copy(rec).lerp(col(TCOL[n.group!]), pulse * .5) : n.excluded ? exc : n.slow > 1 ? slow : n.throttle ? thr : col(TCOL[n.group!]));
      tp.y = h + .12 * U; ts.set(n.w * .96, .24 * U, n.d * .96); tm.compose(tp, tq, ts); this.roof.setMatrixAt(i, tm); this.roof.setColorAt(i, !n.up || !n.active || n.partitioned ? dark : heatC(this.heatV(n), tc));
      if (this.marked.has(n.i) && mi < 1600) { tp.set(n.x, h + .6 * U, n.z); const r = Math.max(n.w, n.d) * .62; ts.set(r, r, r); this.tq.setFromAxisAngle(V(1, 0, 0), Math.PI / 2); tm.compose(tp, this.tq, ts); this.tq.identity(); this.markMesh.setMatrixAt(mi++, tm) }
    });
    this.lotN.forEach((n) => { tp.set(n.x, .15, n.z); ts.set(n.w + 1.5 * U, n.active ? .0001 : .3, n.d + 1.5 * U); tm.compose(tp, tq, ts); this.lot!.setMatrixAt(li++, tm) });
    for (const m of [this.body, this.band, this.roof]) { m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true } if (this.lot) this.lot.instanceMatrix.needsUpdate = true;
    this.markMesh.count = mi; this.markMesh.instanceMatrix.needsUpdate = true;
    for (const c of this.civic) { const n = c.n; (c.mesh as any).material = !n.up ? mt(0x5f5853) : n.partitioned ? mt(0x6b5a7a) : c.kind === 'coord' ? (n.heap > .85 ? mt(0xf2994a, { r: .35 }) : mt(0xc9def3, { r: .35, m: .15 })) : mt(0xefe7da) }
  }
  private pickDetail() {
    const U = this.L.U, d = this.camera.position.distanceTo(this.controls.target), t = this.controls.target; this.camD = d;
    if (d > 165 * U) { this.detail = []; return } const R = 75 * U, c: [number, Node][] = [];
    for (const n of this.B) { if (!n.active) continue; const dd = (n.x - t.x) ** 2 + (n.z - t.z) ** 2; if (dd < R * R) c.push([dd, n]) }
    c.sort((a, b) => a[0] - b[0]); this.detail = c.slice(0, 12).map((x) => x[1]);
  }
  private updateDetail() {
    const U = this.L.U, tm = this.tm, tp = this.tp, ts = this.ts, tq = this.tq; let ti = 0, wi = 0; this.tileMap.length = 0; const maxSeg = Math.max(.5, this.E.cfg.maxSegGB);
    for (const n of this.detail) {
      const cs = [...n.cs].sort((a, b) => (b.luc ? 2 : 0) + (b.p ? 1 : 0) - ((a.luc ? 2 : 0) + (a.p ? 1 : 0)) || b.ix.born - a.ix.born); const k = cs.length; if (!k) continue;
      const cols = Math.max(1, Math.ceil(Math.sqrt((k * n.w) / n.d))), rows = Math.ceil(k / cols), cw = (n.w * .9) / cols, cd = (n.d * .9) / rows, sz = Math.min(cw, cd) * .82;
      cs.forEach((c, j) => { if (ti >= MAXT) return; const x = n.x - n.w * .45 + ((j % cols) + .5) * cw, z = n.z - n.d * .45 + (Math.floor(j / cols) + .5) * cd;
        const g = c.ix.sz[c.sh], h = c.luc ? sz * .2 : sz * (.12 + .5 * Math.sqrt(Math.min(1, g / 50)));
        tp.set(x, n.h + .24 * U + h / 2, z); ts.set(sz, h, sz); tm.compose(tp, tq, ts); this.tile.setMatrixAt(ti, tm);
        const cc = c.st === ST.I || c.st === ST.R ? 0xf07a3a : c.kind === 'search' ? 0x5f86c7 : c.luc ? (c.p ? 0x0f6b6e : 0x8fb1a6) : c.ix.tenant ? 0xd9a0b8 : ({ hot: 0x7b9a8f, warm: 0xcfa56d, cold: 0x8db6d6, frozen: 0xb5a7ea } as any)[c.ix.tier];
        this.tile.setColorAt(ti, col(this.sel === 'c:' + c.id ? 0xffffff : cc)); this.tileMap[ti] = c; ti++;
        if (c.luc && sz > .7 * U && wi < MAXW - 9) { const segs = [...c.luc.segs].sort((a, b) => b - a).slice(0, 9), s3 = sz / 3; segs.forEach((s, q) => { const hh = sz * (.12 + .75 * Math.sqrt(Math.min(1, s / maxSeg))); tp.set(x - sz / 3 + (q % 3) * s3, n.h + .24 * U + h + hh / 2, z - sz / 3 + Math.floor(q / 3) * s3); ts.set(s3 * .7, hh, s3 * .7); tm.compose(tp, tq, ts); this.tow.setMatrixAt(wi, tm); this.tow.setColorAt(wi, col(c.luc!.merging > 0 && q >= segs.length - 3 ? COL.merge : COL.seg)); wi++ }) }
      });
    }
    this.tile.count = ti; this.tow.count = wi; this.tile.instanceMatrix.needsUpdate = this.tow.instanceMatrix.needsUpdate = true; if (this.tile.instanceColor) this.tile.instanceColor.needsUpdate = true; if (this.tow.instanceColor) this.tow.instanceColor.needsUpdate = true;
    this.nodeLbl.forEach((l, i) => { const n = this.detail[i]; if (!n) { l.el.style.display = 'none'; l.id = ''; return } l.id = 'n:' + n.i; l.pos.set(n.x, n.h + 2 * U, n.z - n.d / 2); if (l.b.textContent !== n.name) l.b.textContent = n.name; l.el.classList.toggle('down', !n.up || n.partitioned) });
  }
  private drawPods(dt: number) {
    const arr = this.trips; this.trips = []; const fin: Trip[] = []; for (const tr of arr) { tr.t += dt / tr.dur; if (tr.t >= 1) fin.push(tr); else this.trips.push(tr) } for (const tr of fin) if (tr.cb) tr.cb();
    let k = 0; const n = Math.min(this.trips.length, MAXP), tp = this.tp, ts = this.ts, tm = this.tm;
    for (let i = 0; i < n; i++) { const tr = this.trips[i]; for (let g = 0; g < 3; g++) { const t = Math.max(0, tr.t - g * .028), u = 1 - t; tp.set(u * u * tr.p0.x + 2 * u * t * tr.p1.x + t * t * tr.p2.x, u * u * tr.p0.y + 2 * u * t * tr.p1.y + t * t * tr.p2.y, u * u * tr.p0.z + 2 * u * t * tr.p1.z + t * t * tr.p2.z); const sc = tr.size * (g ? (g === 1 ? .62 : .38) : 1); ts.set(sc, sc, sc); tm.compose(tp, this.tq, ts); this.pod.setMatrixAt(k, tm); this.pod.setColorAt(k, tr.c); k++ } }
    this.pod.count = k; this.pod.instanceMatrix.needsUpdate = true; if (this.pod.instanceColor) this.pod.instanceColor.needsUpdate = true;
  }
  private drawFlows() {
    const U = this.L.U, sz = Math.max(.9 * U, this.camD * .0042), tp = this.tp, ts = this.ts, tm = this.tm; let k = 0;
    for (const f of this.flows) { const len = f.a.distanceTo(f.b); if (len < 1) continue; const cnt = Math.min(40, Math.round(2 + 11 * Math.log2(1 + 3 * f.v))), ph = ((this.clock * 30 * U) / len) % 1, cy = 4 * U + len * .12;
      for (let i = 0; i < cnt && k < MAXF; i++) { const t = (ph + i / cnt) % 1, u = 1 - t, mx = (f.a.x + f.b.x) / 2, my = (f.a.y + f.b.y) / 2 + cy, mz = (f.a.z + f.b.z) / 2; tp.set(u * u * f.a.x + 2 * u * t * mx + t * t * f.b.x, u * u * f.a.y + 2 * u * t * my + t * t * f.b.y, u * u * f.a.z + 2 * u * t * mz + t * t * f.b.z); const s = sz * (.7 + .3 * Math.min(1, f.v)); ts.set(s, s, s); tm.compose(tp, this.tq, ts); this.flow.setMatrixAt(k, tm); this.flow.setColorAt(k, col(f.c)); k++ } }
    this.flow.count = k; this.flow.instanceMatrix.needsUpdate = true; if (this.flow.instanceColor) this.flow.instanceColor.needsUpdate = true;
  }
  private drawMisc() {
    const E = this.E, U = this.L.U;
    this.masters.forEach((x) => { const on = E.master === x.n.i; x.h.visible = on; x.h.rotation.z = this.clock * 1.5; x.cr.material = !x.n.up || x.n.partitioned ? mt(0x5f5853) : on ? mt(COL.master, { e: .9 }) : mt(0xcbb8f0); x.t.material = x.n.up && !x.n.partitioned ? mt(0xf1ebe3) : mt(0x5f5853) });
    const em = E.master >= 0 ? E.nodes[E.master] : null; if (em && em.group) { this.crown.visible = true; this.crown.position.set(em.x, em.h + 3 * U, em.z); this.crown.scale.set(1.4 * U, 1.8 * U, 1.4 * U); this.crown.rotation.y = this.clock } else this.crown.visible = false;
    if (E.pubs !== this.lastPubs) { this.lastPubs = E.pubs; this.waves.push({ t: this.clock, dur: Math.max(.7, Math.min(3, E.pubDur * 3)) }); if (this.waves.length > 4) this.waves.shift() }
    const mc = em && !em.group ? { x: em.x, z: em.z } : em ? { x: em.x, z: em.z } : this.L.civ.masters;
    this.waveM.forEach((w, i) => { const wv = this.waves[this.waves.length - 1 - i]; if (!wv) { w.visible = false; return } const a = (this.clock - wv.t) / wv.dur; if (a > 1 || a < 0) { w.visible = false; return } w.visible = true; const r = 4 * U + a * this.L.r * 1.25; w.scale.set(r, r, r); w.position.set(mc.x, 1.2, mc.z); (w.material as THREE.MeshBasicMaterial).opacity = .7 * (1 - a) });
    if (this.lamps.length) { const ks = ['hot', 'warm', 'cold', 'frozen', 'del']; this.lamps.forEach((l, i) => { const f = E.flash[ks[i]]; l.l.material = f != null && E.t - f < 8 ? l.on : l.off }) }
    const c = this.sel ? this.centerOf(this.sel) : null; if (c) { this.ring.visible = true; this.ring.position.set(c.x, .6, c.z); this.ring.scale.set(c.r, c.r, 40); this.ring.rotation.z = this.clock } else this.ring.visible = false;
  }
  private labelsUpdate() {
    if (!this.labelsOn) return; const W = this.stage.clientWidth, H = this.stage.clientHeight;
    for (const L of this.labels) { if (!L.id) continue; this.pv.copy(L.pos).project(this.camera); if (this.pv.z > 1 || this.pv.x < -1.1 || this.pv.x > 1.1 || this.pv.y < -1.1 || this.pv.y > 1.1) { L.el.style.display = 'none'; continue } L.el.style.display = ''; L.el.style.transform = `translate(${((this.pv.x * .5 + .5) * W).toFixed(1)}px,${((-this.pv.y * .5 + .5) * H).toFixed(1)}px) translate(-50%,calc(-100% - 6px))` }
  }
  private moveKeys(dt: number) {
    const k = this.keys; if (!k.size) return; const f = new THREE.Vector3(); this.camera.getWorldDirection(f); f.y = 0; f.normalize(); const r = new THREE.Vector3(-f.z, 0, f.x), d = new THREE.Vector3();
    if (k.has('w') || k.has('arrowup')) d.add(f); if (k.has('s') || k.has('arrowdown')) d.sub(f); if (k.has('d') || k.has('arrowright')) d.add(r); if (k.has('a') || k.has('arrowleft')) d.sub(r);
    if (!d.lengthSq()) return; d.normalize().multiplyScalar(this.camD * .9 * dt); this.camera.position.add(d); this.controls.target.add(d); this.flyTo = null;
  }
  private fr = 0;
  frame(dt: number) {
    this.clock += dt; if (this.flyTo) { const f = this.flyTo; f.k = Math.min(1, f.k + dt * 1.6); const e = 1 - Math.pow(1 - f.k, 3); this.camera.position.lerp(f.p, e * .25 + (f.k >= 1 ? 1 : 0)); this.controls.target.lerp(f.t, e * .25 + (f.k >= 1 ? 1 : 0)); if (f.k >= 1) this.flyTo = null }
    this.moveKeys(dt); this.controls.update();
    if (this.fr++ % 3 === 0) { this.pickDetail(); this.updateNodes(); this.updateDetail(); this.computeFlows() }
    this.sampledPods(dt); this.drawPods(dt); this.drawFlows(); this.drawMisc(); this.renderer.render(this.scene, this.camera); this.labelsUpdate();
  }
  png(): string { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png') }
}
