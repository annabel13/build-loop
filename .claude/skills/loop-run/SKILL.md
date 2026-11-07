---
name: loop-run
description: Start a build-loop run (optionally SKIP_DEPLOY, fake agents, or a different spec)
argument-hint: "[fake | no-deploy | full] [spec path]"
allowed-tools: Bash(npm run loop:*), Bash(npm run -s loop:*), Bash(LOOP_FAKE_AGENTS=1 *), Bash(SKIP_DEPLOY=true *), Bash(SPEC=* *), Read
disable-model-invocation: true
---
Start the build loop in this repo. Arguments: $ARGUMENTS

Mode (first argument, default `no-deploy`):
- `fake` → `LOOP_FAKE_AGENTS=1 SKIP_DEPLOY=true INSTALL_CMD=true TEST_CMD=true npm run -s loop`
- `no-deploy` → `SKIP_DEPLOY=true npm run -s loop`
- `full` → `npm run -s loop` (stops at the approval gate before terraform apply)

If a spec path is given, prefix the command with `SPEC=<path>`.

Run it in the foreground; it can take a long time. When it finishes, report: the run summary, the
thread id, the pull request link if any, and the stop reason if it stopped early. If it paused at the
approval gate, show me the terraform plan output and tell me to run `/loop-approve <thread>` or
`/loop-reject <thread>`. Do not approve on my behalf.
