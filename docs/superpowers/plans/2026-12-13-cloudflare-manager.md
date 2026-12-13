# Frontend-only Cloudflare Manager Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Use Sol for the plan and Luna after the user approves the plan and switches the model. Apply Superpowers test-driven development to behavior changes and verification before completion to the whole result.

**Goal:** Let a consuming Deploy Commander manager obtain one scoped S3 connection to an existing Cloudflare R2 bucket.

**Architecture:** Serve one published React interface with a standalone registration view and a called connection form. Resolve Commander-issued resource IDs against owned registrations, route by kind and action, and use Commander extensions for OAuth and Cloudflare API transport. Keep credential issuance and Commander assignment in one confirmed operation with explicit outcomes for recovery.

**Tech Stack:** React 19, TypeScript, Vite, Vitest and Testing Library, `@ezenki/deploy-commander-manager-sdk-core` 1.1.0, `@ezenki/deploy-commander-manager-sdk-react` 1.1.0, `@ezenki/deploy-commander-installer-interface` 0.9.0.

**Spec:** [`docs/superpowers/specs/2026-12-13-cloudflare-manager-design.md`](../specs/2026-12-13-cloudflare-manager-design.md)

## Global Constraints

- Use the public SDK, stylesheet, typed actions, installer-interface RPC and wire lifecycle. Discover and call OAuth and HTTP Sender only through SDK extension actions. Send Cloudflare API requests only through HTTP Sender at the fixed HTTPS `api.cloudflare.com` origin.
- Ship one static frontend. No dedicated service, database, deployment runner, token callback or new extension. Bucket and CDN administration, object management, DNS, credential rotation and bulk connection configuration are out of scope.
- Register one external `s3` resource named `Cloudflare R2 S3` with `cdn: supported`, logical key `cloudflare-r2-s3` and supported action `connect`. Additional registrations of the same kind must be possible without changing the request envelope.
- Validate `{ action, resource, metadata }` against the owned resource. Require `read-only` or `read-write`. Default `cdnRequired` to `false`, honor it at confirmation, and include an eligible domain when one is available.
- Return the exact standard S3 fields as flat configuration. Never leak S3 credentials, provider access tokens, raw extension responses or launch URLs through logs, browser storage, error messages or invocation results. Neither S3 grant permits bucket administration.
- Generate exactly one bucket-scoped account-owned token per confirmed attempt. For unknown assignment outcomes, reconcile by attempt label and keep the credential until non-assignment is established. No replay of uncertain writes.
- Keep existing workspace changes, particularly the new and revised integration guides, intact except for the planned additive link. If implementation uses an isolated worktree, make the existing integration guides available as read inputs. Report its merge status and offer the merge if it remains unmerged.

## Review Focus

1. An old OAuth grant can still appear authorized after a denial. A new attempt only unlocks using its own `authorization_id` with the requested scopes (Tasks 3 and 6).
2. Identical bucket names in different accounts or jurisdictions must remain distinct when asynchronous discovery completes out of order (Tasks 4 and 6).
3. A valid Commander response can arrive after the deadline. An empty or unauthenticated lookup alone cannot authorize revocation or another submit (Task 5).
4. A Cloudflare `POST` can succeed without delivering the one-time secret. Only the uniquely identified token from that attempt is eligible for cleanup (Tasks 4 and 5).
5. An existing `s3` row can belong to a different registration. Explicit adoption and matching scope and markers are required before a legacy resource changes (Task 2).

---

### Task 1: Define and test the request and S3 configuration contracts

**Files:** Modify `frontend/package.json` and `frontend/package-lock.json`. Create `frontend/src/contracts.ts` and `frontend/src/contracts.test.ts`.

