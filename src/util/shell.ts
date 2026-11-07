import { spawn } from "node:child_process";
import { config } from "../../loop.config.js";

export type ShellResult = { ok: boolean; code: number | null; out: string };

/** Run a shell command in the workspace; captures combined output (tail-trimmed). */
export function sh(cmd: string, cwd = config.WORKSPACE, timeoutMs = config.CMD_TIMEOUT_MS): Promise<ShellResult> {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", cmd], { cwd, env: process.env });
    let out = "";
    const add = (b: Buffer) => {
      out += b.toString();
      process.stdout.write(b);
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const timer = setTimeout(() => {
      out += `\n[loop] timed out after ${timeoutMs} ms`;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, code, out: tail(out) });
    });
  });
}

/** Keep the last N characters: agents need the error, not the whole build log. */
export const tail = (s: string, n = 12_000) => (s.length > n ? "…[trimmed]…\n" + s.slice(-n) : s);

export async function commit(message: string) {
  await sh(`git add -A && (git diff --cached --quiet || git commit -q -m ${JSON.stringify(message)})`);
}
