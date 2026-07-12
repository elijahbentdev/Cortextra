import { useEffect, useState } from "react";
import { useGraph } from "./store";
import { api } from "../api";
import { T_MEMORY, T_FOLDER, T_SAT, T_GHOST } from "./view";

type FileInfo = { path: string; content: string; dept?: string; tags: string[];
                  outlinks: string[]; backlinks: string[] };

// Very small markdown renderer for the preview (headings, bold, code, lists, links).
function md(text: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return esc(text)
    .replace(/^### (.*)$/gm, "<h4>$1</h4>")
    .replace(/^## (.*)$/gm, "<h3>$1</h3>")
    .replace(/^# (.*)$/gm, "<h2>$1</h2>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, l) => `<span class="accent">${l ?? t}</span>`)
    .replace(/^- (.*)$/gm, "<li>$1</li>")
    .replace(/\n{2,}/g, "<br/><br/>")
    .replace(/\n/g, "<br/>");
}

export function Inspector() {
  const rg = useGraph(s => s.rg)!;
  const selected = useGraph(s => s.selected);
  const setToast = useGraph(s => s.setToast);
  const [info, setInfo] = useState<FileInfo | null>(null);
  const [health, setHealth] = useState<{ obsidian?: boolean; vault?: { name: string } } | null>(null);

  const path = selected >= 0 ? rg.paths[selected] : null;
  const type = selected >= 0 ? rg.type[selected] : -1;
  const isNote = type !== T_FOLDER && type !== T_SAT && type !== T_GHOST && path?.endsWith(".md");

  useEffect(() => {
    setInfo(null);
    if (path && isNote)
      void api.get<FileInfo>(`/api/file?path=${encodeURIComponent(path)}`)
        .then(setInfo).catch(() => setInfo(null));
    void api.get("/api/health").then(setHealth).catch(() => undefined);
  }, [path, isNote]);

  if (selected < 0) return null;
  const memoryId = type === T_MEMORY && path
    ? path.split("/").pop()!.replace(/\.md$/, "") : null;

  const jump = (p: string) => {
    const i = rg.paths.indexOf(p);
    if (i >= 0) useGraph.setState({ selected: i, flyTo: i });
  };

  return (
    <div style={{ position: "absolute", right: 14, bottom: 14, top: 56, width: 360,
                  background: "var(--panel)", border: "1px solid var(--line)",
                  borderRadius: 12, padding: 16, overflowY: "auto", zIndex: 31 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{rg.names[selected]}</div>
          <div className="muted" style={{ fontSize: 12, wordBreak: "break-all" }}>{path}</div>
        </div>
        <button onClick={() => useGraph.setState({ selected: -1 })}>×</button>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "10px 0" }}>
        <span className="chip">{rg.depts[rg.dept[selected]]?.name}</span>
        <span className="chip num">deg {rg.degree[selected]}</span>
        {info?.tags.map(t => <span key={t} className="chip">#{t}</span>)}
      </div>

      {isNote && health?.obsidian && (
        <a href={`obsidian://open?vault=${encodeURIComponent(health.vault?.name ?? "")}&file=${encodeURIComponent(path!.replace(/\.md$/, ""))}`}>
          <button style={{ marginBottom: 10 }}>Open in Obsidian</button>
        </a>
      )}

      {memoryId && (
        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          <button onClick={() => { location.hash = `/panel/memories?edit=${memoryId}`; }}>Edit</button>
          <button className="danger" onClick={async () => {
            await api.delete(`/api/memories/${memoryId}`);
            setToast(`forgot ${memoryId} — restore from the panel's Trash tab`);
            useGraph.setState({ selected: -1 });
          }}>Forget</button>
        </div>
      )}

      {info && (
        <>
          <div className="card" style={{ fontSize: 13, maxHeight: 300, overflowY: "auto" }}
               dangerouslySetInnerHTML={{ __html: md(info.content.slice(0, 6000)) }} />
          <div style={{ marginTop: 12 }}>
            <div className="muted" style={{ fontSize: 11, letterSpacing: "0.08em" }}>BACKLINKS ({info.backlinks.length})</div>
            {info.backlinks.slice(0, 30).map(b => (
              <div key={b}><button style={{ border: 0, background: "none", padding: "2px 0", color: "var(--d1)" }}
                onClick={() => jump(b)}>{b}</button></div>
            ))}
            <div className="muted" style={{ fontSize: 11, letterSpacing: "0.08em", marginTop: 8 }}>OUTLINKS ({info.outlinks.length})</div>
            {info.outlinks.slice(0, 30).map(o => (
              <div key={o}><button style={{ border: 0, background: "none", padding: "2px 0", color: "var(--d1)" }}
                onClick={() => jump(o)}>{o}</button></div>
            ))}
          </div>
        </>
      )}
      {type === T_FOLDER && (
        <div className="muted">Folder super-node. Double-click it on the graph to expand/collapse.</div>
      )}
      {type === T_GHOST && (
        <div className="muted">Ghost node: a wikilink points here but no file exists yet.</div>
      )}
      {type === T_SAT && (
        <div className="muted">Satellite: {rg.names[selected]} — attachments/domains referenced by the vault.</div>
      )}
    </div>
  );
}
