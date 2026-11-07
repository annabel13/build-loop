# build-loop

An autonomous **plan → build → test → review → deploy → verify → refine** loop.
[LangGraph.js](https://github.com/langchain-ai/langgraphjs) owns the control flow and state;
each agentic step is a [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/typescript)
session (Claude Code as a library) with its own tool allowlist. Grok can join as an optional
second reviewer.

The first target, in `specs/rag-chat-app.md`, is a private React app with RAG chat and a
researcher → analyzer → writer agent team on your AWS layout (internal ALB, Fargate, Lambda,
API Gateway, Bedrock, OpenSearch, S3, DynamoDB, with shared services in a second subnet).

```
plan ─▶ build ─▶ test ──fail──▶ fix ─┐
          ▲        │ pass            │ (≤ MAX_FIX_ATTEMPTS)
          │        ▼                 │
          └─block─ review            │
                   │ ok              │
                   ▼                 │
                preview (tf plan) ───┤
                   ▼                 │
                 gate  (human approve)
                   ▼                 │
                deploy (tf apply) ───┤
                   ▼                 │
                verify (health) ─────┘
                   ▼
                refine ──backlog──▶ plan   (≤ MAX_ITERATIONS, ≤ MAX_COST_USD)
```

## Quick start

```bash
npm install
cp .env.example .env          # set ANTHROPIC_API_KEY, or CLAUDE_CODE_USE_BEDROCK=1

# 1. Free dry run: fake agents, no-op commands, proves the loop and the gate
LOOP_FAKE_AGENTS=1 SKIP_DEPLOY=true INSTALL_CMD=true TEST_CMD=true npm run loop

# 2. Real build, no AWS: Claude writes the app + Terraform, tests and reviews it
SKIP_DEPLOY=true npm run loop

# 3. Full loop (run inside the VPC — see deploy/buildspec.yml)
npm run loop
# ...pauses at the gate and prints the terraform plan, then:
npm run loop -- --resume <threadId> --approve     # or --reject
```

Other commands:

| Command | Does |
| --- | --- |
| `npm run loop -- --resume <id>` | Continue a crashed or stopped run from its last checkpoint |
| `npm run loop -- --status <id>` | Show history, spend and the next node |
| `npm run graph` | Print the graph as Mermaid |
| `npm run typecheck` | `tsc --noEmit` |

## Layout

```
loop.config.ts          all knobs (env-overridable): models, commands, caps
specs/rag-chat-app.md   what to build (copied to workspace/docs/SPEC.md)
templates/CLAUDE.md     rules every agent loads in the workspace
src/
  graph.ts              LangGraph StateGraph + routing
  state.ts              shared state (Annotation.Root)
  nodes.ts              plan, build, test, fix, review, preview, gate, deploy, verify, refine
  agents/claude.ts      Agent SDK wrapper: allowlists, deny rules, structured output, transcripts
  models/reviewers.ts   Claude reviewer + optional Grok reviewer
  cli.ts                run / resume / approve / status
deploy/buildspec.yml    CodeBuild project to run the loop inside the VPC
.loop/                  checkpoints.sqlite + per-run transcripts (git-ignored)
workspace/              the project being built (its own git repo)
```

## Guardrails

- **Per-node tool allowlists** with `permissionMode: "dontAsk"`: unlisted tools are denied, not prompted.
- **Deny list** on every coding agent: `terraform apply/destroy`, `aws`, `cdk`, `kubectl`, `git push`, `sudo`.
- **Caps:** `MAX_ITERATIONS`, `MAX_FIX_ATTEMPTS`, `MAX_TURNS`, `MAX_COST_USD` (from SDK `total_cost_usd`).
- **Approval gate** before apply; only the saved `tfplan` you saw is applied.
- **Every change is a git commit** in the workspace; reviewed commits are tagged `loop-reviewed`.
- **Audit:** every agent message is written to `.loop/runs/<threadId>/*.jsonl`.

## Grok

Off by default. With `GROK_ENABLED=true` and `XAI_API_KEY`, the review node sends the diff to xAI's
OpenAI-compatible `/v1/chat/completions` in parallel with the Claude reviewer; blocking issues from
either model send the change back to build. Only the diff leaves your environment. Do not enable it
for CUI, customer code, or anything that must stay within a FedRAMP boundary. Set `GROK_MODEL` to
the current model ID from the xAI console.

## Adapting to your existing Terraform

The defaults assume the agents write the app module in `workspace/infra/` and read your network as
inputs (`TF_VAR_*`). If your platform repo already holds the app module, point `PLAN_CMD`,
`DEPLOY_CMD` and `OUTPUT_CMD` at it and tell the agents (in `templates/CLAUDE.md`) which files they own.
