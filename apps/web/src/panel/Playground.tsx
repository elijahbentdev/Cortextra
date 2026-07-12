import { useState } from "react";
import { usePanel } from "./store";
import { receipt } from "@cortextra/shared/receipt";

const SIG_COLORS: Record<string, string> = {
  catalogue: "var(--d0)", name: "var(--d1)", topic: "var(--d3)",
  prefix: "var(--d4)", heading: "var(--d5)",
};
const LEGEND = [["catalogue", "+3"], ["name", "+4"], ["topic", "+4"], ["prefix", "+1"], ["heading", "+2"]];

function Card({ n, who, title, children }: { n: number; who: string; title: string;
                                             children: React.ReactNode }) {
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div style={{ display: "flex", gap: 10, alignItems: "baseline", marginBottom: 8 }}>
        <span className="num accent" style={{ fontSize: 20 }}>{n}</span>
        <span className="muted" style={{ fontSize: 11, letterSpacing: "0.08em" }}>{who.toUpperCase()}</span>
        <b>{title}</b>
      </div>
      {children}
    </div>
  );
}

// R-06.5: the live 8-step trace, every number from the same RecallResult the CLI
// emits (R-06.6 parity).
export function Playground() {
  const { trace, traceBusy, runTrace, health, setToast } = usePanel();
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<{ answer: string; tokens: number; wallMs: number;
                                         costUsd: number; numTurns: number | null } | null>(null);
  const [running, setRunning] = useState(false);

  const tokenized = trace ? trace.question.normalize("NFC").toLowerCase()
    .split(/[^a-z0-9]+/).filter(Boolean) : [];
  const kept = new Set(trace?.keywords ?? []);

  return (
    <div style={{ maxWidth: 860 }}>
      <div style={{ display: "flex", gap: 8, marginBottom: 18 }}>
        <input type="text" value={q} placeholder="ask the brain… e.g. which tts voice do we use"
               style={{ flex: 1 }} onChange={e => setQ(e.target.value)}
               onKeyDown={e => { if (e.key === "Enter" && q.trim()) { setAnswer(null); void runTrace(q); } }} />
        <button className="primary" disabled={!q.trim() || traceBusy}
                onClick={() => { setAnswer(null); void runTrace(q); }}>
          {traceBusy ? "tracing…" : "Trace"}
        </button>
      </div>

      {trace && <>
        <Card n={1} who="you" title="The question">
          <div style={{ fontSize: 15 }}>{trace.question}</div>
          <pre className="mono" style={{ marginTop: 8 }}>cortextra recall "{trace.question}"</pre>
        </Card>

        <Card n={2} who="deterministic code" title="words(): strip the filler">
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {tokenized.map((t, i) => kept.has(t)
              ? <span key={i} className="chip" style={{ borderColor: "var(--accent)" }}>{t}</span>
              : <span key={i} className="chip muted" style={{ textDecoration: "line-through" }}
                      title="stop-list hit">{t}</span>)}
          </div>
          {trace.error === "E_NO_KEYWORDS" &&
            <div style={{ color: "var(--warn)", marginTop: 8 }}>
              nothing survived the stop list — the engine opens nothing</div>}
        </Card>

        {trace.scoreboard.length > 0 && (
          <Card n={3} who="deterministic code" title="Score every source without opening any">
            <div className="muted" style={{ marginBottom: 8 }}>
              not one file has been opened yet ·{" "}
              {LEGEND.map(([k, v]) => (
                <span key={k} style={{ color: SIG_COLORS[k], marginRight: 8 }}>{k} {v}</span>))}
            </div>
            {trace.scoreboard.map((s, i) => {
              const max = trace.scoreboard[0].score || 1;
              return (
                <div key={s.path} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 0" }}>
                  <span className="num" style={{ width: 34, textAlign: "right",
                    color: i === 0 ? "var(--accent)" : "var(--muted)" }}>{s.score}</span>
                  <div style={{ width: 220, height: 12, display: "flex", background: "var(--panel-2)",
                                borderRadius: 3, overflow: "hidden" }}>
                    {Object.entries(s.signals).map(([k, v]) => v > 0 && (
                      <div key={k} title={`${k}: +${v}`}
                           style={{ width: `${(v / max) * 100}%`, background: SIG_COLORS[k] }} />))}
                  </div>
                  <span style={{ fontWeight: i === 0 ? 700 : 400,
                                 color: i === 0 ? "var(--text)" : "var(--muted)" }}>{s.path}</span>
                </div>
              );
            })}
            {trace.error === "E_LOW_CONFIDENCE" &&
              <div style={{ color: "var(--warn)", marginTop: 8 }}>
                top score under the confidence floor — no file opened, suggestions shown instead</div>}
          </Card>
        )}

        {trace.slice && <>
          <Card n={4} who="deterministic code" title="Open exactly one file">
            <div>
              <b className="accent">{trace.scoreboard[0]?.path}</b> opens ·{" "}
              <span className="num">{(trace.bill.bytesRead / 1024).toFixed(1)}KB</span> read
            </div>
            <div className="muted" style={{ marginTop: 4 }}>
              {trace.scoreboard.slice(1, 3).map(s => `${s.path} stays shut`).join(" · ") || "every other candidate stays shut"}
            </div>
          </Card>

          <Card n={5} who="deterministic code" title="Cut out only the section that answers">
            <div style={{ marginBottom: 6 }}>
              <span className="chip">{trace.slice.path}</span>{" "}
              <span className="chip num">lines {trace.slice.startLine}-{trace.slice.endLine}</span>{" "}
              {trace.slice.heading
                ? <span className="chip" style={{ borderColor: "var(--accent)" }}>heading: {trace.slice.heading}</span>
                : <span className="chip">densest line -10/+16</span>}
            </div>
            <pre className="mono">{trace.slice.text}</pre>
          </Card>

          {trace.via && (
            <Card n={6} who="deterministic code" title="Follow the pointer — once">
              <div>
                {trace.via.from} → <span className="accent">{trace.via.link}</span> → {trace.via.to}
                {trace.via.heading ? <> → <b>## {trace.via.heading}</b></> : null}
              </div>
              <div className="muted" style={{ marginTop: 4 }}>one hop, never more</div>
            </Card>
          )}

          {trace.prompt && (
            <Card n={7} who="deterministic code" title="Pack one perfect prompt">
              <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 8 }}>
                <button onClick={async () => {
                  await navigator.clipboard.writeText(trace.prompt!);
                  setToast({ text: "prompt copied to clipboard" });
                }}>Copy prompt</button>
                <EvidenceMeter bytes={new TextEncoder().encode(trace.prompt).length} />
              </div>
              <pre className="mono">{trace.prompt}</pre>
              <pre className="receipt" style={{ marginTop: 8 }}>{receipt(trace.bill)}</pre>
            </Card>
          )}

          <Card n={8} who="llm turn, the only one" title="The model runs exactly once">
            <div style={{ display: "flex", gap: 8 }}>
              <button onClick={async () => {
                await navigator.clipboard.writeText(trace.prompt ?? "");
                setToast({ text: "prompt copied — paste into any Claude session" });
              }}>Copy prompt</button>
              {health?.claudeAvailable && (
                <button className="primary" disabled={running} onClick={async () => {
                  setRunning(true);
                  try {
                    const r = await fetch("/api/ask/run", { method: "POST",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({ question: trace.question }) });
                    const j = await r.json();
                    if (!r.ok) throw new Error(j.error ?? "run failed");
                    setAnswer(j.model);
                  } catch (e) { setToast({ text: String(e) }); }
                  finally { setRunning(false); }
                }}>{running ? "running…" : "Run headless"}</button>
              )}
            </div>
            {answer && (
              <div style={{ marginTop: 10 }}>
                <pre className="mono">{answer.answer}</pre>
                <pre className="receipt" style={{ marginTop: 6 }}>
                  model: {answer.tokens} tokens · {(answer.wallMs / 1000).toFixed(1)}s ·
                  ${answer.costUsd.toFixed(4)} · {answer.numTurns ?? 1} turn · no tool calls
                </pre>
              </div>
            )}
          </Card>
        </>}
      </>}
      {!trace && (
        <div className="muted" style={{ textAlign: "center", marginTop: 60 }}>
          Ask a question to watch the 8 deterministic steps answer it —
          zero model calls until the very last card.
        </div>
      )}
    </div>
  );
}

function EvidenceMeter({ bytes }: { bytes: number }) {
  const cap = 9216;
  const pct = Math.min(100, (bytes / cap) * 100);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div style={{ width: 140, height: 8, background: "var(--panel-2)", borderRadius: 4 }}>
        <div style={{ width: `${pct}%`, height: "100%", borderRadius: 4,
                      background: pct > 95 ? "var(--warn)" : "var(--accent)" }} />
      </div>
      <span className="muted num" style={{ fontSize: 12 }}>
        {(bytes / 1024).toFixed(1)}KB / 9KB cap</span>
    </div>
  );
}
