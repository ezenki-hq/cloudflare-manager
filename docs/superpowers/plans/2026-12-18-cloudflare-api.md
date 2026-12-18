# Cloudflare API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a scoped `cloudflare-api` connection resource and durable runner-based revocation while preserving the existing S3 contract and behavior.

**Architecture:** Add API-specific contracts, scope adapters, and a connect view around the existing SDK invocation and extensions. Extract the shared assignment/reconciliation engine with separate S3 and API adapters. Revoke completed API connections using the standard runner, a stock Python HTTP job, protected receipts, and the runner's connection removal plan.

**Tech Stack:** Existing React/TypeScript/Vite/Vitest, Manager SDK core/react 1.1.0, installer interface 0.9.0, standard Deploy Commander runner, stock `python:3.14-alpine` with standard library only.

**Spec:** `docs/superpowers/specs/2026-12-18-cloudflare-api-design.md`

## Global Constraints

- Keep the manager frontend-only; no backend, database, or custom image.
- Continue using the existing OAuth and HTTP Sender extensions for authorization, discovery, provisioning, and failed-attempt cleanup.
- Successful connection revocation and Commander removal run together in the existing deployment runner, not chained browser mutations.
- Preserve the existing `s3` resource, connection contract, and behavior. Do not add `s3-account`.
- Leave the provider-independent S3 resource connection standard unchanged, including the user's existing move of that document.
- Never silently broaden permissions, resource scopes, expiration, or an insufficient OAuth grant.
- Never put credentials in invocation results, labels, logs, browser storage, or runner metadata.
- Sol plans; Luna implements. Stop for the model switch before product-code changes. Any question blocks all work until answered.
- Preserve pre-existing changes: integration guide, `codex-exec.sh`, deletion of the old S3-guide path and untracked root S3 guide.
- Continue execution through all tasks and verification; keep checkboxes and remaining work in this file across context transitions.

## Review Focus

1. Consumer-editable metadata must not authorize revoking a different token: protected issuance receipts bind the tuple (Tasks 4, 6).
2. Nested policy ordering and distinct scope sets must not yield a permission cross-product or false reconciliation match (Tasks 2, 4).
3. Cloudflare pagination using total counts, partial inventory, or unselectable groups must never produce incomplete authorization (Task 2).
4. A runner can save secrets even after nonzero exit: revocation receipts require a separate successful dependency (Task 6).
5. Lost assignment/start responses and browser reopening must not cause duplicate issuance/runs or premature deletion (Tasks 4–6).

## Execution and repository state

No implementation worktree has been created; planning starts on `main`. Use the repository's normal isolation workflow at implementation time if appropriate; preserve the dirty files and report worktree merge status and the merge option. Commit only task-owned paths, never blanket-stage existing user edits. Read both this plan and the spec before implementation. Run baseline `npm test -- --run` and `npm run build` in `/workspace/frontend`; record failures before changing code.

## File boundaries

- `cloudflare-api-contracts.ts`: strict API metadata/config types and parsers.
- `cloudflare-http.ts`: extracted fixed-origin authenticated envelope/list transport shared by both clients.
- `cloudflare-api.ts`: API permission/zone discovery, policy compilation, token create/detail validation.
- `credential-operation.ts`: shared issuance/assignment recovery engine and structural matching.
- `connection-operation.ts`: existing public S3 operation adapter; preserve exports/call sites.
- `cloudflare-api-operation.ts`: API adapter, effective-config checks and issuance provenance finalization.
- `useCloudflareAuthorization.tsx`: shared extension/authentication interaction state, extracted under S3 regression tests.
- `CloudflareApiConnectView.tsx`: API policy/scope review and confirmation.
- `ApiConnectionsView.tsx`, `revocation.ts`, `revocation-command.py`: verified connection management, runner plan/recovery and HTTP command. Import script as Vite `?raw`; it is an inline runner command, not a service or custom image.
- Existing `registrations.ts`, `App.tsx`, `ConnectView.tsx`, `config.ts`, `oauth.ts`, `vite-env.d.ts`: integration points. Add matching focused tests alongside new modules.

### Task 1: API contracts and registration

**Files:** Create `frontend/src/cloudflare-api-contracts.ts`, `.test.ts`; modify `frontend/src/registrations.ts`, `registrations.test.ts`. Existing `contracts.ts` remains the S3 standard parser.

