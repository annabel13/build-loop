---
name: loop-status
description: Show history, spend, next step and PR for a build-loop run
argument-hint: "[thread id]"
allowed-tools: Bash(npm run -s loop:status *)
disable-model-invocation: true
---
Thread: `$ARGUMENTS`. If it is empty, use `last` (the most recent run).
Run `npm run -s loop:status <thread>` and summarise it in a few lines: last steps, spend, next step,
pull request link, stop reason.
