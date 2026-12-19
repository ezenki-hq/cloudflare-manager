# Cloudflare API Connection Blocks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Provide installable Cloudflare API consumer blocks for React, Vue, Svelte, and Angular, using manager-supplied requests when the optional `request` parameter exists and user selection when it is omitted.

**Architecture:** A framework-independent core owns the canonical contracts, request drafts, resource discovery, authorized connection validation, parameterized owner invocation, and selection lifecycle. Four thin adapters render the same behavior through their framework SDK. Everything specific to the feature lives in a self-contained npm workspace under `connection-blocks/`; the existing frontend consumes the core contract through a local package dependency.

**Tech Stack:** TypeScript; Manager SDK core and framework adapters 1.1.0; installer interface 0.9.0; React 19; Vue 3.5; Svelte 5; Angular 21; Vitest and real framework test/render tools; Vite, vue-tsc, svelte-package/svelte-check, ng-packagr/ngc.

**Spec:** [Approved design](../specs/2026-12-18-cloudflare-api-connection-blocks-design.md). Read both documents before implementation.

## Global Constraints

- Planning is in Sol. Implementation must wait for the user to switch to Luna after the implementation plan is ready.
- Every user question is blocking: stop all work immediately after asking and wait for the response.
- Use Superpowers and jcodemunch; before changing existing contracts, use jcodemunch impact analysis and inspect the actual source and tests.
- Everything specific to the consumer feature, including package tooling, lockfile, tests, examples, and its README, belongs under `connection-blocks/`. Necessary owner integration and repository documentation updates are the exceptions described in the spec.
- `request?: CloudflareApiConnectOptions`: supplied means manager settings; omitted or `undefined` means user selection. No mode prop or `"prompt"` sentinel. Invalid supplied values fail validation without fallback.
- Use Manager SDK core/adapters 1.1.0 and installer interface 0.9.0 as the tested baseline. Framework peers: React `^19.0.0`, Vue `^3.5.0`, Svelte `>=5.20.0 <6`, Angular core/common `^21.0.0`.
- Keep framework runtimes and external SDKs out of library bundles. Use compatible TypeScript tooling inside this workspace; Angular 21 requires its supported compiler range rather than inheriting frontend TypeScript 7.
- Publishable names: `@ezenki/deploy-commander-cloudflare-api-connection-{core,react,vue,svelte,angular}`; initial version `0.1.0`. Root workspace is private.
- The consumer owns its `wire`; a block never creates or ends it. Use the SDK/installer-interface transport and the owner's existing `connect` contract.
- One controlled selection, `{ connectionIds: readonly string[] }`. Default `autoSelectSingleConnection` is true. Remove clears selection without deleting or revoking anything.
- No Cloudflare OAuth, catalog/inventory API calls, token issuance, or revocation in consumer packages. No S3 block or change to the S3 schema. No npm publication or live destructive operations.
- Keep tokens and private config out of UI state, emitted events, logs, browser storage, and error text. Preflight may return freshly read credentials for immediate use.
- Continue an approved implementation until every task is implemented and verified or a genuine blocker stops progress. Keep this checklist and evidence current across interruptions. Compare the entire implementation against the approved plan before declaring completion.
- No implementation worktree exists. If one is used, follow the worktree skill, report whether it was merged, and offer a merge option if unmerged.

## Review Focus

1. A supplied request becomes `undefined`, becomes invalid, or changes while the owner is open: only the current context can select a result; invalid supplied settings never unlock user entry. Pin in Tasks 3 and 4.
2. The parent changes its controlled selection while a child interface or hydrated-ID read is pending: a late result cannot overwrite that newer choice. Pin in Task 4.
3. Expiration passes while the form is open or a previously usable connection reaches its expiry: revalidate at Create/preflight rather than relying on initial validation. Pin in Tasks 2–4.
4. A list page repeats IDs, makes no progress, or disagrees with its offset/total: stop with a safe error rather than looping or presenting ambiguous choices. Pin in Task 2.
5. Packages build in the workspace but rely on hoisted dependencies, missing declarations, or framework metadata: installation and actual consumer builds must pass outside the workspace. Pin in Tasks 5–9.