**Interfaces:** Produce `PermissionSelector`, `ApiScopeRequest`, `CloudflareApiConnectOptions`, `ApiPermissionPolicy`, `ApiAuthorizedResource`, `CloudflareApiConnection` exactly as in the spec; export `parseCloudflareApiConnectOptions(value: unknown): CloudflareApiConnectOptions` and `parseCloudflareApiConnection(value: unknown): CloudflareApiConnection`. Add `ResolvedApiConnectRequest` with the same verified identity fields as `ResolvedConnectRequest`, but API options. Keep existing S3 `resolveRequest` behavior; API callers use verified `resolveActionRequest` plus a typed API wrapper `resolveApiRequest(wire: Wire, value: unknown): Promise<ResolvedApiConnectRequest>`.

- [x] Write contract tests: `parsesSeparatePolicies` asserts two policies retain distinct groups/scopes; `rejectsImplicitBroadening` rejects `all` plus IDs/buckets, empty policies/selections, unknown fields, unsupported scope/user/deny forms, duplicate selectors and inherited fields; `validatesExpiration` rejects invalid/past/non-UTC dates and retains omission; `rejectsMalformedApiConnection` rejects missing/extra fields and malformed identities/policies.
- [x] Write registration recording-wire tests asserting a second definition `{ key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"] }`, API ownership/caller/resource checks, dispatch to the API parser, no API legacy adoption, and unchanged S3 output. Invalid requests must make zero extension/provider calls.
- [x] Run `npm test -- --run src/cloudflare-api-contracts.test.ts src/registrations.test.ts src/contracts.test.ts`; new tests failed for missing functionality while existing S3 checks passed.
- [x] Implement parsers, types and registration/typed resolver. Validate policy-to-authorized-resource consistency in config parsing; use bounded nonempty inputs and prevent prototype-sensitive resource keys. Keep the new registration independent from S3's stable ID and metadata.
- [x] Re-run the Task 1 command; all pass. Commit only Task 1 paths with message `feat: define Cloudflare API resource contracts`.

### Task 2: Shared transport, discovery, and exact permission policies

**Files:** Create `frontend/src/cloudflare-http.ts`, `cloudflare-api.ts`, `cloudflare-api.test.ts`; modify `cloudflare.ts`, `cloudflare.test.ts` only to share transport without changing its public S3 client interface.

**Interfaces:** Export `createCloudflareHttp(sender: Sender, accessToken: () => Promise<string>): CloudflareHttp` with typed `request<T>(request: CloudflareRequest): Promise<CloudflareEnvelope<T>>` and `pageList<T>(path: (page: number) => string): Promise<T[]>`. Export `createCloudflareApi(sender: Sender, accessToken: () => Promise<string>): CloudflareApiClient`; methods: `listPermissionGroups(accountId)`, `listZones(accountId)`, `listOAuthScopes()`, `issueApiToken(accountId, policies, tokenName, expiresAt?)`, `getApiToken(accountId, tokenId)`. Its issued value is `{ id: string; value: string; policies: ApiPermissionPolicy[]; expiresAt: string | null; notBefore?: string }`. Reuse existing account/bucket/token-lookup/delete methods through composition rather than adding mandatory methods to existing S3 mocks. Export `compileApiPolicies(options, selection, groups): ApiPermissionPolicy[]`, with `ApiSelection = { accountId: string; scopes: ApiResolvedScope[]; expiresAt: string | null }` and `ApiResolvedScope` a union of the three requested scope kinds containing concrete selected IDs/buckets or `all: true`, indexed exactly to request policies.

- [x] Add recording-Sender tests for complete catalog/zone pagination (`total_pages` and `total_count/per_page`), exhausted bounds, repeated/empty pages, malformed envelopes, API account ownership, selectable/unknown/ambiguous groups, and zero POSTs after failures.
- [x] Add policy assertions for account, concrete zones, account-local all zones, concrete buckets in multiple jurisdictions and all buckets using the exact spec resource keys. Assert separate policies remain separate, ID selection survives cosmetic name changes, incompatible group scopes fail, and arbitrary wildcard/global account strings cannot be supplied. Test required IDs/buckets missing from inventory and account changes.
- [x] Add issuance tests for exact POST body and omitted `expires_on` by default, requested expiry, malformed values/IDs, mismatched/missing effective policies (detail read when needed), extra grants/conditions, different account, and changed expiry. Expect safe staged errors carrying only a valid known token ID when cleanup is needed.
- [x] Run `npm test -- --run src/cloudflare-api.test.ts src/cloudflare.test.ts`, observe new failures, implement transport extraction and API operations, then re-run to pass. Preserve existing S3 token derivation and request payload expectations.
- [x] Commit Task 2 paths with message `feat: discover and validate Cloudflare API policies`.

