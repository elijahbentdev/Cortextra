import { useEffect, useMemo, useState } from "react";
import { usePanel, type MemoryRow } from "./store";
import { api } from "../api";

type SortKey = "id" | "title" | "created" | "source";

// R-06.1..R-06.4: table, drawer with editor + live catalogue-line preview, trash
// tab, bulk ops, merge, new-memory — every mutation through the API.
export function Memories() {
  const { memories, trash, deleteMemory, refresh, setToast } = usePanel();
  const [tab, setTab] = useState<"live" | "trash">("live");
  const [filter, setFilter] = useState("");
  const [topicFilter, setTopicFilter] = useState<string | null>(null);
  const [staleOnly, setStaleOnly] = useState(false);
  const [sort, setSort] = useState<SortKey>("created");
  const [dir, setDir] = useState<-1 | 1>(-1);
  const [open, setOpen] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [mergePreview, setMergePreview] = useState<{ a: MemoryRow; b: MemoryRow } | null>(null);

  useEffect(() => {
    const q = location.hash.split("?edit=")[1];
    if (q) setOpen(decodeURIComponent(q));
  }, []);

  const rows = useMemo(() => {
    let r = memories;
    if (filter) {
      const f = filter.toLowerCase();
      r = r.filter(m => `${m.id} ${m.title} ${m.topics.join(" ")} ${m.description}`.toLowerCase().includes(f));
    }
    if (topicFilter) r = r.filter(m => m.topics.includes(topicFilter));
    if (staleOnly) r = r.filter(m => m.stale);
    return [...r].sort((a, b) => String(a[sort]).localeCompare(String(b[sort])) * dir);
  }, [memories, filter, topicFilter, staleOnly, sort, dir]);

  const staleCount = useMemo(() => memories.filter(m => m.stale).length, [memories]);

  const th = (key: SortKey, label: string) => (
    <th onClick={() => { sort === key ? setDir(d => (d === 1 ? -1 : 1)) : (setSort(key), setDir(1)); }}>
      {label} {sort === key ? (dir === 1 ? "↑" : "↓") : ""}
    </th>
  );

  return (
    <div style={{ maxWidth: 1100 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 14 }}>
        <div className="seg">
          <button className={tab === "live" ? "on" : ""} onClick={() => setTab("live")}>
            Memories ({memories.length})</button>
          <button className={tab === "trash" ? "on" : ""} onClick={() => setTab("trash")}>
            Trash ({trash.length})</button>
        </div>
        {tab === "live" && <>
          <input type="search" placeholder="filter…" value={filter}
                 onChange={e => setFilter(e.target.value)} style={{ width: 220 }} />
          {topicFilter && (
            <span className="chip accent" onClick={() => setTopicFilter(null)}>
              topic: {topicFilter} ×</span>
          )}
          {staleCount > 0 && (
            <span className={`chip ${staleOnly ? "accent" : ""}`} style={{ cursor: "pointer" }}
                  title="memories older than the stale threshold (Settings → Memory lifecycle) — review and delete or re-topic; nothing is removed automatically"
                  onClick={() => setStaleOnly(s => !s)}>
              stale ({staleCount}){staleOnly ? " ×" : ""}</span>
          )}
          <button className="primary" style={{ marginLeft: "auto" }}
                  onClick={() => setCreating(true)}>New memory</button>
        </>}
        {tab === "trash" && trash.length > 0 && (
          <button className="danger" style={{ marginLeft: "auto" }} onClick={async () => {
            if (prompt(`Type EMPTY to hard-delete all ${trash.length} trash items`) !== "EMPTY") return;
            await api.post("/api/memories/trash/empty");
            await refresh();
          }}>Empty trash</button>
        )}
      </div>

      {tab === "live" && checked.size > 0 && (
        <div style={{ display: "flex", gap: 8, marginBottom: 10, alignItems: "center" }}>
          <span className="muted">{checked.size} selected</span>
          <button className="danger" onClick={async () => {
            for (const id of checked) await deleteMemory(id);
            setChecked(new Set());
          }}>Delete</button>
          <button onClick={async () => {
            const t = prompt("Set topics (comma-separated) for selected:");
            if (t === null) return;
            const topics = t.split(",").map(s => s.trim()).filter(Boolean);
            for (const id of checked) await api.patch(`/api/memories/${id}`, { topics });
            setChecked(new Set());
            await refresh();
          }}>Re-topic</button>
          <button disabled={checked.size !== 2} onClick={() => {
            const [a, b] = [...checked].map(id => memories.find(m => m.id === id)!);
            setMergePreview({ a, b });
          }}>Merge (needs exactly 2)</button>
        </div>
      )}

      {tab === "live" ? (
        <table className="grid">
          <thead><tr>
            <th style={{ width: 26 }} />
            {th("id", "id")}{th("title", "title")}
            <th>topics</th>
            {th("created", "created")}{th("source", "source")}
          </tr></thead>
          <tbody>
            {rows.map(m => (
              <tr key={m.id} style={{ cursor: "pointer" }}>
                <td onClick={e => e.stopPropagation()}>
                  <input type="checkbox" checked={checked.has(m.id)} onChange={(e) => {
                    const next = new Set(checked);
                    e.target.checked ? next.add(m.id) : next.delete(m.id);
                    setChecked(next);
                  }} />
                </td>
                <td className="num" onClick={() => setOpen(m.id)} style={{ fontSize: 12 }}>{m.id}</td>
                <td onClick={() => setOpen(m.id)}>{m.title}
                  {m.stale && <span className="chip" style={{ marginLeft: 6, color: "var(--warn)" }}
                                    title="older than the stale threshold — review; never auto-deleted">stale</span>}</td>
                <td>{m.topics.map(t => (
                  <span key={t} className="chip" style={{ marginRight: 4 }}
                        onClick={() => setTopicFilter(t)}>{t}</span>))}</td>
                <td className="muted num" onClick={() => setOpen(m.id)} style={{ fontSize: 12 }}>
                  {m.created.slice(0, 16).replace("T", " ")}</td>
                <td className="muted" onClick={() => setOpen(m.id)}>{m.source}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="muted">no memories yet — save one with
              `cortextra remember` or the New memory button</td></tr>}
          </tbody>
        </table>
      ) : (
        <table className="grid">
          <thead><tr><th>id</th><th>deleted</th><th>purges in</th><th /></tr></thead>
          <tbody>
            {trash.map(t => (
              <tr key={t.name}>
                <td className="num" style={{ fontSize: 12 }}>{t.id}</td>
                <td className="muted">{t.deletedAt?.slice(0, 16).replace("T", " ") ?? "?"}</td>
                <td className="num">{t.daysUntilPurge}d</td>
                <td style={{ display: "flex", gap: 6 }}>
                  <button onClick={async () => {
                    await api.post(`/api/memories/${t.id}/restore`);
                    await refresh();
                  }}>Restore</button>
                  <button className="danger" onClick={async () => {
                    if (!confirm(`Hard-delete ${t.id}? This cannot be undone.`)) return;
                    await api.post(`/api/memories/${t.id}/purge`);
                    await refresh();
                  }}>Purge now</button>
                </td>
              </tr>
            ))}
            {!trash.length && <tr><td colSpan={4} className="muted">trash is empty</td></tr>}
          </tbody>
        </table>
      )}

      {open && <Drawer id={open} onClose={() => setOpen(null)} onDelete={async () => {
        await deleteMemory(open); setOpen(null);
      }} />}
      {creating && <NewMemory onClose={() => setCreating(false)} />}
      {mergePreview && (
        <Modal onClose={() => setMergePreview(null)}>
          <b>Merge preview</b>
          <p className="muted">"{mergePreview.b.title}" merges into "{mergePreview.a.title}"; topics
            union; B is forgotten and recorded as merged_from.</p>
          <pre className="mono">{mergePreview.a.description}{"\n\n"}{mergePreview.b.description}</pre>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button className="primary" onClick={async () => {
              await api.post("/api/memories/merge", { a: mergePreview.a.id, b: mergePreview.b.id });
              setMergePreview(null);
              setChecked(new Set());
              await refresh();
              setToast({ text: `merged ${mergePreview.b.id} into ${mergePreview.a.id}` });
            }}>Merge</button>
            <button onClick={() => setMergePreview(null)}>Cancel</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose(): void }) {
  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 70,
                  display: "flex", alignItems: "center", justifyContent: "center" }} onClick={onClose}>
      <div className="card" style={{ width: 620, maxHeight: "78vh", overflowY: "auto" }}
           onClick={e => e.stopPropagation()}>{children}</div>
    </div>
  );
}

// Drawer: rendered note + raw editor + topics + live catalogue-line preview (R-06.1)
function Drawer({ id, onClose, onDelete }: { id: string; onClose(): void; onDelete(): Promise<void> }) {
  const { refresh, setToast } = usePanel();
  const [raw, setRaw] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [topics, setTopics] = useState("");
  const [entry, setEntry] = useState<{ keywords: string[]; target: string } | null>(null);

  useEffect(() => {
    void api.get(`/api/memories/${encodeURIComponent(id)}`).then(r => {
      setRaw(r.raw);
      setTitle(r.note.title);
      setText(r.note.body);
      setTopics(r.note.topics.join(", "));
      setEntry(r.entry);
    }).catch(() => setRaw(""));
  }, [id]);

  const preview = useMemo(() => {
    const kw = [...new Set([...topics.split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
                            ...title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)])];
    const desc = (text.split(/(?<=[.!?])\s/)[0] ?? text).slice(0, 140).replace(/\|/g, "/").replace(/\n/g, " ");
    return `- ${id} | ${kw.join(", ")} | ${desc} | [[${entry?.target ?? ""}]]`;
  }, [id, title, text, topics, entry]);

  return (
    <Modal onClose={onClose}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
        <b className="num" style={{ fontSize: 13 }}>{id}</b>
        <button onClick={onClose}>×</button>
      </div>
      {raw === null ? <div className="muted">loading…</div> : <>
        <label className="muted" style={{ fontSize: 12 }}>title</label>
        <input type="text" value={title} onChange={e => setTitle(e.target.value)} style={{ width: "100%" }} />
        <label className="muted" style={{ fontSize: 12, marginTop: 8, display: "block" }}>body (markdown)</label>
        <textarea value={text} onChange={e => setText(e.target.value)}
                  style={{ width: "100%", minHeight: 140, fontFamily: "var(--font-pixel)", fontSize: 13 }} />
        <label className="muted" style={{ fontSize: 12, marginTop: 8, display: "block" }}>topics (comma-separated)</label>
        <input type="text" value={topics} onChange={e => setTopics(e.target.value)} style={{ width: "100%" }} />
        <label className="muted" style={{ fontSize: 12, marginTop: 10, display: "block" }}>
          catalogue line preview (regenerates live)</label>
        <pre className="mono" style={{ maxHeight: 80 }}>{preview}</pre>
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button className="primary" onClick={async () => {
            await api.patch(`/api/memories/${encodeURIComponent(id)}`, {
              title, text, topics: topics.split(",").map(s => s.trim()).filter(Boolean) });
            await refresh();
            setToast({ text: `saved ${id}` });
            onClose();
          }}>Save</button>
          <button className="danger" onClick={onDelete}>Delete</button>
          <button style={{ marginLeft: "auto" }} onClick={() => { location.hash = "/"; }}>Open in graph</button>
        </div>
      </>}
    </Modal>
  );
}

