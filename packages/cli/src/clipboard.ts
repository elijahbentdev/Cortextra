// R-04.2: cross-platform clipboard; failure downgrades gracefully upstream.
export async function copy(text: string): Promise<boolean> {
  const cmd =
    process.platform === "darwin" ? ["pbcopy"] :
    process.platform === "win32"  ? ["clip"] :
    Bun.which("wl-copy") ? ["wl-copy"] :
    Bun.which("xclip")   ? ["xclip", "-selection", "clipboard"] : null;
  if (!cmd || !Bun.which(cmd[0])) return false;
  try {
    const p = Bun.spawn(cmd, { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
    p.stdin.write(text);
    await p.stdin.end();
    return (await p.exited) === 0;
  } catch { return false; }
}
