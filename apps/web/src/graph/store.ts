import { create } from "zustand";
import { api } from "../api";
import { wsOn } from "../ws";
import { decodeGraph, type GraphData } from "./decode";
import { buildRenderGraph, type RenderGraph } from "./view";
import { ringsLayout, type RingInfo } from "./layouts/rings";
import { circleLayout } from "./layouts/circle";
import { hexLayout } from "./layouts/hex";
import { serializeBake, applyBake, type BakeFile } from "./bake";

export type LayoutName = "force" | "circle" | "hex" | "rings";
export type ViewName = "departments" | "folders";

export type Theme = { background: string; accent: string; edges: string; edgesAccent: string };
export const DEFAULT_THEME: Theme = {
  background: "#0b0b10", accent: "#ff6a3d", edges: "#3a3a55", edgesAccent: "#ff6a3d",
};

const REDUCED = typeof matchMedia !== "undefined" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

type GraphStore = {
  data: GraphData | null;
  rg: RenderGraph | null;
  pos: Float32Array | null;          // layout target positions
  rings: RingInfo[];
  epoch: number;                     // bump = renderer must resync structures
  posEpoch: number;                  // bump = positions moved (tween target changed)
  layout: LayoutName;
  view: ViewName;
  ringSpin: number;
  fileNames: boolean;
  linkSprings: number;
  hexSize: number;
  collapsedFolders: Set<string>;
  hovered: number;
  selected: number;
  searchQuery: string;
  searchHits: number[];
  searchCursor: number;
  dockOpen: boolean;
  fitEpoch: number;                  // bump = camera should fit the layout extent
  flyTo: number;                     // node index the camera should fly to (-1 none)
  toast: string | null;
  reducedMotion: boolean;
  loading: boolean;
  theme: Theme;

  load(initial?: boolean): Promise<void>;
  rebuild(seed?: Float32Array | null): void;
  setLayout(l: LayoutName): void;
  setView(v: ViewName): void;
  setControl(k: "ringSpin" | "linkSprings" | "hexSize", v: number): void;
  setFileNames(v: boolean): void;
  toggleFolder(path: string): void;
  expandAll(): void;
  collapseAll(): void;
  bake(): Promise<void>;
  setSearch(q: string): void;
  cycleSearch(dir: 1 | -1): void;
  clearSearch(): void;
  hover(i: number): void;
  select(i: number): void;
  beginNodeDrag(i: number): void;
  setToast(t: string | null): void;
  clearFly(): void;
};

let worker: Worker | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;

function runForce(get: () => GraphStore, set: (p: Partial<GraphStore>) => void,
                  seed: Float32Array | null, reheat = false): void {
  const { rg, linkSprings } = get();
  if (!rg) return;
  worker?.terminate();
  worker = new Worker(new URL("./layouts/force.worker.ts", import.meta.url), { type: "module" });
  const nodes = Array.from({ length: rg.n }, (_, i) =>
    ({ id: i, dept: rg.dept[i], degree: rg.degree[i], path: rg.paths[i] }));
  const links: Array<{ source: number; target: number }> = [];
  for (let i = 0; i < rg.edges.length; i += 3)
    links.push({ source: rg.edges[i], target: rg.edges[i + 1] });
  // per-department gravity wells on a circle of radius 0.36 × min(viewW, viewH) (R-05.7)
  const R = 0.36 * Math.min(window.innerWidth, window.innerHeight);
  const wells: Array<[number, number]> = rg.depts.map((_, i) => {
    const a = (i / Math.max(1, rg.depts.length)) * Math.PI * 2 - Math.PI / 2;
    return [Math.cos(a) * R, Math.sin(a) * R];
  });
  worker.onmessage = ({ data }: MessageEvent<{ type: string; pos?: ArrayBuffer }>) => {
    if (data.type === "tick" && data.pos) {
      const cur = get();
      if (cur.layout !== "force") return;
      set({ pos: new Float32Array(data.pos), posEpoch: cur.posEpoch + 1 });
    }
  };
  worker.postMessage({ cmd: reheat ? "reheat" : "run", nodes, links, wells,
                       springs: linkSprings, baked: seed });
}

