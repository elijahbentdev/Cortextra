// Generates the PWA PNG icons (solid dark tile, orange core, palette satellites)
// so installability never depends on remote assets. Run: bun scripts/make-icons.ts
import { deflateSync } from "bun";
import { join } from "node:path";

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf: Uint8Array): number => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
};

function png(size: number, paint: (x: number, y: number) => [number, number, number, number]): Uint8Array {
  const raw = new Uint8Array(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = paint(x, y);
      raw.set([r, g, b, a], row + 1 + x * 4);
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, size); dv.setUint32(4, size);
  ihdr.set([8, 6, 0, 0, 0], 8);                       // 8-bit RGBA
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = chunk("IDAT", new Uint8Array(deflateSync(raw, { library: "zlib" })));
  const parts = [sig, chunk("IHDR", ihdr), idat, chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const hex = (h: string): [number, number, number] =>
  [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const BG = hex("#0B0B10"), CORE = hex("#FF6A3D");
const SATS = ["#C792EA", "#7AA2F7", "#9ECE6A", "#E0AF68"].map(hex);

function paintIcon(size: number) {
  const c = size / 2, coreR = size * 0.09, satR = size * 0.05, orbit = size * 0.3;
  const sats = SATS.map((col, i) => {
    const a = (i / SATS.length) * Math.PI * 2 + Math.PI / 5;
    return { x: c + Math.cos(a) * orbit, y: c + Math.sin(a) * orbit, col };
  });
  return (x: number, y: number): [number, number, number, number] => {
    const d = Math.hypot(x - c, y - c);
    if (d <= coreR) return [...CORE, 255] as [number, number, number, number];
    for (const s of sats)
      if (Math.hypot(x - s.x, y - s.y) <= satR) return [...s.col, 255] as [number, number, number, number];
    // faint spokes
    for (const s of sats) {
      const t = Math.max(0, Math.min(1, ((x - c) * (s.x - c) + (y - c) * (s.y - c)) / (orbit * orbit)));
      const px = c + (s.x - c) * t, py = c + (s.y - c) * t;
      if (Math.hypot(x - px, y - py) < size * 0.006 && t > 0.1 && t < 0.9)
        return [58, 58, 74, 255];
    }
    return [...BG, 255] as [number, number, number, number];
  };
}

for (const size of [192, 512]) {
  const bytes = png(size, paintIcon(size));
  await Bun.write(join(import.meta.dir, "..", "public", `icon-${size}.png`), bytes);
  console.log(`icon-${size}.png: ${bytes.length} bytes`);
}
