/**
 * Loop configuration. Every value can be overridden with an environment
 * variable of the same name (see .env.example).
 */
const env = (k: string, d: string) => process.env[k] ?? d;
const num = (k: string, d: number) => Number(process.env[k] ?? d);
const bool = (k: string, d: boolean) => (process.env[k] ?? String(d)) === "true";

export const config = {
  /** The project the loop builds. Created and git-initialised on first run. */
  WORKSPACE: env("WORKSPACE", "./workspace"),
  /** The spec handed to the plan node. */
  SPEC: env("SPEC", "./specs/rag-chat-app.md"),

  // ---- Models ----------------------------------------------------------
  /** Claude model for plan/build/fix/refine. Leave empty for the SDK default. */
  CLAUDE_MODEL: env("CLAUDE_MODEL", ""),
  /** Cheaper model for the read-only reviewer. Empty = same as CLAUDE_MODEL. */
  REVIEW_MODEL: env("REVIEW_MODEL", ""),
  /** Second-opinion reviewer. Off by default; do not enable for CUI/customer code. */
  GROK_ENABLED: bool("GROK_ENABLED", false),
  GROK_MODEL: env("GROK_MODEL", "grok-4"),
  GROK_BASE_URL: env("GROK_BASE_URL", "https://api.x.ai/v1"),

  // ---- Commands run in WORKSPACE ----------------------------------------
  INSTALL_CMD: env("INSTALL_CMD", "npm install --workspaces --include-workspace-root"),
  TEST_CMD: env("TEST_CMD", "npm run lint --if-present && npm test --workspaces --if-present"),
  BUILD_CMD: env("BUILD_CMD", "npm run build --workspaces --if-present && ./scripts/push-images.sh"),
  PLAN_CMD: env("PLAN_CMD", "terraform -chdir=infra init -input=false && terraform -chdir=infra plan -input=false -out=tfplan"),
  DEPLOY_CMD: env("DEPLOY_CMD", "terraform -chdir=infra apply -input=false tfplan"),
  OUTPUT_CMD: env("OUTPUT_CMD", "terraform -chdir=infra output -json"),
  ROLLBACK_CMD: env("ROLLBACK_CMD", ""),
  /** Health URL. `{alb_dns_name}` is filled from OUTPUT_CMD's JSON. */
  VERIFY_URL: env("VERIFY_URL", "https://{alb_dns_name}/api/health"),
  /** Skip PLAN/DEPLOY/VERIFY (build + test + review only). */
  SKIP_DEPLOY: bool("SKIP_DEPLOY", false),

  // ---- GitHub ------------------------------------------------------------
  /** owner/repo. Publishing is on when this and GITHUB_TOKEN are set. */
  GITHUB_REPO: env("GITHUB_REPO", ""),
  BASE_BRANCH: env("BASE_BRANCH", "main"),
  BRANCH_PREFIX: env("BRANCH_PREFIX", "loop/"),
  /** Open PRs as drafts; marked ready when the spec is met. */
  PR_DRAFT: bool("PR_DRAFT", true),
  /** GitHub Enterprise: https://ghe.example.gov/api/v3 */
  GITHUB_API_URL: env("GITHUB_API_URL", "https://api.github.com"),
  /** Override the clone/push URL (GHE, or a local bare repo for testing). */
  GIT_REMOTE_URL: env("GIT_REMOTE_URL", ""),

  // ---- Guardrails --------------------------------------------------------
  MAX_ITERATIONS: num("MAX_ITERATIONS", 3),
  MAX_FIX_ATTEMPTS: num("MAX_FIX_ATTEMPTS", 3),
  MAX_TURNS: num("MAX_TURNS", 40),
  MAX_COST_USD: num("MAX_COST_USD", 25),
  REQUIRE_APPROVAL: bool("REQUIRE_APPROVAL", true),
  CMD_TIMEOUT_MS: num("CMD_TIMEOUT_MS", 20 * 60 * 1000),
};

export type Config = typeof config;
