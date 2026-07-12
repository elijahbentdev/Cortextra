import { test, expect, describe } from "bun:test";
import { parseClaudeJson } from "../src/claudeAdapter";
import { receipt } from "../src/render";

// Recorded claude -p --output-format json fixture (current format).
const CURRENT = JSON.stringify({
  type: "result", subtype: "success", is_error: false,
  duration_ms: 4321, duration_api_ms: 4000, num_turns: 1,
  result: "Voice: William (AU English) — from Tools.md",
  session_id: "abc-123", total_cost_usd: 0.0042,
  usage: { input_tokens: 1200, cache_creation_input_tokens: 300,
           cache_read_input_tokens: 4500, output_tokens: 80 },
});

// A synthetic future format: extra unknown fields must not break the adapter (PRD-04 §6).
const FUTURE = JSON.stringify({
  ...JSON.parse(CURRENT),
  new_field_the_cli_added: { nested: true },
  usage: { input_tokens: 10, output_tokens: 5, some_new_counter: 999 },
});

describe("claudeAdapter (R-04.3)", () => {
  test("parses the current CLI JSON: tokens = in + cache write + cache read + out", () => {
    const m = parseClaudeJson(CURRENT);
    expect(m.answer).toContain("William");
    expect(m.tokens).toBe(1200 + 300 + 4500 + 80);
    expect(m.costUsd).toBe(0.0042);
    expect(m.wallMs).toBe(4321);
    expect(m.numTurns).toBe(1);
    expect(m.sessionId).toBe("abc-123");
  });

  test("unknown extra fields are ignored, missing counters default to 0", () => {
    const m = parseClaudeJson(FUTURE);
    expect(m.tokens).toBe(15);
    expect(m.numTurns).toBe(1);
  });
});

describe("receipt line (R-04.1, exact house format)", () => {
  test("renders bytes, ms, tokens, dollars", () => {
    expect(receipt({ bytesRead: 20787, elapsedMs: 4.8123, filesOpened: 1,
                     tokensSpent: 0, costUsd: 0 }))
      .toBe("bill: 20.3KB read · 4.8ms · 0 tokens · $0.00");
  });
});
