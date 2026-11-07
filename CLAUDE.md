# build-loop (orchestrator repo)

This repo is the orchestrator, not the app. The app is built in `workspace/` (its own git repo and
branch) by agents the loop starts through the Claude Agent SDK.

- Run the loop with the slash commands: `/loop-run`, `/loop-status`, `/loop-approve`, `/loop-reject`.
- Never approve a gate, run `terraform apply`, or push to GitHub yourself; the loop does that after
  the human approves.
- Do not edit files in `workspace/` by hand while a run is active; changes go through the loop's
  commits and the pull request.
- To change what gets built, edit `specs/*.md` or `templates/CLAUDE.md`. To change behaviour, edit
  `loop.config.ts` or `src/`. Run `npm run typecheck` after code changes.
- Secrets live in `.env` (git-ignored). Never print `GITHUB_TOKEN`, `XAI_API_KEY` or `ANTHROPIC_API_KEY`.
