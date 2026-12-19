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

- [ ] **Step 1: Establish the core package/test harness and add failing package-import contract tests.** Copy the existing contract cases to the new package tests and import from the public core export. Assert omitted resource identities stay omitted, distinct policies stay distinct, unknown fields fail, `all` plus explicit IDs/buckets fails, duplicate selectors fail, and both request and returned connection contracts match owner expectations. Run `npm --prefix connection-blocks run test:core -- tests/contracts.test.ts`; initially fail because the public implementation is absent.
- [ ] **Step 2: Extract the canonical schema without changing accepted input/output.** Move the implementation into `src/contracts.ts`, define the jurisdiction union there, and make the frontend module a re-export from `@ezenki/deploy-commander-cloudflare-api-connection-core/contracts`. Use ESM JS/declarations for core and relative `.js` module specifiers. Add only root TypeScript/Vitest tooling initially; framework dev dependencies belong to their adapter workspaces.
- [ ] **Step 3: Implement reproducible build and local dependency installation.** Add `build:core`, `test:core`, and `typecheck:core` workspace scripts. Declare the owner's `file:../connection-blocks/packages/core` dependency; use npm `install-links=true` for the frontend if needed so the installed package resolves runtime peers from the frontend rather than depending on workspace hoisting. Ensure core manifest declares its actual SDK/interface dependency requirements and versioned exports. Ignore generated `connection-blocks/**/dist/`, `.artifacts/`, `.smoke/`, and build-info outputs without hiding source or locks.
- [ ] **Step 4: Verify package schema and owner regression behavior.** Run core tests/typecheck/build, then `npm --prefix frontend ci`, `npm --prefix frontend test -- --run`, and `npm --prefix frontend run build`. Pass means existing owner tests, including S3 and revocation, still pass. Record the clean-checkout prerequisite: core-only workspace install/build before frontend install. Core-only install must not install framework adapters/dev dependencies; root tooling may be included via `--include-workspace-root`.
- [ ] **Step 5: Commit the contract extraction and build integration.** Stage only this task's paths, including lockfiles. Suggested message: `feat: share Cloudflare API connection contracts`.

### Task 2: Authorized Discovery, Connection Validation, and Deployment Preflight

**Files:** Create `connection-blocks/packages/core/src/{types.ts,validation.ts,consumer.ts}`, `connection-blocks/tests/{wire-fixture.ts,consumer.test.ts,validation.test.ts}`; update core exports.

**Interfaces:** Consumes Task 1 contracts. Produces `isCloudflareApiResource(resource: ResourceSummary, consumerManagerId: string, resourceId?: string): boolean`, `createCloudflareApiReadActions(wire: Wire): Pick<ConnectionConsumerActions, "getResources" | "getConnections" | "getConnection">`, and `preflightCloudflareApiConnection(wire: Wire, connectionId: string, resourceId?: string): Promise<{ resource: ResourceSummary; connection: ConnectionSummary; credential: CloudflareApiConnection }>`. Implement public block types from Shared Interfaces as needed by later tasks. The complete consumer actions object is introduced in Task 3 so this task does not need unfinished invocation methods.