### Task 3: Independent API OAuth profile

**Files:** Modify `frontend/src/config.ts`, `config.test.ts`, `oauth.ts`, `oauth.test.ts`, `vite-env.d.ts`; API catalog method is from Task 2.

**Interfaces:** Keep `ManagerConfig.oauth` and existing S3 `OAuthSettings.scopes` profiles stable. Add optional `ManagerConfig.apiOAuth` configured/missing state and `VITE_CLOUDFLARE_OAUTH_API_SCOPES`. Export `createApiOAuth(wire: Wire, managerId: string, settings: ApiOAuthSettings): OAuthAuthorization` sharing existing extension transport and grant validation; `ApiOAuthSettings = { clientId: string; returnUrl: string; scopes: readonly string[] }`. API token-name namespace is distinct from `cloudflare-r2-*`; both APIs preserve the current OAuthAuthorization interface.

- [x] Test `apiConfigDoesNotDisableS3`, `s3ConfigDoesNotDisableApi`, duplicate/empty API scopes, unchanged S3 token names/payloads, distinct API authorization names, granted-scope mismatch, stale pending attempts, cancellation, and token refresh errors. Assert no secret values appear in public statuses/errors.
- [x] Run `npm test -- --run src/config.test.ts src/oauth.test.ts`; new cases failed before implementation.
- [x] Implement independent profile parsing and shared OAuth factory internals. API views verify configured IDs against authenticated `/oauth/scopes` after authorization; unknown catalog IDs fail closed. Never infer OAuth action permissions or expand the grant based on a resource namespace. Token creation denial is a visible authorization failure, not a broader fallback.
- [x] Re-run the Task 3 command; all pass. Commit with message `feat: add independent Cloudflare API OAuth profile`.

### Task 4: Shared assignment recovery and API issuance provenance

**Files:** Create `frontend/src/credential-operation.ts`, `credential-operation.test.ts`, `cloudflare-api-operation.ts`, `cloudflare-api-operation.test.ts`; adapt `connection-operation.ts` and its tests only as needed.

**Interfaces:** Export `CredentialOperation<S>` with existing `confirm(selection: S)`, `check()`, and `retryCleanup()` outcomes; `CredentialAdapter<S>` with `prepare(selection): Promise<PreparedSelection | SelectionChanged>`, `issue(prepared, tokenName): Promise<{tokenId: string; metadata: Record<string, unknown>}>`, `matchesConfig(actual, expected)`, `publicConfig(metadata)`, `finalizeAssigned?(connectionId, verifiedNonsecretState): Promise<void>`, token lookup and revoke callbacks. `PreparedSelection` supplies `accountId` and approved nonsecret selection snapshot. Export `createCredentialOperation<S>(wire, identity, adapter): CredentialOperation<S>`. Concrete types may specialize the snapshot generically but must not use `any` to evade config validation. Preserve `createConnectionOperation` and its S3 exports via an adapter. Export `createApiConnectionOperation(wire, clients, request): CredentialOperation<ApiSelection>`; `clients` contains API and existing Cloudflare clients. Define shared `issuanceReceiptKey(resourceId, connectionId, consumerManagerId, accountId, tokenId): Promise<string>` using the spec SHA-256 tuple algorithm.

- [ ] Run all existing `connection-operation.test.ts` tests before extraction and retain them. Add generic tests proving no assignment replay/revocation on uncertainty, single-flight clicks, wrong-owner/duplicate candidates, late acknowledgements, failed cleanup and exact-name lost-issuance cleanup.
- [ ] Add API tests: structural policy order independence but exact scope/grant matching; incorrect API secret fingerprint rejected; no secret retained in public expected state; two confirmations issue once; policy/selection/expiry change returns review before POST; a successful scoped assignment stores API config and only nonsecret invocation output.
- [ ] Add provenance tests: resource-owned issuance receipt is computed from trusted issued account/token and verified returned connection/consumer IDs; no receipt for uncertain writes; receipt write failure keeps assigned state locked and `check()` retries only that write; config edits cannot generate another tuple's receipt; reload without receipt cannot manufacture provenance. S3 does not write receipts.
- [ ] Run `npm test -- --run src/credential-operation.test.ts src/cloudflare-api-operation.test.ts src/connection-operation.test.ts`; observe new failures, then implement extraction/API adapter. Handle finalization failure as existing unresolved outcome with an internal known-assigned state; never revoke or reassign during finalization retries. SHA-256 fingerprints are private attempt data, not labels/config fields. Strict effective-policy validation occurs before assignment.
- [ ] Re-run Task 4 tests plus `src/cloudflare.test.ts`; all pass. Commit with message `feat: share credential recovery for API connections`.