## Repository Facts and File Boundaries

- Current owner request/connection contracts are in `frontend/src/cloudflare-api-contracts.ts`. Its request parser is used by `registrations.ts` and `CloudflareApiConnectView.tsx`; its connection parser is also used by revocation and API management. Keep the compatibility re-export.
- `frontend/src/registrations.ts` registers an external resource with type `cloudflare-api`, name `Cloudflare API`, no public capability labels, and private `connect` action metadata. Consumers cannot read that private registration to establish eligibility.
- The owner writes external connections with matching `connection` and `config` IDs, manager IDs, and resource IDs. `config.metadata` is the flat versioned contract, not `config.metadata.metadata`.
- SDK 1.1.0 `ConnectionSection` and `createConnectionConsumerActions().requestConnection()` hardcode the generic provider envelope. The SDK exports `createConnectionSelectionController(actions, onStateChange)` so custom consumer actions can reuse selection logic. Its pending-create path does not itself guard every reconfiguration: the feature controller must invalidate obsolete sessions.
- `frontend/package-lock.json` is tracked. Its independent install/build must continue to work after a documented core-only build.
- `connection-blocks/packages/core/src/`: `contracts.ts` (canonical schema), `draft.ts` (editable request model), `validation.ts` (eligibility and detail validation), `consumer.ts` (RPC and invocation), `controller.ts` (lifecycle), `types.ts` (public block API), `index.ts` (exports).
- `connection-blocks/packages/{react,vue,svelte}/src/`: framework block, request form, and index. Angular uses `src/lib/` and `src/public-api.ts` for ng-packagr.
- `connection-blocks/tests/`: recording-wire fixtures and contract/draft/consumer/controller tests; adapter tests sit beside their components. `connection-blocks/examples/`: real packed-package consumer examples. `connection-blocks/scripts/`: packaging and smoke verification.

## Shared Interfaces

Use these names consistently across tasks. All public state contains only sanitized summaries and nonsecret requests.

```ts
type CloudflareApiConnectionBlockData = { readonly connectionIds: readonly string[] };
interface CloudflareApiConnectionBlockOptions {
  request?: CloudflareApiConnectOptions;
  resourceId?: string;
  autoSelectSingleConnection?: boolean;
  data: CloudflareApiConnectionBlockData;
  onDataChange(next: CloudflareApiConnectionBlockData): void;
}
type CloudflareApiConnectionBlockProps = CloudflareApiConnectionBlockOptions & {
  wire: Wire; title?: string; description?: string;
};
interface ApiRequestDraft {
  accountId: string;
  expiresAt: string;
  policies: ApiPolicyDraft[];
}
interface ApiPolicyDraft {
  permissionGroups: { kind: "id" | "name"; value: string }[];
  scopeType: "account" | "zone" | "r2-bucket";
  scopeMode: "owner" | "exact" | "all";
  zoneIds: string[];
  buckets: { name: string; jurisdiction: Jurisdiction }[];
}
interface CloudflareApiBlockState extends ConnectionSelectionState {
  userSupplied: boolean;
  draft: ApiRequestDraft;
  requestSummary?: CloudflareApiConnectOptions;
  validationErrors: readonly string[];
  pending: boolean;
  canCreate: boolean;
}
interface CloudflareApiBlockController {
  configure(options: CloudflareApiConnectionBlockOptions): void;
  setDraft(draft: ApiRequestDraft): void;
  chooseResource(resourceId: string): void;
  select(connectionId: string): void;
  remove(connectionId: string): void;
  create(): Promise<void>;
  retry(): Promise<void>;
  dispose(): void;
}
```

