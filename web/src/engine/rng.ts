/** mulberry32: small, fast, seedable. Every random choice in the engine goes through one of these. */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = (seed >>> 0) || 1 }
  next(): number { let t = (this.s = (this.s + 0x6d2b79f5) >>> 0); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  int(n: number): number { return Math.floor(this.next() * n) }
  range(a: number, b: number): number { return a + this.next() * (b - a) }
  pick<T>(a: T[]): T { return a[this.int(a.length)] }
}