### Task 5: API connect UI and both registration cards

**Files:** Create `frontend/src/useCloudflareAuthorization.tsx`, `CloudflareApiConnectView.tsx`, `CloudflareApiConnectView.test.tsx`; modify `App.tsx`, `App.test.tsx`, `ConnectView.tsx`, and styles only where needed.

**Interfaces:** `useCloudflareAuthorization` accepts existing wire/config plus selected profile and `enabled` validation state, exposes verified extension choices, OAuth begin/status/cancel/access, Sender status/approval and clients. It must perform no extension work before request validation. API connect view has the same invocation props as existing ConnectView; API resolved request/operation is internal. Route through `resolveActionRequest`/verified kind; keep SDK completion ownership. Refactor registration home into one independent card per definition, with S3-specific adoption and labels.

- [ ] Add UI/recording-wire tests that both registrations are independently usable, conflicting API registration leaves S3 visible, S3 adoption preserves ID/labels, malformed API requests fail before extension calls, and disabled API config leaves existing S3 behavior usable.
- [ ] Add API interactions for caller identity, account constraint, multiple policies, exact requested groups, selectable account/zone/bucket scopes, explicit all-scope confirmation, missing inventory, stale account responses, scope switches, expiration (none/consumer maximum/earlier user choice), and complete review summary. Assert zero issuance before approval and cancellation returns only `{kind:"cancelled"}`.
- [ ] Add success/recovery round trips through `ManagerInvocationSection`: approve once, issue once, assign to caller/resource, persist receipt, finish with IDs, then consumer reads and validates saved configuration. Cover duplicate clicks, stale final preflight forcing review, insufficient OAuth, unresolved finalization/assignment and cleanup retry. Check secret-safe errors and no local/session-storage writes.
- [ ] Run `npm test -- --run src/CloudflareApiConnectView.test.tsx src/App.test.tsx src/main.test.tsx` to observe new failures. Implement the shared hook under the existing S3 tests, API form and independent cards. Use SDK ConfigurationSection and public stylesheet; keep UI copy about user decisions rather than internal implementation details.
- [ ] Re-run Task 5 checks and complete S3 interaction regression suite; all pass. Commit with message `feat: add reviewed Cloudflare API connection flow`.

### Task 6: Durable runner revocation and connection management

**Files:** Create `frontend/src/revocation.ts`, `revocation.test.ts`, `revocation-command.py`, `revocation-command.test.ts`, `ApiConnectionsView.tsx`, `ApiConnectionsView.test.tsx`; integrate standalone App view.

**Interfaces:** Export `RevocationTarget = {resourceId: string; connectionId: string; consumerManagerId: string; accountId: string; tokenId: string}`; `loadRevocationTarget(wire, resourceId, connectionId): Promise<RevocationTarget>` verifies current ownership/config and protected issuance receipt. Export `revocationReceiptKey(target): Promise<string>` with exact spec tuple, `buildRevocationRun(target, authorization: string, removalOnly: boolean): Promise<StartRunConfig>`, and `createRevocationOperation(wire, oauth): {start(target): Promise<RevocationOutcome>; check(target): Promise<RevocationOutcome>}`. Outcomes distinguish pending, success, failed and unresolved with safe run/attempt references. Only the operation may select `removalOnly`, after reading the matching protected revocation receipt. Every start revalidates current target and issuance receipt. Use `cloudflare-revoke-<connection UUID>` queue, action `deploy`, target `{kind:"connection",id:connectionId}`, and exact attempt labels.

