---
name: heat-git
description: "Use for Heat /git, pre-commit validation, commits, pushes, merges and branch archival."
---

# Heat Git Workflow

## Confirm scope

- Follow [branch and authorization rules](../../../AGENTS.md#7-git-workflow). Explain and obtain approval for a new branch or worktree unless the request already covers it. Keep development off `master`.
- `/git` ends at a local commit unless the user also authorizes further steps. A review or readiness question is read-only. A push request does not imply a merge. Keep deployment, restarts and device operations outside this workflow.
- Check `git status --short --branch -- .`, `git diff --cached --stat` and relevant diffs. Recheck after interruptions. Preserve unrelated staged, unstaged and untracked work.

## Validate and commit

1. Use the [documentation mapping](../../../AGENTS.md#5-documentation-mapping) and [validation matrix](../../../AGENTS.md#6-validation-matrix). See [commands](../../../docs/testing_and_merge_flow.md#101-按变更类型选择验证). For rules or docs alone check consistency, links and `git diff --check -- <paths>`.
2. Review new files, generated declarations and line endings with scoped diffs and `git ls-files --eol -- <paths>`. Exclude runtime data, secrets and incidental changes.
3. Stage only the intended paths or hunks. Review `git diff --cached --stat`, the staged diff and `git diff --cached --check`. If the index includes unrelated changes, isolate the intended commit without disturbing them. Stop if the boundary is unclear.
4. Commit with a [concise message](../../../docs/testing_and_merge_flow.md#5-推荐-commit-message-风格). Verify the resulting SHA, changed paths and remaining worktree state.

## Push and merge when authorized

- Inspect `git remote` and live `git ls-remote` refs on `origin` and `github` when configured. Check the target branch and `master` against the intended history. Resolve unexpected divergence before publication. Do not force updates to published history.
- Push the named branch to each configured project remote and verify each live SHA. On partial success, report both outcomes and retry only the failed remote. For HTTPS failures, follow [proxy diagnosis](../../../docs/testing_and_merge_flow.md#63-代理排查与临时重试). Verify the active core configuration, listener and protocol before a read-only probe. Use a per-command proxy only.
- Before an authorized merge, apply the [merge checks](../../../docs/testing_and_merge_flow.md#7-合并前最终检查), record the full task tip and confirm a clean worktree. Prefer `git merge --ff-only <branch>` on the synchronized `master`. Reassess if a fast-forward fails. Verify ancestry and publish `master` only within the authorized scope.

## Archive before cleanup

Follow the [branch lifecycle](../../../docs/testing_and_merge_flow.md#9-分支管理规则). Verify `master` includes the entire task branch and matches every remote. Create an annotated tag at the recorded task tip. Never overwrite tags. Push only the authorized archive ref and verify its object and peeled commit on every remote. Keep branches on any failed prerequisite. Recheck each branch tip and use its exact lease for remote deletion, then `git branch -d` locally.

Report the commit, checks and gaps, per-remote results, archive and remaining branches as applicable. Leave [repository maintenance](../../../docs/testing_and_merge_flow.md#104-推送与清理) separate from `/git`.
