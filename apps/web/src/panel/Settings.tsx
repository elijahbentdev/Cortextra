import { useEffect, useState } from "react";
import { api } from "../api";
import { usePanel } from "./store";

// R-06.11 general/machine/appearance + R-06.12 danger zone (typed confirmation).
export function Settings() {
  const { setToast, refresh, health } = usePanel();
  const [cfg, setCfg] = useState<any>(null);
  const [excludeText, setExcludeText] = useState("");
  const [hidden, setHidden] = useState<number | null>(null);

  useEffect(() => {
    void api.get("/api/config").then(c => {
      setCfg(c);
      setExcludeText(c.exclude.join("\n"));
    });
  }, []);

  if (!cfg) return <div className="muted">loading…</div>;

  const save = async (patch: Record<string, unknown>) => {
    const next = { ...cfg, ...patch };
    setCfg(next);
    await api.put("/api/config", next);
    setToast({ text: "config saved (syncs with the vault)" });
  };

  return (
    <div style={{ maxWidth: 720 }}>
      <h3 style={{ marginTop: 0 }}>General</h3>
      <label className="muted" style={{ fontSize: 12 }}>vault display name</label>
      <input type="text" defaultValue={cfg.name} style={{ width: 320, display: "block" }}
             onBlur={e => { if (e.target.value !== cfg.name) void save({ name: e.target.value }); }} />

      <label className="muted" style={{ fontSize: 12, marginTop: 10, display: "block" }}>
        hub note ("auto" = CLAUDE.md → Home.md → Index.md)</label>
      <input type="text" defaultValue={cfg.hubNote} style={{ width: 320, display: "block" }}
             onBlur={e => void save({ hubNote: e.target.value || "auto" })} />

      <label className="muted" style={{ fontSize: 12, marginTop: 10, display: "block" }}>
        satellites</label>
      <select value={cfg.satellites.mode}
              onChange={e => void save({ satellites: { ...cfg.satellites, mode: e.target.value } })}>
        <option value="attachments+domains">attachments+domains</option>
        <option value="custom">custom</option>
        <option value="off">off</option>
      </select>

      <label className="muted" style={{ fontSize: 12, marginTop: 10, display: "block" }}>
        exclusion globs (one per line)</label>
      <textarea value={excludeText} style={{ width: "100%", minHeight: 120,
                fontFamily: "var(--font-pixel)", fontSize: 12.5 }}
                onChange={e => setExcludeText(e.target.value)}
                onBlur={async () => {
                  const exclude = excludeText.split("\n").map(s => s.trim()).filter(Boolean);
                  await save({ exclude });
                  const g = await api.get("/api/graph");
                  setHidden(g.meta.files);
                  setToast({ text: `exclusions saved — ${g.meta.files} files now visible` });
                }} />
      {hidden !== null && <div className="muted" style={{ fontSize: 12 }}>{hidden} files visible after excludes</div>}

      <label className="muted" style={{ fontSize: 12, marginTop: 10, display: "block" }}>
        indexed note extensions (comma-separated; md is always included — add txt, mdx, …
        to use Cortextra on plain folders)</label>
      <input type="text" defaultValue={(cfg.indexing?.extensions ?? ["md"]).join(", ")}
             style={{ width: 320, display: "block" }}
             onBlur={e => {
               const extensions = [...new Set(["md", ...e.target.value.split(",")
                 .map(s => s.trim().replace(/^\./, "").toLowerCase()).filter(Boolean)])];
               void save({ indexing: { extensions } });
             }} />

      <h3>Memory lifecycle</h3>
      <p className="muted" style={{ fontSize: 13 }}>
        Cortextra only ever writes inside <code>_brain/</code> — your notes are never modified or
        deleted. Deleting a memory moves it to a restorable trash; nothing is ever removed
        automatically unless you opt in below.
      </p>
      <label className="muted" style={{ fontSize: 12, display: "block" }}>
        trash retention (days) — <b>0 = keep trash forever</b>. Expired items are purged only
        when Doctor Fix or Purge runs, never on a timer.</label>
      <input type="number" min={0} defaultValue={cfg.trash.retentionDays} style={{ width: 110 }}
             onBlur={e => void save({ trash: { retentionDays: Math.max(0, parseInt(e.target.value || "30", 10) || 0) } })} />

      <div style={{ marginTop: 14 }}>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input type="checkbox" checked={cfg.memories?.stale?.enabled ?? false}
                 onChange={e => void save({ memories: { stale: {
                   ...(cfg.memories?.stale ?? { afterDays: 180, action: "flag" }),
                   enabled: e.target.checked } } })} />
          flag stale memories
        </label>
        {cfg.memories?.stale?.enabled && (
          <div style={{ marginLeft: 24, marginTop: 8 }}>
            <label className="muted" style={{ fontSize: 12, display: "block" }}>
              stale after (days since created)</label>
            <input type="number" min={1} defaultValue={cfg.memories.stale.afterDays} style={{ width: 110 }}
                   onBlur={e => void save({ memories: { stale: { ...cfg.memories.stale,
                     afterDays: Math.max(1, parseInt(e.target.value || "180", 10) || 180) } } })} />
            <label className="muted" style={{ fontSize: 12, display: "block", marginTop: 8 }}>
              what happens to stale memories</label>
            <select value={cfg.memories.stale.action}
                    onChange={e => void save({ memories: { stale: { ...cfg.memories.stale,
                      action: e.target.value } } })}>
              <option value="flag">flag only — badge in the Memories table, you decide</option>
              <option value="trash">move to trash on Doctor Fix (restorable)</option>
            </select>
            <p className="muted" style={{ fontSize: 12 }}>
              Pins are never considered stale. "Move to trash" only runs when you click
              Doctor → Fix (or run <code>cortextra doctor --fix</code>) and items stay restorable
              for the retention window above.
            </p>
          </div>
        )}
      </div>

      <Connections />

      <h3>Machine</h3>
      <p className="muted" style={{ fontSize: 13 }}>
        Daemon binds 127.0.0.1:4780 by default; vault contents are never exposed accidentally.
        LAN/Tailscale exposure is CLI-explicit: <code>cortextra serve --host 0.0.0.0 --token &lt;secret&gt;</code>
        — off-localhost requests then require the bearer token (401 without it). Open at login: use
        your OS scheduler to run <code>cortextra serve</code> (Task Scheduler / launchd / systemd).
      </p>

      <h3>Appearance</h3>
      <p className="muted" style={{ fontSize: 13 }}>
        Reduced motion follows your OS setting (spin and tweens disable automatically) ·
        counters render in the pixel numerals face. Colors below sync with the vault.
      </p>
      <ThemeSection cfg={cfg} save={save} />

      <h3 style={{ color: "var(--err)" }}>Danger zone</h3>
      <p className="muted" style={{ fontSize: 12 }}>each action requires typing the vault name: <b>{cfg.name}</b></p>
      <DangerAction label="Rebuild cache" expect={cfg.name}
        onConfirm={async (c) => { await api.post("/api/danger/rebuild-cache", { confirm: c }); await refresh(); }} />
      <DangerAction label="Purge trash" expect={cfg.name}
        onConfirm={async (c) => { await api.post("/api/danger/purge-trash", { confirm: c }); await refresh(); }} />
      <DangerAction label="Re-bake from scratch" expect={cfg.name}
        onConfirm={async (c) => { await api.post("/api/danger/rebake", { confirm: c }); }} />
      <DangerAction label="Reset config to defaults" expect={cfg.name}
        onConfirm={async (c) => {
          const fresh = await api.post("/api/danger/reset-config", { confirm: c });
          setCfg(fresh); setExcludeText(fresh.exclude.join("\n"));
        }} />
      <DangerAction label="Remove brain from vault" expect={cfg.name}
        onConfirm={async (c) => {
          const r = await api.post("/api/danger/remove-brain", { confirm: c, exportFirst: true });
          const blob = new Blob([JSON.stringify(r.export, null, 2)], { type: "application/json" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = `${cfg.name}-brain-export.json`;
          a.click();
          setToast({ text: "brain removed — final export downloaded" });
        }} />
      <div style={{ height: 40 }} />
    </div>
  );
}

const THEME_DEFAULTS = { background: "#0b0b10", accent: "#ff6a3d",
                         edges: "#3a3a55", edgesAccent: "#ff6a3d" } as const;
const THEME_FIELDS: Array<{ key: keyof typeof THEME_DEFAULTS; label: string }> = [
  { key: "background", label: "graph background" },
  { key: "accent", label: "accent (memories, selection, UI)" },
  { key: "edges", label: "link edges" },
  { key: "edgesAccent", label: "catalogue/pin edges" },
];

// Whole-scheme color controls (graph canvas + dept palette), stored in
// _brain/config.json under ui.theme so every machine sees the same look.
function ThemeSection({ cfg, save }:
    { cfg: any; save(patch: Record<string, unknown>): Promise<void> }) {
  const theme = cfg.ui?.theme ?? {};
  const [depts, setDepts] = useState<Array<{ name: string; color: string }>>([]);
  useEffect(() => {
    void api.get("/api/depts").then(setDepts).catch(() => setDepts([]));
  }, [cfg.ui]);

  const put = (patch: Record<string, unknown>) =>
    save({ ui: { theme: { ...theme, ...patch } } });

  return (
    <div>
      <div style={{ display: "flex", gap: 22, flexWrap: "wrap" }}>
        {THEME_FIELDS.map(f => (
          <label key={f.key} className="muted" style={{ fontSize: 12 }}>
            {f.label}<br />
            <input type="color" value={theme[f.key] ?? THEME_DEFAULTS[f.key]}
                   onChange={e => void put({ [f.key]: e.target.value })} />
          </label>
        ))}
      </div>
      {depts.length > 0 && <>
        <label className="muted" style={{ fontSize: 12, marginTop: 10, display: "block" }}>
          department colors</label>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          {depts.map(d => (
            <label key={d.name} style={{ fontSize: 12.5 }}>
              <input type="color" value={d.color}
                     onChange={e => void put({ departments: {
                       ...(theme.departments ?? {}), [d.name.toLowerCase()]: e.target.value } })}
                     style={{ verticalAlign: "middle", marginRight: 5 }} />
              {d.name}
            </label>
          ))}
        </div>
      </>}
      <button style={{ marginTop: 10 }} onClick={() => void save({ ui: { theme: {} } })}>
        Reset colors to defaults</button>
    </div>
  );
}

type McpStatus = { mcpJsonInstalled: boolean; claudeMdInstalled: boolean;
                   agentsMdInstalled: boolean; skillInstalled: boolean;
                   snippet: string; cliLine: string;
                   activity: Array<{ at: string; source: string; tool: string; detail?: string }> };

// Claude / MCP wiring for THIS vault: cortextra is an MCP server Claude Code
// connects to (it cannot see Claude's other servers — that's `claude mcp list`).
function Connections() {
  const { setToast } = usePanel();
  const [st, setSt] = useState<McpStatus | null>(null);
  const load = () => void api.get<McpStatus>("/api/mcp/status").then(setSt).catch(() => setSt(null));
  useEffect(load, []);

  if (!st) return <><h3>Claude / MCP connections</h3><div className="muted">loading…</div></>;
  const dot = (ok: boolean) => (
    <span style={{ color: ok ? "var(--ok)" : "var(--warn)", marginRight: 6 }}>●</span>);
  return (
    <>
      <h3>AI agents / MCP connections</h3>
      <p className="muted" style={{ fontSize: 13 }}>
        Cortextra runs a local MCP server (<code>cortextra mcp</code>, stdio — no network) that any
        MCP-capable agent (Claude Code, Cursor, Antigravity, Windsurf, …) can start when this vault
        has the right config. The CLAUDE.md and AGENTS.md routing blocks teach the agent to call
        <code> brain_recall</code> before reading files and
        <code> brain_remember</code> when you ask it to remember something.
      </p>
      <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
        <span>{dot(st.mcpJsonInstalled)}.mcp.json</span>
        <span>{dot(st.claudeMdInstalled)}CLAUDE.md routing block</span>
        <span>{dot(st.agentsMdInstalled)}AGENTS.md routing block</span>
        <span>{dot(st.skillInstalled)}cortextra-brain skill</span>
        {(!st.mcpJsonInstalled || !st.claudeMdInstalled || !st.agentsMdInstalled || !st.skillInstalled) && (
          <button className="primary" onClick={async () => {
            await api.post("/api/mcp/install");
            load();
            setToast({ text: "MCP wiring installed — restart your agent in the vault to pick it up" });
          }}>Install all</button>
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
        or from a terminal in the vault: <code>{st.cliLine}</code>
      </p>
      <label className="muted" style={{ fontSize: 12, marginTop: 10, display: "block" }}>
        recent MCP activity (this machine)</label>
      {st.activity.length === 0
        ? <div className="muted" style={{ fontSize: 12 }}>
            none yet — ask Claude Code a question about this vault once it's wired up</div>
        : <table className="grid" style={{ fontSize: 12.5 }}>
            <thead><tr><th>when</th><th>tool</th><th>detail</th></tr></thead>
            <tbody>{st.activity.map((a, i) => (
              <tr key={i}>
                <td className="muted num">{a.at.slice(0, 19).replace("T", " ")}</td>
                <td>{a.tool}</td>
                <td className="muted">{a.detail ?? ""}</td>
              </tr>))}
            </tbody>
          </table>}
    </>
  );
}

// PRD-06 13.3, verbatim shape: typing the vault name arms the button.
function DangerAction({ label, expect, onConfirm }:
    { label: string; expect: string; onConfirm(confirm: string): Promise<void> }) {
  const [typed, setTyped] = useState("");
  const { setToast } = usePanel();
  return (
    <div className="danger-row" style={{ display: "flex", gap: 10, alignItems: "center", padding: "6px 0" }}>
      <span style={{ width: 210 }}>{label}</span>
      <input placeholder={`type "${expect}" to enable`} value={typed}
             onChange={e => setTyped(e.target.value)} style={{ width: 240 }} />
      <button className="danger" disabled={typed !== expect} onClick={async () => {
        try { await onConfirm(typed); setTyped(""); }
        catch (e) { setToast({ text: String(e) }); }
      }}>{label}</button>
    </div>
  );
}
