import { hash32 } from "./util";
import { subfolderOf, T_HUB, T_SAT, type RenderGraph } from "../view";

// R-05.8: concentric department rings around the hub. Ring radius grows so each
// ring's circumference fits its count at the current pitch; ±6px deterministic
// radial jitter gives the dotted-band look. Outermost band is the satellites.
export type RingInfo = { dept: number; radius: number; members: number[] };

export function ringsLayout(g: RenderGraph, cfg: { hexSize: number; order: number[] }):
    { pos: Float32Array; rings: RingInfo[] } {
  const pos = new Float32Array(g.n * 2);
  const pitch = 14 * (cfg.hexSize / 0.12);          // px between nodes along the ring at zoom 1
  let r = 90;                                        // r0
  const rings: RingInfo[] = [];
  g.chips.length = 0;
  for (const dept of cfg.order) {
    const ids: number[] = [];
    for (let i = 0; i < g.n; i++)
      if (g.dept[i] === dept && g.type[i] !== T_HUB && g.type[i] !== T_SAT) ids.push(i);
    if (!ids.length) continue;
    ids.sort((a, b) =>
      subfolderOf(g, a).localeCompare(subfolderOf(g, b)) || g.names[a].localeCompare(g.names[b]));
    const needed = (ids.length * pitch) / (2 * Math.PI);   // circumference must fit the count
    r = Math.max(r + 46, needed);                          // gap floor 46px
    ids.forEach((id, i) => {
      const a = (i / ids.length) * Math.PI * 2;
      const jitter = (hash32(g.paths[id]) % 13) - 6;       // deterministic ±6px dotted-band look
      pos[id * 2]     = Math.cos(a) * (r + jitter);
      pos[id * 2 + 1] = Math.sin(a) * (r + jitter);
    });
    rings.push({ dept, radius: r, members: ids });
    g.chips.push({ dept, x: 0, y: -r, label: g.depts[dept]?.name ?? String(dept),
                   count: g.depts[dept]?.count ?? ids.length });
    r += 46;
  }
  g.satelliteRadius = r + 70;                              // outer hex band (§6)
  if (g.hub >= 0) { pos[g.hub * 2] = 0; pos[g.hub * 2 + 1] = 0; }
  placeSatellites(g, pos, g.satelliteRadius);
  return { pos, rings };
}

export function placeSatellites(g: RenderGraph, pos: Float32Array, radius: number): void {
  const sats = g.satellites;
  sats.forEach((id, i) => {
    const a = (i / Math.max(1, sats.length)) * Math.PI * 2 - Math.PI / 2;
    pos[id * 2] = Math.cos(a) * radius;
    pos[id * 2 + 1] = Math.sin(a) * radius;
  });
}
