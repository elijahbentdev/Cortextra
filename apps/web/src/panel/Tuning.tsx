import { useEffect, useState } from "react";
import { api } from "../api";
import { usePanel } from "./store";
import { receipt } from "@cortextra/shared/receipt";

type Engine = {
  minScore: number; topK: number;
  slice: { sectionLines: number; fallbackBefore: number; fallbackAfter: number };
  pointer: { proseThreshold: number; serveLines: number; maxHops: number };
  ask: { evidenceCapBytes: number };
  weights: { catalogue: number; name: number; topic: number; prefix: number; heading: number };
  stoplist?: { add?: string[]; remove?: string[] };
};

const PROVEN: Engine = {
  minScore: 4, topK: 1,
  slice: { sectionLines: 26, fallbackBefore: 10, fallbackAfter: 16 },
  pointer: { proseThreshold: 160, serveLines: 45, maxHops: 1 },
  ask: { evidenceCapBytes: 9216 },
  weights: { catalogue: 3, name: 4, topic: 4, prefix: 1, heading: 2 },
  stoplist: { add: [], remove: [] },
};

// R-06.9: weight sliders + engine knobs over /api/config, a pinned mini-playground
// re-runs the test question on every change, Reset restores the shipped numbers.
export function Tuning() {
  const { setToast } = usePanel();
  const [cfg, setCfg] = useState<Record<string, unknown> | null>(null);
  const [engine, setEngine] = useState<Engine | null>(null);
  const [testQ, setTestQ] = useState("which tts voice do we use");
  const [mini, setMini] = useState<{ scoreboard: Array<{ path: string; score: number }>;
                                     bill: never; error?: string } | null>(null);
  const [stopAdd, setStopAdd] = useState("");
  const [stopRemove, setStopRemove] = useState("");

  useEffect(() => {
    void api.get("/api/config").then(c => {
      setCfg(c); setEngine(c.engine);
      setStopAdd((c.engine.stoplist?.add ?? []).join(", "));
      setStopRemove((c.engine.stoplist?.remove ?? []).join(", "));
    });
  }, []);

  useEffect(() => {
    if (!testQ.trim() || !engine) return;
    const t = setTimeout(() => {
      void api.post("/api/recall", { question: testQ }).then(setMini).catch(() => setMini(null));
    }, 250);
    return () => clearTimeout(t);
  }, [testQ, engine]);

  if (!engine || !cfg) return <div className="muted">loading…</div>;

  const apply = async (next: Engine) => {
    setEngine(next);
    await api.put("/api/config", { ...cfg, engine: next });
    setMini(await api.post("/api/recall", { question: testQ }).catch(() => null));
  };

  const slider = (label: string, value: number, min: number, max: number, step: number,
                  set: (v: number) => Engine) => (
    <label key={label} style={{ display: "block", marginBottom: 10 }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
        <span>{label}</span><span className="num accent">{value}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} style={{ width: "100%" }}
             onChange={e => void apply(set(parseFloat(e.target.value)))} />
    </label>
  );

  return (
    <div style={{ display: "flex", gap: 22, maxWidth: 1100 }}>
      <div style={{ flex: 1 }}>
        <h3 style={{ marginTop: 0 }}>Signal weights</h3>
        {slider("catalogue (+3 proven)", engine.weights.catalogue, 0, 10, 1,
          v => ({ ...engine, weights: { ...engine.weights, catalogue: v } }))}
        {slider("name (+4 proven)", engine.weights.name, 0, 10, 1,
          v => ({ ...engine, weights: { ...engine.weights, name: v } }))}
        {slider("topic (+4 proven)", engine.weights.topic, 0, 10, 1,
          v => ({ ...engine, weights: { ...engine.weights, topic: v } }))}
        {slider("prefix (+1 proven)", engine.weights.prefix, 0, 5, 1,
          v => ({ ...engine, weights: { ...engine.weights, prefix: v } }))}
        {slider("heading (+2 proven)", engine.weights.heading, 0, 10, 1,
          v => ({ ...engine, weights: { ...engine.weights, heading: v } }))}

        <h3>Engine</h3>
        {slider("minScore (confidence floor)", engine.minScore, 1, 20, 1,
          v => ({ ...engine, minScore: v }))}
        {slider("slice.sectionLines", engine.slice.sectionLines, 6, 80, 1,
          v => ({ ...engine, slice: { ...engine.slice, sectionLines: v } }))}
        {slider("slice.fallbackBefore", engine.slice.fallbackBefore, 0, 40, 1,
          v => ({ ...engine, slice: { ...engine.slice, fallbackBefore: v } }))}
        {slider("slice.fallbackAfter", engine.slice.fallbackAfter, 0, 40, 1,
          v => ({ ...engine, slice: { ...engine.slice, fallbackAfter: v } }))}
        {slider("pointer.proseThreshold", engine.pointer.proseThreshold, 20, 600, 10,
          v => ({ ...engine, pointer: { ...engine.pointer, proseThreshold: v } }))}
        {slider("pointer.serveLines", engine.pointer.serveLines, 10, 120, 1,
          v => ({ ...engine, pointer: { ...engine.pointer, serveLines: v } }))}
        {slider("ask.evidenceCapBytes", engine.ask.evidenceCapBytes, 1024, 32768, 512,
          v => ({ ...engine, ask: { evidenceCapBytes: v } }))}

        <h3>Stop list</h3>
        <label className="muted" style={{ fontSize: 12 }}>add (comma-separated)</label>
        <input type="text" value={stopAdd} style={{ width: "100%" }}
               onChange={e => setStopAdd(e.target.value)}
               onBlur={() => void apply({ ...engine, stoplist: {
                 add: stopAdd.split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
                 remove: engine.stoplist?.remove ?? [] } })} />
        <label className="muted" style={{ fontSize: 12, marginTop: 6, display: "block" }}>remove</label>
        <input type="text" value={stopRemove} style={{ width: "100%" }}
               onChange={e => setStopRemove(e.target.value)}
               onBlur={() => void apply({ ...engine, stoplist: {
                 add: engine.stoplist?.add ?? [],
                 remove: stopRemove.split(",").map(s => s.trim().toLowerCase()).filter(Boolean) } })} />

        <button style={{ marginTop: 16 }} onClick={() => {
          void apply(structuredClone(PROVEN));
          setStopAdd(""); setStopRemove("");
          setToast({ text: "restored the proven defaults" });
        }}>Reset to proven defaults</button>
        <p className="muted" style={{ fontSize: 12 }}>
          Writes go to _brain/config.json, so tuning syncs across machines.
        </p>
      </div>

      {/* pinned mini-playground (cause and effect, live) */}
      <div style={{ width: 360 }}>
        <div className="card" style={{ position: "sticky", top: 0 }}>
          <b>Mini playground</b>
          <input type="text" value={testQ} style={{ width: "100%", marginTop: 8 }}
                 onChange={e => setTestQ(e.target.value)} />
          <div style={{ marginTop: 10 }}>
            {mini?.scoreboard?.slice(0, 8).map((s, i) => (
              <div key={s.path} style={{ display: "flex", gap: 8, padding: "2px 0",
                                         color: i === 0 ? "var(--text)" : "var(--muted)" }}>
                <span className="num" style={{ width: 30, textAlign: "right",
                  color: i === 0 ? "var(--accent)" : undefined }}>{s.score}</span>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{s.path}</span>
              </div>
            ))}
            {mini?.error && <div style={{ color: "var(--warn)" }}>{mini.error}</div>}
            {mini?.bill && <pre className="receipt" style={{ marginTop: 8 }}>{receipt(mini.bill)}</pre>}
          </div>
        </div>
      </div>
    </div>
  );
}
