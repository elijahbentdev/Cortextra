// Windows-native directory walk via kernel32 FindFirstFileW/FindNextFileW.
// Enumeration returns size + mtime for free, so the 35k-file walk needs zero
// per-file stat syscalls (the pooled-stat fallback costs ~90µs per file on
// Windows, which alone busts the R-03.5 warm-start budget).
import { dlopen, FFIType, ptr } from "bun:ffi";

export type WalkedFile = { relPath: string; size: number; mtime: number; isDir: boolean };

const FILE_ATTRIBUTE_DIRECTORY = 0x10;
const INVALID_HANDLE = -1n;
// WIN32_FIND_DATAW offsets
const O_ATTR = 0, O_MTIME = 20, O_SIZE_HIGH = 28, O_SIZE_LOW = 32, O_NAME = 44;
const FIND_DATA_BYTES = 592;
const EPOCH_DIFF_MS = 11_644_473_600_000;   // FILETIME epoch (1601) -> unix epoch

let k32: ReturnType<typeof dlopen> | null = null;
function lib() {
  if (!k32) k32 = dlopen("kernel32.dll", {
    FindFirstFileW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i64 },
    FindNextFileW: { args: [FFIType.i64, FFIType.ptr], returns: FFIType.i32 },
    FindClose: { args: [FFIType.i64], returns: FFIType.i32 },
  });
  return k32.symbols as unknown as {
    FindFirstFileW(a: number, b: number): bigint;
    FindNextFileW(h: bigint, b: number): number;
    FindClose(h: bigint): number;
  };
}

const wide = (s: string) => Buffer.from(s + "\0", "utf16le");

function readName(buf: Buffer): string {
  let end = O_NAME;
  while (end < O_NAME + 520 && buf.readUInt16LE(end) !== 0) end += 2;
  return buf.toString("utf16le", O_NAME, end);
}

export const winWalkAvailable = process.platform === "win32";

// Walk rootAbs; returns files (not directories) as vault-relative forward-slash
// paths with size and mtime(ms). pruneDir decides which directories to skip.
export function winWalk(rootAbs: string,
                        pruneDir: (rel: string) => boolean): WalkedFile[] {
  const K = lib();
  const buf = Buffer.alloc(FIND_DATA_BYTES);
  const out: WalkedFile[] = [];
  const dirs: string[] = [""];                       // rel dirs to visit
  while (dirs.length) {
    const relDir = dirs.pop()!;
    const absDir = relDir ? `${rootAbs}\\${relDir.replace(/\//g, "\\")}` : rootAbs;
    const pattern = wide(`${absDir}\\*`);
    // ptr() is computed fresh at every FFI call: buffers are GC-managed and a
    // cached pointer can go stale between calls.
    const h = K.FindFirstFileW(ptr(pattern), ptr(buf));
    if (h === INVALID_HANDLE) continue;
    try {
      do {
        const name = readName(buf);
        if (name === "." || name === "..") continue;
        const rel = relDir ? `${relDir}/${name}` : name;
        const attrs = buf.readUInt32LE(O_ATTR);
        if (attrs & FILE_ATTRIBUTE_DIRECTORY) {
          if (!pruneDir(rel)) dirs.push(rel);
          continue;
        }
        const ft = buf.readBigUInt64LE(O_MTIME);
        const size = buf.readUInt32LE(O_SIZE_HIGH) * 4294967296 + buf.readUInt32LE(O_SIZE_LOW);
        out.push({ relPath: rel, size,
                   mtime: Math.floor(Number(ft / 10_000n) - EPOCH_DIFF_MS), isDir: false });
      } while (K.FindNextFileW(h, ptr(buf)) !== 0);
    } finally { K.FindClose(h); }
  }
  return out;
}