`ConnectionSelectionState`, `ConnectionConsumerActions`, summaries, `Wire`, and `SectionStatusState` are existing SDK/interface types. Re-export the block data/request/options types from every adapter; do not leak a framework-specific event shape into the shared API. Framework event spellings are specified below.

---

### Task 1: Canonical Contract Package and Independent Owner Build

**Files:** Create `connection-blocks/{package.json,package-lock.json,tsconfig.base.json,vitest.config.ts}`, `connection-blocks/packages/core/{package.json,tsconfig.json,src/contracts.ts,src/index.ts}`, `connection-blocks/tests/contracts.test.ts`; modify `frontend/src/cloudflare-api-contracts.ts`, `frontend/package.json`, `frontend/package-lock.json`, `.gitignore`; create `frontend/.npmrc` if needed for copying local file dependencies. Preserve `frontend/src/cloudflare-api-contracts.test.ts` as regression coverage.

**Interfaces:** Produces the unchanged `CloudflareApiConnectOptions`, `PermissionSelector`, `ApiScopeRequest`, `CloudflareApiConnection`, `ApiPermissionPolicy`, `ApiAuthorizedResource`, `parseCloudflareApiConnectOptions(value: unknown): CloudflareApiConnectOptions`, `parseCloudflareApiConnection(value: unknown): CloudflareApiConnection`, and `Jurisdiction = "default" | "eu" | "us" | "fedramp"`. Export the schema from the package root and a `./contracts` subpath so owner imports do not initialize consumer code.

- [x] **Step 1: Establish the core package/test harness and add failing package-import contract tests.** RED observed: package entry unresolved before the core build. Test covers omitted scope identities, distinct policies, unknown fields, wildcard+explicit rejection, duplicate selectors, and returned connection contract.
- [x] **Step 2: Extract the canonical schema without changing accepted input/output.** Moved parser/types into core contracts with shared jurisdiction type; frontend module re-exports the `./contracts` package subpath.
- [x] **Step 3: Implement reproducible build and local dependency installation.** Added core-only workspace scripts/dependency and ignore rules; frontend local package uses install-links for independent runtime resolution.
- [x] **Step 4: Verify package schema and owner regression behavior.** `npm --prefix connection-blocks run build:core` PASS; `npm --prefix connection-blocks run test:core -- tests/contracts.test.ts` PASS (3 tests); `npm --prefix connection-blocks run typecheck:core` PASS; `npm --prefix frontend ci --install-links=true` PASS; `npm --prefix frontend test -- --run` PASS (16 files, 133 tests); `npm --prefix frontend run build` PASS.
- [x] **Step 5: Commit the contract extraction and build integration.**

### Task 2: Authorized Discovery, Connection Validation, and Deployment Preflight

**Files:** Create `connection-blocks/packages/core/src/{types.ts,validation.ts,consumer.ts}`, `connection-blocks/tests/{wire-fixture.ts,consumer.test.ts,validation.test.ts}`; update core exports.

**Interfaces:** Consumes Task 1 contracts. Produces `isCloudflareApiResource(resource: ResourceSummary, consumerManagerId: string, resourceId?: string): boolean`, `createCloudflareApiReadActions(wire: Wire): Pick<ConnectionConsumerActions, "getResources" | "getConnections" | "getConnection">`, and `preflightCloudflareApiConnection(wire: Wire, connectionId: string, resourceId?: string): Promise<{ resource: ResourceSummary; connection: ConnectionSummary; credential: CloudflareApiConnection }>`. Implement public block types from Shared Interfaces as needed by later tasks. The complete consumer actions object is introduced in Task 3 so this task does not need unfinished invocation methods.

