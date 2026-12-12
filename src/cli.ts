import "dotenv/config";
import { parseArgs } from "node:util";
import { existsSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Command } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { config } from "../loop.config.js";
import { buildGraph } from "./graph.js";
import { sh } from "./util/shell.js";
import * as gh from "./github.js";
import type { S } from "./state.js";

const { values } = parseArgs({
  options: {
    resume: { type: "string" },
    approve: { type: "boolean", default: false },
    reject: { type: "boolean", default: false },
    status: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});

config.WORKSPACE = resolve(config.WORKSPACE);
mkdirSync(".loop", { recursive: true });
const graph = buildGraph(SqliteSaver.fromConnString(".loop/checkpoints.sqlite"));

/**
 * Files the loop's own commands write into the workspace (plan file, state, image tags). They go in
 * .git/info/exclude, which applies whatever .gitignore the agents write, so the loop's commits never
 * pick them up. The plan file and state can hold sensitive values.
 */
const LOOP_EXCLUDES = [
  "infra/tfplan",
  "infra/*.tfplan",
  "infra/.terraform/",
  "infra/terraform.tfstate*",
  "infra/image.auto.tfvars",
];

function excludeLoopArtifacts(ws: string) {
  const file = join(ws, ".git", "info", "exclude");
  mkdirSync(dirname(file), { recursive: true });
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  const have = new Set(current.split(/\r?\n/).map((l) => l.trim()));
  const missing = LOOP_EXCLUDES.filter((p) => !have.has(p));
  if (!missing.length) return;
  const sep = current && !current.endsWith("\n") ? "\n" : "";
  appendFileSync(file, `${sep}# build-loop: written by the loop's commands, never committed\n${missing.join("\n")}\n`);
}

/**
 * First run: get the workspace repo (clone from GitHub when configured), seed it with the
 * spec and project rules on the base branch, then put the run on its own branch.
 */
async function initWorkspace(threadId: string) {
  const ws = config.WORKSPACE;
  if (!existsSync(join(ws, ".git"))) {
    if (gh.githubEnabled()) {
      const cl = await gh.gitAuth(`clone -q ${JSON.stringify(gh.remoteUrl())} ${JSON.stringify(ws)}`, process.cwd());
      if (!cl.ok) throw new Error(`git clone failed:\n${cl.out}`);
    } else {
      mkdirSync(ws, { recursive: true });
      await sh(`git init -q -b ${config.BASE_BRANCH}`);
    }
  }
  excludeLoopArtifacts(ws);
  const remoteBase = gh.githubEnabled() && (await gh.remoteHasBase());
  // Empty repo: create the base branch locally. Existing repo: start from its base branch.
  await sh(
    remoteBase
      ? `git checkout -q ${config.BASE_BRANCH} && git pull -q --ff-only || true`
      : `git checkout -q ${config.BASE_BRANCH} 2>/dev/null || git checkout -q -b ${config.BASE_BRANCH}`,
  );

  mkdirSync(join(ws, "docs"), { recursive: true });
  copyFileSync(resolve(config.SPEC), join(ws, "docs/SPEC.md"));
  if (!existsSync(join(ws, "CLAUDE.md"))) copyFileSync("templates/CLAUDE.md", join(ws, "CLAUDE.md"));

  if (gh.githubEnabled() && !remoteBase) {
    // Empty GitHub repo: the only direct write to the base branch is this seed commit, so PRs have a base.
    await sh("git add -A && git commit -q -m 'loop: seed spec and project rules'");
    const p = await gh.gitAuth(`push -q ${JSON.stringify(gh.remoteUrl())} HEAD:refs/heads/${config.BASE_BRANCH}`);
    if (!p.ok) throw new Error(`could not create ${config.BASE_BRANCH} on GitHub:\n${p.out}`);
  }
  // Everything else, including spec updates to an existing repo, lands on the run branch and goes through the PR.
  await sh(`git checkout -q -B ${gh.branchFor(threadId)}`);
  await sh("git add -A && (git diff --cached --quiet || git commit -q -m 'loop: seed spec and project rules')");
  if (!(await sh("git rev-parse -q --verify HEAD")).ok) await sh("git commit -q --allow-empty -m 'loop: start'");
}

function summarize(s: S, threadId: string) {
  console.log("\n──────── run summary ────────");
  for (const h of s.history.slice(-12)) console.log(`${h.at.slice(11, 19)}  ${h.node.padEnd(8)} ${h.summary}`);
  console.log(`iteration ${s.iteration} · spend ~$${s.costUsd.toFixed(2)} · ${s.appUrl || "not deployed"}`);
  if (s.prUrl) console.log(`pull request: ${s.prUrl}`);
  if (s.stopReason) console.log(`stopped: ${s.stopReason}`);
  console.log(`thread: ${threadId}`);
}

/** `last` (or no id) means the most recent run started from this folder. */
function resolveThread(id?: string): string | undefined {
  if (id && id !== "last") return id;
  try {
    return readFileSync(".loop/last-thread", "utf8").trim();
  } catch {
    return undefined;
  }
}

async function main() {
  values.status = values.status !== undefined ? resolveThread(values.status) : undefined;
  values.resume = values.resume !== undefined ? resolveThread(values.resume) : undefined;
  if (values.status) {
    const snap = await graph.getState({ configurable: { thread_id: values.status } });
    if (!snap.values || !(snap.values as S).history) {
      console.log(`No run found for thread ${values.status}.`);
      return;
    }
    summarize(snap.values as S, values.status);
    console.log(`next: ${snap.next.join(", ") || "(finished)"}`);
    return;
  }

  const threadId = values.resume ?? randomUUID();
  writeFileSync(".loop/last-thread", threadId);
  const cfg = { configurable: { thread_id: threadId }, recursionLimit: 200 };

  if (values["dry-run"]) {
    console.log(graph.getGraph().drawMermaid());
    return;
  }

  let input: unknown;
  if (values.resume) {
    if (values.approve || values.reject) input = new Command({ resume: values.approve });
    else input = null; // continue after a crash or Ctrl-C from the last checkpoint
  } else {
    await initWorkspace(threadId);
    input = { spec: readFileSync(resolve(config.SPEC), "utf8") };
  }

  const result = (await graph.invoke(input as never, cfg)) as S & { __interrupt__?: { value: { plan: string } }[] };
  const pending = result.__interrupt__?.[0];
  if (pending) {
    console.log("\n──────── approval needed ────────\n" + pending.value.plan);
    console.log(`\nApprove:  npm run loop -- --resume ${threadId} --approve`);
    console.log(`Reject:   npm run loop -- --resume ${threadId} --reject`);
  }
  summarize(result, threadId);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
