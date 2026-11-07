import { z } from "zod";
import { interrupt } from "@langchain/langgraph";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import { config } from "../loop.config.js";
import { runAgent, TOOLSETS } from "./agents/claude.js";
import { claudeReview, grokReview } from "./models/reviewers.js";
import { sh, commit, tail } from "./util/shell.js";
import { log, type S, type U } from "./state.js";
import * as gh from "./github.js";

const threadOf = (c?: LangGraphRunnableConfig) => String(c?.configurable?.thread_id ?? "local");
/** Set a stop reason when a failure can no longer be retried, so the summary says why the run ended. */
const giveUp = (s: S, stage: string): U =>
  s.fixAttempts >= config.MAX_FIX_ATTEMPTS ? { stopReason: `${stage} still failing after ${s.fixAttempts} fix attempts` } : {};
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const BUILDER_SYSTEM = `You are the build agent in an autonomous build loop. Work only inside the current
directory. Follow CLAUDE.md and docs/SPEC.md exactly. Write tests with every feature. Never run
terraform apply, aws, git push, git checkout/branch, gh, or anything that changes cloud resources: a separate deploy step does that.
Keep changes focused on the tasks you are given, then stop and summarise what you changed.`;

// ---------------------------------------------------------------- plan
const PlanSchema = z.object({
  tasks: z.array(z.object({ id: z.string(), title: z.string(), detail: z.string() })),
  acceptance: z.array(z.string()),
});

export async function plan(s: S, c?: LangGraphRunnableConfig): Promise<U> {
  const first = s.iteration === 0 && s.tasks.length === 0;
  const prompt = first
    ? `Read docs/SPEC.md and CLAUDE.md. Break the work into 4-10 ordered, independently testable tasks
for the FIRST working vertical slice, and list the acceptance criteria for the whole spec.
Also write the plan to PLAN.md.`
    : `Iteration ${s.iteration}. Remaining backlog from the last review of the running app:
- ${s.backlog.join("\n- ")}
Read PLAN.md and the repo, then produce the next set of 1-8 tasks that close this backlog.
Keep the existing acceptance criteria unless the spec requires a change. Update PLAN.md.`;
  const r = await runAgent({
    role: "plan",
    threadId: threadOf(c),
    tools: [...TOOLSETS.readOnly, "Write", "Edit"],
    system: "You are the planning agent. Edit only PLAN.md. Do not write application code.",
    schema: PlanSchema,
    prompt,
  });
  if (!r.data) return { ...log("plan", "planner returned no valid plan"), stopReason: "plan failed" };
  await commit(`loop(${s.iteration}): plan`);
  return {
    ...log("plan", `${r.data.tasks.length} tasks`, r.costUsd),
    tasks: r.data.tasks,
    acceptance: r.data.acceptance.length ? r.data.acceptance : s.acceptance,
    reviewRounds: 0,
    fixAttempts: 0,
  };
}

// ---------------------------------------------------------------- build
export async function build(s: S, c?: LangGraphRunnableConfig): Promise<U> {
  const open = s.tasks.filter((t) => !t.done);
  const review = s.reviewBlocking
    ? `\n\nThe reviewer blocked the last change. Fix these first:\n${s.issues
        .filter((i) => i.severity === "blocking")
        .map((i) => `- (${i.source}) ${i.file ?? ""} ${i.note}`)
        .join("\n")}`
    : "";
  const r = await runAgent({
    role: "build",
    threadId: threadOf(c),
    tools: TOOLSETS.writer,
    system: BUILDER_SYSTEM,
    prompt: `Implement these tasks in order:\n${open.map((t) => `- [${t.id}] ${t.title}: ${t.detail}`).join("\n")}${review}`,
  });
  await commit(`loop(${s.iteration}): build`);
  return { ...log("build", r.ok ? "built" : `agent ended: ${r.text}`, r.costUsd), reviewBlocking: false };
}

// ---------------------------------------------------------------- test
export async function test(s: S): Promise<U> {
  const install = await sh(config.INSTALL_CMD);
  const res = install.ok ? await sh(config.TEST_CMD) : install;
  return {
    ...log("test", res.ok ? "tests passed" : `tests failed (attempt ${s.fixAttempts + 1})`),
    testOk: res.ok,
    testReport: res.out,
    failure: res.ok ? null : { stage: "test", log: res.out },
    fixAttempts: res.ok ? 0 : s.fixAttempts,
    ...(res.ok ? {} : giveUp(s, "tests")),
  };
}

