import { z } from "zod";
import { config } from "../../loop.config.js";
import { runAgent, TOOLSETS } from "../agents/claude.js";
import type { Issue } from "../state.js";

export const ReviewSchema = z.object({
  issues: z.array(
    z.object({
      severity: z.enum(["blocking", "minor"]),
      file: z.string().optional(),
      note: z.string(),
    }),
  ),
});

const REVIEW_SYSTEM = `You are a strict senior reviewer. Review only the diff and the files it touches.
Blocking = a security flaw, a broken acceptance criterion, a violation of the architecture in CLAUDE.md
(public ingress, credentials in code, traffic leaving the VPC without an endpoint, unencrypted data),
or a bug that will fail in production. Everything else is minor. Do not invent issues; an empty list is fine.`;

/** Claude reviewer: reads the repo with read-only tools. */
export async function claudeReview(diff: string, acceptance: string[], threadId: string) {
  const r = await runAgent({
    role: "review-claude",
    threadId,
    model: config.REVIEW_MODEL,
    tools: TOOLSETS.readOnly,
    system: REVIEW_SYSTEM,
    schema: ReviewSchema,
    prompt: `Acceptance criteria:\n- ${acceptance.join("\n- ")}\n\nDiff since last review:\n\`\`\`diff\n${diff}\n\`\`\``,
  });
  const issues: Issue[] = (r.data?.issues ?? []).map((i) => ({ ...i, source: "claude" }));
  return { issues, costUsd: r.costUsd };
}

/**
 * Grok reviewer: a different model family on the same diff. Only the diff text is sent,
 * over xAI's OpenAI-compatible chat completions endpoint. Disabled unless GROK_ENABLED=true.
 */
export async function grokReview(diff: string, acceptance: string[]) {
  const key = process.env.XAI_API_KEY;
  if (!config.GROK_ENABLED || !key) return { issues: [] as Issue[], costUsd: 0 };

  const res = await fetch(`${config.GROK_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.GROK_MODEL,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `${REVIEW_SYSTEM}\nReply with JSON only: {"issues":[{"severity":"blocking|minor","file":"path","note":"..."}]}` },
        { role: "user", content: `Acceptance criteria:\n- ${acceptance.join("\n- ")}\n\nDiff:\n${diff}` },
      ],
    }),
  });
  if (!res.ok) {
    console.warn(`[grok] review skipped: HTTP ${res.status}`);
    return { issues: [] as Issue[], costUsd: 0 };
  }
  const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  let parsed: z.infer<typeof ReviewSchema> | null = null;
  try {
    const r = ReviewSchema.safeParse(JSON.parse(body.choices?.[0]?.message?.content ?? "{}"));
    parsed = r.success ? r.data : null;
  } catch {
    /* malformed JSON from the model: treat as no findings */
  }
  // xAI bills separately; cost is not tracked against MAX_COST_USD.
  return { issues: (parsed?.issues ?? []).map((i) => ({ ...i, source: "grok" })), costUsd: 0 };
}