- [x] **Step 1: Add recording-wire tests and prove they fail before implementation.** RED observed: five consumer/preflight assertions failed because exports did not exist. Tests use a recording installer-interface wire and valid owner contract fixtures.
- [x] **Step 2: Implement scoped reads and eligibility.** Added strict type/name/external/owner/pin filters, consumer/resource scoped pagination, and offset/progress/duplicate identity checks.
- [x] **Step 3: Implement fresh preflight and sanitize selector outputs.** Every preflight reads current manager, authorized detail, and linked resource; validates identities and current credential usability. Lists expose allowlisted summaries only; preflight errors are generic and secret-safe.
- [x] **Step 4: Verify focused tests and core typecheck.** `npm --prefix connection-blocks run build:core`, full `npm --prefix connection-blocks run test:core` PASS (3 files, 9 tests), `npm --prefix connection-blocks run typecheck:core` PASS. Repeated expired preflight confirms fresh reads; safe errors are checked for token leakage.
- [x] **Step 5: Commit authorized reads/preflight.**

### Task 3: Optional Request Selection, Structured Drafts, and Owner Invocation

**Files:** Create `connection-blocks/packages/core/src/draft.ts`, `connection-blocks/tests/{draft.test.ts,invocation.test.ts}`; extend `consumer.ts`, `types.ts`, and exports.

**Interfaces:** Produces `createApiRequestDraft(): ApiRequestDraft`, `parseApiRequestDraft(draft: ApiRequestDraft): CloudflareApiConnectOptions`, `changeApiPolicyScope(policy: ApiPolicyDraft, scopeType: ApiPolicyDraft["scopeType"], scopeMode: ApiPolicyDraft["scopeMode"]): ApiPolicyDraft`, and `createCloudflareApiConsumerActions(wire: Wire, getRequest: () => CloudflareApiConnectOptions): ConnectionConsumerActions`. Compose Task 2's read actions with `requestConnection(resourceId)`; `getRequest()` must return a fresh validated snapshot or throw a safe validation error. The required SDK `deleteConnection` method rejects with a safe message directing users to owner-managed revocation; never expose a delete control or issue deletion RPCs.

- [x] **Step 1: Add failing draft and recording-interface tests.** RED observed: all seven cases initially failed because draft and consumer action exports did not exist. Tests cover default draft, multi-policy exact scopes, scope transitions, invalid selectors, exact connect envelope, verified created response, cancellation/forged owner, and validation before invocation. Principal assertions:

  ```ts
  expect(createApiRequestDraft()).toMatchObject({
    accountId: "", expiresAt: "",
    policies: [{ permissionGroups: [{ kind: "name", value: "" }], scopeType: "account" }],
  });
  expect(opened.metadata).toEqual({ action: "connect", resource: resourceId, metadata: validatedRequest });
  expect(cancelled).toEqual({ kind: "cancelled" });
  ```

  Cover account, zone and R2 bucket drafts; ID/name permission selectors; owner-selected/exact/all modes; all four jurisdictions; policy add/remove; exact item lists; no implicit wildcard; request limits; blank/invalid fields; future UTC expiration; and preserving policy separation. Completion cases: wrong responding owner/resource, unknown result kind/extra result fields, inaccessible or mismatched returned ID, invalid detail, explicit cancellation, and failed close. Run these tests and observe missing behavior failures.
- [x] **Step 2: Implement nonsecret draft conversion and scope transitions.** Added immutable scope changes and canonical parsing with omitted optional values and preserved separate policies.
- [x] **Step 3: Implement the exact owner invocation and verified result.** Revalidates resource and current request before opening; checks owner identity and exact result fields. Created results must appear in consumer-scoped reads and pass fresh detail validation. Delete action rejects with an owner-revocation message.
- [x] **Step 4: Verify request time and secret boundaries.** `npm --prefix connection-blocks run build:core`, full `npm --prefix connection-blocks run test:core` PASS (5 files, 16 tests), and `npm --prefix connection-blocks run typecheck:core` PASS. Invalid requests do not open the owner; returned results contain no token.
- [x] **Step 5: Commit request/draft/invocation support.**

### Task 4: Shared Block Controller and Stale Result Guards

**Files:** Create `connection-blocks/packages/core/src/controller.ts`, `connection-blocks/tests/controller.test.ts`; complete `types.ts` and public exports.

