import type { GraphData, Dept } from "./decode";

export const T_NOTE = 0, T_MEMORY = 1, T_ATTACH = 2, T_HUB = 3, T_SAT = 4, T_GHOST = 5, T_FOLDER = 6;

export type Chip = { dept: number; x: number; y: number; label: string; count: number };

// What the layouts and renderer consume. Departments view flattens subfolders
// (R-05.12); Folders view introduces collapsible super-nodes (R-05.13).
export type RenderGraph = {
  n: number;
  paths: string[];
  names: string[];
  dept: Uint8Array;
  type: Uint8Array;
  degree: Uint16Array;
  size: Float32Array;
  edges: Uint32Array;              // triples (src, dst, kind) in render indices
  hub: number;
  depts: Dept[];
  origIndex: Int32Array;           // render index -> source index (-1 for folder nodes)
  folderPaths: (string | null)[];  // folder path for T_FOLDER nodes
  satellites: number[];
  chips: Chip[];                   // dept chip anchors, filled by the active layout
  satelliteRadius: number;
};

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export function subfolderOf(rg: RenderGraph, i: number): string {
  const p = rg.folderPaths[i] ?? rg.paths[i];
  const d = dirOf(p);
  return d.includes("/") ? d.slice(d.indexOf("/") + 1) : "";
}

export function buildRenderGraph(g: GraphData, view: "departments" | "folders",
                                 collapsed: Set<string>): RenderGraph {
  if (view === "departments") {
    return {
      n: g.n, paths: g.paths, names: g.names, dept: g.dept, type: g.type,
      degree: g.degree, size: g.size, edges: g.edges, hub: g.hub, depts: g.depts,
      origIndex: Int32Array.from({ length: g.n }, (_, i) => i),
      folderPaths: new Array(g.n).fill(null),
      satellites: [...g.type].map((t, i) => (t === T_SAT ? i : -1)).filter(i => i >= 0),
      chips: [], satelliteRadius: 0,
    };
  }

  // Folders view: one super-node per directory; a collapsed folder swallows all
  // descendants (files and subfolders) and aggregates their edges (R-05.13).
  const folders = new Map<string, { dept: number; count: number }>();
  for (let i = 0; i < g.n; i++) {
    if (g.type[i] === T_SAT || g.type[i] === T_GHOST) continue;
    let dir = dirOf(g.paths[i]);
    while (dir) {
      const f = folders.get(dir);
      if (f) f.count++;
      else folders.set(dir, { dept: g.dept[i], count: 1 });
      dir = dirOf(dir);
    }
  }
  const isHidden = (path: string): string | null => {          // returns swallowing folder
    let dir = dirOf(path), top: string | null = null;
    while (dir) { if (collapsed.has(dir)) top = dir; dir = dirOf(dir); }
    return top;
  };

  const paths: string[] = []; const names: string[] = [];
  const dept: number[] = []; const type: number[] = []; const degree: number[] = [];
  const size: number[] = []; const origIndex: number[] = [];
  const folderPaths: (string | null)[] = [];
  const renderOf = new Map<string, number>();                  // key: "n:<idx>" | "f:<path>"

  const addFolderNode = (path: string): number => {
    const key = `f:${path}`;
    const existing = renderOf.get(key);
    if (existing !== undefined) return existing;
    const f = folders.get(path)!;
    const id = paths.length;
    renderOf.set(key, id);
    paths.push(path); names.push(`${path.split("/").pop()!}/`);
    dept.push(f.dept); type.push(T_FOLDER); degree.push(0);
    size.push(Math.min(16, 5 + Math.log2(1 + f.count) * 2));
    origIndex.push(-1); folderPaths.push(path);
    return id;
  };

  for (const [path] of folders) {
    const swallowedBy = isHidden(path + "/x");                 // hidden if an ancestor collapsed
    if (swallowedBy && swallowedBy !== path) continue;
    if (collapsed.has(path) && isHidden(path) !== null && isHidden(path) !== path) continue;
    const parentCollapsed = isHidden(path);
    if (parentCollapsed === null || parentCollapsed === path) addFolderNode(path);
  }
  for (let i = 0; i < g.n; i++) {
    if (g.type[i] !== T_SAT && g.type[i] !== T_GHOST) {
      const hiddenBy = isHidden(g.paths[i]);
      if (hiddenBy) { renderOf.set(`n:${i}`, addFolderNode(hiddenBy)); continue; }
    }
    const id = paths.length;
    renderOf.set(`n:${i}`, id);
    paths.push(g.paths[i]); names.push(g.names[i]);
    dept.push(g.dept[i]); type.push(g.type[i]); degree.push(g.degree[i]);
    size.push(g.size[i]); origIndex.push(i); folderPaths.push(null);
  }

  const seen = new Set<string>();
  const triples: number[] = [];
  for (let i = 0; i < g.edges.length; i += 3) {
    const a = renderOf.get(`n:${g.edges[i]}`)!;
    const b = renderOf.get(`n:${g.edges[i + 1]}`)!;
    const kind = g.edges[i + 2];
    if (a === b) continue;
    const key = a < b ? `${a}-${b}-${kind}` : `${b}-${a}-${kind}`;
    if (seen.has(key)) continue;                               // aggregate duplicates
    seen.add(key);
    triples.push(a, b, kind);
    degree[a]++; degree[b]++;
  }

  return {
    n: paths.length, paths, names,
    dept: Uint8Array.from(dept), type: Uint8Array.from(type),
    degree: Uint16Array.from(degree.map(d => Math.min(65535, d))),
    size: Float32Array.from(size),
    edges: Uint32Array.from(triples),
    hub: renderOf.get(`n:${g.hub}`) ?? -1,
    depts: g.depts,
    origIndex: Int32Array.from(origIndex),
    folderPaths,
    satellites: type.map((t, i) => (t === T_SAT ? i : -1)).filter(i => i >= 0),
    chips: [], satelliteRadius: 0,
  };
}
