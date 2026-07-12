import { hash32 } from "./layouts/util";
import type { RenderGraph } from "./view";

// R-05.15: _brain/layout.json. Positions keyed by a stored node-id order so the
// bake survives adds/removes up to 15% drift; it syncs with the vault so every
// machine gets the instant paint.
export type BakeFile = {
  version: 1;
  view: "departments" | "folders";
  layout: string;
  controls: { ringSpin: number; fileNames: boolean; linkSprings: number; hexSize: number };
  expansion: string[];
  order: string[];
  positions: Record<string, string>;      // layoutName -> base64 Float32Array
  bakedAt: string;
  nodeCountAtBake: number;
};

const b64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000)               // chunked: 35k nodes overflow the arg stack otherwise
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export function serializeBake(s: { view: "departments" | "folders"; layout: string;
    ringSpin: number; fileNames: boolean; linkSprings: number; hexSize: number;
    collapsedFolders: Set<string>; pos: Float32Array }, g: RenderGraph): BakeFile {
  return {
    version: 1, view: s.view, layout: s.layout,
    controls: { ringSpin: s.ringSpin, fileNames: s.fileNames,
                linkSprings: s.linkSprings, hexSize: s.hexSize },
    expansion: [...s.collapsedFolders],
    order: g.paths,                                            // positions are keyed by this order
    positions: { [s.layout]: b64(new Uint8Array(s.pos.buffer.slice(0))) },
    bakedAt: new Date().toISOString(), nodeCountAtBake: g.n,
  };
}

export function applyBake(b: BakeFile, g: RenderGraph): Float32Array | null {
  if (!b?.positions?.[b.layout] || !b.nodeCountAtBake) return null;
  const drift = Math.abs(g.n - b.nodeCountAtBake) / b.nodeCountAtBake;
  if (drift >= 0.15) return null;                              // fresh layout + re-bake toast (R-05.15)
  const raw = Uint8Array.from(atob(b.positions[b.layout] ?? ""), c => c.charCodeAt(0));
  const baked = new Float32Array(raw.buffer);
  const pos = new Float32Array(g.n * 2);
  const at = new Map(b.order.map((p, i) => [p, i]));
  // department centroids from the baked members, for slotting new nodes
  const centroid = new Map<number, [number, number, number]>();
  for (let i = 0; i < g.n; i++) {
    const j = at.get(g.paths[i]);
    if (j === undefined) continue;
    const c = centroid.get(g.dept[i]) ?? [0, 0, 0];
    c[0] += baked[j * 2]; c[1] += baked[j * 2 + 1]; c[2]++;
    centroid.set(g.dept[i], c);
  }
  for (let i = 0; i < g.n; i++) {
    const j = at.get(g.paths[i]);
    if (j !== undefined) { pos[i * 2] = baked[j * 2]; pos[i * 2 + 1] = baked[j * 2 + 1]; }
    else {
      const c = centroid.get(g.dept[i]);                       // new node: slot near its department
      const cx = c && c[2] ? c[0] / c[2] : 0, cy = c && c[2] ? c[1] / c[2] : 0;
      pos[i * 2] = cx + (hash32(g.paths[i]) % 40) - 20;
      pos[i * 2 + 1] = cy + ((hash32(g.paths[i]) >> 8) % 40) - 20;
    }
  }
  return pos;
}