- [ ] Write plan tests asserting standard SDK start, no custom image, no top-level teardown, initial-secret-only authorization, fixed Cloudflare URL, `values_version:1`, secret environment reference, suppressed logs, HTTP service followed by dependent receipt service, and exact `connections.remove` IDs. Receipt service uses the same stock image, fixed no-op command and `save_secrets` on owned resource; HTTP service has no receipt write. Removal-only run contains neither authorization nor HTTP service and requires a verified receipt.
- [ ] Test `loadRevocationTarget` against wrong resource/config/consumer, malformed metadata, swapped token/account IDs and missing/forged issuance provenance. Test receipt tuple separation, wrong token receipt, and failure of secret-key reads. No unauthorized run may start.
- [ ] Test the actual Python script by executing it with local Python via Node child process in Vitest, mocking `urllib.request` inside a Python harness rather than contacting Cloudflare. Assert exact method/path, no redirects, bounded timeout, no bearer/body output, success only on valid `success:true` plus matching ID, and failure for malformed JSON, wrong ID, false success, transport errors, 401/403/404/429/5xx. Generic 404 stays unresolved/failed; it never permits Commander removal.
- [ ] Test UI/operation recovery: user confirmation before start, no consumer token-management broadening, accepted run survives unmount, late/stale run events, authoritative status constants, lost start response locked pending reconciliation, no resubmit after empty reads, failed revocation preserves connection, receipt-backed removal-only retry after record deletion failure, and no receipt after uncertain HTTP completion. Reading a missing connection alone does not claim Cloudflare revocation. Existing S3 connections are excluded.
- [ ] Run `npm test -- --run src/revocation.test.ts src/revocation-command.test.ts src/ApiConnectionsView.test.tsx`; verify new failures, implement script/plan/operation/UI, then repeat to pass. Keep receipt persistence after HTTP success via dependency because runner secret writes can occur on nonzero exits. Use `createRunEventSource`, authoritative `getRun`, latest-run discovery in the exact queue and scoped connection reads. Do not use browser callbacks to delete the connection.
- [ ] Commit Task 6 paths with message `feat: revoke Cloudflare API connections through runner`.

### Task 7: Integration documentation and final verification

**Files:** Update `CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md` preserving existing user edits, `README.md`, and `frontend/deploy-commander.json` description. Update this plan's evidence and checkboxes. Do not edit either S3 standard path.

- [ ] Document both resource names/kinds/registration keys/actions; separate request/config examples; permission selector IDs vs names, policy boundaries, every supported scope type, explicit account-local all behavior, unknown scopes, account constraints and expiration. Document independent API OAuth settings and exact API capabilities including list/read/delete separate from `account_api_tokens:create`, selectability and role/OAuth limits. Include source links from the spec.
- [ ] Provide consumer discovery/invocation/scoped-read validation and bearer API usage. Include multiple-policy examples (account R2 administration plus bucket object permissions), R2 derivation `accessKeyId = tokenId`, lowercase hex SHA-256 of `apiToken`, and jurisdiction-aware endpoints. Explain that R2 permission is required and the generic API resource does not change portable S3 semantics.
- [ ] Document runner revocation, required standard runner value/secret support, stock image, explicit approval, protected receipts, browser-independent accepted execution, retries, missing provenance and uncertain DELETE limitations, OAuth expiration while queued, and out-of-band record deletion behavior. No custom image build/deployment instructions.
- [ ] Run in `frontend/`: `npm test -- --run` and `npm run build`; require exit 0. Run `git diff --check`; inspect final diff for secrets and unrelated edits. Confirm the root S3 guide contents and old-path deletion match the pre-implementation baseline exactly. Verify docs examples against exported types in tests where practical, not by changing the S3 standard.
- [ ] Compare implementation against every spec section and Tasks 1–7. Record test/build counts and live cases below. Inspect `git status` and worktree merge status. Commit only task-owned documentation changes with message `docs: document Cloudflare API connections and revocation`.

## Verification evidence and unfinished work

- Planning only: no product implementation has started; user must switch to Luna.
- Builder review: first pass identified revocation completion evidence and editable token-ID provenance. Spec now uses protected issuance and revocation receipts via existing resource secret keys.
- Builder review follow-up: no important questions remain after the receipt/provenance changes.
- Baseline tests/build: not yet run; execution preflight for Luna.
- Local final tests/build: pending implementation.
- Live staging: pending a configured Commander instance and disposable Cloudflare account. Verify exact OAuth scope IDs/grants, actual selectable groups, multi-policy token boundaries, default/explicit expiry, R2 credentials, stock-image execution and revocation ordering. If unavailable, record unverified cases and do not claim live provider verification.
- Implementation worktree: none created; merge status not applicable at planning time.

## Completion checklist

- [ ] Both registered resources work independently.
- [ ] API metadata/policies/scopes/expiry and explicit approval satisfy the spec.
- [ ] Effective issuance validation, connection config, protected provenance and secret-safe recovery work.
- [ ] Runner revocation and receipt-backed deletion retries work without a custom image.
- [ ] Existing S3 behavior and standard contents remain unchanged.
- [ ] Documentation, local tests and build complete; live limitations reported honestly.
- [ ] Entire approved plan compared to actual code; unfinished items or genuine blockers recorded.
