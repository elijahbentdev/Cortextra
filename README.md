<div align="center">

# 🧠 Cortextra

### A local-first second brain for your notes — and for your AI

**Deterministic recall · a memory catalogue any AI agent can write to · a GPU graph of everything**

[![CI](https://img.shields.io/github/actions/workflow/status/elijahbentdev/CORTEXTRA/ci.yml?branch=main&label=CI&logo=github)](https://github.com/elijahbentdev/CORTEXTRA/actions)
[![Tests](https://img.shields.io/badge/tests-148_passing-brightgreen)](#-development)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](#-license)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-ff69b4.svg)](#%EF%B8%8F-contributing)
[![Platforms](https://img.shields.io/badge/platform-Windows_%7C_macOS_%7C_Linux-8A2BE2)](#-platforms)

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Bun](https://img.shields.io/badge/Bun-000000?logo=bun&logoColor=white)](https://bun.sh)
[![React](https://img.shields.io/badge/React-61DAFB?logo=react&logoColor=black)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)](https://vitejs.dev)
[![PixiJS](https://img.shields.io/badge/PixiJS_v8_WebGL-E72264)](https://pixijs.com)
[![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)](https://bun.sh/docs/api/sqlite)
[![MCP](https://img.shields.io/badge/MCP-Model_Context_Protocol-7B68EE)](https://modelcontextprotocol.io)

[![Works with Claude](https://img.shields.io/badge/Claude_Code-D97757?logo=claude&logoColor=white)](docs/integrations.md#claude-code)
[![Works with Cursor](https://img.shields.io/badge/Cursor-111111)](docs/integrations.md#cursor)
[![Works with Antigravity](https://img.shields.io/badge/Google_Antigravity-4285F4)](docs/integrations.md#google-antigravity)
[![Works with Windsurf](https://img.shields.io/badge/Windsurf-0EA5A5)](docs/integrations.md#windsurf)
[![Works with Copilot](https://img.shields.io/badge/GitHub_Copilot-8957e5?logo=githubcopilot&logoColor=white)](docs/integrations.md#github-copilot-vs-code)
[![Works with Gemini CLI](https://img.shields.io/badge/Gemini_CLI-886FBF?logo=googlegemini&logoColor=white)](docs/integrations.md#gemini-cli)

*No cloud · no accounts · no telemetry · your notes never leave your machine* 🔒

</div>

---

Point Cortextra at an Obsidian vault (or any folder of markdown/text notes) and you get:

1. 🎯 **Deterministic recall.** A question is answered by plain code: strip it to keywords,
   score every candidate without opening any of them, open exactly **one** file, cut exactly
   **one** section, follow at most **one** pointer, pack one perfect prompt. The model runs
   exactly once, at the very end — **zero LLM calls anywhere in the recall path**, enforced
   by lint rules and a dependency allowlist test. Recall on a 35k-file vault takes
   single-digit milliseconds and reads a few KB.
2. 💾 **A memory system.** One catalogue line per memory (`_brain/index.md`), a topic map,
   atomic remember/forget with a crash-safe journal, a restorable trash, opt-in stale-memory
   review, and a doctor that makes index drift impossible to live with.
3. 🤖 **AI-agent integration.** A local MCP server (`brain_recall`, `brain_remember`, …)
   that works with **Claude Code, Cursor, Google Antigravity, Windsurf, Copilot, Gemini
   CLI, and any other MCP client**, routing blocks for `CLAUDE.md` *and* `AGENTS.md`, an
   installable Claude skill, a clipboard ask flow, and headless `cortextra ask --run`.
4. 🌌 **A GPU graph of everything.** PixiJS WebGL rendering of the whole vault: Force,
   Circle, Hex, and Rings layouts, Departments and Folders views, live search, draggable
   nodes, theme colors, and bake-to-file layouts for instant cold starts. Served locally,
   installable as a PWA.

Every byte of brain state lives **inside the vault** under `_brain/`, so Obsidian Sync (or
git, Syncthing, Dropbox…) carries it to every machine. Cortextra itself is a small
stateless program installed per machine.

---

## 📚 Contents

- [🤝 Works with your favorite AI](#-works-with-your-favorite-ai)
- [🚀 Install](#-install)
- [⚡ Quick start](#-quick-start)
- [🔌 Wiring up an AI agent](#-wiring-up-an-ai-agent)
- [🖥️ The CLI](#%EF%B8%8F-the-cli)
- [🌐 The web app](#-the-web-app)
- [🔒 Your data is safe](#-your-data-is-safe)
- [⚙️ Settings reference](#%EF%B8%8F-settings-reference)
- [📁 Plain folders (not just Obsidian)](#-plain-folders-not-just-obsidian)
- [💻 Platforms](#-platforms)
- [📦 Binaries](#-binaries)
- [🌍 HTTP API](#-http-api)
- [📊 The bench harness](#-the-bench-harness)
- [🧑‍💻 Development](#-development)
- [🩺 Troubleshooting](#-troubleshooting)
- [❤️ Contributing](#%EF%B8%8F-contributing)

---

## 🤝 Works with your favorite AI

Cortextra speaks **[MCP](https://modelcontextprotocol.io)** — the open standard every
major AI coding tool now supports — over stdio, locally. One `cortextra mcp --setup`
writes the wiring: `.mcp.json` for Claude Code, a `CLAUDE.md` routing block for Claude,
an **`AGENTS.md` routing block** that Cursor, Antigravity, Codex & friends read, and a
Claude skill with the full playbook.

| Agent | MCP tools | Routing file | Setup |
| --- | :---: | --- | --- |
| 🟠 **Claude Code** | ✅ | `CLAUDE.md` + skill | automatic via `cortextra mcp --setup` |
| 🟠 **Claude Desktop** | ✅ | — | [one JSON block](docs/integrations.md#claude-desktop) |
| ⚫ **Cursor** | ✅ | `AGENTS.md` | [guide](docs/integrations.md#cursor) |
| 🔵 **Google Antigravity** | ✅ | `AGENTS.md` | [guide](docs/integrations.md#google-antigravity) |
| 🟢 **Windsurf** | ✅ | `AGENTS.md` | [guide](docs/integrations.md#windsurf) |
| 🟣 **GitHub Copilot** (VS Code) | ✅ | `AGENTS.md` | [guide](docs/integrations.md#github-copilot-vs-code) |
| 🟡 **Cline** | ✅ | `AGENTS.md` | [guide](docs/integrations.md#cline-vs-code) |
| ⚪ **Zed** | ✅ | `AGENTS.md` | [guide](docs/integrations.md#zed) |
| ⚫ **OpenAI Codex CLI** | ✅ | `AGENTS.md` | [guide](docs/integrations.md#openai-codex-cli) |
| 🔵 **Gemini CLI** | ✅ | `AGENTS.md` | [guide](docs/integrations.md#gemini-cli) |
| 🌍 **Any other MCP client** | ✅ | `AGENTS.md` | [stdio or streamable HTTP](docs/integrations.md#anything-else-generic-mcp-client) |
| 💬 **Any chatbot at all** | — | — | `cortextra ask` puts a perfect prompt on your clipboard |

➡️ **Full per-tool recipes live in [docs/integrations.md](docs/integrations.md).**

> [!TIP]
> The recall path never calls a model, so Cortextra works the same no matter which AI sits
> on top — the agent burns **zero tokens** searching your vault and gets exact,
> line-cited evidence in one tool call.

## 🚀 Install

Cortextra runs on [Bun](https://bun.sh) ≥ 1.2 (it uses `bun:sqlite` for the machine-local
cache and `bun build --compile` for binaries).

**Option A — run from source (recommended today):**

```bash
# 1. install Bun (https://bun.sh — or: npm install -g bun)
git clone https://github.com/Pixelfreakart/CORTEXTRA.git
cd CORTEXTRA
bun install               # workspace dependencies
bun run build:web         # build the web app once (the daemon serves it)
```

Then use `bun packages/cli/src/main.ts <command>` as the `cortextra` command, or compile a
real binary (next option) and put it on your PATH.

**Option B — single-file binary:**

```bash
bun run compile           # -> dist/cortextra.exe (Windows) / dist/cortextra (macOS, Linux)
```

The compiled binary embeds the web app — one file is the CLI, the daemon, the web UI,
and the MCP server. Copy it anywhere (e.g. somewhere on your PATH as `cortextra`).
Tagged GitHub releases also build `cortextra-windows-x64.exe`, `cortextra-macos-arm64`,
`cortextra-macos-x64`, and `cortextra-linux-x64` automatically via CI.

## ⚡ Quick start

```bash
cortextra vaults add ~/Vaults/Main    # registers the vault; creates _brain/ if needed
cortextra app                         # starts the daemon + opens the graph in your browser
```

That's it. Try a question and save a memory:

```bash
cortextra recall "which tts voice do we use"     # deterministic recall with a receipt
cortextra remember "We ship on Thursdays" --topics shipping
```

Because `_brain/` syncs with the vault, running `cortextra vaults add` on a second machine
lands on an already-built brain: same memories, same catalogue, same baked layout.

The daemon binds `127.0.0.1:4780` by default. LAN/Tailscale exposure is deliberate and
explicit: `cortextra serve --host 0.0.0.0 --token <secret>` (off-localhost requests
without the bearer token get 401).

## 🔌 Wiring up an AI agent

Cortextra ships a **local MCP server**. It speaks MCP over stdio — your agent starts it as
a child process; nothing leaves your machine. Wire up a vault once (it syncs):

```bash
cd ~/Vaults/Main
cortextra mcp --setup
```

or click **Install all** under *Settings → AI agents / MCP connections* in the web panel.
Either way, four things land in the vault:

| File | What it does |
| --- | --- |
| `.mcp.json` | Tells Claude Code to launch `cortextra mcp --vault .` for this project |
| `CLAUDE.md` routing block | Teaches Claude: call `brain_recall` before reading files; call `brain_remember` when asked to remember |
| `AGENTS.md` routing block | The same rules in the vendor-neutral file Cursor, Antigravity, Windsurf, Codex, Gemini CLI & co. read |
| `.claude/skills/cortextra-brain/SKILL.md` | A Claude skill with the full playbook (recall-first, memory hygiene, ground rules) |

Restart your agent inside the vault (for non-Claude tools, also register the server once —
see [docs/integrations.md](docs/integrations.md)) and you should see **cortextra** with
six tools: `brain_recall`, `brain_remember`, `brain_forget`, `brain_list_memories`,
`brain_topics`, `brain_stats`.

From then on it's automatic in the sense that matters: ask the agent a factual question
about your vault and it calls `brain_recall` (one tool call, exact evidence, zero token
burn on searching); tell it *"remember that staging lives at 10.0.0.42"* and it calls
`brain_remember`, which writes the memory note and catalogue line atomically. Cortextra
never records anything behind your back — saving a memory is always an explicit tool call.

The *Settings → Connections* card shows whether the wiring is installed and a live feed of
recent MCP calls from this machine.

> [!NOTE]
> **No AI at all?** `cortextra ask "question"` packs the perfect prompt onto your
> clipboard for any chatbot; `cortextra ask --run` runs it through `claude -p` headlessly
> and prints the answer with a token/cost receipt.

## 🖥️ The CLI

Global flags: `--vault <id|name|path>` (default: active vault), `--json` for machine
output. Exit codes: `0` ok, `2` low confidence, `3` not found, `4` bad input, `5` I/O.

| Command | What it does |
| --- | --- |
| `cortextra init [path]` | Create `_brain/` + config in a folder (idempotent) |
| `cortextra vaults add/list/use/remove` | Machine registry of vaults (`~/.cortextra/registry.json`) |
| `cortextra recall <q>` | Steps 1–6 of the engine: slice + scoreboard + receipt |
| `cortextra ask <q> [--run]` | Recall + packed prompt to clipboard (or run via `claude -p`) |
| `cortextra remember <text> --topics a,b` | Save a memory (journaled, atomic) |
| `cortextra forget <id>` / `restore <id>` | Trash a memory / bring it back |
| `cortextra pin <path> <desc>` / `unpin` | Pin an important doc into the catalogue |
| `cortextra topics list/set/rm` | The topic → owner-file map |
| `cortextra index doctor [--fix]` | 9 integrity checks; `--fix` repairs in order |
| `cortextra index rebuild` | Wipe + rebuild the disposable cache |
| `cortextra index bootstrap` | Propose pins for high-backlink notes (confirm to write) |
| `cortextra stats` | Files, links, memories, cache age, watcher state |
| `cortextra serve [--port] [--host --token]` | Start the daemon (HTTP + WS + web UI) |
| `cortextra app` | Ensure daemon is running, open the browser UI |
| `cortextra mcp [--setup] [--http <port>]` | MCP server on stdio (or streamable HTTP) |
| `cortextra bench init/run` | The honesty harness (see below) |
| `cortextra dev synth [out]` | Generate the 35k-file synthetic benchmark vault |

## 🌐 The web app

`cortextra app` opens a two-part UI (installable as a PWA):

- 🌌 **Graph** — the whole vault in WebGL. Four layouts (Force / Circle / Hex / Rings),
  two views (Departments = top-level folders, Folders = collapsible tree), search that
  dims non-hits and flies between matches, department chips, attachment/domain
  satellites. **Drag any node** to hand-place it (in Force view, grabbing a node freezes
  the simulation); **Bake** writes all positions to `_brain/layout.json` so every machine
  cold-starts instantly with your arrangement. Memories pop in live via WebSocket as
  they're saved from any source.
- 🎛️ **Panel** — press `p` or the panel button:
  - **Memories**: table with filters, topic chips, bulk ops, merge, drawer editor with a
    live catalogue-line preview, trash tab with per-item restore/purge and countdowns,
    and a *stale* filter when stale detection is on.
  - **Playground**: run any question through the 8-step recall trace — scoreboard,
    signals, slice, pointer hop, packed prompt, receipt.
  - **Index / Topics / Tuning**: raw catalogue editor, topic map, engine knobs (weights,
    minScore, slice sizes) with live re-scoring.
  - **Vaults / Bench**: switch vaults; run and confirm bench rounds.
  - **Settings**: everything below, plus the AI agents/MCP connections card and a danger
    zone gated by typing the vault name.

## 🔒 Your data is safe

Worth stating precisely, because it's a second brain sitting inside your notes:

- ✅ **Cortextra never writes outside `_brain/`** (plus, on explicit request only:
  `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, and the `.claude/skills/` skill). Your notes are
  never edited, moved, or deleted. A test runs the full remember/forget/doctor lifecycle
  and asserts every file outside `_brain/` is byte-identical afterwards.
- ✅ **Memories are separate from your documents.** Each memory is its own markdown file
  under `_brain/memories/`. Pins are just catalogue lines pointing at your notes —
  unpinning removes the line, never the note.
- ✅ **Nothing is ever deleted automatically.** Forgetting moves a memory to
  `_brain/.trash/` (restorable). Trash items are purged only after
  `trash.retentionDays` (default 30, `0` = keep forever) **and** only when you run
  Doctor Fix or click Purge — there is no background deletion timer.
- ✅ **Stale memories are opt-in and review-first.** Off by default. When enabled,
  memories older than `afterDays` get a badge and a doctor info line ("flag"). Only if
  you choose the "trash" action do they move — to the restorable trash, only on an
  explicit Doctor Fix, never silently. Pins are never considered stale.
- ✅ The machine-local cache (`~/.cortextra/cache/*.sqlite`) is disposable by design:
  delete it and the next start rebuilds from the vault with byte-identical recall
  results (guaranteed by test).

## ⚙️ Settings reference

All of this lives in `_brain/config.json` (so it syncs) and is editable in the Settings
tab or by hand. Unknown keys are preserved on write.

```jsonc
{
  "name": "My Vault",                    // display name
  "hubNote": "auto",                     // "auto" = CLAUDE.md → Home.md → Index.md
  "exclude": [".obsidian/**", "..."],    // glob exclusions
  "departments": { "overrides": {}, "order": [] },
  "satellites": { "mode": "attachments+domains" },
  "engine": { "minScore": 4, "weights": { /* catalogue/name/topic/prefix/heading */ } },
  "trash": { "retentionDays": 30 },      // 0 = keep trash forever
  "memories": {
    "stale": { "enabled": false, "afterDays": 180, "action": "flag" }  // or "trash"
  },
  "ui": {
    "theme": {                           // all optional; Settings has color pickers
      "background": "#0b0b10", "accent": "#ff6a3d",
      "edges": "#3a3a55", "edgesAccent": "#ff6a3d",
      "departments": { "content": "#7aa2f7" }   // per-department node colors
    }
  },
  "indexing": { "extensions": ["md"] }   // add "txt", "mdx", ... for plain folders
}
```

## 📁 Plain folders (not just Obsidian)

Nothing requires Obsidian. Point Cortextra at any folder: markdown files are indexed,
wikilinks are supported but optional, and the one `.obsidian/` peek (for a default vault
name) fails silently. To index other plain-text notes, add extensions in
Settings → *indexed note extensions* (or `indexing.extensions` in config) — `.txt`/`.mdx`
files then score, slice, and graph exactly like markdown.

## 💻 Platforms

Cortextra is cross-platform: Bun runs on Windows, macOS, and Linux, and CI runs the full
test suite on all three.

- 🪟 **Windows** gets a native FFI directory walker (`FindFirstFileW`) that enumerates a
  36k-file vault in ~100 ms; other platforms use a pooled-stat walk (fast there anyway).
- 📋 **Clipboard**: `clip` (Windows), `pbcopy` (macOS), `wl-copy`/`xclip` (Linux).
- 🍎🐧 **macOS/Linux binaries** are built by the release workflow
  (`cortextra-macos-arm64`, `cortextra-macos-x64`, `cortextra-linux-x64`). Day-to-day
  development of this repo happens on Windows, so treat other platforms as "expected to
  work, CI-tested" — issues welcome.

## 📦 Binaries

`bun run compile` produces a **single self-contained executable** at `dist/cortextra.exe`
(or `dist/cortextra`): CLI + daemon + MCP server + the embedded web UI. The embed step
(`bun run embed:web`) generates `packages/server/src/embedded.generated.ts` from
`apps/web/dist` so the compiled binary serves the app with no files on disk; in a repo
checkout the daemon serves `apps/web/dist` directly and the embed stub stays empty.

Cross-compile from any OS:

```bash
bun run build:web && bun run embed:web
bun build packages/cli/src/main.ts --compile --target=bun-darwin-arm64 --outfile dist/cortextra-macos-arm64
```

Tagging a release (`git tag v0.1.0 && git push --tags`) makes CI build and attach all
four platform binaries.

## 🌍 HTTP API

The daemon exposes a local JSON API (the web panel uses it exclusively — there is no
second code path): `/api/health`, `/api/recall`, `/api/ask(/run)`, `/api/graph(.bin)`,
`/api/depts`, `/api/file`, `/api/memories` (+ trash/merge/restore/purge), `/api/topics`,
`/api/config`, `/api/layout`, `/api/doctor(/fix)`, `/api/activity`, `/api/mcp/status`,
`/api/mcp/install`, `/api/bench/*`, `/api/export`, and a typed-confirmation danger zone
under `/api/danger/*`. WebSocket events (`graph:delta`, `doctor:report`,
`config:changed`, `vault:switched`) stream live updates. Full contracts live in
[docs/prds/](docs/prds/).

## 📊 The bench harness

`cortextra bench run` answers the same questions two ways — **arm A**: a default Claude
Code session loose in the vault with read-only tools; **arm B**: deterministic recall +
exactly one model turn — and prints tokens/time/correctness with raw usage JSON as the
audit trail. The pass bar is ≥40% tokens saved, ≥40% time saved, all answers correct. If
the brain loses, it suggests the three highest-leverage knobs to turn. Results land in
`_brain/bench/runs/`.

## 🧑‍💻 Development

```bash
bun install                 # workspace deps
bun test                    # 148 tests: core, server, cli, mcp-over-stdio, web layouts
bun run lint                # eslint boundaries + the core dependency-allowlist test
bun run perf:budgets        # 35k synthetic vault vs the PRD perf budgets (local only)
bun run build:web           # Vite build of apps/web
bun run test:e2e            # Playwright against the built web app (local only)
bun run test:claude         # gated live checks (needs a real `claude` binary)
```

Quick dev loop against a fixture vault:

```bash
bun packages/cli/src/main.ts vaults add fixtures/golden/tts-vault --yes
bun packages/cli/src/main.ts recall "which tts voice do we use"
bun packages/cli/src/main.ts serve --open
```

Repo layout:

```
packages/
  core/      # scanner, cache, engine, memory, config, doctor (no server, no UI, no LLM deps)
  cli/       # command surface, clipboard, claude -p adapter
  server/    # HTTP + WS, graph binary endpoint, static/embedded hosting of the web build
  mcp/       # MCP stdio (+ optional streamable HTTP) server wrapping core
  shared/    # the receipt formatter web and CLI both import (they can never drift)
apps/
  web/       # Vite + React + TS + Zustand + PixiJS v8 (graph viz + control panel)
skills/      # the cortextra-brain Claude skill (installed into vaults by cortextra mcp --setup)
fixtures/    # golden test vaults; the synthetic vault generator lives in core/bench
docs/        # integrations guide + the PRD series this repo implements
```

The command reference, HTTP API table, MCP tool contracts, and all requirement ids live
in the PRDs; [docs/traceability.md](docs/traceability.md) maps acceptance criteria to
tests. CI runs lint + tests on Ubuntu/Windows/macOS; perf budgets and Playwright e2e are
local-only because shared runners make timing/rendering assertions meaningless.

## 🩺 Troubleshooting

- **"no active vault"** — register one: `cortextra vaults add <path>`.
- **Web UI missing after `cortextra serve` from source** — run `bun run build:web` once
  (compiled binaries embed the UI and don't need this).
- **Your agent doesn't list the cortextra MCP server** — make sure the MCP config exists
  for your tool (`cortextra mcp --setup` for Claude Code;
  [docs/integrations.md](docs/integrations.md) for everything else), the `cortextra`
  binary is on PATH (or edit the config to an absolute path), then restart the agent and
  approve the server when prompted.
- **Stale UI after upgrading** — the service worker serves network-first, but a hard
  reload (Ctrl+Shift+R) clears any cached shell.
- **Recall feels off after heavy manual edits to `_brain/index.md`** — run
  `cortextra index doctor --fix`; it repairs orphans, dead lines, duplicates, and
  quarantines anything unparseable (never silently drops).
- **Cache weirdness** — `cortextra index rebuild` wipes the disposable SQLite cache and
  rescans; brain state in the vault is untouched.
- **Port already in use** — `cortextra serve --port 4790` (the PWA and CLI both take
  ports).

## ❤️ Contributing

Contributions are very welcome — Cortextra is being prepared for a proper open-source
life. The short version:

1. 🍴 Fork + branch from `main`.
2. 🧪 `bun test` and `bun run lint` must stay green (CI runs them on Windows, macOS, and
   Linux). New behavior needs a test; the PRDs in [docs/prds/](docs/prds/) are the spec.
3. 🎯 Respect the architecture boundaries: `core` has **no** server, UI, or LLM
   dependencies (a lint rule + allowlist test enforce this — recall must stay
   deterministic).
4. 📝 Open a PR with a clear description. Small, focused PRs merge fastest.

Found a bug or want a feature? [Open an issue](https://github.com/Pixelfreakart/CORTEXTRA/issues) —
repros with `--json` output or a failing test are gold. 💛

## 📄 License

[MIT](LICENSE) — do what you like, no warranty. If Cortextra powers something cool,
we'd love to hear about it. ⭐
