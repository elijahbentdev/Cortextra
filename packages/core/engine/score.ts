export interface VaultIndex {
  catalogueTokens: Map<string, number[]>; // token -> fileIds with a catalogue line containing it
  nameTokens:      Map<string, number[]>; // token -> fileIds (basename + aliases)
  headingTokens:   Map<string, number[]>; // token -> fileIds (any heading)
  topics:          Map<string, number>;   // token -> owner fileId
  namePrefixLookup(prefix: string): number[]; // sorted-token binary search, len >= 3
  path(id: number): string;
  mtime(id: number): number;
  isExcluded(id: number): boolean;
}

export type Signals = { catalogue: number; name: number; topic: number; prefix: number; heading: number };
export type ScoreRow = { fileId: number; path: string; score: number; signals: Signals;
                         distinct: number; depth: number };

const depthOf = (p: string) => {
  let d = 1;
  for (let i = 0; i < p.length; i++) if (p.charCodeAt(i) === 47) d++;
  return d;
};

// R-01.9 tie-break ladder, fully deterministic. Depth is precomputed and the
// last resort is plain code-unit order: identical ordering to localeCompare for
// vault paths, without its cost (the 2 ms scoring budget of R-01.8 rules here).
const cmp = (ix: VaultIndex) => (a: ScoreRow, b: ScoreRow): number =>
  b.score - a.score ||
  b.distinct - a.distinct ||                 // more distinct keywords matched
  b.signals.name - a.signals.name ||         // higher name-signal subtotal
  a.depth - b.depth ||                       // shallower path
  ix.mtime(b.fileId) - ix.mtime(a.fileId) || // more recent
  (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);   // stable last resort

// Reused flat accumulators (grown on demand, generation-stamped so no clearing
// pass is needed). Zero allocation per candidate: the 2 ms budget of R-01.8
// leaves no room for a Map/Set per hit at 35k files.
type Buffers = {
  gen: Int32Array; lastK: Int32Array; distinct: Uint16Array;
  cat: Float64Array; nam: Float64Array; top: Float64Array; pre: Float64Array; hed: Float64Array;
  touched: number[]; generation: number;
};
const bufferCache = new WeakMap<VaultIndex, Buffers>();

function buffersFor(ix: VaultIndex, capacity: number): Buffers {
  let b = bufferCache.get(ix);
  if (!b || b.gen.length < capacity) {
    const n = Math.max(capacity, 1024) * 2;
    b = { gen: new Int32Array(n), lastK: new Int32Array(n), distinct: new Uint16Array(n),
          cat: new Float64Array(n), nam: new Float64Array(n), top: new Float64Array(n),
          pre: new Float64Array(n), hed: new Float64Array(n), touched: [], generation: 0 };
    bufferCache.set(ix, b);
  }
  return b;
}

// Cost is O(keywords × postings) for accumulation plus O(candidates × topK) for
// selection: no full sort of the candidate set ever happens (R-01.8).
export function score(keywords: string[], ix: VaultIndex, w: Signals, topK = 10): ScoreRow[] {
  let maxId = 0;
  const scanMax = (ids: number[] | undefined) => {
    if (ids) for (const id of ids) if (id > maxId) maxId = id;
  };
  const postings: Array<[number[] | undefined, number[] | undefined, number | undefined,
                         number[] | undefined, number[] | undefined]> = [];
  for (const k of keywords) {
    const row: (typeof postings)[number] = [
      ix.catalogueTokens.get(k), ix.nameTokens.get(k), ix.topics.get(k),
      k.length >= 3 ? ix.namePrefixLookup(k) : undefined, ix.headingTokens.get(k)];
    scanMax(row[0]); scanMax(row[1]); scanMax(row[3]); scanMax(row[4]);
    if (row[2] !== undefined && row[2] > maxId) maxId = row[2];
    postings.push(row);
  }
  const b = buffersFor(ix, maxId + 1);
  b.generation++;
  b.touched.length = 0;
  const g = b.generation;

  const touch = (id: number, ki: number): boolean => {
    if (ix.isExcluded(id)) return false;
    if (b.gen[id] !== g) {
      b.gen[id] = g; b.touched.push(id);
      b.cat[id] = b.nam[id] = b.top[id] = b.pre[id] = b.hed[id] = 0;
      b.distinct[id] = 1; b.lastK[id] = ki;
    } else if (b.lastK[id] !== ki) {
      b.distinct[id]++; b.lastK[id] = ki;
    }
    return true;
  };
  postings.forEach(([cat, nam, owner, pre, hed], ki) => {
    if (cat) for (const id of cat) { if (touch(id, ki)) b.cat[id] += w.catalogue; }
    if (nam) for (const id of nam) { if (touch(id, ki)) b.nam[id] += w.name; }
    if (owner !== undefined && touch(owner, ki)) b.top[owner] += w.topic;
    if (pre) for (const id of pre) { if (touch(id, ki)) b.pre[id] += w.prefix; }
    if (hed) for (const id of hed) { if (touch(id, ki)) b.hed[id] += w.heading; }
  });

  const less = cmp(ix);
  const top: ScoreRow[] = [];                  // bounded insertion, kept sorted
  for (const fileId of b.touched) {
    const s = b.cat[fileId] + b.nam[fileId] + b.top[fileId] + b.pre[fileId] + b.hed[fileId];
    if (top.length === topK) {                 // cheap pre-filter before building the row
      const last = top[topK - 1];
      if (s < last.score) continue;
    }
    const path = ix.path(fileId);
    const row: ScoreRow = { fileId, path, score: s,
      signals: { catalogue: b.cat[fileId], name: b.nam[fileId], topic: b.top[fileId],
                 prefix: b.pre[fileId], heading: b.hed[fileId] },
      distinct: b.distinct[fileId], depth: depthOf(path) };
    if (top.length === topK && less(row, top[topK - 1]) >= 0) continue;
    let i = top.length;
    while (i > 0 && less(row, top[i - 1]) < 0) i--;
    top.splice(i, 0, row);
    if (top.length > topK) top.pop();
  }
  return top;
}
