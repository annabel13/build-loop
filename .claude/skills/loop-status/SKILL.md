---
name: loop-status
description: Show history, spend, next step and PR for a build-loop run
argument-hint: "<thread id>"
allowed-tools: Bash(npm run -s loop -- --status:*), Bash(ls .loop/runs:*)
disable-model-invocation: true
---
If no thread id was given, list the folders in `.loop/runs` (newest first) and use the newest.
Run `npm run -s loop -- --status <thread>` and summarise it in a few lines.
