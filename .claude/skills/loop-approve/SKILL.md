---
name: loop-approve
description: Approve the terraform plan for a paused build-loop run and continue
argument-hint: "<thread id>"
allowed-tools: Bash(npm run -s loop:status *), Bash(npm run -s loop:approve *)
disable-model-invocation: true
---
Thread: `$ARGUMENTS`. If it is empty, use `last` (the most recent run) as the thread below.

1. Run `npm run -s loop:status <thread>` and confirm the line `next: gate`. If it is anything else,
   stop and tell me what it says.
2. Run `npm run -s loop:approve <thread>` with the Bash tool's `run_in_background: true`
   (deploy and health checks can take many minutes).
3. When it finishes, report the summary, the health-check result and the pull request link.
