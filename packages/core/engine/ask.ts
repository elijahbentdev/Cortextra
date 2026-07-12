export function buildAsk(question: string,
                         ev: { path: string; startLine: number; endLine: number; text: string },
                         via: { from: string } | undefined,
                         capBytes = 9216): string {
  let body = ev.text;
  if (Buffer.byteLength(body, "utf8") > capBytes) {
    const bytes = Buffer.from(body, "utf8").subarray(0, capBytes);
    const cutAt = bytes.lastIndexOf(0x0a);                 // last newline under the cap
    body = bytes.subarray(0, cutAt > 0 ? cutAt : capBytes).toString("utf8")
         + "\n[... evidence truncated at 9KB]";
  }
  const viaNote = via ? `, via pointer from ${via.from}` : "";
  return `${question}\n\n` +
    `EVIDENCE (from ${ev.path}, lines ${ev.startLine}-${ev.endLine}${viaNote}):\n` +
    `"""\n${body}\n"""\n\n` +
    `Answer using only the evidence above. Quote the exact line that answers and name\n` +
    `the source file. If the evidence does not answer the question, say exactly that.`;
}
