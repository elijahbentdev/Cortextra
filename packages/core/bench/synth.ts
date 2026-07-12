import { mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { writeFileAtomic } from "../memory/atomic";
import { serializeLine } from "../memory/catalogue";
import { defaultConfig } from "../vault/config";

const DEPTS = ["Business","Content","Community","Product","Personal","Skills","Routines","Memory","Applications"];
const WORDS = ["pipeline","render","invoice","voice","groom","spline","budget","recall","ticket","stream",
               "shader","vault","index","hook","brief","asset","demo","launch","patch","sprint"];

export function mulberry32(seed: number) {           // deterministic PRNG, no Math.random anywhere
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = <T,>(rng: () => number, arr: T[]) => arr[Math.floor(rng() * arr.length)];
const poisson = (rng: () => number, lambda: number) => {
  const l = Math.exp(-lambda); let k = 0, p = 1;
  do { k++; p *= rng(); } while (p > l);
  return k - 1;
};

// Bulk writer for fixture content: plain write, no fsync (the synth vault is
// disposable test data; determinism of *content* is what R-07.2 requires, and
// the atomic-write path stays mandatory for real brain state).
async function fastWrite(abs: string, body: string): Promise<void> {
  await mkdir(dirname(abs), { recursive: true });
  await Bun.write(abs, body);
}

async function poolRun(jobs: Array<() => Promise<void>>, limit = 128): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, async () => {
    while (i < jobs.length) await jobs[i++]();
  }));
}

export async function synth(out: string, n = 35_000, seed = 7): Promise<void> {
  const rng = mulberry32(seed);
  const paths: string[] = [];
  for (let i = 0; i < n; i++) {
    // power-law-ish department sizes: low-index departments get more files
    const dept = DEPTS[Math.floor(Math.pow(rng(), 1.6) * DEPTS.length)];
    paths.push(`${dept}/${pick(rng, WORDS)}-${pick(rng, WORDS)}-${i}.md`);
  }
  const jobs: Array<() => Promise<void>> = [];
  for (let i = 0; i < n; i++) {
    const links = Array.from({ length: poisson(rng, 3) }, () => {
      // hub bias: square the roll so early files collect more backlinks
      const t = paths[Math.floor(rng() * rng() * paths.length)];
      return `[[${t.slice(0, -3)}]]`;
    });
    const withFm = rng() < 0.25;                    // frontmatter/aliases/tags at realistic rates
    const fm = withFm
      ? `---\naliases: [${pick(rng, WORDS)}-${i % 97}]\ntags: [${pick(rng, DEPTS).toLowerCase()}]\n---\n`
      : "";
    const body = fm +
      `# ${paths[i].split("/")[1].slice(0, -3)}\n\n` +
      `## Notes\n${pick(rng, WORDS)} ${pick(rng, WORDS)} ${links.join(" ")}\n\n` +
      `## Details\n${pick(rng, WORDS)} ${pick(rng, WORDS)} ${pick(rng, WORDS)}\n`;
    jobs.push(() => fastWrite(join(out, paths[i]), body));
  }
  // ~4% attachments
  for (let i = 0; i < Math.floor(n * 0.04); i++) {
    const ext = pick(rng, ["png", "jpg", "pdf", "canvas", "mp3"]);
    jobs.push(() => fastWrite(join(out, `${pick(rng, DEPTS)}/asset-${i}.${ext}`), `synthetic ${ext} ${i}`));
  }
  await poolRun(jobs);
  await writeGoldenFiles(out, rng, paths); // CLAUDE.md hub + pointer, Tools.md, Strategy.md, Done.md, seeded _brain/
}

// Deterministic timestamps so two same-seed runs diff to zero bytes (R-07.2).
const stampAt = (i: number) => {
  const d = new Date(Date.UTC(2026, 0, 1, 0, 0, 0) + i * 61_000);
  return d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
};

