import "dotenv/config";
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { config } from "../loop.config.js";

/** Preflight: `npm run doctor`. Prints what will stop a run before it starts. */
type Check = { name: string; ok: boolean | "warn"; detail: string };
const checks: Check[] = [];
const run = (cmd: string) => {
  try {
    return execSync(cmd, { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  } catch {
    return null;
  }
};

const major = Number(process.versions.node.split(".")[0]);
checks.push({ name: "Node 20+", ok: major >= 20, detail: process.version });

const bash = process.platform === "win32" ? run("where bash") : run("command -v bash");
checks.push({
  name: "bash",
  ok: Boolean(bash),
  detail: bash ?? "not found: on Windows run the loop in WSL (recommended) or Git Bash",
});

checks.push({ name: "git", ok: Boolean(run("git --version")), detail: run("git --version") ?? "not installed" });
const ident = run("git config user.email");
checks.push({ name: "git identity", ok: Boolean(ident), detail: ident ?? 'run: git config --global user.email "you@example.com" (and user.name)' });

checks.push({ name: "dependencies", ok: existsSync("node_modules/@anthropic-ai/claude-agent-sdk"), detail: "npm install" });
checks.push({ name: ".env", ok: existsSync(".env") ? true : "warn", detail: existsSync(".env") ? "found" : "cp .env.example .env" });

const fake = process.env.LOOP_FAKE_AGENTS === "1";
const bedrock = process.env.CLAUDE_CODE_USE_BEDROCK === "1";
const auth = process.env.ANTHROPIC_API_KEY ? "ANTHROPIC_API_KEY" : bedrock ? "Bedrock" : null;
checks.push({
  name: "Claude credentials",
  ok: fake ? "warn" : Boolean(auth),
  detail: fake
    ? "fake mode: none needed"
    : (auth ?? "set ANTHROPIC_API_KEY, or CLAUDE_CODE_USE_BEDROCK=1 + AWS creds. A Claude.ai/Claude Code login does not work for the Agent SDK."),
});
/**
 * Deploy prerequisites. `doctor --full` (used before a full run) makes them blocking; otherwise they
 * are warnings, so a no-deploy run is not stopped by a missing Docker engine or AWS login.
 */
const full = process.argv.includes("--full");
const deploySeverity: false | "warn" = full ? false : "warn";
const deployChecks = full || !config.SKIP_DEPLOY;

const awsId = bedrock || deployChecks ? run("aws sts get-caller-identity --query Arn --output text") : null;
if (bedrock || deployChecks) {
  checks.push({
    name: "AWS credentials",
    ok: awsId ? true : bedrock ? false : deploySeverity,
    detail: awsId ?? "aws sts get-caller-identity failed: run `aws login` (needed for Bedrock and for deploys)",
  });
}

checks.push({
  name: "GitHub",
  ok: config.GITHUB_REPO ? Boolean(process.env.GITHUB_TOKEN) : "warn",
  detail: config.GITHUB_REPO
    ? process.env.GITHUB_TOKEN ? `publishing to ${config.GITHUB_REPO}` : "GITHUB_REPO set but GITHUB_TOKEN missing"
    : "not configured: commits stay local",
});

if (deployChecks) {
  const tf = run("terraform version")?.split("\n")[0];
  checks.push({ name: "terraform", ok: tf ? true : deploySeverity, detail: tf ?? "not installed (needed for full mode)" });

  // push-images.sh runs `docker build`, so the engine has to be up, not just the CLI installed.
  const dockerCli = run("docker --version");
  const engine = dockerCli ? run("docker info --format {{.ServerVersion}}") : null;
  checks.push({
    name: "docker",
    ok: engine ? true : deploySeverity,
    detail: engine
      ? `engine ${engine}`
      : dockerCli
        ? "installed but the engine is not running: start Docker Desktop"
        : "not installed (needed to build images in full mode)",
  });
}

checks.push({ name: "spec", ok: existsSync(config.SPEC), detail: config.SPEC });

let failed = 0;
for (const c of checks) {
  const mark = c.ok === true ? "ok  " : c.ok === "warn" ? "warn" : "FAIL";
  if (c.ok === false) failed++;
  console.log(`${mark}  ${c.name.padEnd(20)} ${c.detail}`);
}
console.log(failed ? `\n${failed} problem(s) to fix before running.` : "\nReady.");
process.exit(failed ? 1 : 0);