- [ ] **Step 1: Add recording-wire tests and prove they fail before implementation.** The fixture exposes `wire`, recorded RPC/interface calls, mutable resource/connection detail pages, and deferred child completion; use valid 32-hex Cloudflare IDs and realistic Commander IDs. Define `discovers_only_other_managers_external_cloudflare_api_resources`, `rejects_ineligible_pinned_resource`, `reads_all_pages_with_consumer_scope`, `rejects_repeated_ids_or_invalid_page_progress`, and `preflight_checks_identity_schema_and_time`. Assert wrong type/name, self-owned/internal resources, wrong connection/config IDs/managers/resources, missing config, malformed policy metadata, expired credentials, and future `notBefore` cannot be used. Test mixed valid/invalid rows so a bad row is unselectable without exposing metadata. Run the two test files; require failure for missing exports first.
- [ ] **Step 2: Implement scoped reads and eligibility.** Use `createCoreActions(wire)` and typed installer-interface current-manager RPC. Discover type `cloudflare-api`, external true, then verify name `Cloudflare API` and different owner client-side. Apply identical checks for pins and details. Paginate resources/connections with exact offset, finite nonnegative safe total, advancing item count, unique identities, and bounded progress; reject inconsistent/repeated pages. Filter connections by the actual consumer manager and resource even if a server response ignores filters.
- [ ] **Step 3: Implement fresh preflight and sanitize selector outputs.** Validate connection external=true and matching summary/config identity before parsing `config.metadata`. Enforce current expiration/not-before usability without changing the canonical parser's historical behavior. Return credentials only from preflight; list/actions return explicit allowlisted summaries without config/token/raw errors. Convert failures into safe operation-specific messages. A selection is basic eligibility, not proof of the consuming application's required grants.
- [ ] **Step 4: Verify both focused tests and core typecheck.** Add `does_not_cache_expired_credentials`: preflight succeeds before expiry, then after advancing the clock requires a fresh read and fails. Add `never_exposes_token_in_selector_results_or_errors`: serialize returned summaries and safe errors and assert `not.toContain(secretFixture)`. Run `npm --prefix connection-blocks run test:core -- tests/consumer.test.ts tests/validation.test.ts` and `npm --prefix connection-blocks run typecheck:core`.
- [ ] **Step 5: Commit authorized reads/preflight.** Suggested message: `feat: validate Cloudflare API consumer connections`.

### Task 3: Optional Request Selection, Structured Drafts, and Owner Invocation

**Files:** Create `connection-blocks/packages/core/src/draft.ts`, `connection-blocks/tests/{draft.test.ts,invocation.test.ts}`; extend `consumer.ts`, `types.ts`, and exports.

**Interfaces:** Produces `createApiRequestDraft(): ApiRequestDraft`, `parseApiRequestDraft(draft: ApiRequestDraft): CloudflareApiConnectOptions`, `changeApiPolicyScope(policy: ApiPolicyDraft, scopeType: ApiPolicyDraft["scopeType"], scopeMode: ApiPolicyDraft["scopeMode"]): ApiPolicyDraft`, and `createCloudflareApiConsumerActions(wire: Wire, getRequest: () => CloudflareApiConnectOptions): ConnectionConsumerActions`. Compose Task 2's read actions with `requestConnection(resourceId)`; `getRequest()` must return a fresh validated snapshot or throw a safe validation error. The required SDK `deleteConnection` method rejects with a safe message directing users to owner-managed revocation; never expose a delete control or issue deletion RPCs.

- [ ] **Step 1: Add failing draft and recording-interface tests.** Principal assertions:

  ```ts
  expect(createApiRequestDraft()).toMatchObject({
    accountId: "", expiresAt: "",
    policies: [{ permissionGroups: [{ kind: "name", value: "" }], scopeType: "account" }],
  });
  expect(opened.metadata).toEqual({ action: "connect", resource: resourceId, metadata: validatedRequest });
  expect(cancelled).toEqual({ kind: "cancelled" });
  ```

  Cover account, zone and R2 bucket drafts; ID/name permission selectors; owner-selected/exact/all modes; all four jurisdictions; policy add/remove; exact item lists; no implicit wildcard; request limits; blank/invalid fields; future UTC expiration; and preserving policy separation. Completion cases: wrong responding owner/resource, unknown result kind/extra result fields, inaccessible or mismatched returned ID, invalid detail, explicit cancellation, and failed close. Run these tests and observe missing behavior failures.
