import { useEffect, useState } from "react";
import { usePanel, wirePanelWs } from "./store";
import { api } from "../api";
import { Memories } from "./Memories";
import { Playground } from "./Playground";
import { IndexView } from "./IndexView";
import { Topics } from "./Topics";
import { Tuning } from "./Tuning";
import { Vaults } from "./Vaults";
import { Bench } from "./Bench";
import { Settings } from "./Settings";

const TABS = ["memories", "playground", "index", "topics", "tuning", "vaults", "bench", "settings"] as const;

export function Panel({ tab }: { tab: string }) {
  const { doctor, health, toast, refresh, setToast } = usePanel();
  const [doctorOpen, setDoctorOpen] = useState(false);
  const [vaults, setVaults] = useState<Array<{ id: string; name: string; active: boolean }>>([]);

  useEffect(() => {
    wirePanelWs();
    void refresh().catch(() => undefined);
    void api.get("/api/vaults").then(r => setVaults(r.vaults)).catch(() => undefined);
  }, [refresh]);

  const issues = (doctor ?? []).filter(f => f.severity !== "info");
  const active = tab.split("?")[0];

  const body =
    active === "playground" ? <Playground /> :
    active === "index" ? <IndexView /> :
    active === "topics" ? <Topics /> :
    active === "tuning" ? <Tuning /> :
    active === "vaults" ? <Vaults /> :
    active === "bench" ? <Bench /> :
    active === "settings" ? <Settings /> : <Memories />;

  return (
    <div style={{ display: "flex", height: "100vh" }}>
      {/* left rail (PRD-06 §2) */}
      <nav style={{ width: 180, borderRight: "1px solid var(--line)", padding: "16px 10px",
                    display: "flex", flexDirection: "column", gap: 3, background: "var(--panel)" }}>
        <button style={{ marginBottom: 14, textAlign: "left" }} onClick={() => { location.hash = "/"; }}>
          ← Graph <span className="muted">(g)</span>
        </button>
        {TABS.map(t => (
          <button key={t}
            style={{ textAlign: "left", border: 0,
                     background: active === t ? "var(--panel-2)" : "transparent",
                     color: active === t ? "var(--accent)" : "var(--text)" }}
            onClick={() => { location.hash = `/panel/${t}`; }}>
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </nav>

      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        {/* header: vault switcher, doctor pill, version */}
        <header style={{ display: "flex", alignItems: "center", gap: 14, padding: "10px 18px",
                         borderBottom: "1px solid var(--line)", background: "var(--panel)" }}>
          <select value={health?.vault?.id ?? ""} onChange={async (e) => {
            await api.post("/api/vaults/active", { ref: e.target.value });
            await refresh();
            void api.get("/api/vaults").then(r => setVaults(r.vaults));
          }}>
            {vaults.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <button className="chip" onClick={() => setDoctorOpen(true)}
                  style={{ color: issues.length ? "var(--warn)" : "var(--ok)", border: "1px solid var(--line)" }}>
            {issues.length ? `● ${issues.length} issue${issues.length > 1 ? "s" : ""}` : "● healthy"}
          </button>
          <span className="muted num" style={{ marginLeft: "auto", fontSize: 12 }}>
            cortextra {health?.version ?? ""}
          </span>
        </header>

        <main style={{ flex: 1, overflowY: "auto", padding: 20 }} className="dotted">
          {body}
        </main>
      </div>

      {/* doctor report modal (PRD-06 §2, A-06.6) */}
      {doctorOpen && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 60,
                      display: "flex", alignItems: "center", justifyContent: "center" }}
             onClick={() => setDoctorOpen(false)}>
          <div className="card" style={{ width: 640, maxHeight: "70vh", overflowY: "auto" }}
               onClick={e => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
              <b>Doctor report</b>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="primary" onClick={async () => {
                  await api.post("/api/doctor/fix");
                  await refresh();
                }}>Fix</button>
                <button onClick={() => setDoctorOpen(false)}>Close</button>
              </div>
            </div>
            {(doctor ?? []).length === 0 && <div className="muted">All clear — index and files agree.</div>}
            {(doctor ?? []).map((f, i) => (
              <div key={i} style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
                <span className="chip" style={{ color: f.severity === "error" ? "var(--err)" :
                  f.severity === "warn" ? "var(--warn)" : "var(--muted)" }}>{f.code}</span>
                <span style={{ marginLeft: 8 }}>{f.detail}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {toast && (
        <div className="toast">
          <span>{toast.text}</span>
          {toast.undo && <button className="primary" onClick={async () => {
            await toast.undo!(); setToast(null);
          }}>Undo</button>}
          <button onClick={() => setToast(null)}>×</button>
        </div>
      )}
    </div>
  );
}
