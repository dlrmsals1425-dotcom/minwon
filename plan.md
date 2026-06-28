# OpenRouter Parallel Agents Plan

## Goal

Run Pixel Agents with OpenRouter on a local machine and evolve it into a parallel agent workspace.

The first useful version lets a person enter one natural-language goal, split that goal into non-overlapping subtasks, run multiple OpenRouter workers concurrently, show each worker as a Pixel Agents character, collect their results, and wait for human approval.

## Current Decision Log

- Target runtime: local machine only.
- Primary AI gateway: OpenRouter. The model is selected at runtime.
- Task input: natural-language request from the user.
- Parallel model: multiple agents work on different parts of the same goal at the same time.
- Agent communication: agents should be able to exchange useful status, questions, and results through a shared local channel.
- Approval model: agents can propose completed work, but a human makes the final approval decision.
- File conflict policy: avoid assigning the same file to multiple agents whenever possible.
- Implementation order: write this plan first, then implement.

## Product Shape

Pixel Agents should become a local multi-agent control room:

1. The user enters a goal in natural language.
2. A coordinator analyzes the goal and creates a task plan.
3. The coordinator assigns subtasks to multiple OpenRouter worker agents.
4. Each worker runs in its own local session and reports status back to the server.
5. The UI shows each worker as a character with its current task, status, and blockers.
6. Workers publish artifacts such as notes, patches, changed files, test results, and questions.
7. The coordinator summarizes the final result.
8. The human reviews and approves, rejects, or asks for revisions.

This should start narrow. The MVP does not need autonomous merging, remote execution, GitHub automation, or perfect conflict resolution.

## MVP Scope

### Must Have

- OpenRouter provider and API client alongside the existing CLI providers.
- A local coordinator that can turn one natural-language goal into a small set of subtasks.
- A worker registry that tracks each OpenRouter worker request.
- Parallel launch of 2-4 OpenRouter workers.
- Per-worker working-directory or file-scope assignment to reduce overlap.
- Shared task state persisted under `~/.pixel-agents/`.
- UI visibility for worker status:
  - idle
  - planning
  - working
  - waiting
  - blocked
  - done
  - failed
- Human approval checkpoint before final changes are considered accepted.
- Basic transcript/log capture so the user can inspect what happened.

### Should Have

- Shared message board for coordinator-worker and worker-worker communication.
- Conflict warnings when two workers appear to touch the same file.
- Final summary grouped by worker and subtask.
- Test command capture per worker.
- Ability to cancel a running worker.

### Later

- Automatic patch merge and conflict resolution.
- Branch-per-agent workflows.
- GitHub issue or PR integration.
- Remote workers.
- Rich role templates such as planner, coder, reviewer, tester, designer.
- Autonomous task pickup from a board.
- Long-running memory across projects.

## Architecture Direction

The existing codebase already has the right high-level boundary:

- `core/` owns shared protocol and interfaces.
- `server/` owns runtime, providers, state, persistence, and HTTP/WebSocket transport.
- `webview-ui/` renders the office and user controls.
- `adapters/vscode/` owns VS Code-specific terminal management.

The OpenRouter work should preserve that layering.

## Proposed Components

### 1. OpenRouter Provider

Add an OpenRouter API coordinator under `server/src/` and register an `openrouter` provider.

Responsibilities:

- Identify OpenRouter worker requests.
- Normalize request activity into Pixel Agents status messages.
- Format tool/status labels for the UI.
- Provide read-only project tools to workers.
- Avoid leaking OpenRouter-specific details into `webview-ui`.

OpenRouter workers are observed directly because the local server owns every API request and tool call.

### 2. Parallel Coordinator

Add a server-side coordinator that owns one user goal and many worker tasks.

Suggested location:

- `server/src/parallel/coordinator.ts`
- `server/src/parallel/taskStore.ts`
- `server/src/parallel/types.ts`

Responsibilities:

- Accept a natural-language goal.
- Create a task graph:
  - task id
  - title
  - description
  - suggested files or directories
  - dependencies
  - assigned worker
  - status
- Keep tasks small enough for independent workers.
- Avoid assigning overlapping file scopes.
- Track worker outputs and blockers.
- Produce a final review packet for the human.

The first splitter can be simple and rule-based. A later version can ask a planner model to produce structured JSON.

### 3. Worker Sessions

Each worker should have:

- stable worker id
- agent id for Pixel Agents display
- assigned task id
- working directory
- allowed file scope
- status
- transcript path
- output artifacts
- last heartbeat

For the first local MVP, workers can run in separate terminal sessions or child processes depending on what is easiest to integrate with the existing terminal adapter.

### 4. Shared Message Board

Persist shared communication under `~/.pixel-agents/parallel/`.

Suggested files:

- `goals/<goal-id>/goal.json`
- `goals/<goal-id>/tasks.json`
- `goals/<goal-id>/messages.jsonl`
- `goals/<goal-id>/workers.json`
- `goals/<goal-id>/artifacts/<worker-id>/`

Message shape:

```json
{
  "id": "msg_...",
  "goalId": "goal_...",
  "from": "coordinator | worker:<id> | user",
  "to": "all | coordinator | worker:<id>",
  "type": "status | question | answer | artifact | blocker | review",
  "body": "message text",
  "createdAt": "ISO timestamp"
}
```