- [ ] **Step 2: Implement nonsecret draft conversion and scope transitions.** Empty optional text fields become omitted fields. Convert only the selected scope type/mode; clear incompatible zone IDs/buckets/all markers on transitions. Call the canonical request parser rather than maintaining another schema. Keep draft objects immutable at controller boundaries so UI edits cannot mutate a submitted snapshot.
- [ ] **Step 3: Implement the exact owner invocation and verified result.** Re-read/validate the resource immediately before opening; validate `getRequest()` at that moment, not just on configure. Open `wire.startInterface({ manager: resource.manager, metadata: { action: "connect", resource: resource.id, metadata: request } })`. After child close, require matching owner and exact nonsecret `created`/`cancelled` union. For created, require matching resource ID, refresh consumer-scoped connection list, require the returned ID there, run fresh detail validation, and return sanitized `ConnectionRequestResult`. No successful result from a different caller/resource is accepted. No auto-reopen after ambiguous or failed close.
- [ ] **Step 4: Verify request time and secret boundaries.** Add `revalidates_expiration_at_create` using a clock advanced past a formerly valid request; assert `startInterface` was not called. Add `does_not_echo_owner_private_error_details` with a token-bearing rejection; exposed error contains neither token nor raw details. Run `test:core` for these two files and `typecheck:core`.
- [ ] **Step 5: Commit request/draft/invocation support.** Suggested message: `feat: request Cloudflare API connections through owner approval`.

### Task 4: Shared Block Controller and Stale Result Guards

**Files:** Create `connection-blocks/packages/core/src/controller.ts`, `connection-blocks/tests/controller.test.ts`; complete `types.ts` and public exports.

**Interfaces:** Produces `createCloudflareApiBlockController(wire: Wire, onStateChange: (state: CloudflareApiBlockState) => void): CloudflareApiBlockController`, using the Shared Interfaces methods. Consumes Tasks 2–3 actions/draft helpers and SDK `createConnectionSelectionController`.

- [ ] **Step 1: Add failing observable controller tests.** Cover optional `request`: omitted and explicit `undefined` give `userSupplied=true`; a valid object gives a read-only `requestSummary`; null/string/empty/malformed objects passed at runtime give validation errors and never enter user mode. Initial user draft is invalid for creation, while existing authorized connection selection/removal remains available. Assert default one-item auto-selection, explicit opt-out, parent-fed controlled selection, capacity one, duplicate IDs rejected, invalid hydrated IDs unverified, valid hydration verified, and Remove suppression.
- [ ] **Step 2: Implement controller state and request validity.** Hold no credential-bearing details in controller fields/state. Wrap an SDK selection session using resource-specific actions, fixed maxConnections=1, and default autoSelectSingleConnection=true. Compute user mode strictly from `request === undefined`, never truthiness. Revalidate the current draft/object on Create; preserve the user draft after cancellation/failure. Provide `retry()` for failed reads without re-opening the owner. Block duplicate creation and resource/draft edits while the owner is pending; parent props can still invalidate the context.
- [ ] **Step 3: Add deferred race tests and observe failure before guards.** Test `ignores_hydration_after_pin_change`, `ignores_child_after_request_change`, `ignores_child_after_request_omitted_or_invalidated`, `preserves_parent_selection_changed_during_create`, `ignores_old_wire_results_after_dispose`, `keeps_single_child_open_across_reconfigure`, and `does_not_erase_remove_suppression_on_equivalent_rerender`. Assert no obsolete callback/event, no second owner open, no credential in serialized states, and pending/loading recovers after child completion or read error.
- [ ] **Step 4: Implement session invalidation and safe status.** Use generation/context snapshots; dispose obsolete SDK sessions so their own pending async paths cannot emit. Guard controlled selection revision as well as resource/request identity. Equivalent values/new callback identities should update callbacks without resetting lifecycle; materially changed requests, pins, or selection context must invalidate stale effects. Keep one outer pending-child gate even when replacing an SDK session. Request changes never silently discard a saved parent selection; display only verified selections, and report invalid hydration safely.
- [ ] **Step 5: Verify the complete core behavior and build.** Run `npm --prefix connection-blocks run test:core`, `typecheck:core`, and `build:core`. All controller/race tests must pass without relying on arbitrary sleeps. Commit with `feat: coordinate Cloudflare API connection block lifecycle`.

### Task 5: React Adapter and Request Form

**Files:** Create `connection-blocks/packages/react/{package.json,tsconfig.json,vite.config.ts,src/CloudflareApiConnectionBlock.tsx,src/CloudflareApiRequestForm.tsx,src/index.ts,src/CloudflareApiConnectionBlock.test.tsx}`; extend workspace scripts/lockfile.

