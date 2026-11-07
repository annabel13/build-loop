import { query, type Options } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../../loop.config.js";

/** Tools each role may use. Anything not listed is denied (permissionMode "dontAsk"). */
export const TOOLSETS = {
  readOnly: ["Read", "Glob", "Grep"],
  writer: ["Read", "Glob", "Grep", "Write", "Edit", "Bash", "TodoWrite"],
} as const;

/** Never let a coding agent touch cloud state or history; only the deploy node does that. */
const DENY = [
  "Bash(terraform apply:*)", "Bash(terraform destroy:*)", "Bash(terraform import:*)",
  "Bash(aws:*)", "Bash(cdk:*)", "Bash(sam:*)", "Bash(kubectl:*)",
  "Bash(git push:*)", "Bash(git reset --hard:*)", "Bash(rm -rf /*)", "Bash(sudo:*)",
];

export type AgentRun<T> = { text: string; data: T | null; costUsd: number; ok: boolean };

export async function runAgent<T = unknown>(opts: {
  role: string;
  prompt: string;
  system: string;
  tools: readonly string[];
  schema?: z.ZodType<T>;
  model?: string;
  threadId: string;
}): Promise<AgentRun<T>> {
  if (process.env.LOOP_FAKE_AGENTS === "1") return fakeAgent<T>(opts.role, opts.schema);

  const options: Options = {
    cwd: config.WORKSPACE,
    allowedTools: [...opts.tools],
    disallowedTools: DENY,
    permissionMode: "dontAsk",
    maxTurns: config.MAX_TURNS,
    // Load the workspace CLAUDE.md so project conventions apply to every agent.
    settingSources: ["project"],
    systemPrompt: { type: "preset", preset: "claude_code", append: opts.system },
    ...(opts.model || config.CLAUDE_MODEL ? { model: opts.model || config.CLAUDE_MODEL } : {}),
    ...(opts.schema
      ? { outputFormat: { type: "json_schema", schema: z.toJSONSchema(opts.schema) as Record<string, unknown> } }
      : {}),
  };

  const logDir = join(".loop", "runs", opts.threadId);
  mkdirSync(logDir, { recursive: true });
  const transcript = join(logDir, `${Date.now()}-${opts.role}.jsonl`);

  let text = "";
  let costUsd = 0;
  let ok = false;
  let structured: unknown = undefined;

  for await (const msg of query({ prompt: opts.prompt, options })) {
    appendFileSync(transcript, JSON.stringify(msg) + "\n");
    if (msg.type === "assistant") {
      for (const block of msg.message.content) {
        if (block.type === "text") process.stdout.write(`  [${opts.role}] ${block.text.slice(0, 200)}\n`);
      }
    }
    if (msg.type === "result") {
      costUsd = msg.total_cost_usd ?? 0;
      ok = msg.subtype === "success" && !msg.is_error;
      if (msg.subtype === "success") {
        text = msg.result;
        structured = msg.structured_output;
      } else {
        text = `[${msg.subtype}]`;
      }
    }
  }

  let data: T | null = null;
  if (opts.schema) {
    const parsed = opts.schema.safeParse(structured ?? safeJson(text));
    data = parsed.success ? parsed.data : null;
  }
  return { text, data, costUsd, ok };
}

/** LOOP_FAKE_AGENTS=1: canned answers so the graph, gate and checkpoints can be tested for free. */
function fakeAgent<T>(role: string, schema?: z.ZodType<T>): AgentRun<T> {
  const canned: Record<string, unknown> = {
    plan: { tasks: [{ id: "t1", title: "Scaffold", detail: "fake" }], acceptance: ["health returns 200"] },
    "review-claude": { issues: [{ severity: "minor", note: "fake minor note" }] },
    refine: { doneTaskIds: ["t1"], backlog: [] },
  };
  const parsed = schema?.safeParse(canned[role]);
  console.log(`  [${role}] (fake agent)`);
  return { text: "fake", data: parsed?.success ? parsed.data : null, costUsd: 0.01, ok: true };
}

function safeJson(s: string): unknown {
  const m = s.match(/\{[\s\S]*\}$/);
  try {
    return m ? JSON.parse(m[0]) : undefined;
  } catch {
    return undefined;
  }
}