// ---------------------------------------------------------------- fix
export async function fix(s: S, c?: LangGraphRunnableConfig): Promise<U> {
  const f = s.failure!;
  const r = await runAgent({
    role: `fix-${f.stage}`,
    threadId: threadOf(c),
    tools: TOOLSETS.writer,
    system: BUILDER_SYSTEM,
    prompt: `The ${f.stage} stage failed. Find the root cause and fix it in code or infra/.
Do not weaken or delete tests to make them pass.\n\nLog (tail):\n\`\`\`\n${tail(f.log, 8000)}\n\`\`\``,
  });
  await commit(`loop(${s.iteration}): fix ${f.stage}`);
  return { ...log("fix", `attempted fix for ${f.stage}`, r.costUsd), fixAttempts: s.fixAttempts + 1 };
}

// ---------------------------------------------------------------- review
export async function review(s: S, c?: LangGraphRunnableConfig): Promise<U> {
  const hasTag = (await sh("git rev-parse -q --verify refs/tags/loop-reviewed")).ok;
  const diff = (await sh(`git diff ${hasTag ? "loop-reviewed" : EMPTY_TREE} HEAD -- . ':!package-lock.json'`)).out;
  const [a, b] = await Promise.all([
    claudeReview(diff, s.acceptance, threadOf(c)),
    grokReview(diff, s.acceptance),
  ]);
  const issues = [...a.issues, ...b.issues];
  const blocking = issues.some((i) => i.severity === "blocking");
  if (!blocking) await sh("git tag -f loop-reviewed HEAD");
  return {
    ...log("review", `${issues.length} issues, blocking=${blocking}`, a.costUsd + b.costUsd),
    issues,
    reviewBlocking: blocking,
    reviewRounds: s.reviewRounds + 1,
  };
}

// ---------------------------------------------------------------- preview + gate
export async function preview(_s: S): Promise<U> {
  const b = await sh(config.BUILD_CMD);
  if (!b.ok) return { ...log("preview", "image build failed"), failure: { stage: "deploy", log: b.out }, ...giveUp(_s, "image build") };
  const p = await sh(config.PLAN_CMD);
  return {
    ...log("preview", p.ok ? "plan ready" : "plan failed"),
    planOutput: p.out,
    failure: p.ok ? null : { stage: "deploy", log: p.out },
    ...(p.ok ? {} : giveUp(_s, "terraform plan")),
  };
}

/** Pauses the graph. Resume with: npm run loop -- --resume <threadId> --approve | --reject */
export async function gate(s: S): Promise<U> {
  if (!config.REQUIRE_APPROVAL) return { ...log("gate", "auto-approved"), approved: true };
  const answer = interrupt({ question: "Apply this plan?", plan: tail(s.planOutput, 6000) }) as boolean;
  return { ...log("gate", answer ? "approved" : "rejected"), approved: answer, stopReason: answer ? "" : "deploy rejected at gate" };
}

// ---------------------------------------------------------------- deploy + verify
export async function deploy(_s: S): Promise<U> {
  const d = await sh(config.DEPLOY_CMD);
  return {
    ...log("deploy", d.ok ? "applied" : "apply failed"),
    deployOk: d.ok,
    approved: null,
    failure: d.ok ? null : { stage: "deploy", log: d.out },
    ...(d.ok ? {} : giveUp(_s, "deploy")),
  };
}

export async function verify(s: S): Promise<U> {
  const out = await sh(config.OUTPUT_CMD);
  let vars: Record<string, string> = {};
  try {
    const json = JSON.parse(out.out.slice(out.out.indexOf("{"))) as Record<string, { value: unknown }>;
    vars = Object.fromEntries(Object.entries(json).map(([k, v]) => [k, String(v.value)]));
  } catch {
    /* no outputs: URL must be fully specified */
  }
  const url = config.VERIFY_URL.replace(/\{(\w+)\}/g, (_m, k: string) => vars[k] ?? `{${k}}`);
  let last = "";
  for (let i = 0; i < 10; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (r.ok) {
        await gh.comment(s.prNumber, `Deployed and healthy (iteration ${s.iteration}): \`${url}\``);
        return { ...log("verify", `healthy: ${url}`), verifyOk: true, appUrl: url, failure: null };
      }
      last = `HTTP ${r.status} ${await r.text()}`;
    } catch (e) {
      last = String(e);
    }
    await new Promise((res) => setTimeout(res, 15_000));
  }
  if (config.ROLLBACK_CMD) await sh(config.ROLLBACK_CMD);
  await gh.comment(s.prNumber, `Health check failed after deploy (iteration ${s.iteration}):\n\n\`\`\`\n${tail(last, 2000)}\n\`\`\``);
  return { ...log("verify", `unhealthy: ${last}`), verifyOk: false, failure: { stage: "verify", log: `${url}\n${last}` }, ...giveUp(s, "verify") };
}

