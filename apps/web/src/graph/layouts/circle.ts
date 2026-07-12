import { placeSatellites } from "./rings";
import { T_HUB, T_SAT, type RenderGraph } from "../view";

// R-05.9: one circle, departments as contiguous arcs sized by count, 4° gaps,
// chip at each arc midpoint, hub centered.
export function circleLayout(g: RenderGraph, order: number[],
                             gapRad = (4 * Math.PI) / 180): Float32Array {
  const pos = new Float32Array(g.n * 2);
  const byDept = new Map<number, number[]>();
  for (let i = 0; i < g.n; i++) {
    if (g.type[i] === T_HUB || g.type[i] === T_SAT) continue;
    const arr = byDept.get(g.dept[i]);
    arr ? arr.push(i) : byDept.set(g.dept[i], [i]);
  }
  const depts = order.filter(d => byDept.has(d));
  const total = [...byDept.values()].reduce((n, a) => n + a.length, 0);
  const R = Math.max(260, (total * 9) / (2 * Math.PI));    // circumference fits the count
  const usable = Math.PI * 2 - gapRad * depts.length;
  let a = -Math.PI / 2;
  g.chips.length = 0;
  for (const dept of depts) {
    const ids = byDept.get(dept)!;
    const span = usable * (ids.length / total);
    ids.forEach((id, i) => {
      const t = a + (span * (i + 0.5)) / ids.length;
      pos[id * 2] = Math.cos(t) * R; pos[id * 2 + 1] = Math.sin(t) * R;
    });
    const mid = a + span / 2;
    g.chips.push({ dept, x: Math.cos(mid) * (R + 42), y: Math.sin(mid) * (R + 42),
                   label: g.depts[dept]?.name ?? String(dept), count: ids.length });
    a += span + gapRad;
  }
  if (g.hub >= 0) { pos[g.hub * 2] = 0; pos[g.hub * 2 + 1] = 0; }
  g.satelliteRadius = R + 110;
  placeSatellites(g, pos, g.satelliteRadius);
  return pos;
}