**Interfaces:** Produce `ManagerRequest { action: string; resource: string; metadata: Record<string, unknown> }`, `S3Access = "read-only" | "read-write"`, `S3ConnectOptions { access: S3Access; cdnRequired: boolean }`, `parseManagerRequest(value: unknown): ManagerRequest`, `parseS3ConnectOptions(value: unknown): S3ConnectOptions`, `parseS3Connection(value: unknown): S3Connection` and `isBareHostname(value: string): boolean`. `S3Connection` contains the six required fields and two optional fields in the spec. Also define `ConnectionResult = { kind: "created"; resourceId: string; connectionId: string } | { kind: "cancelled" }` for the invocation boundary.

- [x] Write `contracts.test.ts` with these assertions against the public parsers. Add table cases for a null or array envelope, unknown top-level identity fields, missing/invalid access, unknown S3 fields, nonboolean `cdnRequired`, required response fields missing, and null or empty optional credential fields.

  ```ts
  expect(parseManagerRequest({ action: "connect", resource: "r1", metadata: {} }).resource).toBe("r1");
  expect(() => parseManagerRequest({ action: "connect", resource: " r1 ", metadata: {} })).toThrow();
  expect(parseS3ConnectOptions({ access: "read-only" })).toEqual({ access: "read-only", cdnRequired: false });
  expect(parseS3ConnectOptions({ access: "read-write", cdnRequired: true }).cdnRequired).toBe(true);
  expect(() => parseS3ConnectOptions({ access: "read-only", managerId: "other" })).toThrow();
  expect(parseS3Connection(validConnection)).toEqual(validConnection);
  expect(parseS3Connection({ ...validConnection, sessionToken: "fixture" }).sessionToken).toBe("fixture");
  expect(() => parseS3Connection({ ...validConnection, cdnDomain: "https://assets.example.com/a" })).toThrow();
  ```

- [x] Run `npm --prefix frontend run test -- --run src/contracts.test.ts`. Expect the missing contract module to fail the suite.
- [x] Implement the declared functions and types in `contracts.ts`. Validate exact nonblank action and resource IDs, require own JSON object fields, and return only canonical data. Accept provider signing regions and `false` for `forcePathStyle` in the general parser. Require an absolute HTTP(S) endpoint without embedded credentials, query, or fragment. Validate CDN as a DNS hostname without URL syntax or IP literals. Leave Cloudflare-only `r2.dev` and jurisdiction rules to Task 4.
- [x] Pin the three published SDK and interface versions, update the lockfile with npm, and keep the existing Vite, React and test toolchain. Check `npm --prefix frontend ls @ezenki/deploy-commander-manager-sdk-core @ezenki/deploy-commander-manager-sdk-react @ezenki/deploy-commander-installer-interface` for resolution. The older interface dependency range inside SDK 1.1.0 can produce a nested install. Verify that the public `Wire` types compose in the build before considering an override.
- [x] Run the focused tests and `npm --prefix frontend run build`. Expect passing contract tests and a type-checked build. Commit the four task files.

### Task 2: Register and resolve Commander resources by ID

**Files:** Create `frontend/src/registrations.ts` and `frontend/src/registrations.test.ts`.

**Interfaces:** Consume `ManagerRequest` and `S3ConnectOptions`. Produce `ResourceRegistration { key: string; kind: string; name: string; external: boolean; labels: Readonly<Record<string, string>>; actions: readonly string[] }`, `registrations: readonly ResourceRegistration[]`, `inspectRegistration(wire: Wire, definition: ResourceRegistration): Promise<RegistrationState>`, `registerResource(wire: Wire, definition: ResourceRegistration, mode: "create" | "adopt"): Promise<OwnedResource>` and `resolveRequest(wire: Wire, value: unknown, definitions?: readonly ResourceRegistration[]): Promise<ResolvedConnectRequest>`. `RegistrationState` distinguishes `registered`, `missing`, `legacy` and `conflict` and retains the validated candidate when present. `ResolvedConnectRequest` contains `resourceId`, `resourceName`, `managerId`, `callingManagerId`, `registration`, and normalized S3 `options`.

