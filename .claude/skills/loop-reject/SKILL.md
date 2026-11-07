---
name: loop-reject
description: Reject the terraform plan for a paused build-loop run
argument-hint: "<thread id>"
allowed-tools: Bash(npm run -s loop -- --resume:*)
disable-model-invocation: true
---
Run `npm run -s loop -- --resume $ARGUMENTS --reject` and report the result.
