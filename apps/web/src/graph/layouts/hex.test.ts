import { test, expect, describe } from "bun:test";
import { hexLayout, hexSpiral } from "./hex";
import { T_HUB, type RenderGraph } from "../view";

function synth(counts: number[]): RenderGraph {
  const n = counts.reduce((a, b) => a + b, 0) + 1;             // + hub
  const dept = new Uint8Array(n), type = new Uint8Array(n);
  let k = 0;
  counts.forEach((c, d) => { for (let j = 0; j < c; j++) { dept[k] = d; k++; } });
  const hub = n - 1; type[hub] = T_HUB;
  return {
    n, paths: Array.from({ length: n }, (_, i) => `d${dept[i]}/n${i}.md`),
    names: Array.from({ length: n }, (_, i) => `n${i}`),
    dept, type, degree: new Uint16Array(n), size: new Float32Array(n).fill(3),
    edges: new Uint32Array(0), hub,
    depts: counts.map((_, i) => ({ id: i, name: `dept${i}`, color: "#888888" })) as never,
    origIndex: new Int32Array(n), folderPaths: Array(n).fill(null),
    satellites: [], chips: [], satelliteRadius: 0,
  };
}

describe("hex layout (R-05.10)", () => {
  test("hexSpiral rings circle the origin (no quadrant drift)", () => {
    const cells = hexSpiral(1 + 6 + 12);                       // rings 0..2 complete
    const ringOf = (q: number, r: number) =>
      Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r));     // axial hex distance
    expect(ringOf(...cells[0])).toBe(0);
    for (const [q, r] of cells.slice(1, 7)) expect(ringOf(q, r)).toBe(1);
    for (const [q, r] of cells.slice(7)) expect(ringOf(q, r)).toBe(2);
    // symmetric: each full ring's centroid is the origin
    const sum = cells.slice(1, 7).reduce((s, [q, r]) => [s[0] + q, s[1] + r], [0, 0]);
    expect(sum).toEqual([0, 0]);
  });

  test("department patches never overlap, even with two big departments", () => {
    const counts = [1200, 900, 300, 120, 60, 30, 8];           // content+skills shaped
    const g = synth(counts);
    const pos = hexLayout(g, { hexSize: 0.12, order: counts.map((_, i) => i) });
    const info = counts.map((_, d) => {
      let cx = 0, cy = 0, m = 0;
      for (let i = 0; i < g.n; i++)
        if (g.dept[i] === d && g.type[i] !== T_HUB) { cx += pos[i * 2]; cy += pos[i * 2 + 1]; m++; }
      cx /= m; cy /= m;
      let r = 0;
      for (let i = 0; i < g.n; i++)
        if (g.dept[i] === d && g.type[i] !== T_HUB)
          r = Math.max(r, Math.hypot(pos[i * 2] - cx, pos[i * 2 + 1] - cy));
      return { cx, cy, r };
    });
    for (let i = 0; i < info.length; i++)
      for (let j = i + 1; j < info.length; j++) {
        const dist = Math.hypot(info[i].cx - info[j].cx, info[i].cy - info[j].cy);
        expect(dist).toBeGreaterThan(info[i].r + info[j].r);   // bounding circles clear
      }
  });
});