- [x] Write recording-wire tests for typed create arguments and last-page reuse, explicit legacy adoption, duplicate/mismatched legacy entries, mismatched owner/config IDs, unsupported action or kind, and two same-kind registrations with different IDs and keys. Include scope validation before discovering any extension.

  ```ts
  expect(created.resource.id).toBe("r1");
  expect(createCall.payload).toMatchObject({ type: "s3", external: true, labels: { cdn: "supported" } });
  expect(adopted.resource.id).toBe(legacyId);
  expect(newCreatesAfterAdoption).toBe(0);
  expect((await resolveRequest(wire, requestForSecondResource, twoDefinitions)).registration.key).toBe("other-s3");
  expect(requestsForInvalidMetadata).not.toContain("getExtensions");
  ```

- [x] Run `npm --prefix frontend run test -- --run src/registrations.test.ts`. Expect a missing-module failure.
- [x] Implement owned pagination using `RPC.SetupCheckedRPCCaller(wire).getMyResources`, owned detail lookup through `createCoreActions`, and resource create/adoption through `RPC.SetupRPCCaller`. Persist `{ registrationKey, actions }` under resource configuration metadata. Use the real published resource create payload in the test fixture. On adoption merge the new fields with the verified legacy metadata and set the CDN label without replacing other labels. Re-read by logical key after a rejected or uncertain mutation. If a write remains unconfirmed, show an unresolved state with a read-only **Check registration** action. Check both metadata and CDN label when determining that adoption completed. Validate trusted current and calling manager identities and the resource/owned config IDs. Dispatch with a kind-and-action handler map and inject two registration definitions only in tests. Use finite read deadlines if the wire stalls and surface sanitized failure states.
- [x] Rerun the focused tests with the package's real payload shape. Expect passing registration and validation tests. Commit both files.

### Task 3: Integrate OAuth and HTTP Sender through the SDK

**Files:** Create `frontend/src/extensions.ts`, `frontend/src/extensions.test.ts`, `frontend/src/oauth.ts` and `frontend/src/oauth.test.ts`.

**Interfaces:** Produce `discoverExtensions(wire: Wire, kind: "oauth" | "sender"): Promise<readonly ExtensionItem[]>` and `resolveExtension(wire: Wire, kind: "oauth" | "sender", managerId: string): Promise<Extension>`. Produce `createSender(wire: Wire, managerId: string): Sender` with `approval(): Promise<"missing" | "pending" | "approved" | "denied">`, `register(): Promise<"pending" | "approved" | "denied">` and `request(request: SenderRequest): Promise<OriginResponse>`. `SenderRequest` has method, Cloudflare API-relative path, optional headers and optional JSON body. `OriginResponse` has origin status, headers and decoded bytes. Produce `createOAuth(wire: Wire, managerId: string, settings: OAuthSettings, access: S3Access): OAuthAuthorization` with `begin(): Promise<OAuthAttempt>`, `status(attemptId?: string): Promise<OAuthStatus>`, `accessToken(): Promise<string>` and `cancel(attemptId: string): Promise<void>`. `OAuthSettings` has public client ID, return URL and `Record<S3Access, readonly string[]>` verified scope profiles. `OAuthAttempt` has authorization ID, expiry, launch URL and callback URL. `OAuthStatus` distinguishes missing, pending or mismatched, expired or reauthorization required, insufficient scope, and authorized with its authorization ID.

