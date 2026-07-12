import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { usePanel } from "./store";

// R-06.8: two-column token → owner editor with fuzzy file picker, invalid targets
// flagged, heuristic Suggest, atomic save, instant re-score.
export function Topics() {
  const { setToast } = usePanel();
  const [topics, setTopics] = useState<Record<string, string>>({});
  const [disabled, setDisabled] = useState<Record<string, string>>({});
  const [paths, setPaths] = useState<string[]>([]);
  const [newTok, setNewTok] = useState("");
  const [newPath, setNewPath] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    void api.get("/api/topics").then(t => { setTopics(t.topics ?? {}); setDisabled(t.disabled ?? {}); });
    void api.get("/api/graph").then(g =>
      setPaths(g.nodes.filter((n: { type: number }) => n.type === 0 || n.type === 3)
        .map((n: { path: string }) => n.path)));
  }, []);

  const valid = useMemo(() => new Set(paths), [paths]);
  const save = async (next: Record<string, string>) => {
    setTopics(next);
    setDirty(false);
    await api.put("/api/topics", { topics: next });
    setToast({ text: "topics saved — scoring updated instantly" });
  };

  const pathOk = (p: string) => valid.has(p) || valid.has(`${p}.md`) ||
    paths.some(x => x.toLowerCase() === p.toLowerCase());

  return (
    <div style={{ maxWidth: 760 }}>
      <p className="muted">Each token maps to exactly one owner file; the +4 topic signal reads this
        map. Whole-token matching only.</p>
      <table className="grid">
        <thead><tr><th>token</th><th>owner file</th><th /></tr></thead>
        <tbody>
          {Object.entries(topics).map(([tok, p]) => (
            <tr key={tok}>
              <td className="num">{tok}</td>
              <td>
                <input type="text" list="topic-paths" value={p} style={{
                  width: "100%", borderColor: pathOk(p) ? "var(--line)" : "var(--err)" }}
                  title={pathOk(p) ? "" : "target does not exist"}
                  onChange={e => { setTopics({ ...topics, [tok]: e.target.value }); setDirty(true); }} />
              </td>
              <td><button className="danger" onClick={() => {
                const next = { ...topics };
                delete next[tok];
                void save(next);
              }}>remove</button></td>
            </tr>
          ))}
          <tr>
            <td><input type="text" placeholder="token" value={newTok}
                       onChange={e => setNewTok(e.target.value.toLowerCase().trim())} /></td>
            <td><input type="text" list="topic-paths" placeholder="Path/To/Note.md" value={newPath}
                       style={{ width: "100%" }} onChange={e => setNewPath(e.target.value)} /></td>
            <td><button className="primary" disabled={!newTok || !newPath} onClick={() => {
              void save({ ...topics, [newTok]: newPath });
              setNewTok(""); setNewPath("");
            }}>add</button></td>
          </tr>
        </tbody>
      </table>
      <datalist id="topic-paths">{paths.map(p => <option key={p} value={p} />)}</datalist>

      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        {dirty && <button className="primary" onClick={() => void save(topics)}>Save changes</button>}
        <button onClick={async () => {
          // Suggest: pure heuristics from pinned docs' headings — no model (R-06.8)
          const index = await api.get(`/api/file?path=${encodeURIComponent("_brain/index.md")}`);
          const pins = [...index.content.matchAll(/^- P-[a-z0-9-]+ \| ([^|]*) \| [^|]* \| \[\[([^\]]+)\]\]/gim)];
          const next = { ...topics };
          let added = 0;
          for (const [, kw, target] of pins) {
            for (const t of kw.split(",").map((s: string) => s.trim().toLowerCase()).filter(Boolean)) {
              if (!next[t]) { next[t] = target.endsWith(".md") ? target : `${target}.md`; added++; }
            }
          }
          if (added) void save(next);
          setToast({ text: added ? `suggested ${added} topics from pinned docs` : "nothing new to suggest" });
        }}>Suggest from pins</button>
      </div>

      {Object.keys(disabled).length > 0 && (
        <div style={{ marginTop: 18 }}>
          <b style={{ color: "var(--warn)" }}>disabled (target missing)</b>
          {Object.entries(disabled).map(([tok, p]) => (
            <div key={tok} className="muted num" style={{ fontSize: 13 }}>{tok} → {p}</div>
          ))}
        </div>
      )}
    </div>
  );
}
