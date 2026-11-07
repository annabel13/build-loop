import { Annotation } from "@langchain/langgraph";

export type Task = { id: string; title: string; detail: string; done?: boolean };
export type Issue = { severity: "blocking" | "minor"; file?: string; note: string; source: string };
export type HistoryEntry = { at: string; node: string; summary: string; costUsd?: number };

const last = <T>(d: () => T) => Annotation<T>({ reducer: (_a, b) => b, default: d });

/** Shared state for every node. Plain JSON so the checkpointer can persist it. */
export const LoopState = Annotation.Root({
  spec: last<string>(() => ""),
  iteration: last<number>(() => 0),
  tasks: last<Task[]>(() => []),
  acceptance: last<string[]>(() => []),
  backlog: last<string[]>(() => []),

  testOk: last<boolean>(() => false),
  testReport: last<string>(() => ""),
  fixAttempts: last<number>(() => 0),
  /** What the fix node should look at: test output, deploy log, or verify failure. */
  failure: last<{ stage: "test" | "deploy" | "verify"; log: string } | null>(() => null),

  issues: last<Issue[]>(() => []),
  reviewBlocking: last<boolean>(() => false),
  reviewRounds: last<number>(() => 0),

  planOutput: last<string>(() => ""),
  approved: last<boolean | null>(() => null),
  deployOk: last<boolean>(() => false),
  appUrl: last<string>(() => ""),
  verifyOk: last<boolean>(() => false),

  prNumber: last<number>(() => 0),
  prUrl: last<string>(() => ""),
  prNodeId: last<string>(() => ""),

  stopReason: last<string>(() => ""),
  costUsd: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  history: Annotation<HistoryEntry[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
});

export type S = typeof LoopState.State;
export type U = typeof LoopState.Update;

export const log = (node: string, summary: string, costUsd = 0): U => ({
  history: [{ at: new Date().toISOString(), node, summary, costUsd }],
  costUsd,
});