This gives agents a practical way to exchange information without requiring realtime peer-to-peer networking.

### 5. Human Approval

The approval checkpoint should be explicit.

At the end of a goal, the coordinator creates a review packet:

- original goal
- task list
- worker summaries
- files changed
- tests run
- known risks
- open questions
- suggested approval decision

The user can then approve, request changes, or reject. The system should not silently mark the goal complete.

## Protocol Additions

Add new message variants to `core/asyncapi.yaml`, then regenerate `core/src/messages.ts`.

Likely client-to-server messages:

- `startParallelGoal`
- `cancelParallelGoal`
- `approveParallelGoal`
- `rejectParallelGoal`
- `sendParallelMessage`
- `requestParallelGoalSnapshot`

Likely server-to-client messages:

- `parallelGoalStarted`
- `parallelGoalUpdated`
- `parallelTaskUpdated`
- `parallelWorkerUpdated`
- `parallelMessageAdded`
- `parallelApprovalRequested`
- `parallelGoalFinished`

Keep these generic enough that they are not OpenRouter-only. OpenRouter should be one provider, not the whole protocol.

## UI Changes

The UI should stay focused on managing active work, not explaining the feature.

Initial UI additions:

- Goal input in the existing control surface.
- Active goal panel.
- Task list with assignee, status, and file scope.
- Per-agent task label near the character or in the selected-agent detail view.
- Message/activity feed for the active goal.
- Approval view when all workers are done.

Avoid adding a landing page or large explanatory screen. The main screen should remain the office.

## File Conflict Strategy

MVP rule: prevent obvious overlap before launch.

- The coordinator should assign each task an expected file or directory scope.
- If two tasks request the same file, mark one as dependent or ask the user to split/approve overlap.
- Workers should report changed files.
- The coordinator should warn when changed files overlap unexpectedly.

Later strategies:

- branch per worker
- patch per worker
- structured merge queue
- reviewer agent for conflict analysis

## Implementation Phases

### Phase 0: Local Discovery

- Run the existing test suite to establish baseline health.
- Inspect current Claude provider and terminal launch paths.
- Verify OpenRouter authentication and chat-completion behavior.
- Decide which models support structured output and tool calling.

Exit criteria:

- A short implementation note documents the chosen OpenRouter request path.

### Phase 1: OpenRouter Provider Skeleton

- Add the OpenRouter API coordinator.
- Register OpenRouter in the provider registry.
- Support basic session identity and status formatting.
- Add tests for provider registration and event normalization.

Exit criteria:

- Pixel Agents can represent an OpenRouter request as an agent.

### Phase 2: Parallel Task Model

- Add shared types for goals, tasks, workers, messages, and approval state.
- Add persisted `TaskStore`.
- Add unit tests for task creation, updates, and persistence.

Exit criteria:

- Server can create and reload a parallel goal with multiple tasks.

### Phase 3: Coordinator MVP

- Add natural-language goal entry point.
- Implement a conservative task splitter.
- Assign non-overlapping file scopes where possible.
- Create worker records.

Exit criteria:

- A goal can be converted into 2-4 executable worker tasks.

### Phase 4: Worker Launch

- Launch multiple OpenRouter worker requests.
- Attach workers to task ids and agent ids.
- Capture worker status and transcript/log metadata.
- Add cancellation support.

Exit criteria:

- Multiple workers can run at the same time and appear separately in Pixel Agents.

### Phase 5: Shared Communication

- Add message board persistence.
- Let coordinator and workers append status, questions, blockers, and artifacts.
- Broadcast message updates to the UI.

Exit criteria:

- The user can see what each worker is doing and where it is blocked.

### Phase 6: Review and Approval

- Generate final review packet.
- Add approval/rejection messages.
- Keep final state pending until human action.

Exit criteria:

- A parallel goal ends in a human approval checkpoint.

### Phase 7: UI Polish

- Add active goal controls.
- Add task list and worker details.
- Add approval panel.
- Ensure standalone and VS Code surfaces remain consistent.

Exit criteria:

- The MVP is usable from the existing Pixel Agents office UI.

## Risks

- OpenRouter models vary in structured-output and tool-calling quality.
- Running multiple agents against one working tree can create file conflicts.
- Natural-language task splitting can produce vague or overlapping subtasks.
- Workers may need stronger sandboxing or branch isolation once they can edit files.
- UI complexity can grow quickly if task, worker, and message state are all shown at once.

## Near-Term Questions

- Should the first MVP target the standalone CLI, the VS Code extension, or both?
- Should worker sessions edit the same working tree, or should each worker get a temporary copy/branch?
- What is the preferred maximum number of parallel workers for the first version: 2, 3, or 4?
- Should the coordinator itself be a visible character in the office?
- Should the first task splitter be deterministic, model-driven, or hybrid?

## Recommended First Decisions

For the first implementation, choose:

- Surface: standalone CLI first, then VS Code.
- Workers: 2 parallel OpenRouter workers by default.
- Isolation: file-scope warnings first, branch/copy isolation later.
- Coordinator: server-side logical role, not a visible character yet.
- Task splitting: deterministic first pass, with room for model-driven planning later.

This keeps the first build small enough to finish while preserving the bigger vision.