// ---------------------------------------------------------------- publish
/** Push the reviewed commits to the run branch and open/update the PR. Runs only after a clean review. */
export async function publish(s: S, c?: LangGraphRunnableConfig): Promise<U> {
  if (!gh.githubEnabled()) return log("publish", "skipped (GITHUB_REPO or GITHUB_TOKEN not set)");
  const plan = (await sh("cat PLAN.md 2>/dev/null")).out;
  const minor = s.issues.filter((i) => i.severity === "minor");
  const body = [
    `Opened by **build-loop** (run \`${threadOf(c)}\`). Every commit here passed tests and review.`,
    `### Tasks\n${s.tasks.map((t) => `- [${t.done ? "x" : " "}] ${t.title}`).join("\n")}`,
    `### Acceptance criteria\n${s.acceptance.map((a) => `- ${a}`).join("\n")}`,
    minor.length ? `### Reviewer notes (non-blocking)\n${minor.map((i) => `- (${i.source}) ${i.file ? `\`${i.file}\` ` : ""}${i.note}`).join("\n")}` : "",
    `<details><summary>PLAN.md</summary>\n\n${tail(plan, 20_000)}\n</details>`,
  ].filter(Boolean).join("\n\n");
  const r = await gh.publish({
    threadId: threadOf(c),
    iteration: s.iteration,
    title: `build-loop: ${s.tasks.at(0)?.title ?? "update"}${s.tasks.length > 1 ? ` (+${s.tasks.length - 1} tasks)` : ""}`,
    body,
  });
  if (!r.ok) return { ...log("publish", "failed"), stopReason: `publish to GitHub failed: ${r.error}` };
  if (!r.prNumber) return log("publish", "pushed; no new commits, PR unchanged");
  return { ...log("publish", `pushed ${gh.branchFor(threadOf(c))} → ${r.prUrl}`), prNumber: r.prNumber, prUrl: r.prUrl!, prNodeId: r.prNodeId! };
}

// ---------------------------------------------------------------- refine
const RefineSchema = z.object({
  doneTaskIds: z.array(z.string()),
  backlog: z.array(z.string()),
});

export async function refine(s: S, c?: LangGraphRunnableConfig): Promise<U> {
  const r = await runAgent({
    role: "refine",
    threadId: threadOf(c),
    tools: TOOLSETS.readOnly,
    system: "You are the product reviewer. Compare the repo against the acceptance criteria and spec. Be concrete.",
    schema: RefineSchema,
    prompt: `Acceptance criteria:\n- ${s.acceptance.join("\n- ")}\n\nTasks:\n${s.tasks
      .map((t) => `- [${t.id}] ${t.title}`)
      .join("\n")}\n\nDeployed: ${s.verifyOk ? s.appUrl : "no (deploy skipped)"}\nMinor review notes:\n${s.issues
      .map((i) => `- ${i.note}`)
      .join("\n")}\n\nReturn which tasks are done and a backlog of what is still missing or should improve (empty when the spec is met).`,
  });
  const done = new Set(r.data?.doneTaskIds ?? []);
  const backlog = r.data?.backlog ?? [];
  if (s.prNumber) {
    await gh.comment(
      s.prNumber,
      backlog.length
        ? `Iteration ${s.iteration} reviewed. Still to do:\n${backlog.map((b) => `- ${b}`).join("\n")}`
        : `Iteration ${s.iteration}: every acceptance criterion is met. Ready for human review.`,
    );
    if (!backlog.length && r.data) await gh.markReady(s.prNodeId);
  }
  return {
    ...log("refine", `${r.data?.backlog.length ?? 0} backlog items`, r.costUsd),
    tasks: s.tasks.map((t) => ({ ...t, done: t.done || done.has(t.id) })),
    backlog,
    iteration: s.iteration + 1,
  };
}