**Interfaces:** Exports `CloudflareApiConnectionBlock(props: CloudflareApiConnectionBlockProps)` and shared types. The internal request form consumes `{ draft: ApiRequestDraft; disabled: boolean; errors: readonly string[]; onChange(next: ApiRequestDraft): void }`. Dependencies are the shared core, React 19, installer interface, and React SDK 1.1.0; no framework is bundled.

- [ ] **Step 1: Add failing real React interaction tests.** Use a controlled parent harness and the recording wire. Assert omitted/undefined request renders the editable form, supplied object renders only its summary, supplied invalid settings never render the form, and no owner interface opens on render/edit. Enter a named permission and create, then complete the child and require parent `connectionIds` to contain the verified ID. Test cancellation keeps draft/selection, invalid fields disable only creation, and Remove clears selection without delete/revoke RPCs. Run `npm --prefix connection-blocks run test:react` and observe missing-component failures.
- [ ] **Step 2: Implement thin controller binding and accessible UI.** Create/dispose on wire lifecycle, configure from current props, and delegate every operation to the shared controller. Render SDK `ConfigurationSection`/`SectionStatus`, resource/connection selection, retry, selected ID, and pending states. Implement separate policy/selector/resource controls, explicit owner/exact/all choices, jurisdictions, UTC expiry, validation feedback, and read-only manager summary. Use SDK classes and document/import its public stylesheet in the example entry point, not from an unpublished source path.
- [ ] **Step 3: Verify exports, interactions, declarations and build.** Run `test:react`, `typecheck:react`, `build:react`; verify React StrictMode lifecycle does not duplicate opens or leak controllers. Package exports must resolve from `dist` and declare the shared core dependency explicitly at `^0.1.0` so packed consumers do not depend on workspace links.
- [ ] **Step 4: Commit the React adapter.** Suggested message: `feat: add React Cloudflare API connection block`.

### Task 6: Vue Adapter and Request Form

**Files:** Create `connection-blocks/packages/vue/{package.json,tsconfig.json,tsconfig.build.json,vite.config.ts,src/CloudflareApiConnectionBlock.vue,src/CloudflareApiRequestForm.vue,src/index.ts,src/CloudflareApiConnectionBlock.test.ts}`; extend workspace scripts/lockfile.

**Interfaces:** Same optional request and selection data; props omit `onDataChange` and emit `data-change(next: CloudflareApiConnectionBlockData)`. Internal form emits `change(next: ApiRequestDraft)`. Export component plus shared types. Use Vue 3.5, Vue SDK 1.1.0, Vite/plugin-vue, vue-tsc and Vue Test Utils.

- [ ] **Step 1: Add failing Vue runtime tests.** Mount real components in a controlled parent with `@data-change`. Assert manager summary versus omitted/undefined form and invalid-object failure; edit a two-policy zone/bucket request and verify the exact owner envelope retains both policies. Assert verified create emits the selected ID, cancellation retains the draft, Remove clears the parent state, and unmount blocks late events. Run `npm --prefix connection-blocks run test:vue` before implementation.
- [ ] **Step 2: Implement Vue bindings and equivalent controls.** Subscribe to the shared controller using framework lifecycle/watch semantics, without making credential-bearing RPC details reactive. Reuse core scope/draft helpers. Preserve all React adapter behaviors and labels through Vue SDK configuration/status primitives and public stylesheet.
- [ ] **Step 3: Verify declarations and behavior.** Run `test:vue`, `typecheck:vue` using vue-tsc, and `build:vue` producing ESM plus component declarations. A TS consumer must infer the `data-change` payload and accept an omitted request without casts or source aliases.
- [ ] **Step 4: Commit the Vue adapter.** Suggested message: `feat: add Vue Cloudflare API connection block`.

### Task 7: Svelte Adapter and Request Form

**Files:** Create `connection-blocks/packages/svelte/{package.json,tsconfig.json,svelte.config.js,vite.config.ts,src/CloudflareApiConnectionBlock.svelte,src/CloudflareApiRequestForm.svelte,src/index.ts,src/CloudflareApiConnectionBlock.test.ts}`; extend workspace scripts/lockfile.

