import { spawn } from "node:child_process";
import { config } from "../../loop.config.js";

export type ShellResult = { ok: boolean; code: number | null; out: string };

/**
 * Secrets the orchestrator holds but nothing else may see. Test, build and lint commands
 * run code the agents wrote, so they get the scrubbed environment too.
 */
const SECRET_VARS = ["GITHUB_TOKEN", "GH_TOKEN", "GITHUB_PAT", "XAI_API_KEY", "LOOP_GIT_BASIC"];

/**
 * When the loop is started from inside a Claude Code session, that session's own variables
 * (session id, entrypoint, OAuth wiring) would leak into every agent. Provider switches such as
 * CLAUDE_CODE_USE_BEDROCK are kept.
 */
const PARENT_SESSION = /^(CLAUDECODE$|CLAUDE_PID$|CLAUDE_CODE_(SESSION|ENTRYPOINT|CHILD|EXECPATH|SSE_PORT|OAUTH|REMOTE|MESSAGING|CONTAINER|WORKER|ACCOUNT|ORGANIZATION|USER_EMAIL))/;

export function scrubbedEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !SECRET_VARS.includes(k) && !PARENT_SESSION.test(k)) env[k] = v;
  }
  return { ...env, ...extra };
}

/** Run a shell command in the workspace; captures combined output (tail-trimmed). */
export function sh(
  cmd: string,
  cwd = config.WORKSPACE,
  timeoutMs = config.CMD_TIMEOUT_MS,
  extraEnv: Record<string, string> = {},
): Promise<ShellResult> {
  return new Promise((resolve) => {
    const child = spawn("bash", ["-lc", cmd], { cwd, env: scrubbedEnv(extraEnv) });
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