export const useGraph = create<GraphStore>()((set, get) => ({
  data: null, rg: null, pos: null, rings: [], epoch: 0, posEpoch: 0,
  layout: "force", view: "departments",
  ringSpin: 0.35, fileNames: false, linkSprings: 0.38, hexSize: 0.12,
  collapsedFolders: new Set<string>(),
  hovered: -1, selected: -1,
  searchQuery: "", searchHits: [], searchCursor: 0,
  dockOpen: true, fitEpoch: 0, flyTo: -1, toast: null,
  reducedMotion: REDUCED, loading: false, theme: DEFAULT_THEME,

  async load(initial = false) {
    set({ loading: true });
    try {
      const [buf, bake, cfg] = await Promise.all([
        api.bin("/api/graph.bin"),
        api.get<BakeFile | null>("/api/layout").catch(() => null),
        api.get("/api/config").catch(() => null),
      ]);
      const t = cfg?.ui?.theme ?? {};
      const theme: Theme = {
        background: t.background ?? DEFAULT_THEME.background,
        accent: t.accent ?? DEFAULT_THEME.accent,
        edges: t.edges ?? DEFAULT_THEME.edges,
        edgesAccent: t.edgesAccent ?? t.accent ?? DEFAULT_THEME.edgesAccent,
      };
      document.documentElement.style.setProperty("--accent", theme.accent);
      const data = decodeGraph(buf);
      set({ data, theme });
      if (initial && bake?.version === 1) {
        set({
          layout: (["force", "circle", "hex", "rings"].includes(bake.layout)
            ? bake.layout : "force") as LayoutName,
          view: bake.view === "folders" ? "folders" : "departments",
          ringSpin: bake.controls?.ringSpin ?? 0.35,
          fileNames: !!bake.controls?.fileNames,
          linkSprings: bake.controls?.linkSprings ?? 0.38,
          hexSize: bake.controls?.hexSize ?? 0.12,
          collapsedFolders: new Set(bake.expansion ?? []),
        });
        const rg = buildRenderGraph(data, get().view, get().collapsedFolders);
        const baked = applyBake(bake, rg);
        if (baked) {
          rg.satelliteRadius = Math.max(...Array.from({ length: rg.n },
            (_, i) => Math.hypot(baked[i * 2], baked[i * 2 + 1])), 300) + 70;
          set({ rg, pos: baked, rings: [], epoch: get().epoch + 1,
                posEpoch: get().posEpoch + 1, fitEpoch: get().fitEpoch + 1 });
          set({ loading: false });
          return;
        }
        set({ toast: "vault drifted >15% since bake — fresh layout (re-bake when settled)" });
      }
      get().rebuild();
    } finally { set({ loading: false }); }
  },

  rebuild(seed = null) {
    const { data, view, collapsedFolders, layout, hexSize } = get();
    if (!data) return;
    const rg = buildRenderGraph(data, view, collapsedFolders);
    const order = rg.depts.map(d => d.id);
    let pos: Float32Array | null = null;
    let rings: RingInfo[] = [];
    if (layout === "rings") ({ pos, rings } = ringsLayout(rg, { hexSize, order }));
    else if (layout === "circle") pos = circleLayout(rg, order);
    else if (layout === "hex") pos = hexLayout(rg, { hexSize, order });
    set({ rg, rings, epoch: get().epoch + 1 });
    if (layout === "force") {
      set({ pos: seed ?? new Float32Array(rg.n * 2), posEpoch: get().posEpoch + 1,
            fitEpoch: get().fitEpoch + 1 });
      runForce(get, set, seed);
    } else {
      set({ pos, posEpoch: get().posEpoch + 1, fitEpoch: get().fitEpoch + 1 });
    }
  },

  setLayout(l) { if (l !== get().layout) { set({ layout: l }); get().rebuild(get().pos); } },
  setView(v) { if (v !== get().view) { set({ view: v, selected: -1, hovered: -1 }); get().rebuild(); } },
  setControl(k, v) {
    set({ [k]: v } as Partial<GraphStore>);
    const { layout } = get();
    if (k === "hexSize" && (layout === "hex" || layout === "rings")) get().rebuild(get().pos);
    if (k === "linkSprings" && layout === "force") runForce(get, set, get().pos, true);  // live re-heat
  },
  setFileNames(v) { set({ fileNames: v }); },
  toggleFolder(path) {
    const next = new Set(get().collapsedFolders);
    next.has(path) ? next.delete(path) : next.add(path);
    set({ collapsedFolders: next });
    if (get().view === "folders") get().rebuild();
  },
  expandAll() { set({ collapsedFolders: new Set() }); if (get().view === "folders") get().rebuild(); },
  collapseAll() {
    const { data } = get();
    if (!data) return;
    const top = new Set<string>();
    for (const p of data.paths) if (p.includes("/")) top.add(p.slice(0, p.indexOf("/")));
    set({ collapsedFolders: top });
    if (get().view === "folders") get().rebuild();
  },

  async bake() {
    const s = get();
    if (!s.rg || !s.pos) return;
    const file = serializeBake({ view: s.view, layout: s.layout, ringSpin: s.ringSpin,
      fileNames: s.fileNames, linkSprings: s.linkSprings, hexSize: s.hexSize,
      collapsedFolders: s.collapsedFolders, pos: s.pos }, s.rg);
    await api.put("/api/layout", file);
    set({ toast: `baked ${s.rg.n} positions — cold starts are instant now` });
  },

  setSearch(q) {
    const { rg } = get();
    if (!rg || !q) { set({ searchQuery: q, searchHits: [], searchCursor: 0 }); return; }
    const needle = q.toLowerCase();
    const scored: Array<[number, number]> = [];
    for (let i = 0; i < rg.n; i++) {
      const hay = rg.paths[i].toLowerCase();
      const idx = hay.indexOf(needle);
      if (idx >= 0) { scored.push([i, idx + hay.length * 0.001]); continue; }
      // subsequence fuzzy
      let j = 0;
      for (const ch of hay) if (ch === needle[j]) j++;
      if (j === needle.length) scored.push([i, 1000 + hay.length]);
    }
    scored.sort((a, b) => a[1] - b[1]);
    const hits = scored.slice(0, 500).map(([i]) => i);
    set({ searchQuery: q, searchHits: hits, searchCursor: 0,
          flyTo: hits.length ? hits[0] : -1 });
  },
  cycleSearch(dir) {
    const { searchHits, searchCursor } = get();
    if (!searchHits.length) return;
    const next = (searchCursor + dir + searchHits.length) % searchHits.length;
    set({ searchCursor: next, flyTo: searchHits[next] });
  },
  clearSearch() { set({ searchQuery: "", searchHits: [], searchCursor: 0 }); },

  hover(i) { if (i !== get().hovered) set({ hovered: i }); },
  select(i) { set({ selected: i }); },
  // Grabbing a node freezes the force sim so worker ticks stop overwriting the
  // hand-placed position; the renderer writes drags straight into `pos`, which
  // is what Bake serializes — dragged layouts persist.
  beginNodeDrag() {
    if (get().layout === "force") { worker?.terminate(); worker = null; }
  },
  setToast(t) { set({ toast: t }); },
  clearFly() { set({ flyTo: -1 }); },
}));

// Live updates (R-05.17): graph:delta reloads the payload, debounced; the
// renderer animates adds/removes without disturbing the camera.
wsOn("graph:delta", () => {
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => { void useGraph.getState().load(); }, 400);
});
wsOn("vault:switched", () => { void useGraph.getState().load(true); });
// theme / dept colors changed in Settings: refetch (dept tints ride graph.bin)
wsOn("config:changed", () => { void useGraph.getState().load(); });
