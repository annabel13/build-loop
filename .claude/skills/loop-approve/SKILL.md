---
name: loop-approve
description: Approve the terraform plan for a paused build-loop run and continue
argument-hint: "<thread id>"
allowed-tools: Bash(npm run -s loop -- --resume:*), Bash(npm run -s loop -- --status:*)
disable-model-invocation: true
---
First run `npm run -s loop -- --status $ARGUMENTS` and confirm the next node is `gate`. If it is not,
stop and tell me. Otherwise run `npm run -s loop -- --resume $ARGUMENTS --approve` and report the
summary, the health-check result and the pull request link.
