import { StateGraph, START, END, type BaseCheckpointSaver } from "@langchain/langgraph";
import { config } from "../loop.config.js";
import { LoopState, type S } from "./state.js";
import * as n from "./nodes.js";

const overBudget = (s: S) => s.costUsd >= config.MAX_COST_USD;
const stop = (s: S) => Boolean(s.stopReason) || overBudget(s);

/** After a failure: fix if attempts remain, otherwise end. */
const fixOrEnd = (s: S) => (s.fixAttempts < config.MAX_FIX_ATTEMPTS && !stop(s) ? "fix" : END);

export function buildGraph(checkpointer: BaseCheckpointSaver) {
  return new StateGraph(LoopState)
    .addNode("plan", n.plan)
    .addNode("build", n.build)
    .addNode("test", n.test)
    .addNode("fix", n.fix)
    .addNode("review", n.review)
    .addNode("publish", n.publish)
    .addNode("preview", n.preview)
    .addNode("gate", n.gate)
    .addNode("deploy", n.deploy)
    .addNode("verify", n.verify)
    .addNode("refine", n.refine)

    .addEdge(START, "plan")
    .addConditionalEdges("plan", (s) => (stop(s) ? END : "build"), ["build", END])
    .addEdge("build", "test")
    .addEdge("fix", "test")
    .addConditionalEdges("test", (s) => (s.testOk ? "review" : fixOrEnd(s)), ["review", "fix", END])
    .addConditionalEdges(
      "review",
      (s) => {
        if (stop(s)) return END;
        if (s.reviewBlocking) return s.reviewRounds < config.MAX_FIX_ATTEMPTS ? "build" : END;
        return "publish";
      },
      ["build", "publish", END],
    )
    .addConditionalEdges("publish", (s) => (stop(s) ? END : config.SKIP_DEPLOY ? "refine" : "preview"), ["preview", "refine", END])
    .addConditionalEdges("preview", (s) => (s.failure ? fixOrEnd(s) : "gate"), ["gate", "fix", END])
    .addConditionalEdges("gate", (s) => (s.approved ? "deploy" : END), ["deploy", END])
    .addConditionalEdges("deploy", (s) => (s.deployOk ? "verify" : fixOrEnd(s)), ["verify", "fix", END])
    .addConditionalEdges("verify", (s) => (s.verifyOk ? "refine" : fixOrEnd(s)), ["refine", "fix", END])
    .addConditionalEdges(
      "refine",
      (s) => (s.backlog.length && s.iteration < config.MAX_ITERATIONS && !stop(s) ? "plan" : END),
      ["plan", END],
    )
    .compile({ checkpointer });
}