export async function writeGoldenFiles(out: string, rng: () => number,
                                        vaultPaths: string[] = []): Promise<void> {
  await fastWrite(join(out, "CLAUDE.md"), [
    "# Vault hub", "",
    "## Strategy", "the strategy lives in [[Strategy]]", "",
    "## Tools", "see [[Tools]] for the reference", "",
  ].join("\n"));
  await fastWrite(join(out, "Tools.md"), [
    "# Tools", "",
    "## TTS", "Voice: William (AU English)", "Fallback voice: Karen (AU English)", "",
    "## Hotkeys", "Push-to-talk: F13", "Mute: F14", "",
    "## CLI aliases", "gs = git status", "",
  ].join("\n"));
  await fastWrite(join(out, "Strategy.md"), [
    "# Strategy", "",
    "## Content pipeline framework",
    "The content pipeline framework has 3 phases.",
    "Phase 1: capture. Phase 2: refine. Phase 3: publish.", "",
    "## Positioning", "Local-first tools for people who own their notes.", "",
  ].join("\n"));
  await fastWrite(join(out, "Done.md"), [
    "# Done", "", "## Done list", "Everything on the done list is done and dusted.", "",
  ].join("\n"));

  // Seeded brain: 200 memories, 30 pins, 40 topics (R-07.2)
  const cfg = defaultConfig("Synthetic", "00000000-0000-4000-8000-00000000synth");
  await fastWrite(join(out, "_brain", "config.json"), JSON.stringify(cfg, null, 2) + "\n");
  const lines: string[] = [];
  for (let i = 0; i < 200; i++) {
    const topic = pick(rng, WORDS);
    const other = pick(rng, WORDS);
    const id = `M-${stampAt(i)}-${topic}-${other}-${i}`;
    const notePath = `_brain/memories/${id}.md`;
    const text = `The ${topic} ${other} setting is ${Math.floor(rng() * 1000)}.`;
    await fastWrite(join(out, notePath), [
      "---", `id: ${id}`, `topics: [${topic}]`,
      `created: 2026-01-01T00:0${i % 10}:00.000Z`, "source: cli", "---",
      `# ${topic} ${other} ${i}`, "", text, "",
    ].join("\n"));
    lines.push(serializeLine({ id, kind: "M", keywords: [topic, other, String(i)],
      description: text, target: notePath.slice(0, -3) }));
  }
  lines.push(serializeLine({ id: "P-tools", kind: "P", keywords: ["tools", "tts", "voice", "hotkeys"],
    description: "Master tools reference: TTS voices, hotkeys, CLI aliases", target: "Tools" }));
  lines.push(serializeLine({ id: "P-strategy", kind: "P", keywords: ["strategy", "content", "pipeline"],
    description: "Strategy and the 3-phase content pipeline framework", target: "Strategy" }));
  for (let i = 0; i < 28 && vaultPaths.length; i++) {
    // pin real generated notes so the seeded brain passes the doctor
    const target = vaultPaths[Math.floor(rng() * vaultPaths.length)].slice(0, -3);
    const word = target.split("/").pop()!.split("-")[0];
    lines.push(serializeLine({ id: `P-pin-${i}`, kind: "P", keywords: [word, `pin${i}`],
      description: `Pinned reference ${i}: ${target}`, target }));
  }
  await fastWrite(join(out, "_brain", "index.md"),
    "# Brain catalogue\n\n" + lines.join("\n") + "\n");
  const topics: Record<string, string> = { tts: "Tools.md", voice: "Tools.md",
    strategy: "Strategy.md", pipeline: "Strategy.md" };
  for (let i = 0; i < 36; i++) topics[`${WORDS[i % WORDS.length]}${i}`] =
    i % 2 ? "Tools.md" : "Strategy.md";
  await fastWrite(join(out, "_brain", "topics.json"),
    JSON.stringify({ version: 1, topics }, null, 2) + "\n");
  await fastWrite(join(out, "_brain", "bench", "questions.yaml"), [
    "version: 1",
    "passBar: { tokensSavedPct: 40, timeSavedPct: 40, requireAllCorrect: true }",
    "questions:",
    "  - id: T1",
    '    q: "which tts voice do we use"',
    '    expect: ["William", "AU English"]',
    "  - id: T2",
    '    q: "what are the 3 phases of the content pipeline framework"',
    '    expect: ["capture", "refine", "publish"]',
    "",
  ].join("\n"));
}
