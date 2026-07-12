import type { GraphSnapshot } from "@cortextra/core/vault/graph";

// R-04.4: /api/graph.bin layout, little-endian, one allocation each side.
// [u32 magic 0x43584252][u32 version][u32 nodeCount n][u32 edgeCount e][u32 jsonTailBytes]
// [f32 size x n][u8 dept x n][u8 type x n][pad to 2][u16 degree x n][pad to 4]
// [u32 (src,dst,kind) x e][utf8 JSON tail]
// The two pad computations are always zero for this field order (20 + 6n is even
// and 20 + 8n is a multiple of 4), but writer and reader both compute them so the
// format survives field reordering.
export const GRAPH_MAGIC = 0x43584252;

const pad2 = (o: number) => o % 2 === 0 ? 0 : 1;
const pad4 = (o: number) => (4 - (o % 4)) % 4;

export function encodeGraph(g: GraphSnapshot): Uint8Array {
  const tail = new TextEncoder().encode(JSON.stringify(g.tail));
  const head = 5 * 4, n = g.n, e = g.edges.length / 3;
  let o = head + 4 * n + n + n;
  const p2 = pad2(o); o += p2 + 2 * n;
  const p4 = pad4(o); o += p4 + 12 * e;
  const bytes = o + tail.byteLength;
  const buf = new ArrayBuffer(bytes); const dv = new DataView(buf); o = 0;
  for (const v of [GRAPH_MAGIC, 1, n, e, tail.byteLength]) { dv.setUint32(o, v, true); o += 4; }
  new Float32Array(buf, o, n).set(g.size); o += 4 * n;
  new Uint8Array(buf, o, n).set(g.dept);   o += n;
  new Uint8Array(buf, o, n).set(g.type);   o += n;
  o += pad2(o);
  new Uint16Array(buf, o, n).set(g.degree); o += 2 * n;
  o += pad4(o);
  new Uint32Array(buf, o, e * 3).set(g.edges); o += 12 * e;
  new Uint8Array(buf, o).set(tail);
  return new Uint8Array(buf);
}

// The mirrored reader (used by tests; the web worker carries its own copy).
export function decodeGraph(bytes: Uint8Array): GraphSnapshot {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const dv = new DataView(buf);
  let o = 0;
  const magic = dv.getUint32(o, true); o += 4;
  if (magic !== GRAPH_MAGIC) throw new Error("bad graph magic");
  const version = dv.getUint32(o, true); o += 4;
  if (version !== 1) throw new Error(`unknown graph version ${version}`);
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
  return { n, size, dept, type, degree, edges, tail };
}
