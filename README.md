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
                publish (GitHub PR)  │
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

## Using it from Claude Code

Start Claude Code **in this folder** (`cd build-loop && claude`); the commands live in the hidden
`.claude/skills/` folder here, not in `CLAUDE.md`. Type `/loop` to see them, or run `/skills`.

Run `npm run doctor` once first: it checks Node, bash, git identity, credentials, GitHub and Terraform
and tells you what to fix.

| Command | Does |
| --- | --- |
| `/loop-run fake` | Stand-in agents, no model calls, no AWS |
| `/loop-run no-deploy` | Real build, test, review and PR; no AWS changes |
| `/loop-run full` | Also deploys, pausing at the Terraform plan |
| `/loop-approve <thread>` / `/loop-reject <thread>` | Your decision at the gate |
| `/loop-status [thread]` | History, spend, next step, PR link |

They are user-only (`disable-model-invocation: true`): Claude never starts or approves a run on its own.
Copying the folder with Finder or Explorer can drop hidden folders; use `unzip` or `cp -R`.
Long runs are started as background tasks, because Claude Code stops foreground commands after
10 minutes. **On Windows, run everything inside WSL**: the loop's commands need bash.

Without Claude Code, the same commands are npm scripts: `npm run loop:fake`, `loop:nodeploy`,
`loop:full`, `loop:status <id>`, `loop:approve <id>`, `loop:reject <id>`, `loop:resume <id>`.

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
  github.ts             push, open/update PR, comments, mark ready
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
- **Every change is a git commit** on the run branch; reviewed commits are tagged `loop-reviewed` and pushed to the PR.
- **Secrets stay with the orchestrator:** agents and the commands that run their code get an environment without `GITHUB_TOKEN` or `XAI_API_KEY`.
- **Audit:** every agent message is written to `.loop/runs/<threadId>/*.jsonl`.

## GitHub

Set `GITHUB_REPO=owner/repo` and `GITHUB_TOKEN` and the loop works against GitHub:

1. **Start:** clones the repo into `workspace/` (an empty repo gets a seed commit on `main` with the spec and
   `CLAUDE.md`, the only direct write to the base branch) and creates the branch `loop/<run-id>`.
2. **Every step** that changes code commits to that branch: `loop(N): plan`, `loop(N): build`, `loop(N): fix test`.
3. **After each clean review** the orchestrator pushes the branch and opens a draft PR into `main`, or updates
   its title and body (tasks, acceptance criteria, non-blocking reviewer notes, PLAN.md).
4. **After deploy** it comments the health-check result; **after refine** it comments the remaining backlog.
   When the backlog is empty it marks the PR ready for review. Merging stays with a person.

The token is used for that push and the API calls only. It is passed as a one-off HTTP header (never saved
in `.git/config`) and is removed from the environment of every agent and of `TEST_CMD`/`BUILD_CMD`, which run
agent-written code. Agents are also denied `git push`, `checkout`, `switch`, `branch`, `remote`, `rebase`,
`commit --amend` and `gh`. Use a fine-grained token limited to the one repo (Contents and Pull requests:
read/write), and protect `main` so it requires a reviewed PR.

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