- [x] Write `extensions.test.ts` and `oauth.test.ts` using a recording `Wire` with SDK response envelopes. Cover zero, one and many extension matches including a second page, wrong kind on detail read, private sender approval and reapproval, Cloudflare origin 403 inside a successful sender envelope, a sender 403, malformed base64 and UTF-8, and malformed OAuth payloads. Include a pre-existing authorized OAuth status with a different ID, two distinct access profiles and a returned token with missing scope. Reject attacker-controlled paths before calling Sender.

  ```ts
  expect((await discoverExtensions(wire, "sender")).map((item) => item.manager_id)).toEqual(["s1", "s2"]);
  expect(await sender.approval()).toBe("pending");
  expect((await sender.request({ method: "GET", path: "/accounts" })).status).toBe(403);
  await expect(unapprovedSender.request({ method: "GET", path: "/accounts" })).rejects.toMatchObject({ code: "domain_not_approved" });
  expect((await oauth.status("new-attempt")).kind).toBe("pending");
  await expect(insufficientOAuth.accessToken()).rejects.toMatchObject({ code: "insufficient_scope" });
  expect(oauthTokenNamesForBothProfiles[0]).not.toBe(oauthTokenNamesForBothProfiles[1]);
  ```

- [x] Run `npm --prefix frontend run test -- --run src/extensions.test.ts src/oauth.test.ts`. Expect missing modules.
- [x] Implement `extensions.ts` with SDK pagination and kind checks. Validate outer content type/status before interpreting JSON, validate the sender envelope and decode the separate origin body, and use a fixed `https://api.cloudflare.com/client/v4` URL prefix that a path cannot escape. Use documented Sender domain operations. Request JSON with identity content encoding and fail safely on an unsupported encoding or malformed response. Normalize error codes to controlled user messages and distinguish extension failures, origin errors and uncertain writes.
- [x] Implement `oauth.ts` with the documented operations and no caller-supplied identity. Use a stable token name derived from the public client ID and access profile, Cloudflare's documented auth/token URLs, client authentication method `none`, and the configured allowlisted HTTPS landing URL. Validate launch and callback URLs as HTTPS values from the extension. Check granted scopes on status and token responses. Bound pending calls and map errors with safe copy. Return access tokens to operation code only.
- [x] Run the focused tests and `npm --prefix frontend run build`. Expect passing tests and no SDK type mismatch. Commit the four files.

### Task 4: Discover R2 accounts, buckets, domains and issue one scoped token

**Files:** Create `frontend/src/cloudflare.ts` and `frontend/src/cloudflare.test.ts`.

**Interfaces:** Consume `Sender`, `S3Access`, `S3Connection` and `isBareHostname`. Produce `createCloudflare(sender: Sender, accessToken: () => Promise<string>): CloudflareClient`. Its methods are `listAccounts(): Promise<readonly CloudflareAccount[]>`, `listBuckets(accountId: string, jurisdiction: Jurisdiction): Promise<readonly R2Bucket[]>`, `listDomains(bucket: R2Bucket): Promise<readonly string[]>`, `issueToken(bucket: R2Bucket, access: S3Access, tokenName: string): Promise<IssuedToken>`, `findAttemptTokens(accountId: string, tokenName: string): Promise<readonly string[]>` and `revokeToken(accountId: string, tokenId: string): Promise<void>`. `Jurisdiction` is `"default" | "eu" | "us" | "fedramp"`. `R2Bucket` includes account ID, jurisdiction and name. `IssuedToken` carries the token ID and derived secret only while issuing the connection. Produce `bucketEndpoint(bucket: R2Bucket): string` and `buildS3Connection(bucket: R2Bucket, token: IssuedToken, cdnDomain?: string): S3Connection`.

