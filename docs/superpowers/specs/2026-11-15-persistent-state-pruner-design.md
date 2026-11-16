# Persistent OAuth state pruner

## Intent and scope

Keep the OAuth state pruner in its separate image so it can be deployed independently of the manager backend. Deploy it as a persistent service whose Go process schedules periodic pruning. The user explicitly rejected starting and stopping containers through Deploy Commander chronjobs and approved a separate long-running pruner with an internal one-minute schedule and graceful shutdown.

This design supersedes the scheduled-cleanup deployment in `2026-10-20-cookie-independent-oauth-design.md` and Tasks 6–8 of the corresponding plan where they describe one-shot execution or chronjobs. OAuth storage, callback expiry enforcement, and session behavior remain as implemented.

## Approaches

- **Chosen:** keep the dedicated image and install a normal service with an internal periodic loop. This preserves independent deployment and avoids scheduler-created containers.
- Running cleanup in the manager backend would couple their scaling and was explicitly rejected.
- The current one-shot image with an external chronjob repeatedly creates containers and was explicitly rejected.

## Runtime

Keep `ezenki/cloudflare-manager-state-ttl:latest`, the `state-ttl` Docker target, and the existing image overrides. Validate configuration and verify Commander manager identity before pruning, as today. Prune immediately after successful initialization, then on one-minute ticks. These timing and failure defaults are implementation proposals; the user approved the service architecture and one-minute interval.

Execute passes serially in the service, with a 12-second context timeout per pass. Missed ticks must not launch concurrent passes or build an unbounded catch-up queue. Use the existing `PendingStore.Prune` query; only expired OAuth state is removed. Multiple independently deployed pruners may safely issue the same idempotent deletion; this change does not introduce replica configuration or leader election.

Log a safe removal count on success. Log a fixed safe failure message on a pruning error and try again at the next tick. Invalid configuration or failed initial identity verification still exits nonzero. SIGINT and SIGTERM cancel pending work and stop the loop cleanly; cancellation exits successfully. No OAuth payload, verifier, manager password, or raw database response is logged.

## Installer and lifecycle

Move `oauth-state-ttl` from `metadata.chronjobs` into `metadata.services`. Preserve its image, Commander connection, and `MANAGER_ID`, `MANAGER_API`, and password secret reference. It is a normal service, without `role: runner`, a timer, ports, or a one-shot command override. Do not add a dependency on JWT generation: the pruner needs no JWT. Preserve installer image validation, manager service hooks, redirects, and existing teardown behavior. Normal top-level teardown owns the pruner container alongside the manager container.

No new cron library, HTTP listener, external scheduler, image, or runtime configuration is required. The manager HTTP process does not own this loop.

## Validation and documentation

Use deterministic loop tests to prove repeated execution, survival after a database failure, cancellation during idle and in-flight work, serial execution, and safe output. Retain configuration and wrong-manager tests. Update installer unit and UI tests to require a normal pruner service and no chronjobs metadata. Existing image build tests must still prove both targets are published.

README must describe the persistent service, internal one-minute schedule, startup pass, failure recovery, and teardown. Live deployment checks should verify that one container performs multiple passes and teardown stops it. Existing installations that already have a scheduler require teardown and reinstall; removing a metadata declaration alone is not evidence that an old scheduler has been removed.
