import "dotenv/config";
import { parseArgs } from "node:util";
import { existsSync, mkdirSync, copyFileSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Command } from "@langchain/langgraph";
import { SqliteSaver } from "@langchain/langgraph-checkpoint-sqlite";
import { config } from "../loop.config.js";
import { buildGraph } from "./graph.js";
import { sh } from "./util/shell.js";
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

/** First run: create the workspace repo and seed it with the spec and project rules. */
async function initWorkspace() {
  mkdirSync(join(config.WORKSPACE, "docs"), { recursive: true });
  copyFileSync(resolve(config.SPEC), join(config.WORKSPACE, "docs/SPEC.md"));
  if (!existsSync(join(config.WORKSPACE, "CLAUDE.md"))) {
    copyFileSync("templates/CLAUDE.md", join(config.WORKSPACE, "CLAUDE.md"));
  }
  if (!existsSync(join(config.WORKSPACE, ".git"))) {
    await sh("git init -q && git add -A && git commit -q -m 'loop: seed spec'");
  }
}

function summarize(s: S, threadId: string) {
  console.log("\n──────── run summary ────────");
  for (const h of s.history.slice(-12)) console.log(`${h.at.slice(11, 19)}  ${h.node.padEnd(8)} ${h.summary}`);
  console.log(`iteration ${s.iteration} · spend ~$${s.costUsd.toFixed(2)} · ${s.appUrl || "not deployed"}`);
  if (s.stopReason) console.log(`stopped: ${s.stopReason}`);
  console.log(`thread: ${threadId}`);
}

async function main() {
  if (values.status) {
    const snap = await graph.getState({ configurable: { thread_id: values.status } });
    summarize(snap.values as S, values.status);
    console.log(`next: ${snap.next.join(", ") || "(finished)"}`);
    return;
  }

  const threadId = values.resume ?? randomUUID();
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
    await initWorkspace();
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