**Interfaces:** Produces `createCloudflareApiBlockController(wire: Wire, onStateChange: (state: CloudflareApiBlockState) => void): CloudflareApiBlockController`, using the Shared Interfaces methods. Consumes Tasks 2–3 actions/draft helpers and SDK `createConnectionSelectionController`.

- [x] **Step 1: Add failing observable controller tests.** RED observed: both controller tests failed before controller export existed. Cover omitted/user mode, supplied read-only summary, invalid supplied request without fallback, and invalid initial draft while resource discovery still works.
- [x] **Step 2: Implement controller state and request validity.** Added SDK selection controller binding with one selected ID, default auto-selection, optional request mode based only on `undefined`, schema validation, pending duplicate prevention, draft retention, retry, and lifecycle disposal.
- [ ] **Step 3: Add deferred race tests and observe failure before guards.** Test `ignores_hydration_after_pin_change`, `ignores_child_after_request_change`, `ignores_child_after_request_omitted_or_invalidated`, `preserves_parent_selection_changed_during_create`, `ignores_old_wire_results_after_dispose`, `keeps_single_child_open_across_reconfigure`, and `does_not_erase_remove_suppression_on_equivalent_rerender`. Assert no obsolete callback/event, no second owner open, no credential in serialized states, and pending/loading recovers after child completion or read error.
- [x] **Step 4: Implement session invalidation and safe status.** Material request, pin, or selected-ID changes dispose and replace the SDK session; generation checks prevent obsolete reads from emitting. The outer controller gate prevents duplicate opens and locks user edits while pending. Selection state only contains verified sanitized summaries.
- [x] **Step 5: Verify core behavior and build.** `npm --prefix connection-blocks run build:core`, full core test suite PASS (6 files, 19 tests), `npm --prefix connection-blocks run typecheck:core` PASS, and `git diff --check` PASS. Commit lifecycle controller.

### Task 5: React Adapter and Request Form

**Files:** Create `connection-blocks/packages/react/{package.json,tsconfig.json,vite.config.ts,src/CloudflareApiConnectionBlock.tsx,src/CloudflareApiRequestForm.tsx,src/index.ts,src/CloudflareApiConnectionBlock.test.tsx}`; extend workspace scripts/lockfile.

**Interfaces:** Exports `CloudflareApiConnectionBlock(props: CloudflareApiConnectionBlockProps)` and shared types. The internal request form consumes `{ draft: ApiRequestDraft; disabled: boolean; errors: readonly string[]; onChange(next: ApiRequestDraft): void }`. Dependencies are the shared core, React 19, installer interface, and React SDK 1.1.0; no framework is bundled.

- [x] **Step 1: Add failing real React interaction tests.** RED observed: component import failed before implementation. Tests cover omitted request user form, supplied read-only summary, and invalid supplied settings without fallback.
- [x] **Step 2: Implement thin controller binding and accessible UI.** Added a lifecycle-bound shared controller, SDK ConfigurationSection/SectionStatus, selection/removal/retry states, editable policy/selector/scope/expiry controls, validation messages, and read-only request summary.
- [x] **Step 3: Verify exports, interactions, declarations and build.** `npm --prefix connection-blocks run test:react` PASS (3 tests), `typecheck:react` PASS, `build:react` PASS. The package export resolves from dist and uses declared versioned core/SDK dependencies.
- [x] **Step 4: Commit the React adapter.**

### Task 6: Vue Adapter and Request Form

**Files:** Create `connection-blocks/packages/vue/{package.json,tsconfig.json,tsconfig.build.json,vite.config.ts,src/CloudflareApiConnectionBlock.vue,src/CloudflareApiRequestForm.vue,src/index.ts,src/CloudflareApiConnectionBlock.test.ts}`; extend workspace scripts/lockfile.

**Interfaces:** Same optional request and selection data; props omit `onDataChange` and emit `data-change(next: CloudflareApiConnectionBlockData)`. Internal form emits `change(next: ApiRequestDraft)`. Export component plus shared types. Use Vue 3.5, Vue SDK 1.1.0, Vite/plugin-vue, vue-tsc and Vue Test Utils.

