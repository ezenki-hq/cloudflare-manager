# Persistent State Pruner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. The user specified Sol for planning and will switch to Luna for implementation; wait for that switch before editing product code.

**Goal:** Deploy the separate state-pruner image as a persistent service that periodically prunes in Go.

**Architecture:** Retain the existing pruner binary, Docker target, and image configuration. Add a serial periodic loop and signal-driven shutdown to that binary, and move its installer entry from chronjobs into ordinary services.

**Tech Stack:** Go 1.25 standard library, existing Commander client and PendingStore, TypeScript/React installer, Vitest, Docker Buildx.

**Spec:** `docs/superpowers/specs/2026-11-15-persistent-state-pruner-design.md`

## Global Constraints

- Keep `ezenki/cloudflare-manager-state-ttl:latest`, the `state-ttl` Docker target, and existing image overrides and shared build tags/platforms.
- Keep scheduling in the separate pruner process; install no Deploy Commander chronjob or scheduler.
- Prune immediately after initialization, then every minute, serially with a 12-second timeout per pass. No unbounded catch-up queue.
- Keep initial configuration/identity failures fatal. Cleanup failures log safely and retry on the next tick.
- SIGINT/SIGTERM cancel pending work and stop successfully.
- Preserve the existing expired-state query, callback expiry enforcement, credential wiring, and manager HTTP lifecycle.
- Never log manager passwords, OAuth contents, or raw database errors/responses.
- Preserve the unrelated untracked `codex-exec.sh` and `docker-compose.codex.yml`.
- At implementation time use the worktree skill to select isolation. Report whether any implementation worktree was merged and offer merge if it remains unmerged.

## Review Focus

1. Cancellation during a blocked prune must return promptly without a failure exit (Task 1).
2. A failed prune followed by a healthy tick must produce a successful cleanup without process restart (Task 1).
3. Slow work and queued ticks must never cause concurrent passes or an unbounded backlog (Task 1).
4. Installer metadata must keep secret/connection wiring while removing chronjobs and runner role from the pruner (Task 2).
5. Existing scheduler deployments require teardown/reinstall guidance; do not claim a live migration was verified without running it (Task 3).

---

### Task 1: Make the pruner a persistent process

**Files:** Modify `backend/cmd/state-ttl/main.go` and `backend/cmd/state-ttl/main_test.go`.

**Interfaces:** Keep `run(ctx context.Context, getenv func(string) string, stdout io.Writer) error` as initialization and service lifecycle entry. Add a local `statePruner` interface with `Prune(context.Context, time.Time) (int, error)` and a testable `prunePeriodically(ctx context.Context, store statePruner, ticks <-chan time.Time, now func() time.Time, stdout io.Writer) error`. Production `run` owns a `time.NewTicker(time.Minute)` and stops it on exit. The helper performs an immediate pass and then consumes ticks serially. Tests supply ticks and fake stores; no minute-long sleeps.

- [ ] Replace the one-shot success test with tests proving immediate cleanup, another tick triggers another pass, and the process stays alive until cancellation. Synchronize fake stores and output access; use channels rather than concurrent unsynchronized `strings.Builder` reads.
- [ ] Add helper tests for a failed pass followed by a successful pass, cancellation while idle, cancellation propagated into a blocked `Prune`, no overlap when ticks arrive during a blocked pass, and a fresh current-time value for each deletion. Give asynchronous tests bounded deadlines so failures cannot hang the suite. Retain configuration/wrong-manager coverage and assert zero prune calls when identity verification fails.
- [ ] Assert success prints only the count and failure output uses a fixed message even when the fake returns a secret-bearing error. Replace the old expectation that database failure immediately ends `run`. An output writer failure may return an error; context cancellation returns nil.
- [ ] Run `cd backend && go test ./cmd/state-ttl -count=1`; confirm the new behavior fails before implementation.
- [ ] Implement the helper with a 12-second child context per pass, safe success/failure messages, serial execution, and cancellation checks before starting more work. In `run`, retain credential and identity validation, create the store, own the ticker, and delegate to the helper. Treat cancellation during initialization as a clean stop too.
- [ ] In `main`, use `signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)`, stop notification on return, and avoid `os.Exit` until deferred cleanup has executed. Keep non-cancellation initialization errors nonzero.
- [ ] Run `cd backend && go test ./cmd/state-ttl ./internal/auth -count=1` and `go test -race ./cmd/state-ttl -count=1`; require pass. Review cancellation and timeout paths.
- [ ] Commit the two Go files with `feat: run state pruner as a persistent service`.

### Task 2: Install the pruner as an ordinary service

**Files:** Modify `installer/src/installer.ts`, `installer/src/installer.test.ts`, and `installer/src/InstallApp.test.tsx`.

**Interfaces:** `InstallInput` and `buildInstallRun` keep their public types. Produced metadata contains `services["oauth-state-ttl"] = { image, connections, environment }` using the existing values and no `chronjobs` property. Keep `VITE_STATE_TTL_IMAGE` and all existing image validation.

- [ ] Change installer tests to require the normal pruner service with the configured image, exact Commander connection and secret reference, and no runner role, timer, command override, or chronjobs metadata. Preserve existing backend service, hook, redirect, and image-validation assertions.
- [ ] Change the install UI test to inspect `metadata.services["oauth-state-ttl"].image` and assert `metadata` has no `chronjobs`.
- [ ] Run `cd installer && npm test -- --run src/installer.test.ts src/InstallApp.test.tsx`; confirm the service assertions fail.
- [ ] Move the existing pruner declaration into `services` and remove the chronjobs block. Add no JWT dependency or unrelated deployment options.
- [ ] Run `cd installer && npm test -- --run` and `npm run build`; require pass.
- [ ] Commit these installer files with `feat: install persistent OAuth state pruner service`.

### Task 3: Document and verify the lifecycle

**Files:** Modify `README.md`; retain `Dockerfile`, `build.sh`, and `tests/build.test.sh` unless verification identifies a concrete defect.

**Interfaces:** No new runtime interfaces. The current two-image build and override variables continue working.

- [ ] Replace current README claims about one-shot execution, per-minute container launches, and scheduler prerequisites with the persistent-service lifecycle. Describe startup cleanup, one-minute internal ticks, safe failure/retry behavior, shutdown, and the existing credentials. Update the `VITE_STATE_TTL_IMAGE` description.
- [ ] Update live verification steps to check a stable pruner container across multiple passes, expired-only deletion, failure recovery, and normal teardown. Explain that an existing installation using chronjobs should be torn down and reinstalled so the old scheduler is removed. Do not edit the runner integration contract or rewrite historical plans.
- [ ] Run `cd backend && go test ./...` and `go vet ./...`; run `cd installer && npm test -- --run` and `npm run build`; run `bash tests/build.test.sh` from the repository root and `git diff --check`. Reuse successful checks from Tasks 1–2 if nothing affecting them changed. Record actual results; no real image push is required.
- [ ] If a local deployment environment is available, verify one pruner container performs multiple passes and stops on teardown. Otherwise explicitly report these live checks as unverified; do not invent deployment evidence.
- [ ] Commit README with `docs: explain persistent state pruning service`. Follow verification and branch-finishing skills, report worktree/merge status, and offer merge if unmerged. Do not publish images or deploy as part of this change.

## Handoff and self-review

The user approved the separate persistent-service architecture. Immediate startup cleanup and retry defaults are documented above for review. Runtime, installer, logs, concurrency, and teardown requirements are covered by the three tasks; public installer/image interfaces remain stable. Execute in this session after the user switches to Luna. Implementation is not started and no implementation worktree has been created by this plan.