**Interfaces:** Same `CloudflareApiConnectionBlockProps`; callback `onDataChange(next)` rather than a legacy Svelte dispatcher event. Internal form uses the same callback signature as React. Export the component and shared types, with Svelte package conditions/declarations and supported source output.

- [ ] **Step 1: Add failing Svelte 5 interaction tests.** Render with a stateful parent, not mocked SDK components. Check omitted/undefined and supplied/invalid requests, permission/scope/expiry edits before invocation, selected ID emission after authorized completion, unchanged draft on cancellation, Remove, prop changes and teardown. Run `npm --prefix connection-blocks run test:svelte` before implementation.
- [ ] **Step 2: Implement Svelte lifecycle/UI.** Use Svelte 5 runes/effects and cleanup to bind the shared controller and draft. Render equivalent SDK configuration/status primitives, fields and summary. Lock pending request/resource edits without allowing reactive effects to reopen the owner interface.
- [ ] **Step 3: Verify library-specific outputs.** Run `test:svelte`, `typecheck:svelte` using svelte-check, and `build:svelte` using svelte-package. Export compatible `svelte` and `types` conditions and include required `.svelte` output/declarations in npm files. Keep imports through public core/SDK exports.
- [ ] **Step 4: Commit the Svelte adapter.** Suggested message: `feat: add Svelte Cloudflare API connection block`.

### Task 8: Angular Adapter and Request Form

**Files:** Create `connection-blocks/packages/angular/{package.json,ng-package.json,tsconfig.lib.json,tsconfig.test.json,src/public-api.ts,src/lib/cloudflare-api-connection-block.ts,src/lib/cloudflare-api-connection-block.html,src/lib/cloudflare-api-request-form.ts,src/lib/cloudflare-api-request-form.html,tests/cloudflare-api-connection-block.test.mjs}`; extend workspace scripts/lockfile.

**Interfaces:** Standalone `CloudflareApiConnectionBlock` component, selector `dc-cloudflare-api-connection-block`; inputs `wire`, `data` required and `request`, `resourceId`, `autoSelectSingleConnection`, `title`, `description` optional; `dataChange` output typed to shared data. Internal form exposes draft/disabled/errors inputs and a typed change output. Export shared public types through `public-api.ts`.

- [ ] **Step 1: Add failing Angular runtime/template tests.** Use the real component in a compiled controlled host with `[wire]`, `[data]`, optional `[request]`, `(dataChange)`. Initialize real Angular testing/rendering under a DOM environment and SDK imports, not string-template snapshots. Assert omitted/undefined request gives the form, supplied request gives summary, invalid object gives validation without fallback, valid create updates the host, cancellation preserves draft, Remove works, and destroy prevents late emission. Run `test:angular` with ngc plus the test runner; missing implementation should fail.
- [ ] **Step 2: Implement standalone bindings and templates.** Use Angular SDK `ConfigurationSection`, `ConfigurationSectionBody`, and `SectionStatus`. Respect their actual APIs: configuration section uses required `[sectionData]`, and the body directive is `ng-template[dcmsdkSectionBodyFor]`. Bind to the shared controller with cleanup and render the same draft controls/summary and safe status as other adapters. Never deserialize private config into a signal.
- [ ] **Step 3: Verify partial compilation and real template usage.** Use ng-packagr/ngc compatible with Angular 21 and supported workspace TypeScript. Run `test:angular`, `typecheck:angular`, `build:angular`. Produce an Angular Package Format artifact with declarations and partial compilation metadata. Prefer packing the generated `dist/` package with ng-packagr's manifest instead of guessing generated FESM/declaration filenames; the packaging script in Task 9 handles this difference.
- [ ] **Step 4: Commit the Angular adapter.** Suggested message: `feat: add Angular Cloudflare API connection block`.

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
- Implementation tasks 1–9: not started. No product code or dependencies changed during planning.
- Implementation verification: not run during planning. Add actual commands/results here as implementation proceeds.
- Live Commander/Cloudflare verification: not attempted during planning; requires a configured target and explicit use of disposable authorized resources.
- Worktree: none created for this feature. Planning changes are on the existing checkout.
