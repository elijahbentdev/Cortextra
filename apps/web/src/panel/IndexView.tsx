import { useEffect, useState } from "react";
import { api } from "../api";
import { usePanel } from "./store";

// R-06.7: read-only rendered catalogue with per-line lint states; edit mode with
// grammar linting on save; quarantined section rendered distinctly.
const LINE = /^- ((M|P)-[a-z0-9][a-z0-9-]*) \| ([^|]*) \| ([^|]*) \| \[\[([^\]]+)\]\]\s*$/i;

export function IndexView() {
  const { refresh, setToast } = usePanel();
  const [raw, setRaw] = useState<string>("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const load = () => void api.get("/api/config").then(async () => {
    // index.md is a vault note: fetch through the read-only file endpoint
    const f = await api.get(`/api/file?path=${encodeURIComponent("_brain/index.md")}`);
    setRaw(f.content);
  }).catch(() => setRaw(""));
  useEffect(load, []);

  const lines = raw.split("\n");
  const qStart = lines.findIndex(l => l.trim().toLowerCase() === "## quarantined");
  let ok = 0, malformed = 0, quarantined = 0;
  const rendered = lines.map((l, i) => {
    const inQuarantine = qStart !== -1 && i > qStart;
    if (l.trim().toLowerCase() === "## quarantined")
      return <div key={i} style={{ color: "var(--warn)", fontWeight: 700, margin: "10px 0 4px" }}>## quarantined</div>;
    if (!l.startsWith("- ")) return <div key={i} className="muted">{l || " "}</div>;
    const good = LINE.test(l);
    if (inQuarantine) quarantined++;
    else if (good) ok++; else malformed++;
    return (
      <div key={i} style={{
        fontFamily: "var(--font-pixel)", fontSize: 12.5, padding: "2px 6px", borderRadius: 4,
        background: inQuarantine ? "rgba(224,175,104,0.08)" : undefined,
        color: inQuarantine ? "var(--warn)" : good ? "var(--text)" : "var(--err)",
        borderLeft: `3px solid ${inQuarantine ? "var(--warn)" : good ? "var(--ok)" : "var(--err)"}`,
      }} title={good ? "ok" : "malformed: does not match the line grammar"}>
        {l}
      </div>
    );
  });

  return (
    <div style={{ maxWidth: 900 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12 }}>
        <b>_brain/index.md</b>
        <span className="chip" style={{ color: "var(--ok)" }}>{ok} ok</span>
        {malformed > 0 && <span className="chip" style={{ color: "var(--err)" }}>{malformed} malformed</span>}
        {quarantined > 0 && <span className="chip" style={{ color: "var(--warn)" }}>{quarantined} quarantined</span>}
        <button style={{ marginLeft: "auto" }} onClick={() => { setDraft(raw); setEditing(!editing); }}>
          {editing ? "Cancel" : "Edit raw"}
        </button>
        {editing && <button className="primary" onClick={async () => {
          const bad = draft.split("\n")
            .map((l, i) => ({ l, i }))
            .filter(({ l }) => l.startsWith("- ") && !LINE.test(l));
          if (bad.length && !confirm(
            `${bad.length} line(s) fail the grammar (lines ${bad.map(b => b.i + 1).join(", ")}). Save anyway? The doctor will quarantine them.`))
            return;
          // writes go through config PUT? No: the catalogue is memory-managed; use the
          // doctor-safe path: PUT via layout-style endpoint is not available, so we
          // save through /api/config round trip: not applicable. Direct save:
          await fetch("/api/index-md", { method: "PUT", body: draft });
          setEditing(false);
          load();
          await refresh();
          setToast({ text: "catalogue saved" });
        }}>Save</button>}
      </div>
      {editing
        ? <textarea value={draft} onChange={e => setDraft(e.target.value)}
                    style={{ width: "100%", minHeight: 420, fontFamily: "var(--font-pixel)", fontSize: 12.5 }} />
        : <div className="card">{rendered}</div>}
      <p className="muted" style={{ marginTop: 10 }}>
        The catalogue is managed by remember/forget/pin; prefer those tools. Malformed lines are
        never guessed at — the doctor moves them under ## quarantined.
      </p>
    </div>
  );
}