- [x] Write `cloudflare.test.ts` using transport fixtures with page numbers for accounts and cursors for buckets. Cover repeated/missing cursor handling, wrong jurisdiction/invalid bucket data, same-name buckets from different jurisdictions, and domain filtering for disabled, inactive, invalid, duplicate and `r2.dev` hostnames. Assert the Sender requests use authorization headers and only the documented Cloudflare API operations. Assert exact policy resources and permission-group selection for each access level. Test malformed or lost create responses, missing group, unknown effective policy, exact token-name search across pages, and idempotent revocation when Cloudflare explicitly confirms that the issued token is absent.

  ```ts
  expect(await cloudflare.listDomains(bucket)).toEqual(["assets.example.com", "static.example.com"]);
  expect(bucketEndpoint(euBucket)).toBe(`https://${accountId}.eu.r2.cloudflarestorage.com`);
  expect(createPolicy.resources).toEqual({ [`com.cloudflare.edge.r2.bucket.${accountId}_eu_application-assets`]: "*" });
  expect(createPolicy.permission_groups).toEqual([{ id: readOnlyGroupId }]);
  expect(await cloudflare.findAttemptTokens(accountId, "dc-r2-attempt")).toEqual([matchingTokenId]);
  expect(buildS3Connection(bucket, issuedToken)).toMatchObject({ region: "auto", forcePathStyle: true, accessKeyId: issuedToken.id });
  expect(buildS3Connection(bucket, issuedToken)).not.toHaveProperty("sessionToken");
  expect(buildS3Connection(bucket, issuedToken)).not.toHaveProperty("cdnDomain");
  ```

- [x] Run `npm --prefix frontend run test -- --run src/cloudflare.test.ts`. The first run failed on behavior assertions before implementation was corrected.
- [x] Implement Cloudflare's account and bucket list pagination, validated account/jurisdiction/bucket identity, selected-bucket custom domains and documented S3 endpoint mappings. Keep domain eligibility rules in this module. Parse successful Cloudflare JSON shape before use and sanitize failures with operation type and bounded copy.
- [x] Implement exact group discovery, account token create, SHA-256 lowercase-hex secret derivation using Web Crypto, exact attempt token lookup, and revocation. An incomplete or contradictory issuance reply after dispatch must preserve enough nonsecret context for Task 5 to reconcile. A provider rejection only counts as definitive when the response establishes that issuance did not occur. Credential values never appear in errors or test fixture names.
- [x] Rerun the focused tests. Expect successful pagination, selection, policy and error cases. Commit both files.

### Task 5: Orchestrate assignment, revocation and reconciliation

**Files:** Create `frontend/src/connection-operation.ts` and `frontend/src/connection-operation.test.ts`.

**Interfaces:** Consume `ResolvedConnectRequest`, `CloudflareClient`, `R2Bucket` and the SDK core actions. Produce `createConnectionOperation(wire: Wire, cloudflare: CloudflareClient, request: ResolvedConnectRequest): ConnectionOperation`. A `Selection` has `bucket: R2Bucket` and optional `cdnDomain`. `ConnectionOperation` exposes `confirm(selection: Selection): Promise<OperationOutcome>`, `check(): Promise<OperationOutcome>` and `retryCleanup(): Promise<OperationOutcome>`. `OperationOutcome` distinguishes `created` with connection ID, `selectionChanged`, `failed` with sanitized copy and a retryable confirmation, `unresolved` with attempt reference, and `cleanupFailed` with attempt reference. The operation stores only nonsecret values after it constructs the assignment payload. UI cancellation belongs to Task 6.

- [x] Write `connection-operation.test.ts` with deferred RPC and Cloudflare responses, fake time, and authoritative label-scoped reads. Cover revalidated domain disappearance before issuance, two simultaneous confirms producing one token/one assignment, exact assigned metadata and trusted caller IDs, pre-dispatch failure with token cleanup, raw status-only dispatched errors remaining ambiguous because the published bridge defines no verified pre-write rejection marker, malformed/mismatched acknowledgement, late success after an empty lookup, retry cleanup, and a lost token value reconciled by singular exact name. Add negative cases for duplicate token matches, duplicate connection matches, wrong connection ownership, no readable Commander response, and a read failure that must not trigger deletion.

  ```ts
  expect(issueToken).toHaveBeenCalledTimes(1);
  expect(createConnectionCalls).toHaveLength(1);
  expect(createConnectionCalls[0].payload).toMatchObject({ connect_manager_id: "consumer", resource_id: "r1", external: true });
  expect(lookupFilters).toMatchObject({ resource: "r1", manager: "consumer", labels: { "connection-attempt": attemptId }, include_labels: true });
  expect((await unresolvedOperation.check()).kind).toBe("unresolved");
  expect(revokeIssuedToken).not.toHaveBeenCalled();
  expect(await operationWithLateAck.check()).toEqual({ kind: "created", connectionId: "c1" });
  expect(revokeForLostTokenValue).toHaveBeenCalledWith(accountId, exactRecoveredTokenId);
  ```

- [x] Run `npm --prefix frontend run test -- --run src/connection-operation.test.ts`. The first run failed because the implementation did not yet exist.
- [x] Implement `createConnectionOperation` with one synchronous guard and one random UUID per confirmed attempt. Revalidate CDN eligibility and the confirmed choice before issuing. Name the credential `dc-r2-<uuid>` and attach `connection-attempt: <uuid>` to the assignment. Assign flat metadata with SDK core actions. Track the initial write promise across the observation deadline so `check()` can reconcile late acknowledgements without writing. Use exact scoped, paginated label lookup and confirm one matching detail has the same identity, access key ID and nonsecret configuration. A contradictory correlation stays unresolved.
- [x] Implement cleanup branches. Use proof of pre-dispatch failure to revoke after an assignment failure. The published bridge documents no structured pre-write rejection marker; all dispatched rejections remain ambiguous, including status-only 4xx. During ambiguous issuance, recover by exact attempt name and delete only a uniquely identified token when no assignment started. Do not replay a write with unknown outcome. Allow retrying confirmed cleanup for the same token. Release the confirmation lock only after a safe terminal result or verified cleanup.
- [x] Run the focused tests with fake time and `npm --prefix frontend run build`. Tests pass and the production bundle builds. Commit both files.

### Task 6: Ship the embedded form and verify the consumer round trip

**Files:** Replace `frontend/src/main.tsx`, `frontend/src/App.tsx`, `frontend/src/main.test.tsx` and `frontend/src/App.test.tsx`. Create `frontend/src/ConnectView.tsx` and `frontend/src/config.ts`. Modify `frontend/src/vite-env.d.ts`, `frontend/vite.config.ts`, `frontend/package.json` and `frontend/index.html`. Move the publish manifest from `installer/deploy-commander.json` to `frontend/deploy-commander.json` and update its description. Remove superseded legacy files under `frontend/src/` after the replacement builds.

**Interfaces:** `App({ wire, config }: { wire: Wire; config: ManagerConfig }): ReactNode` owns standalone setup and the invocation boundary. `ConnectView({ wire, request, config, complete, fail }: ConnectViewProps): ReactNode` owns the called flow and uses SDK configuration components. `ManagerConfig` contains `oauth: { kind: "configured"; settings: OAuthSettings } | { kind: "missing"; message: string }` and optional preferred `oauthManagerId` and `senderManagerId`. `readManagerConfig(env: ImportMetaEnv): ManagerConfig` parses public `VITE_CLOUDFLARE_OAUTH_CLIENT_ID`, `VITE_CLOUDFLARE_OAUTH_RETURN_URL`, `VITE_CLOUDFLARE_OAUTH_READ_ONLY_SCOPES`, `VITE_CLOUDFLARE_OAUTH_READ_WRITE_SCOPES` (space-separated exact IDs), optional `VITE_COMMANDER_OAUTH_MANAGER_ID` and `VITE_COMMANDER_SENDER_MANAGER_ID`. Missing authorization configuration is an actionable called-view error and leaves standalone registration available.

- [x] Write the recording-wire tests against the actual SDK components. Exercise direct browser guidance, one embedded wire and `end()` on teardown, standalone setup/adoption, unsupported input, missing/multiple extensions, sender pending approval and retry, old grant mismatching a pending attempt, multiple accounts and same-name buckets, stale account/domain reads, unavailable jurisdiction, and no/one/multiple qualifying domains. Drive a successful consumer invocation using the exact `{ action, resource, metadata }` request. Verify the standard create response and the consumer's subsequent scoped read of the new connection. Add tests for cancellation before issuance, duplicate click protection, required CDN error, unresolved write recovery and sanitized messages after provider/Commander errors.

  ```ts
  expect(confirmButton).toBeDisabled();
  expect(issuedBeforeConfirmation).toBe(0);
  expect(unmountedWire.end).toHaveBeenCalledTimes(1);
  expect(ownerClose).toHaveBeenCalledExactlyOnceWith({ manager: "owner", ok: true, result: { kind: "created", resourceId: "r1", connectionId: "c1" } });
  expect(consumerAuthorizedConnections).toContainEqual(expect.objectContaining({ id: "c1", resource: "r1", manager: "consumer" }));
  expect(cancelledClose.result).toEqual({ kind: "cancelled" });
  expect(writesAfterCancel).toHaveLength(0);
  ```

- [x] Run `npm --prefix frontend run test -- --run src/main.test.tsx src/App.test.tsx`. Expect failures against the old entry points.
- [x] Replace `main.tsx` and `App.tsx` with the stable wire and `ManagerInvocationSection`. Use raw metadata in the SDK definition and run the async validation in the called view so it can return standardized failure. Use SDK `ConfigurationSection` and import `@ezenki/deploy-commander-manager-sdk-react/styles.css` once. Give the SDK invocation context sole ownership of terminal closure. Use a single wire teardown for the interface lifetime. Present safe messages when host setup fails.
- [x] Implement `ConnectView.tsx` to select the extensions, manage OAuth launch/check/cancel, load accounts then buckets then domains, and present the read-only summary and explicit **Create connection** action. Use request generations or effect cleanup to ignore stale async results, and keep connection credentials out of React state. Restore form actions only for safe retry states. Expose **Check connection** and cleanup retry on the corresponding outcomes. Allow explicit return of an unresolved failure with its attempt reference. Disable cancellation during the in-flight confirmed operation while permitting cancellation before issuance and on OAuth/setup errors.
- [x] Make Vite's production asset paths relative, publish only `frontend/dist`, set the `publish:manager` script to `deploy-commander publish`, and remove old frontend components, API, JWT, stylesheet, redirects, workflows and their obsolete tests after the replacement. Remove the legacy Tailwind build dependency and plugin if the package stylesheet renders independently as documented.
- [x] Run `npm --prefix frontend run test -- --run` and `npm --prefix frontend run build`. Expect the real SDK round trip to pass and the bundle to include the package styles. Commit the frontend replacement and manifest.

### Task 7: Deliver reusable integration guides and retire the legacy build

**Files:** Create `docs/integrations/MULTI_RESOURCE_MANAGER_GUIDE.md` and `docs/integrations/S3_RESOURCE_CONNECTION_GUIDE.md`. Add a link to those guides from `docs/integrations/CREATE_CONNECTION_BLOCK.md`. Rewrite `README.md` and `CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md` for the new build and Cloudflare-specific setup. Remove the obsolete tracked `backend/`, remaining `installer/`, root `Dockerfile`, `build.sh` and `tests/build.test.sh`. Preserve historical design and plan documents and `.dockerignore`, which also applies to the development container context.

**Interfaces:** The guides consume the exact wire envelope, connection result and S3 metadata schema from Tasks 1, 2 and 6. The maintained build entry points are `npm ci`, `npm test -- --run`, `npm run build` and `npm run publish:manager` from `frontend/`.

- [x] Write the provider-independent guides with typed discovery and invocation examples. Show resource IDs, same-kind registration identity, capability labels, ownership and validation, standard S3 inputs and outputs, optional field omission, explicit confirmation, correlation and consumer verification. Explain the boundary between the stock SDK block's fixed request and the standard parameterized envelope. Add cross-links and keep the connection block guide's existing text. Preserve its pre-existing working-tree content if its file is still untracked.
- [x] Write Cloudflare setup and cutover documentation. Include a scope verification matrix for account/bucket/domain discovery, both object permission levels, permission-group lookup, token list/create/delete and recovery. Explain callback registration, allowlisted HTTPS return, extension selection, Sender hostname approval, verified scope configuration, jurisdiction coverage, active CDN rules, identity-preserving adoption, and the publisher's existing-redirect behavior. Include operator reconciliation by attempt reference. Use no real credential examples.
- [x] Remove the enumerated tracked legacy build files with Git. Preserve unrelated user files in the working tree and developer-container tooling. If `CREATE_CONNECTION_BLOCK.md` is untracked, keep its additive link in the shared checkout and commit the two new guides and the other authored files by path. Do not stage unrelated supplied guides.
- [x] Verify the new relative document links and parse the example JSON. Run `npm --prefix frontend run test -- --run` and `npm --prefix frontend run build` after removal. Confirm the README's maintained commands use only `frontend/`. Commit the new documentation and tracked retirement changes.

### Task 8: Verify the complete approved design

**Files:** Review all committed changes and record task checkboxes in this plan. Fix defects in their owning task files and rerun the focused check and full build.

- [x] Perform a clean `npm --prefix frontend ci`, `npm --prefix frontend run test -- --run`, `npm --prefix frontend run build`, and `git diff --check`. Verify the final bundle contains the package CSS, resolves assets under a nested path, and has no legacy service, installer or Chromium storage dependency for the connection workflow.
- [x] Inspect the recorded workflow for one owned resource registration, request-by-ID, exact access policy and flat credential configuration, one assignment, verified returned connection ID, and no credential data in the invocation response or logs. Review the UI with SDK styles at narrow and wide viewports and by keyboard when browser access is available.
- [x] In an authorized, preconfigured Commander and test Cloudflare environment, verify OAuth client capability and granted scopes, sender approval and account selection, R2 list behavior, active domain selection and required-CDN blocking, read-only and read-write issuance, wrong-bucket denial, authorized connection detail and revocation after a verified terminal failure. Use existing test buckets and authorized test credentials. Never publish or mutate a production deployment for this check. If a fixture or access is missing, report the exact live cases that remain unverified and complete all independent local verification.
- [x] Compare the implementation with every section of the approved design. Check all completed tasks, identify any genuine blocker against the corresponding task, and record the current branch and implementation worktree merge status in the handoff.

### Task 8 verification record

Clean `npm ci`, all 85 frontend tests, the production Vite build, `git diff --check`, packaged SDK stylesheet selectors, and relative `./assets/` output all pass. The recording-wire workflow verifies the registered resource lookup, bucket-only read permission policy, one token create, one flat connection assignment, the ID-only completion response, and the consumer's scoped read. The final audit added a generic kind/action resolver test, confirmed uncertain registration writes stay in a read-only check state, tightened JSON request field validation against inherited fields, and added a regression test proving cancellation during delayed OAuth startup cancels the late authorization without opening its URL or issuing credentials.

No Cloudflare OAuth configuration, Commander publisher credentials, preconfigured Commander test instance, test Cloudflare account, browser automation binary, or visual browser session is available in this workspace. Live OAuth scope and callback behavior, live Sender approval, account selection, jurisdiction bucket listing, active domain and required-CDN behavior, read-only/read-write S3 behavior, wrong-bucket denial, authorized connection-detail read, and revocation after a verified terminal failure remain unverified. Narrow/wide visual and keyboard review also remain unverified; the built SDK styles and responsive rule were inspected in the emitted bundle. No live publish or production mutation was attempted.

Audit note: after updating the development-only `ws` dependency to 8.23.2, `npm ci` reports four high-severity advisories because the required installer-interface 0.9.0 dependency pins `tar` to `^7.5.22`; npm reports no compatible fix. The affected `tar` import is in the package's publisher CLI, not the browser interface bundle. No override was added to the pinned SDK dependency tree.

Final branch: `2026-12-13-cloudflare-manager`. No separate worktree was used; this branch has not been merged to `main`.