- [x] **Step 1: Add failing Vue runtime tests.** Real mounted-component tests cover omitted/supplied/invalid requests, exact two-policy account/R2 scope invocation, and cancellation retaining the draft without emitting selection data.
- [x] **Step 2: Implement Vue bindings and equivalent controls.** Controller lifecycle/watch bindings use safe state only; editable fields live in `CloudflareApiRequestForm.vue`; Vue SDK `SectionStatus` is rendered.
- [x] **Step 3: Verify declarations and behavior.** `test:vue` PASS (4 tests), `typecheck:vue` PASS, `build:vue` PASS (ESM and component declarations).
- [x] **Step 4: Commit the Vue adapter.** Commit recorded in git history.

### Task 7: Svelte Adapter and Request Form

**Files:** Create `connection-blocks/packages/svelte/{package.json,tsconfig.json,svelte.config.js,vite.config.ts,src/CloudflareApiConnectionBlock.svelte,src/CloudflareApiRequestForm.svelte,src/index.ts,src/CloudflareApiConnectionBlock.test.ts}`; extend workspace scripts/lockfile.

**Interfaces:** Same `CloudflareApiConnectionBlockProps`; callback `onDataChange(next)` rather than a legacy Svelte dispatcher event. Internal form uses the same callback signature as React. Export the component and shared types, with Svelte package conditions/declarations and supported source output.

- [x] **Step 1: Add failing Svelte 5 interaction tests.** Real Svelte runtime tests cover omitted/supplied/invalid requests, edited two-policy account/R2 scope invocation, and cancellation retaining the draft.
- [x] **Step 2: Implement Svelte lifecycle/UI.** Svelte 5 runes/effects and teardown bind the shared controller; the SDK `SectionStatus`, shared request form and selection controls are rendered.
- [x] **Step 3: Verify library-specific outputs.** `test:svelte` PASS (4 tests), `typecheck:svelte` PASS (0 diagnostics), `build:svelte` PASS with component source and declarations.
- [x] **Step 4: Commit the Svelte adapter.** Commit recorded in git history.

### Task 8: Angular Adapter and Request Form

**Files:** Create `connection-blocks/packages/angular/{package.json,ng-package.json,tsconfig.lib.json,tsconfig.test.json,src/public-api.ts,src/lib/cloudflare-api-connection-block.ts,src/lib/cloudflare-api-connection-block.html,src/lib/cloudflare-api-request-form.ts,src/lib/cloudflare-api-request-form.html,tests/cloudflare-api-connection-block.test.mjs}`; extend workspace scripts/lockfile.

**Interfaces:** Standalone `CloudflareApiConnectionBlock` component, selector `dc-cloudflare-api-connection-block`; inputs `wire`, `data` required and `request`, `resourceId`, `autoSelectSingleConnection`, `title`, `description` optional; `dataChange` output typed to shared data. Internal form exposes draft/disabled/errors inputs and a typed change output. Export shared public types through `public-api.ts`.

- [x] **Step 1: Add failing Angular runtime/template tests.** A compiled Angular host exercises the real standalone component in TestBed/JSDOM: omitted request, supplied summary, invalid request without fallback, and owner cancellation retaining edited request state.
- [x] **Step 2: Implement standalone bindings and templates.** The standalone component uses SDK `ConfigurationSection`, `ConfigurationSectionBody`, and `SectionStatus`, with lifecycle disposal and a typed form output.
- [x] **Step 3: Verify partial compilation and real template usage.** `test:angular` PASS (3 tests), `typecheck:angular` PASS with strict templates, and `build:angular` PASS producing ng-packagr partial-compilation FESM and declarations.
- [x] **Step 4: Commit the Angular adapter.** Commit recorded in git history.

### Task 9: Packed Consumers, Documentation, and Full Verification

