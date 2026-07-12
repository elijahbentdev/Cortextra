import { forceSimulation, forceManyBody, forceLink, forceX, forceY } from "d3-force";
import { hash32 } from "./util";

// R-05.7: d3-force in the worker. Barnes-Hut theta 0.9, strength -18; link
// distance 22 × (1/√min(degree)); per-department gravity wells; positions
// stream to the main thread every 3 ticks as transferable buffers.
export type RunMsg = {
  cmd: "run" | "reheat";
  nodes: Array<{ id: number; dept: number; degree: number; path: string }>;
  links: Array<{ source: number; target: number }>;
  wells: Array<[number, number]>;
  springs: number;
  baked: Float32Array | null;
};

let current: ReturnType<typeof forceSimulation> | null = null;

self.onmessage = ({ data }: MessageEvent<RunMsg>) => {
  const { nodes, links, wells, springs, baked } = data;
  current?.stop();
  const sim = forceSimulation(nodes as never[])
    .force("charge", forceManyBody().strength(-18).theta(0.9))
    .force("link", forceLink(links as never[]).id((d: any) => d.id)
      .distance((l: any) => 22 / Math.sqrt(Math.max(1, Math.min(l.source.degree, l.target.degree))))
      .strength(springs))                                     // the Link springs slider, default 0.38
    .force("wellX", forceX((d: any) => wells[d.dept]?.[0] ?? 0).strength(0.06))
    .force("wellY", forceY((d: any) => wells[d.dept]?.[1] ?? 0).strength(0.06))
    .stop();
  current = sim;
  nodes.forEach((d: any, i: number) => {                      // seed: baked or path-hash (R-05.11)
    d.x = baked && baked[i * 2] !== 0 ? baked[i * 2] : (hash32(d.path) % 1000) - 500;
    d.y = baked && baked[i * 2 + 1] !== 0 ? baked[i * 2 + 1] : ((hash32(d.path) >> 10) % 1000) - 500;
  });
  const ticks = data.cmd === "reheat" ? 120 : 300;            // alpha decay settles ≤ 300 ticks
  if (data.cmd === "reheat") sim.alpha(0.3);
  const out = new Float32Array(nodes.length * 2);
  for (let t = 0; t < ticks; t++) {
    if (current !== sim) return;                              // superseded
    sim.tick();
    if (t % 3 === 0 || t === ticks - 1) {
      nodes.forEach((d: any, i: number) => { out[i * 2] = d.x; out[i * 2 + 1] = d.y; });
      const copy = out.slice();
      (self as unknown as Worker).postMessage({ type: "tick", t, pos: copy.buffer }, [copy.buffer]);
    }
  }
  (self as unknown as Worker).postMessage({ type: "done" });
};
