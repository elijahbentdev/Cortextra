import type { Vault } from "./vault";

// R-05.18 department palette, assigned by order, cycling.
export const DEPT_PALETTE = ["#C792EA", "#7AA2F7", "#F7768E", "#9ECE6A", "#E0AF68",
                             "#7DCFFF", "#BB9AF7", "#F4A261", "#73DACA"];

export const NODE_TYPE = { note: 0, memory: 1, attachment: 2, hub: 3, satellite: 4, ghost: 5 } as const;

export type GraphSnapshot = {
  n: number;
  size: Float32Array;
  dept: Uint8Array;
  type: Uint8Array;
  degree: Uint16Array;
  edges: Uint32Array;      // (src, dst, kind) triples; kind 0 link, 1 catalogue/pin
  tail: {
    paths: string[];
    depts: Array<{ id: number; name: string; color: string; count: number }>;
    hub: number;
    meta: { files: number; edges: number; memories: number; vault: string; view: string };
  };
};

// Visual size, R-05.1: clamp(2, 2 + log2(1+degree)*1.6 + log10(1+bytes)*0.6, 14)
const nodeSize = (degree: number, bytes: number) =>
  Math.min(14, Math.max(2, 2 + Math.log2(1 + degree) * 1.6 + Math.log10(1 + bytes) * 0.6));

