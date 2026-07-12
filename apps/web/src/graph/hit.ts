// R-05.4: CPU spatial hash, O(1) per pointer move, no Pixi interaction tree.
const CELL = 64;
const key = (x: number, y: number) =>
  (((x / CELL) | 0) * 73856093) ^ (((y / CELL) | 0) * 19349663);

export class SpatialHash {
  private grid = new Map<number, number[]>();
  build(pos: Float32Array, n: number) {
    this.grid.clear();
    for (let i = 0; i < n; i++) {
      const k = key(pos[i * 2], pos[i * 2 + 1]);
      (this.grid.get(k) ?? this.grid.set(k, []).get(k)!).push(i);
    }
  }
  pick(x: number, y: number, pos: Float32Array, rad = 8): number {
    let best = -1, bd = rad * rad;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const i of this.grid.get(key(x + dx * CELL, y + dy * CELL)) ?? []) {
        const d = (pos[i * 2] - x) ** 2 + (pos[i * 2 + 1] - y) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    return best;
  }
}
