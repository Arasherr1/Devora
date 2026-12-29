# Contributing

Read AGENTS.md and the architecture and security notes before modifying Devora. Use dedicated development branches and focused commits. Keep the latest evidence in PROGRESS.md. Add tests for authorization, failure and recovery alongside success paths. Review migrations on an isolated database. Do not run destructive checks against owner data.

A pull request should identify the user workflow, trust boundaries changed, migration and rollback plan, actual checks run and outstanding release gates. Keep unfinished features gated. No deployment or automatic merge.