export function buildGraph(v: Vault, view: "departments" | "folders" = "departments"): GraphSnapshot {
  const files = v.index.all
    .filter(f => v.noteExts.has(f.ext) && !f.isConflict && (!f.isBrainFile || f.isMemory));
  const nodeOf = new Map<string, number>();          // relPath (or ghost/sat key) -> node index
  const paths: string[] = [];
  const types: number[] = [];
  const deptNames: string[] = [];
  const bytes: number[] = [];

  const deptIds = new Map<string, number>();
  const deptOf = (name: string) => {
    let id = deptIds.get(name);
    if (id === undefined) { id = deptIds.size; deptIds.set(name, id); }
    return id;
  };

  const addNode = (key: string, path: string, type: number, dept: string, size: number): number => {
    const existing = nodeOf.get(key);
    if (existing !== undefined) return existing;
    const id = paths.length;
    nodeOf.set(key, id);
    paths.push(path); types.push(type); deptNames.push(dept); bytes.push(size);
    return id;
  };

  const hubRel = v.hubPath();
  for (const f of files)
    addNode(f.relPath, f.relPath,
      f.relPath === hubRel ? NODE_TYPE.hub : f.isMemory ? NODE_TYPE.memory : NODE_TYPE.note,
      f.isMemory ? "Memory" : f.dept, f.size);
  if (hubRel === null) addNode("__hub__", `${v.cfg.name} (hub)`, NODE_TYPE.hub, "Root", 0);
  const hub = hubRel !== null ? nodeOf.get(hubRel)! : nodeOf.get("__hub__")!;

  // Edges: wikilinks + md links (kind 0); dangling links become ghost nodes.
  const triples: number[] = [];
  for (const f of files) {
    const src = nodeOf.get(f.relPath)!;
    for (const l of f.linksOut) {
      // fast path: exact vault-path links (the common case in big vaults) hit
      // the node map directly and skip the full resolution ladder
      let dst: number | undefined;
      let to: string | null = null;
      if (l.raw.includes("/")) {
        dst = nodeOf.get(l.raw.endsWith(".md") ? l.raw : `${l.raw}.md`);
        if (dst !== undefined) to = l.raw;
      }
      if (dst === undefined) {
        to = v.index.resolve(l.raw, f.relPath);
        dst = to !== null ? nodeOf.get(to) : undefined;
        if (to !== null && dst === undefined) continue;        // excluded target (e.g. _brain internals)
      }
      if (to === null)
        dst = addNode(`ghost:${l.raw.toLowerCase()}`, l.raw, NODE_TYPE.ghost, f.dept, 0);
      if (dst !== undefined && dst !== src) triples.push(src, dst, 0);
    }
  }

  // Catalogue edges (kind 1, brighter): memory -> first topic owner (else hub);
  // pinned doc -> hub.
  for (const { entry, fileId } of v.index.catalogueRows) {
    if (fileId === null) continue;
    const target = nodeOf.get(v.index.path(fileId));
    if (target === undefined) continue;
    if (entry.kind === "M") {
      let owner = hub;
      for (const k of entry.keywords) {
        const ownerFile = v.index.topics.get(k);
        if (ownerFile !== undefined) {
          const o = nodeOf.get(v.index.path(ownerFile));
          if (o !== undefined) { owner = o; break; }
        }
      }
      if (owner !== target) triples.push(target, owner, 1);
    } else if (target !== hub) {
      triples.push(hub, target, 1);
    }
  }

  // Satellites (R-05.14): attachment-type groups + top 12 external domains.
  if (v.cfg.satellites.mode !== "off") {
    if (v.cfg.satellites.mode === "attachments+domains") {
      const attach = new Map<string, { count: number; deptCounts: Map<string, number> }>();
      for (const f of v.index.all) {
        if (v.noteExts.has(f.ext) || f.isBrainFile || !f.ext) continue;
        const a = attach.get(f.ext) ?? { count: 0, deptCounts: new Map() };
        a.count++;
        a.deptCounts.set(f.dept, (a.deptCounts.get(f.dept) ?? 0) + 1);
        attach.set(f.ext, a);
      }
      for (const [ext, a] of [...attach.entries()].sort((x, y) => y[1].count - x[1].count)) {
        const dept = [...a.deptCounts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "Root";
        addNode(`sat:ext:${ext}`, `${ext} ×${a.count}`, NODE_TYPE.satellite, dept, a.count * 1024);
      }
      const domains = new Map<string, { count: number; deptCounts: Map<string, number> }>();
      for (const f of files) for (const d of f.domains) {
        const rec = domains.get(d) ?? { count: 0, deptCounts: new Map() };
        rec.count++;
        rec.deptCounts.set(f.dept, (rec.deptCounts.get(f.dept) ?? 0) + 1);
        domains.set(d, rec);
      }
      for (const [domain, rec] of [...domains.entries()]
          .sort((x, y) => y[1].count - x[1].count).slice(0, 12)) {
        const dept = [...rec.deptCounts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "Root";
        addNode(`sat:dom:${domain}`, domain, NODE_TYPE.satellite, dept, rec.count * 512);
      }
    } else {
      for (const c of v.cfg.satellites.custom)
        addNode(`sat:custom:${c.label}`, c.label, NODE_TYPE.satellite, c.linksToDept ?? "Root", 4096);
    }
  }

  // Department order: config order first, then descending count.
  const counts = new Map<string, number>();
  for (const d of deptNames) counts.set(d, (counts.get(d) ?? 0) + 1);
  const order = [...counts.keys()].sort((a, b) => {
    const ia = v.cfg.departments.order.indexOf(a), ib = v.cfg.departments.order.indexOf(b);
    if (ia !== -1 || ib !== -1) return (ia === -1 ? 1e9 : ia) - (ib === -1 ? 1e9 : ib);
    return (counts.get(b) ?? 0) - (counts.get(a) ?? 0) || a.localeCompare(b);
  });
  deptIds.clear();
  for (const name of order) deptOf(name);

  const n = paths.length;
  const degree = new Uint16Array(n);
  for (let i = 0; i < triples.length; i += 3) {
    degree[triples[i]] = Math.min(65535, degree[triples[i]] + 1);
    degree[triples[i + 1]] = Math.min(65535, degree[triples[i + 1]] + 1);
  }
  const size = new Float32Array(n);
  const dept = new Uint8Array(n);
  const type = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    size[i] = nodeSize(degree[i], bytes[i]);
    dept[i] = deptOf(deptNames[i]) % 256;
    type[i] = types[i];
  }

  return {
    n, size, dept, type, degree, edges: Uint32Array.from(triples),
    tail: {
      paths,
      depts: order.map((name, id) => ({ id, name,
        color: v.cfg.ui.theme.departments?.[name.toLowerCase()] ??
               DEPT_PALETTE[id % DEPT_PALETTE.length],
        count: counts.get(name) ?? 0 })),
      hub,
      meta: { files: files.length, edges: triples.length / 3,
              memories: files.filter(f => f.isMemory).length, vault: v.cfg.name, view },
    },
  };
}
