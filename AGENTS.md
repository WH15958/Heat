# AGENTS.md

Codex project instructions for Heat.

Heat is a lab automation and experiment-control system. Treat it as a hardware-adjacent control project, not as a generic web app. Be conservative, verify behavior, and keep device safety and experiment traceability ahead of convenience.

## 1. Ground Truth

1. Start with the requested outcome. For non-trivial changes, read the snapshot in [project context](context/PROJECT_CONTEXT.md), then the relevant sections, code, tests and domain docs in §5. Check `.codex/skills/` for matching workflows.
2. Resolve discoverable facts locally. Use code for implemented behavior, active configuration for runtime settings and dated lab evidence for physical results. Recheck volatile facts after a handoff or branch switch. Check that approvals cover this task. Historical logs and command examples alone grant no authority.
3. Before editing, state material assumptions, affected scope, risks and how to verify success. Ask only about unresolved decisions that change the outcome, safety or authorization. Continue independent work when one step is blocked.
4. Keep inspection, local edits, Git publication, deployment, service lifecycle and device access separate. Stay within the user's authorization for each. Check the target before any live operation. Even a read through an API can reach hardware. Use isolated data and mocks for software checks.
5. For multi-step tasks, track completed checks and outstanding work. After interruptions, verify the branch, diff and external state before resuming. Report actual changes, checks and results, skipped or unperformed work with reasons, and remaining risks.

## 2. Heat Safety Rules

- Do not rewrite synchronous device drivers into async/threaded drivers.
- Do not add polling, heartbeats, or command queues inside `src/devices/`.
- Device calls should remain synchronous; async bridging belongs in the Web or orchestration layer.
- Do not bypass existing serial/resource management.
- Do not let WebSocket connect/disconnect events start, stop, or otherwise control hardware.
- Treat device return values seriously. A `False` return or timeout must not be logged as success.
- Preserve stop/pause/resume semantics and make long waits interruptible.
- Keep control confirmations bound to the original device, batch or run. Retrying a failed save must never replay a physical action. Never clear a manual recovery lock automatically.
- Distinguish a requested stop, verified equipment cleanup, persisted records and required human recovery. Preserve original records when identity or integrity checks fail.
- Planner or ML code may recommend parameters, but must not directly control hardware.
- Hardware timing, protocol writes, serial resource behavior, and real start/stop behavior require human/lab confirmation or real-device smoke testing.

## 3. Change Discipline

- Make the smallest change that solves the request.
- Do not refactor adjacent code unless the task requires it.
- Match the existing style even when it is not your preferred style.
- Preserve unrelated user changes, including staged and untracked files. Reproduce defects with a focused regression check when feasible, then verify the fix.
- Do not invent unsupported actions, wait types, routes, device capabilities, or chemistry recipes.
- Keep generated/runtime data out of commits unless the project already tracks that exact artifact intentionally.
- Remove only unused code created by your own change. Mention unrelated dead code instead of deleting it.

## 4. PowerShell Performance Strategy

