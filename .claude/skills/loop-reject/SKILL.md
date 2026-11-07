---
name: loop-reject
description: Reject the terraform plan for a paused build-loop run
argument-hint: "<thread id>"
allowed-tools: Bash(npm run -s loop:reject *)
disable-model-invocation: true
---
Thread: `$ARGUMENTS`. If it is empty, use `last` (the most recent run).
Run `npm run -s loop:reject <thread>` and report the result.
