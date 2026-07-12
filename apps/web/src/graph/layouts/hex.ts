import { placeSatellites } from "./rings";
import { subfolderOf, T_HUB, T_SAT, type RenderGraph } from "../view";

// R-05.10: axial-coordinate hex spiral (rings of 6k cells), flat-top.
// Ring walk starts at the east corner (ring, 0) and steps through the six edge
// directions that actually circle the origin — a wrong direction order makes
// every ring drift into the +q/+r quadrant and department patches overlap.
export function hexSpiral(n: number): Array<[number, number]> {
  const out: Array<[number, number]> = [[0, 0]];
  const dirs = [[-1, 1], [-1, 0], [0, -1], [1, -1], [1, 0], [0, 1]];
  for (let ring = 1; out.length < n; ring++) {
    let q = ring, r = 0;
    for (const [dq, dr] of dirs)
      for (let s = 0; s < ring && out.length < n; s++) { out.push([q, r]); q += dq; r += dr; }
  }
  return out;
}
export const axialToXY = (q: number, r: number, size: number): [number, number] =>
  [size * 1.5 * q, size * Math.sqrt(3) * (r + q / 2)];

// Per department: anchor on a large hex ring around the hub, then fill its
// hexSpiral(count) with cell pitch = 10 * (hexSize / 0.12) px.
export function hexLayout(g: RenderGraph, cfg: { hexSize: number; order: number[] }): Float32Array {
  const pos = new Float32Array(g.n * 2);
  const pitch = 10 * (cfg.hexSize / 0.12);
  const byDept = new Map<number, number[]>();
  for (let i = 0; i < g.n; i++) {
    if (g.type[i] === T_HUB || g.type[i] === T_SAT) continue;
    const arr = byDept.get(g.dept[i]);
    arr ? arr.push(i) : byDept.set(g.dept[i], [i]);
  }
  const depts = cfg.order.filter(d => byDept.has(d));
  // each dept patch has spiral radius ≈ sqrt(count/3) rings; anchors must clear the biggest
  const patchRadius = (count: number) => (Math.ceil(Math.sqrt(count / 3)) + 1) * pitch * 1.75;
  const maxPatch = Math.max(120, ...depts.map(d => patchRadius(byDept.get(d)!.length)));
  // anchors on a hex ring lattice around the hub, uniform spacing (R-05.10)
  const anchorSpacing = maxPatch * 1.35;
  const anchorSpiral = hexSpiral(Math.max(7, depts.length + 1)).slice(1);   // skip center (hub)
  const anchorOf = (di: number): [number, number] =>
    axialToXY(anchorSpiral[di % anchorSpiral.length][0],
              anchorSpiral[di % anchorSpiral.length][1], anchorSpacing);
  g.chips.length = 0;
  depts.forEach((dept, di) => {
    const ids = byDept.get(dept)!;
    ids.sort((a, b) =>
      subfolderOf(g, a).localeCompare(subfolderOf(g, b)) || g.names[a].localeCompare(g.names[b]));
    const [ax, ay] = anchorOf(di);
    const cells = hexSpiral(ids.length);
    ids.forEach((id, i) => {
      const [x, y] = axialToXY(cells[i][0], cells[i][1], pitch);
      pos[id * 2] = ax + x; pos[id * 2 + 1] = ay + y;
    });
    g.chips.push({ dept, x: ax, y: ay - patchRadius(ids.length) - 18,
                   label: g.depts[dept]?.name ?? String(dept), count: ids.length });
  });
  if (g.hub >= 0) { pos[g.hub * 2] = 0; pos[g.hub * 2 + 1] = 0; }
  const maxR = Math.max(...depts.map((d, di) => {
    const [ax, ay] = anchorOf(di);
    return Math.hypot(ax, ay) + patchRadius(byDept.get(d)!.length);
  }), 300);
  g.satelliteRadius = maxR + 90;
  placeSatellites(g, pos, g.satelliteRadius);
  return pos;
}
