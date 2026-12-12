---
name: loop-run
description: Start a build-loop run in fake, no-deploy or full mode
argument-hint: "[fake | no-deploy | full]"
allowed-tools: Bash(npm run doctor), Bash(npm run -s doctor), Bash(npm run -s doctor -- --full), Bash(npm run -s loop:fake), Bash(npm run -s loop:nodeploy), Bash(npm run -s loop:full), Bash(npm run -s loop:status *), Read
disable-model-invocation: true
---
Start the build loop in this repo. Mode: `$ARGUMENTS` (default `no-deploy` when empty).

1. Unless the mode is `fake`, run the preflight first: `npm run -s doctor -- --full` for `full`
   (makes the Docker, AWS and Terraform checks blocking), `npm run -s doctor` otherwise. If it reports any FAIL line, stop and
   show me the failures with the fix it suggests. Do not try to work around them.
2. Pick exactly one command:
   - `fake`      → `npm run -s loop:fake`
   - `no-deploy` → `npm run -s loop:nodeploy`
   - `full`      → `npm run -s loop:full`
3. **Run it with the Bash tool's `run_in_background: true`.** A real run takes far longer than a
   foreground command is allowed to; a foreground call would be killed partway through.
   Fake mode finishes in seconds and may run in the foreground.
4. Tell me it started. When the background task finishes, report the run summary: the thread id,
   the pull request link if any, the spend, and the stop reason if it stopped early.
5. If the output says `approval needed`, show me the terraform plan it printed and tell me to run
   `/loop-approve <thread>` or `/loop-reject <thread>`. Never approve on my behalf.

Do not edit files, change `.env`, or run any other command to "fix" a failed run; report it.
