// R-04.8: the CLAUDE.md routing block, verbatim.
export const ROUTING_BLOCK = `## Second brain routing
This vault has a Cortextra brain. Check the index first, open files second:
- For any factual question about this vault's contents, call the \`brain_recall\`
  tool BEFORE grepping, globbing, or reading files. It returns the exact evidence
  in one step. Only fall back to reading files if brain_recall reports low
  confidence.
- When I ask you to remember something, call \`brain_remember\` with 1-3 topic
  words. Do not write memory files by hand; the tool keeps the catalogue in sync.
- The catalogue lives at _brain/index.md. Never edit it directly.
- Answers must quote the exact line and name the source file, as the evidence
  instructs.`;

// R-04.7: project config snippet (.mcp.json at the vault root).
export const MCP_JSON_SNIPPET =
  `{ "mcpServers": { "cortextra": { "command": "cortextra", "args": ["mcp", "--vault", "."] } } }`;

export const MCP_CLI_LINE = "claude mcp add cortextra -- cortextra mcp --vault .";

// The Claude Code skill installed into <vault>/.claude/skills/cortextra-brain/.
// Canonical repo copy: skills/cortextra-brain/SKILL.md — a test keeps them equal.
export const SKILL_MD = `---
name: cortextra-brain
description: Use the Cortextra second brain in this vault — recall facts through brain_recall before reading files, and save durable facts with brain_remember when the user asks you to remember something or states a lasting decision/preference.
---

# Cortextra second brain

This vault has a Cortextra brain: a deterministic recall index plus a memory
catalogue under \`_brain/\`. Six MCP tools are available when the vault's
\`.mcp.json\` is installed (\`cortextra mcp --setup\`, or Settings → Connections in
the Cortextra panel). Everything below also works from the CLI (\`cortextra …\`).

## Answering questions — recall first

For ANY factual question about this vault's contents, call \`brain_recall\`
BEFORE grepping, globbing, or opening files yourself:

- It returns the exact evidence slice (file, line range, text) in one step,
  reading a few KB instead of the whole vault. The recall path is fully
  deterministic — zero model calls, zero tokens.
- Quote the evidence line verbatim and name the source file in your answer.
- If it reports "No confident match", ask the user to clarify or fall back to
  reading files; do not guess from the candidate list.
- CLI equivalent: \`cortextra ask "<question>"\` (add \`--run\` to also get a model
  answer in one turn).

## Saving memories — explicit, never automatic

Call \`brain_remember\` when:

- the user says "remember …", "note that …", "save this", or similar;
- the user states a durable fact, decision, or preference worth keeping
  (confirm first if you are unsure it should persist).

How to call it well:

- \`text\`: one self-contained fact per memory ("We use William (AU English) for
  all TTS output."), not a transcript.
- \`topics\`: 1–3 lowercase words the user would search by (e.g. \`["tts",
  "voice"]\`). Good topics are what make future recall land.
- Check \`brain_list_memories\` with a query first when you suspect a duplicate;
  prefer editing/merging over saving near-copies.

Never write memory files or edit \`_brain/index.md\` by hand — the tools keep
the note, catalogue line, and index in sync atomically. Cortextra never captures
memories on its own; saving is always a deliberate tool call.

## Forgetting and hygiene

- \`brain_forget\` moves a memory to \`_brain/.trash/\` — restorable via
  \`cortextra restore <id>\`, so deleting on user request is safe.
- \`brain_topics\` reads or edits the topic → owner-file map (a topic points a
  keyword at the note that answers it).
- \`brain_stats\` shows vault counts and which vault is active; every tool takes
  an optional \`vault\` argument to target another registered vault.

## Ground rules

- The user's own notes are read-only to Cortextra: memories live only under
  \`_brain/memories/\`. Do not edit user notes to "store" facts.
- The catalogue at \`_brain/index.md\` is machine-managed; treat it as read-only.
- Answers must cite the file (and line range when shown) that the evidence
  came from.
`;