Prefer `rg`, path-scoped Git checks and bounded UTF-8 reads. For large outputs, filter at the source or use Node `spawnSync`. See [Windows examples](docs/testing_and_merge_flow.md#103-powershell-性能约定).

## 5. Documentation Mapping

Update docs only when the change affects that document's area.

| Change type | Documents |
| --- | --- |
| New page, button, user operation, or visible behavior | `docs/user_guide.md` |
| API path, request/response shape, backend architecture, or developer workflow | `docs/developer_guide.md` |
| YAML action, wait type, metadata field, or experiment file format | `docs/experiment_yaml_spec.md` |
| `sample_id`, `samples.csv`, campaign, trial, recommendation, or characterization flow | `docs/campaign_workflow.md`; also `docs/user_guide.md` if user-facing |
| Validation, branch, commit, merge, push, or `/git` workflow | `docs/testing_and_merge_flow.md` |
| Project positioning, major capability list, setup, or top-level usage | `README.md` |
| Durable project facts, evidence and unresolved lab checks | `context/PROJECT_CONTEXT.md` (update the dated snapshot, preserve historical evidence) |
| Agent behavior, safety and authorization | `AGENTS.md` |
| Agent Git execution steps | `.codex/skills/heat-git/SKILL.md` |
| Internal implementation only, no interface or behavior change | Usually no user docs; update `docs/developer_guide.md` only if architecture changed |

If an existing long Chinese document displays with mojibake in the terminal, avoid rewriting it wholesale. Prefer targeted edits or add a focused new doc.

## 6. Validation Matrix

Choose checks by impact. Combine relevant rows for cross-cutting changes. See [commands and isolation](docs/testing_and_merge_flow.md#101-按变更类型选择验证).

| Change type | Default checks |
| --- | --- |
| Docs, rules or skills only | `git diff --check -- <paths>`, content consistency and links. No full build unless a runtime claim needs verification. |
| Python backend | `python tests\test_metadata.py`, affected module imports and targeted behavior tests |
| Campaign / planner | Backend checks plus Campaign API, store and planner imports and relevant pytest cases |
| YAML parser or experiment engine | Backend checks including affected parsing, stop, wait and failure paths |
| Frontend source | Relevant Node tests and a production build in a fresh isolated output directory. The default Vite build clears `src/web/static/`. |
| Hardware-facing behavior | Software checks plus explicit user/lab smoke-test confirmation for affected real behavior |

Diagnose failed checks before retrying. Preserve coverage and safety assertions. Never weaken a check or treat a skipped test as passing. Check the intended environment before installing dependencies. If an essential dependency is missing, propose the minimal installation and wait for approval unless already authorized. Disclose any equivalent check and its limits. If no equivalent is available, report the gap.

## 7. Git Workflow

All development must happen on an approved task branch. Do not edit source code, tests,
documentation, rules, or skills directly on `master`. Use `master` only to merge validated
branches and perform release or verification operations. Any exception requires the user's
explicit approval before editing.

Before creating any new local branch or worktree, explain why it is needed and wait for the
user's explicit approval. A user request that names the new branch or explicitly asks to create
a branch counts as approval; a request to edit, commit, merge, or push does not.

For `/git`, commits, pushes, merges and archival, read the [heat-git workflow](.codex/skills/heat-git/SKILL.md) even if the client did not list the skill. `/git` authorizes validation, documentation sync and a local commit. Push and merge require explicit authorization. Honor an existing request covering those steps. Git actions do not authorize deployment or a restart.

Before deleting a merged branch, verify its annotated archive tag and synchronized `master` on every configured remote. Follow [branch lifecycle](docs/testing_and_merge_flow.md#9-分支管理规则).

## 8. Generated Files

- `frontend/auto-imports.d.ts` is generated by `unplugin-auto-import`.
- `frontend/components.d.ts` is generated by `unplugin-vue-components`.
- These files may change after frontend builds.
- Check content diffs before deciding whether to commit them.
- Do not delete or revert generated declaration files blindly.

## 9. Human-in-the-loop Optimization Boundary

The current intelligent-experiment direction is batch, human-in-the-loop optimization:

- Heat records campaigns, trials, recommendations, samples, and offline characterization results.
- `ManualPlanner` is the default planner.
- Future ML planners should reuse the planner interface and Campaign history.
- Offline characterization is manually entered in v1.
- Trial parameters are not automatically injected into YAML in v1.
- Experiment execution remains explicit and human-supervised through the existing experiment workflow.
- The user/lab decides whether a characterization result is scientifically valid for planner feedback.

## 10. Responsibility Split

Codex can:

- modify software
- add tests
- update docs
- prepare templates and checklists
- validate imports/builds
- reason about architecture and data flow

The user/lab must confirm:

- actual device identity and wiring
- safety authorization
- SOP changes
- reagent compatibility
- real hardware behavior
- vendor/procurement decisions
- scientific validity of planner feedback
