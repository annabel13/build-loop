import { config } from "../loop.config.js";
import { sh, type ShellResult } from "./util/shell.js";

/**
 * GitHub publishing. Only the orchestrator calls this module: agents never receive
 * GITHUB_TOKEN (see scrubbedEnv) and are denied git push/remote/checkout and gh.
 */
export const githubEnabled = () => Boolean(config.GITHUB_REPO && process.env.GITHUB_TOKEN);

export const remoteUrl = () => config.GIT_REMOTE_URL || `https://github.com/${config.GITHUB_REPO}.git`;
export const branchFor = (threadId: string) => `${config.BRANCH_PREFIX}${threadId.slice(0, 8)}`;

/** Run a git command with the token supplied as an HTTP header for this call only (never written to .git/config). */
export function gitAuth(args: string, cwd?: string): Promise<ShellResult> {
  const basic = Buffer.from(`x-access-token:${process.env.GITHUB_TOKEN ?? ""}`).toString("base64");
  return sh(`git -c http.extraHeader="AUTHORIZATION: basic $LOOP_GIT_BASIC" ${args}`, cwd, undefined, {
    LOOP_GIT_BASIC: basic,
  });
}

async function api<T>(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(`${config.GITHUB_API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      "User-Agent": "build-loop",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* non-JSON body */
  }
  return { ok: res.ok, status: res.status, data: data as T };
}

type PR = { number: number; html_url: string; node_id: string; draft?: boolean };

/** Push the run branch and create or update its pull request. */
export async function publish(opts: {
  threadId: string;
  iteration: number;
  title: string;
  body: string;
}): Promise<{ ok: boolean; prNumber?: number; prUrl?: string; prNodeId?: string; error?: string }> {
  const branch = branchFor(opts.threadId);
  const push = await gitAuth(`push ${JSON.stringify(remoteUrl())} HEAD:refs/heads/${branch}`);
  if (!push.ok) return { ok: false, error: `git push failed:\n${push.out}` };

  const [owner] = config.GITHUB_REPO.split("/");
  const existing = await api<PR[]>("GET", `/repos/${config.GITHUB_REPO}/pulls?state=open&head=${owner}:${branch}`);
  let pr = existing.ok && Array.isArray(existing.data) ? existing.data[0] : undefined;

  if (pr) {
    await api("PATCH", `/repos/${config.GITHUB_REPO}/pulls/${pr.number}`, { title: opts.title, body: opts.body });
  } else {
    const created = await api<PR & { message?: string }>("POST", `/repos/${config.GITHUB_REPO}/pulls`, {
      title: opts.title,
      head: branch,
      base: config.BASE_BRANCH,
      body: opts.body,
      draft: config.PR_DRAFT,
    });
    if (created.status === 422 && JSON.stringify(created.data).includes("No commits between"))
      return { ok: true }; // nothing new on the branch yet; not an error
    if (!created.ok) return { ok: false, error: `create PR failed (${created.status}): ${JSON.stringify(created.data)}` };
    pr = created.data;
  }
  return { ok: true, prNumber: pr.number, prUrl: pr.html_url, prNodeId: pr.node_id };
}

export async function comment(prNumber: number, body: string) {
  if (!githubEnabled() || !prNumber) return;
  await api("POST", `/repos/${config.GITHUB_REPO}/issues/${prNumber}/comments`, { body });
}

/** Draft → ready for review (GraphQL only). Called when the spec is met. */
export async function markReady(prNodeId: string) {
  if (!githubEnabled() || !prNodeId || !config.PR_DRAFT) return;
  // api.github.com → /graphql; GitHub Enterprise …/api/v3 → …/api/graphql
  const base = config.GITHUB_API_URL.replace(/\/$/, "");
  const gql = base.endsWith("/api/v3") ? base.replace(/\/v3$/, "/graphql") : `${base}/graphql`;
  await fetch(gql, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, "Content-Type": "application/json", "User-Agent": "build-loop" },
    body: JSON.stringify({
      query: "mutation($id:ID!){markPullRequestReadyForReview(input:{pullRequestId:$id}){pullRequest{number}}}",
      variables: { id: prNodeId },
    }),
  });
}

/** True when the remote already has the base branch. */
export async function remoteHasBase(): Promise<boolean> {
  return (await gitAuth(`ls-remote --exit-code --heads ${JSON.stringify(remoteUrl())} ${config.BASE_BRANCH}`, process.cwd())).ok;
}
