---
description: Reject the terraform plan for a paused build-loop run
argument-hint: "<thread id>"
allowed-tools: Bash(npm run -s loop -- --resume:*)
---
Run `npm run -s loop -- --resume $ARGUMENTS --reject` and report the result.
