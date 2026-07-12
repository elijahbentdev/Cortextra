import { useEffect, useRef, useState } from "react";
import { useGraph } from "./store";
import { GraphRenderer } from "./renderer";
import { ControlDock } from "./ControlDock";
import { Inspector } from "./Inspector";
import { api } from "../api";

export function GraphView() {
  const hostRef = useRef<HTMLDivElement>(null);
  const load = useGraph(s => s.load);
  const toast = useGraph(s => s.toast);
  const setToast = useGraph(s => s.setToast);
  const hovered = useGraph(s => s.hovered);
  const selected = useGraph(s => s.selected);
  const rg = useGraph(s => s.rg);
  const dockOpen = useGraph(s => s.dockOpen);
  const [health, setHealth] = useState<{ vault?: { name: string }; watcher?: string } | null>(null);
  const [mouse, setMouse] = useState({ x: 0, y: 0 });

  useEffect(() => {
    let renderer: GraphRenderer | null = null;
    let alive = true;
    (async () => {
      if (!hostRef.current) return;
      renderer = new GraphRenderer();
      await renderer.init(hostRef.current);
      if (!alive) { renderer.destroy(); return; }
      await load(true);
    })();
    void api.get("/api/health").then(setHealth).catch(() => undefined);
    return () => { alive = false; renderer?.destroy(); };
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast, setToast]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => setMouse({ x: e.clientX, y: e.clientY });
    window.addEventListener("mousemove", onMove);
    return () => window.removeEventListener("mousemove", onMove);
  }, []);

  return (
    <div style={{ position: "relative", width: "100%", height: "100vh", overflow: "hidden" }}>
      <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />

      {/* status chip + MENU (top bar) */}
      <div style={{ position: "absolute", top: 12, left: 14, display: "flex", gap: 10,
                    alignItems: "center", pointerEvents: "none" }}>
        <span className="chip" style={{ pointerEvents: "auto" }}>
          <span className="accent">●</span> {health?.vault?.name ?? "…"} · {health?.watcher ?? ""}
        </span>
      </div>
      <div style={{ position: "absolute", top: 12, right: 14, display: "flex", gap: 8 }}>
        <button onClick={() => { location.hash = "/panel/memories"; }}>PANEL</button>
        <button onClick={() => useGraph.setState({ dockOpen: !dockOpen })}>MENU</button>
      </div>

      {dockOpen && <ControlDock />}
      {selected >= 0 && rg && <Inspector />}

      {/* hover tooltip (R-05.16) */}
      {hovered >= 0 && rg && hovered !== selected && (
        <div style={{ position: "fixed", left: mouse.x + 14, top: mouse.y + 10,
                      background: "var(--panel-2)", border: "1px solid var(--line)",
                      borderRadius: 7, padding: "6px 10px", pointerEvents: "none", zIndex: 40 }}>
          <div style={{ fontWeight: 600 }}>{rg.names[hovered]}</div>
          <div className="muted" style={{ fontSize: 12 }}>
            {rg.depts[rg.dept[hovered]]?.name} · degree <span className="num">{rg.degree[hovered]}</span>
            {" "}· size <span className="num">{rg.size[hovered].toFixed(1)}</span>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast">
          <span>{toast}</span>
          <button onClick={() => setToast(null)}>×</button>
        </div>
      )}
    </div>
  );
}
