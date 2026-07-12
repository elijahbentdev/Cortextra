import { useEffect, useState } from "react";
import { api } from "../api";
import { usePanel } from "./store";

type Row = { id: string; name: string; path: string; active: boolean;
             files?: number; memories?: number; cacheAge?: string };

// R-06.10: registry list, per-vault stats, switch, remove-from-machine, add.
export function Vaults() {
  const { refresh, setToast } = usePanel();
  const [rows, setRows] = useState<Row[]>([]);
  const [addPath, setAddPath] = useState("");

  const load = () => void api.get("/api/vaults").then(r => setRows(r.vaults));
  useEffect(load, []);

  return (
    <div style={{ maxWidth: 820 }}>
      <table className="grid">
        <thead><tr><th /><th>name</th><th>path</th><th>files</th><th>memories</th><th /></tr></thead>
        <tbody>
          {rows.map(v => (
            <tr key={v.id}>
              <td>{v.active ? <span className="accent">●</span> : ""}</td>
              <td><b>{v.name}</b></td>
              <td className="muted" style={{ fontSize: 12 }}>{v.path}</td>
              <td className="num">{v.files ?? "—"}</td>
              <td className="num">{v.memories ?? "—"}</td>
              <td style={{ display: "flex", gap: 6 }}>
                {!v.active && <button className="primary" onClick={async () => {
                  await api.post("/api/vaults/active", { ref: v.id });
                  load();
                  await refresh();
                  setToast({ text: `switched to ${v.name}` });
                }}>Switch</button>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", gap: 8, marginTop: 16, alignItems: "center" }}>
        <input type="text" placeholder="path to a vault folder on this machine…" value={addPath}
               style={{ flex: 1 }} onChange={e => setAddPath(e.target.value)} />
        <button className="primary" disabled={!addPath.trim()} onClick={() =>
          setToast({ text: `run on this machine's terminal: cortextra vaults add "${addPath}"` })}>
          Add vault
        </button>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        Adding a vault registers it in this machine's ~/.cortextra registry and initializes _brain/ if
        needed. The daemon can't pick folders itself; the CLI line above does it in one step. On a
        second machine the synced _brain/ arrives already built: same memories, same catalogue,
        same baked layout.
      </p>
    </div>
  );
}
