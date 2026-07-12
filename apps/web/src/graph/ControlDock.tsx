import { useEffect, useRef } from "react";
import { useGraph, type LayoutName, type ViewName } from "./store";

// R-05 §7: the control dock, exactly these controls.
export function ControlDock() {
  const s = useGraph();
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
      if (e.key === "/" && !typing) { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === "Escape") {
        s.clearSearch();
        if (searchRef.current) searchRef.current.value = "";
        searchRef.current?.blur();
        useGraph.setState({ selected: -1 });
      }
      if (e.key === "Enter" && el === searchRef.current) s.cycleSearch(e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [s]);

  const n = s.rg?.n ?? 0;
  const seg = (value: string, options: string[], set: (v: never) => void) => (
    <div className="seg">
      {options.map(o => (
        <button key={o} className={o === value ? "on" : ""}
                onClick={() => set(o as never)}>{o[0].toUpperCase() + o.slice(1)}</button>
      ))}
    </div>
  );

  return (
    <div style={{ position: "absolute", right: 14, top: 56, width: 250, display: "flex",
                  flexDirection: "column", gap: 12, background: "var(--panel)",
                  border: "1px solid var(--line)", borderRadius: 12, padding: 14, zIndex: 30 }}
         className="dotted">
      <input ref={searchRef} type="search"
             placeholder={`Search ${n.toLocaleString()} files… ( / )`}
             defaultValue={s.searchQuery}
             onChange={(e) => s.setSearch(e.target.value)} />
      {s.searchHits.length > 0 && (
        <div className="muted" style={{ fontSize: 12, marginTop: -6 }}>
          <span className="num accent">{s.searchCursor + 1}/{s.searchHits.length}</span> hits — Enter cycles
        </div>
      )}

      <div>
        <div className="muted" style={{ fontSize: 11, letterSpacing: "0.08em", marginBottom: 5 }}>LAYOUT</div>
        {seg(s.layout, ["force", "circle", "hex", "rings"], (v: LayoutName) => s.setLayout(v))}
      </div>
      <div>
        <div className="muted" style={{ fontSize: 11, letterSpacing: "0.08em", marginBottom: 5 }}>VIEW</div>
        {seg(s.view, ["departments", "folders"], (v: ViewName) => s.setView(v))}
      </div>

      <label className={s.layout === "rings" ? "" : "muted"}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
          <span>RING SPIN</span><span className="num">{s.ringSpin.toFixed(2)}</span>
        </div>
        <input type="range" min={0} max={1} step={0.01} value={s.ringSpin}
               disabled={s.layout !== "rings"} style={{ width: "100%" }}
               onChange={(e) => s.setControl("ringSpin", parseFloat(e.target.value))} />
      </label>

      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
        <input type="checkbox" checked={s.fileNames}
               onChange={(e) => s.setFileNames(e.target.checked)} />
        File names
      </label>

      <label>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
          <span>LINK SPRINGS</span><span className="num">{s.linkSprings.toFixed(2)}</span>
        </div>
        <input type="range" min={0} max={1} step={0.01} value={s.linkSprings}
               style={{ width: "100%" }}
               onChange={(e) => s.setControl("linkSprings", parseFloat(e.target.value))} />
      </label>

      <label>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
          <span>CIRCLE / HEX SIZE</span><span className="num">{s.hexSize.toFixed(2)}</span>
        </div>
        <input type="range" min={0.04} max={0.4} step={0.01} value={s.hexSize}
               style={{ width: "100%" }}
               onChange={(e) => s.setControl("hexSize", parseFloat(e.target.value))} />
      </label>

      <div style={{ display: "flex", gap: 8 }}>
        <button style={{ flex: 1 }} disabled={s.view !== "folders"} onClick={s.expandAll}>Expand all</button>
        <button style={{ flex: 1 }} disabled={s.view !== "folders"} onClick={s.collapseAll}>Collapse all</button>
      </div>

      <button className="primary" onClick={() => void s.bake()}>Bake settings</button>
    </div>
  );
}
