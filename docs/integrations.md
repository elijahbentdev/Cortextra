# 🤖 Using Cortextra with any AI agent

Cortextra's brain is exposed through a **standard MCP (Model Context Protocol) server**
running locally over stdio — no network, no cloud, no accounts. Any MCP-capable agent can
use it: Claude Code, Claude Desktop, Cursor, Google Antigravity, Windsurf, Cline, Zed,
GitHub Copilot, OpenAI Codex, Gemini CLI, and anything else that speaks MCP.

The server command is always the same:

```bash
cortextra mcp --vault <path-to-your-vault>
```

It exposes six tools:

| Tool | What it does |
| --- | --- |
| `brain_recall` | Answer a factual question with exact evidence (file + line range) — zero LLM calls |
| `brain_remember` | Save a memory (journaled, atomic, catalogue kept in sync) |
| `brain_forget` | Move a memory to the restorable trash |
| `brain_list_memories` | List/filter saved memories |
| `brain_topics` | Read or edit the topic → owner-file map |
| `brain_stats` | Vault counts, cache age, active vault |

## ⚡ One-command setup

From inside your vault:

```bash
cortextra mcp --setup
```

This writes four things (append-only where a file already exists, never destructive):

| File | Read by |
| --- | --- |
| `.mcp.json` | Claude Code (auto-starts the server for this project) |
| `CLAUDE.md` routing block | Claude Code / Claude Desktop |
| `AGENTS.md` routing block | Cursor, Google Antigravity, Windsurf, OpenAI Codex, Gemini CLI, and most other agents |
| `.claude/skills/cortextra-brain/SKILL.md` | Claude Code (full playbook skill) |

The routing blocks teach the agent the two habits that matter: **call `brain_recall`
before reading files**, and **call `brain_remember` when asked to remember something**.
`AGENTS.md` is the [open agent-instructions convention](https://agents.md) most
non-Claude tools read, so Cursor and friends learn the same habits automatically.

For everything except Claude Code you also register the MCP server once in the tool's own
config — recipes below. The JSON shape is nearly identical everywhere:

```json
{
  "mcpServers": {
    "cortextra": {
      "command": "cortextra",
      "args": ["mcp", "--vault", "."]
    }
  }
}
```

> **💡 Two tips that fix 90% of setup problems**
>
> 1. `cortextra` must be on your PATH (compile it with `bun run compile` and copy
>    `dist/cortextra` somewhere on PATH), **or** replace `"command": "cortextra"` with the
>    absolute path to the binary.
> 2. `--vault "."` works for *project-level* configs launched from the vault folder. For
>    *global* configs (Claude Desktop, Windsurf, Gemini CLI, …) use an absolute vault path
>    instead: `"args": ["mcp", "--vault", "C:/Users/you/Vaults/Main"]`. You can also pass a
>    registered vault name — anything `cortextra vaults list` shows.

---

## Claude Code

`cortextra mcp --setup` is all you need — it writes `.mcp.json`, the `CLAUDE.md` block,
and the skill. Restart Claude Code inside the vault, approve the server when prompted,
and check `/mcp` — you should see **cortextra** with six tools.

CLI alternative:

```bash
claude mcp add cortextra -- cortextra mcp --vault .
```

## Claude Desktop

Add the server to `claude_desktop_config.json` (Settings → Developer → Edit Config):

```json
{
  "mcpServers": {
    "cortextra": {
      "command": "cortextra",
      "args": ["mcp", "--vault", "C:/Users/you/Vaults/Main"]
    }
  }
}
```

## Cursor

1. Run `cortextra mcp --setup` in the vault (writes `AGENTS.md`, which Cursor reads).
2. Register the server — either **Cursor Settings → MCP → Add new global MCP server**, or
   create `.cursor/mcp.json` in the vault (project-level) / `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "cortextra": {
      "command": "cortextra",
      "args": ["mcp", "--vault", "."]
    }
  }
}
```

3. Enable the server in Cursor's MCP settings and open the vault as a workspace.

## Google Antigravity

1. Run `cortextra mcp --setup` in the vault (Antigravity's agents read `AGENTS.md`).
2. In the Agent Manager, open the **MCP servers** panel (⚙️ → *Manage MCP servers* →
   *View raw config*) and add:

```json
{
  "mcpServers": {
    "cortextra": {
      "command": "cortextra",
      "args": ["mcp", "--vault", "C:/Users/you/Vaults/Main"]
    }
  }
}
```

3. Refresh the server list — the six `brain_*` tools appear in the agent's toolset.

## Windsurf

Add to `~/.codeium/windsurf/mcp_config.json` (or *Windsurf Settings → Cascade → MCP*):

```json
{
  "mcpServers": {
    "cortextra": {
      "command": "cortextra",
      "args": ["mcp", "--vault", "C:/Users/you/Vaults/Main"]
    }
  }
}
```

## Cline (VS Code)

*MCP Servers icon → Installed → Configure MCP Servers* and add the same `mcpServers`
entry to `cline_mcp_settings.json`.

## GitHub Copilot (VS Code)

Create `.vscode/mcp.json` in the vault:

```json
{
  "servers": {
    "cortextra": {
      "type": "stdio",
      "command": "cortextra",
      "args": ["mcp", "--vault", "."]
    }
  }
}
```

## Zed

In `settings.json`:

```json
{
  "context_servers": {
    "cortextra": {
      "command": { "path": "cortextra", "args": ["mcp", "--vault", "/home/you/Vaults/Main"] }
    }
  }
}
```

## OpenAI Codex CLI

In `~/.codex/config.toml`:

```toml
[mcp_servers.cortextra]
command = "cortextra"
args = ["mcp", "--vault", "/home/you/Vaults/Main"]
```

Codex reads the `AGENTS.md` routing block written by `cortextra mcp --setup`.

## Gemini CLI

In `~/.gemini/settings.json`:

```json
{
  "mcpServers": {
    "cortextra": {
      "command": "cortextra",
      "args": ["mcp", "--vault", "/home/you/Vaults/Main"]
    }
  }
}
```

## Anything else (generic MCP client)

- **stdio** (preferred): launch `cortextra mcp --vault <path>` as a child process and
  speak JSON-RPC over stdin/stdout.
- **Streamable HTTP**: `cortextra mcp --vault <path> --http 4781` serves MCP's streamable
  HTTP transport on `127.0.0.1:4781` for clients that can't spawn processes.

## 🙅 No MCP at all? No problem

Two escape hatches work with literally any chatbot or model:

- `cortextra ask "your question"` packs a perfect, evidence-first prompt onto your
  clipboard — paste it into ChatGPT, Gemini, a local model, anything.
- The [HTTP API](../README.md#-http-api) (`/api/recall`, `/api/ask`, …) lets you script
  the brain into any pipeline; recall is deterministic, so no model key is ever needed.

## Troubleshooting

- **Server doesn't appear** — the config file is in the wrong place, or `cortextra` isn't
  on PATH (use an absolute path to the binary), or the client needs a restart.
- **`no vault matches`** — the `--vault` path is wrong, or (global config + `--vault "."`)
  the client launched the server outside the vault. Use an absolute path.
- **Tools appear but recall returns nothing** — the vault has no brain yet: run
  `cortextra vaults add <path>` once, or `cortextra init` inside the folder.
- **Agent doesn't call the tools on its own** — make sure the routing block landed
  (`cortextra mcp --setup` prints what it wrote; check `AGENTS.md`/`CLAUDE.md` at the
  vault root). Rules files are read at session start, so open a fresh session.