**Files:** Create `connection-blocks/README.md`, `connection-blocks/scripts/{pack.mjs,smoke.mjs}`, `connection-blocks/examples/{react,vue,svelte,angular}/` with framework `package.json`, compiler/build config and typed entry/component files. Keep the reproducible tooling versions in the workspace lockfile; generate smoke-install lockfiles in temporary consumers rather than committing locks with temporary tarball paths. Modify workspace scripts, `README.md`, `CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md`, and this plan's evidence/checklist.

**Interfaces:** Workspace commands: `npm run test:core`, `test:react`, `test:vue`, `test:svelte`, `test:angular`, aggregate `test`, aggregate `typecheck`, ordered `build` (core before adapters), `pack`, `smoke`, and aggregate `verify`. Each framework-specific build/typecheck script is also callable independently. `pack` writes JSON metadata mapping all five names to actual tarball paths in `.artifacts/`; `smoke` installs those artifacts into copied examples outside the repository/workspace.

- [ ] **Step 1: Add independent smoke examples and the smoke command entry point that fail before artifacts are built/packed.** Each imports the published adapter name and public stylesheet, uses the correct callback/event, and typechecks/builds both supplied and omitted request use. Vue/Svelte must compile their actual component files, and Angular must compile/link a real host template. Wrong shared event types should be caught by compilation; no ambient `any` shims for adapter modules. Run `npm --prefix connection-blocks run smoke` initially and require a clear missing-artifact failure.
- [ ] **Step 2: Implement artifact packing and isolated installs.** Build packages, pack core and each adapter (Angular from generated package output), and create temporary consumer copies. In each consumer, explicitly install the core tarball and only that framework's adapter tarball, along with declared peer/runtime dependencies. Do not depend on workspace paths, source aliases, inherited NODE_PATH, or installing unrelated frameworks to mask undeclared dependencies. Compile/build all four consumers. Check package tar listings and exports/declarations, including Svelte source, Angular metadata, and CSS imports. Use an actually separate temp directory so Node cannot find repository node_modules by walking parents; clean temp artifacts after completion or preserve a failure path for inspection. Do not publish.
- [ ] **Step 3: Write complete integration documentation.** Include install commands, supported versions, core-only owner install/build order, development/test/pack commands, all four framework examples for both optional-request behaviors, controlled state persistence, pinning, wire lifetime, default auto-selection/removal, explicit all-item scope requests, owner approval/cancellation, basic eligibility versus application-required grant checks, and owner-managed revocation. Show fresh preflight at Deploy, verify needed policies, and pass credentials through supported secret channels without console/browser-storage examples. Link the feature README from root README and the existing Cloudflare integration guide.
- [ ] **Step 4: Run and record aggregate local verification once the final changes are ready.** Run `npm --prefix connection-blocks ci`, `npm --prefix connection-blocks run verify`, `npm --prefix frontend ci`, `npm --prefix frontend test -- --run`, `npm --prefix frontend run build`, and `git diff --check`. `verify` must include every framework's meaningful runtime tests/typecheck/build and packed consumer smoke. Also verify the documented core-only installation path can build the owner without framework adapter tooling; use a temporary clean checkout/copy for that path if the full workspace installation would mask dependencies. Record commands, pass/fail counts and any limitations below. Fix failures; do not claim completion from partial adapter coverage.
- [ ] **Step 5: Audit the entire approved design and plan.** Map each spec section to completed task evidence; inspect the full diff for leftover `request="prompt"`, mode props, direct Cloudflare calls, accidental raw errors/config in UI state, unpublished source imports, generated artifacts in git, and implicit peer dependencies. Confirm no implementation task or verification remains unchecked unless a genuine blocker is documented. Add a live checklist: discover/pin resource, select existing connection, create with both request behaviors, cancel, remove selection, verify Deploy preflight and owner revocation. If no configured live Commander/Cloudflare environment exists, mark live verification unavailable; local completion must not imply a live check ran.
- [ ] **Step 6: Commit documentation/packaging and complete the execution handoff.** Suggested message: `test: verify packaged Cloudflare API connection adapters`. Follow the finishing/verification skill at execution time and report actual tests, material limitations, and worktree merge status. If a worktree is unmerged, offer merging; do not assume it was merged.

