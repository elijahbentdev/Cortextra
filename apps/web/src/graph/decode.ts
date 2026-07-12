// Mirrored reader of the R-04.4 binary graph payload (see packages/server/src/graphbin.ts).
export type Dept = { id: number; name: string; color: string; count: number };
export type GraphData = {
  n: number;
  size: Float32Array;
  dept: Uint8Array;
  type: Uint8Array;
  degree: Uint16Array;
  edges: Uint32Array;
  paths: string[];
  names: string[];
  depts: Dept[];
  hub: number;
  meta: { files: number; edges: number; memories: number; vault: string; view: string };
};

const GRAPH_MAGIC = 0x43584252;
const pad2 = (o: number) => (o % 2 === 0 ? 0 : 1);
const pad4 = (o: number) => (4 - (o % 4)) % 4;

export function decodeGraph(buf: ArrayBuffer): GraphData {
  const dv = new DataView(buf);
  let o = 0;
  const magic = dv.getUint32(o, true); o += 4;
  if (magic !== GRAPH_MAGIC) throw new Error("bad graph payload");
  o += 4;                                          // version (1)
  const n = dv.getUint32(o, true); o += 4;
  const e = dv.getUint32(o, true); o += 4;
  const tailBytes = dv.getUint32(o, true); o += 4;
  const size = new Float32Array(buf, o, n); o += 4 * n;
  const dept = new Uint8Array(buf, o, n); o += n;
  const type = new Uint8Array(buf, o, n); o += n;
  o += pad2(o);
  const degree = new Uint16Array(buf, o, n); o += 2 * n;
  o += pad4(o);
  const edges = new Uint32Array(buf, o, e * 3); o += 12 * e;
  const tail = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, o, tailBytes)));
  const names = (tail.paths as string[]).map(p => p.split("/").pop()!.replace(/\.md$/i, ""));
  return { n, size, dept, type, degree, edges,
           paths: tail.paths, names, depts: tail.depts, hub: tail.hub, meta: tail.meta };
}
