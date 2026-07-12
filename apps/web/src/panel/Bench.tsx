import { useEffect, useState } from "react";
import { api } from "../api";
import { wsOn } from "../ws";
import { usePanel } from "./store";

type Side = { tokens: number; ms: number; correct: boolean | "manual"; turns: number | null };
type BenchTest = { id: string; q: string; a: Side; b: Side; deltaTokensPct: number; deltaMsPct: number };
type Run = { id?: string; at: string; verdict: "PASS" | "FAIL" | "PENDING"; machine?: string;
             passBar: { tokensSavedPct: number; timeSavedPct: number };
             tests: BenchTest[];
             agg: { tokensA: number; tokensB: number; msA: number; msB: number;
                    tokensSavedPct: number; timeSavedPct: number;
                    correctB: number; pendingManual: number; total: number } };

const s1 = (ms: number) => (ms / 1000).toFixed(1) + "s";

// R-07.7: four scorecards, per-test rows with A-over-B bars, and the honesty footnote.
export function Bench() {
  const { setToast, health } = usePanel();
  const [runs, setRuns] = useState<Array<{ id: string; at: string; verdict: string }>>([]);
  const [run, setRun] = useState<Run | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const loadRuns = () => void api.get("/api/bench/runs").then(async (rs) => {
    setRuns(rs);
    if (rs.length && !run) setRun(await api.get(`/api/bench/runs/${rs[0].id}`));
  });
  useEffect(() => { loadRuns(); return wsOn("bench:progress", p => setProgress(p)); }, []);   // eslint-disable-line

  const card = (label: string, big: string, sub: string, tone?: string) => (
    <div className="card" style={{ flex: 1, textAlign: "center" }}>
      <div className="muted" style={{ fontSize: 11, letterSpacing: "0.1em" }}>{label}</div>
      <div className="num" style={{ fontSize: 30, color: tone ?? "var(--accent)", margin: "4px 0" }}>{big}</div>
      <div className="muted" style={{ fontSize: 12 }}>{sub}</div>
    </div>
  );

  return (
    <div style={{ maxWidth: 940 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 16 }}>
        <select value={run?.at ?? ""} onChange={async e => {
          const hit = runs.find(r => r.at === e.target.value);
          if (hit) setRun(await api.get(`/api/bench/runs/${hit.id}`));
        }}>
          {runs.map(r => <option key={r.id} value={r.at}>{r.at.slice(0, 19)} — {r.verdict}</option>)}
          {!runs.length && <option value="">no runs yet</option>}
        </select>
        <button className="primary" disabled={running || !health?.claudeAvailable}
                title={health?.claudeAvailable ? "" : "claude CLI not found on the daemon machine"}
                onClick={async () => {
          setRunning(true);
          setProgress(null);
          try {
            const result = await api.post("/api/bench/run", {});
            setRun(result);
            loadRuns();
          } catch (e) { setToast({ text: String(e) }); }
          finally { setRunning(false); setProgress(null); }
        }}>{running ? (progress ? `running ${progress.done}/${progress.total}…` : "running…") : "Run bench"}</button>
        <span className="muted" style={{ fontSize: 12 }}>
          edit questions in _brain/bench/questions.yaml (cortextra bench init seeds it)
        </span>
      </div>

      {run && <>
        <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
          {card("TOKENS SAVED", `${run.agg.tokensSavedPct.toFixed(1)}%`,
            `${run.agg.tokensA.toLocaleString()} → ${run.agg.tokensB.toLocaleString()} across ${run.agg.total} live tests`)}
          {card("TIME SAVED", `${run.agg.timeSavedPct.toFixed(1)}%`,
            `${s1(run.agg.msA)} → ${s1(run.agg.msB)} of session wall time`)}
          {card("ANSWERS", `${run.agg.correctB}/${run.agg.total}`,
            run.agg.pendingManual ? `${run.agg.pendingManual} pending manual confirm` : "verified correct")}
          {card("VERDICT", run.verdict,
            `bar: ≥${run.passBar.tokensSavedPct}% tokens and ≥${run.passBar.timeSavedPct}% time, all correct`,
            run.verdict === "PASS" ? "var(--ok)" : run.verdict === "FAIL" ? "var(--err)" : "var(--warn)")}
        </div>

        {run.tests.map(t => {
          const maxTok = Math.max(t.a.tokens, t.b.tokens, 1);
          return (
            <div key={t.id} className="card" style={{ marginBottom: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <b>{t.id} · {t.q}</b>
                <span className="num" style={{ color: t.deltaTokensPct >= 0 ? "var(--ok)" : "var(--err)" }}>
                  {t.deltaTokensPct >= 0 ? "-" : "+"}{Math.abs(t.deltaTokensPct).toFixed(1)}% tokens
                </span>
              </div>
              <div style={{ marginTop: 8 }}>
                <Bar label={`A ${t.a.tokens.toLocaleString()} tok · ${s1(t.a.ms)}`}
                     pct={(t.a.tokens / maxTok) * 100} color="var(--muted)" />
                <Bar label={`B ${t.b.tokens.toLocaleString()} tok · ${s1(t.b.ms)}`}
                     pct={(t.b.tokens / maxTok) * 100} color="var(--accent)" />
              </div>
              <div className="muted" style={{ fontSize: 12, marginTop: 6, display: "flex", gap: 12 }}>
                <span>turns {t.a.turns ?? "?"} vs 1</span>
                <span>correct: {String(t.b.correct)}</span>
                {t.b.correct === "manual" && run.id !== undefined && (
                  <span>
                    confirm:
                    <button style={{ marginLeft: 6 }} onClick={async () => {
                      setRun(await api.post(`/api/bench/runs/${run.id}/confirm`,
                        { testId: t.id, correct: true }));
                      loadRuns();
                    }}>correct</button>
                    <button className="danger" style={{ marginLeft: 4 }} onClick={async () => {
                      setRun(await api.post(`/api/bench/runs/${run.id}/confirm`,
                        { testId: t.id, correct: false }));
                      loadRuns();
                    }}>wrong</button>
                  </span>
                )}
              </div>
            </div>
          );
        })}

        <p className="muted" style={{ fontSize: 12 }}>
          measured {run.at} with headless claude -p sessions; tokens = input + cache write + cache
          read + output as reported by the CLI. Facts already sitting in an always-loaded index are
          where default Claude is instantly fast; the brain's edge is deep facts, multi-file
          questions, and saving memories. Arm A never gets a handicap: CLAUDE.md and project context
          load exactly as a normal session would, tools restricted only to read-only.
        </p>
      </>}
      {!run && <div className="muted" style={{ marginTop: 40, textAlign: "center" }}>
        No bench runs yet. Seed questions with <code>cortextra bench init</code>, edit them to match
        your vault, then hit Run bench.
      </div>}
    </div>
  );
}

function Bar({ label, pct, color }: { label: string; pct: number; color: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "2px 0" }}>
      <div style={{ flex: 1, height: 14, background: "var(--panel-2)", borderRadius: 4 }}>
        <div style={{ width: `${Math.max(2, pct)}%`, height: "100%", background: color, borderRadius: 4 }} />
      </div>
      <span className="num muted" style={{ fontSize: 12, width: 190 }}>{label}</span>
    </div>
  );
}