## Planning Self-Review

| Approved design requirement | Implementation coverage |
| --- | --- |
| Dedicated folder, independent workspace, canonical contracts, independent owner build | Task 1; clean install check in Task 9 |
| Public optional request API, single controlled selection, default auto-selection, Remove | Task 4; framework bindings in Tasks 5–8 |
| Read-only manager requests and structured user-selected policies/scopes/expiration | Task 3 and all adapter form tasks |
| Eligibility/pinning, scoped pagination, detail identity, metadata and time checks | Task 2 |
| Exact connect envelope, owner approval, authorized completion and cancellation | Task 3 |
| Safe state/errors, duplicate-create lock, stale reads/props/selection and disposal | Tasks 2–4; lifecycle tests in Tasks 5–8 |
| Real framework components, packaged declarations/source/Angular metadata | Tasks 5–9 |
| Fresh deployment preflight, reuse/grant distinction, documentation and live limits | Tasks 2 and 9 |
| Full owner/S3 regression checks and whole-plan completion/worktree report | Tasks 1 and 9 |

Self-review completed in Sol: spec sections covered, shared names/signatures checked across tasks, five review-focus cases assigned behavioral tests, and task dependencies checked for standalone verification. No implementation tests were run as part of this planning review.

## Verification Evidence and Remaining Work

- Design approved: 2026-12-19; optional request behavior approved explicitly before this plan.
- Planning inspected local SDK 1.1.0 controller/types and published Vue/Svelte/Angular 1.1.0 package manifests/declarations. Angular uses different library output/API shapes; Task 8 accounts for those.
- Planning used jcodemunch impact analysis for both contract parsers and repository context for connection testing patterns.
- Task 1 complete on branch `2026-12-19-cloudflare-api-connection-blocks`; commit recorded in git history.
- Task 6 Vue complete; 4 real component tests, strict vue-tsc, and Vite/declaration build passed.
- Task 7 Svelte complete; 4 runtime tests, svelte-check (0 warnings/errors), and svelte-package build passed. Added explicit plain draft copying in core after a Svelte proxy clone failure.
- Task 8 Angular complete; 3 TestBed/JSDOM runtime tests, strict ngc typecheck, and ng-packagr partial compilation build passed.
- Task 9: pending packed consumer smoke tests, docs, final aggregate verification and spec audit.
- Task 5 complete; implementation commit is recorded in git history.
- Task 5 verification: React 3 interaction tests, package typecheck/build, and full core suite (7 files, 22 tests) passed.
- Task 4 complete; implementation commit is recorded in git history.
- Task 2 follow-up: React integration exposed an empty-list page check regression; allow a valid empty page when `total` is zero. Full core tests pass after the fix.
- Task 4 verification: core build/typecheck and 19 tests across 6 files passed, including delayed owner completion after request change.
- Task 4 follow-up discovered in Svelte: replace `structuredClone` on the framework-reactive draft with an explicit plain-data copy; the two-policy Svelte owner-invocation test now passes, and the full core suite remains green.
- Task 3 complete; implementation commit is recorded in git history.
- Task 3 verification: core build/typecheck and 16 tests across 5 files passed.
- Task 2 complete; implementation commit is recorded in git history.
- Task 2 verification: core build/typecheck and 9 tests across 3 files passed, including resource eligibility, malformed paging, identity validation, expiration, and safe errors.
- Task 1 verification: core build, 3 contract tests, core typecheck, frontend lockfile install, 133 existing frontend tests, and production frontend build all passed.
- Live Commander/Cloudflare verification: not attempted during planning; requires a configured target and explicit use of disposable authorized resources.
- Worktree: none created; implementation is on a feature branch, not merged.