// R-06.4: same journaled path as the CLI (via the API; no divergent code path)
function NewMemory({ onClose }: { onClose(): void }) {
  const { refresh, setToast } = usePanel();
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [topics, setTopics] = useState("");
  return (
    <Modal onClose={onClose}>
      <b>New memory</b>
      <label className="muted" style={{ fontSize: 12, marginTop: 8, display: "block" }}>title (optional)</label>
      <input type="text" value={title} onChange={e => setTitle(e.target.value)} style={{ width: "100%" }} />
      <label className="muted" style={{ fontSize: 12, marginTop: 8, display: "block" }}>the fact</label>
      <textarea value={text} onChange={e => setText(e.target.value)}
                style={{ width: "100%", minHeight: 110 }} placeholder="We use William (AU English) for all TTS output." />
      <label className="muted" style={{ fontSize: 12, marginTop: 8, display: "block" }}>topics (1-3 words)</label>
      <input type="text" value={topics} onChange={e => setTopics(e.target.value)}
             style={{ width: "100%" }} placeholder="tts, voice" />
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button className="primary" disabled={!text.trim()} onClick={async () => {
          const m = await api.post("/api/memories", { text, title: title || undefined,
            topics: topics.split(",").map(s => s.trim()).filter(Boolean) });
          await refresh();
          setToast({ text: `saved ${m.id}` });
          onClose();
        }}>Save</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
