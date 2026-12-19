# Cloudflare API connection blocks

Status: approved by the user on 2026-12-19, including the optional `request` parameter. Planning is in Sol. Implementation must wait for the user to switch to Luna after the implementation plan is ready.

## Intent and scope

Other Deploy Commander managers need reusable consumer blocks for the existing Cloudflare Manager `cloudflare-api` resource. Deliver an installable adapter for every SDK framework: React, Vue, Svelte, and Angular. The consuming manager chooses whether it supplies the connection request or lets its user enter one. Keep the feature in its own top-level `connection-blocks/` folder.

The block discovers accessible Cloudflare API resources, lists the current consumer's connections, opens the owner for approval, verifies completion against authorized reads, and returns a selected connection ID. Existing connections can be selected without creating another token. The owner retains Cloudflare authorization, inventory discovery, policy resolution, token issuance, assignment recovery, and revocation.

Do not add an S3 block, a Cloudflare API client, OAuth to consumers, automated token issuance, or publication to npm as part of implementation. Prepare packages for publication and document installation; actual publication is a separate action. Do not change the existing S3 contract.

## Approaches

Use one framework-independent core and four thin framework adapters. This follows the repository's PostgreSQL integration precedent and keeps request validation, wire behavior, and selection consistent. Independent implementations in each framework would duplicate authorization and race handling. Direct wrappers around the SDK `ConnectionSection` cannot send this owner's parameterized `connect` envelope: SDK 1.1.0 hardcodes `purpose: "createConnection"`.

Reuse the SDK's exported selection controller with resource-specific consumer actions where its behavior fits. Keep parameterized invocation and extra asynchronous guards in the shared core. Do not patch the SDK, spoof a wire to rewrite requests, or introduce a second transport. Adapter UI uses its framework SDK's configuration/status primitives and public stylesheet.

## Folder and package layout

Everything specific to the consumer feature, including package tooling, lockfile, tests, examples, and its README, belongs under:

```text
connection-blocks/
  package.json
  package-lock.json
  README.md
  packages/
    core/
    react/
    vue/
    svelte/
    angular/
  tests/
  examples/
```

Use a self-contained npm workspace rooted at `connection-blocks/`; keep the existing `frontend/` independent. Proposed publishable package names are `@ezenki/deploy-commander-cloudflare-api-connection-core`, followed by the same prefix with `-react`, `-vue`, `-svelte`, and `-angular`. Each adapter exports `CloudflareApiConnectionBlock` and the public selection and request types. The core exports shared contracts, parsers, draft conversion, consumer actions/controller, and a deployment preflight helper. Package outputs include JavaScript, declarations, and framework metadata/source where required by each framework's library tooling. Packages must work after packing and installing outside the workspace; do not depend on repository source aliases.

Use Manager SDK core/adapters 1.1.0 and installer interface 0.9.0 as the tested baseline. Declare suitable peer dependencies consistent with these packages, with framework peers React 19, Vue 3.5, Svelte 5.20 or newer in the supported major, and Angular 21. Keep framework runtimes out of bundled library output. The existing frontend versions remain unchanged.

## Public API and selection

All adapters expose the same behavior through their framework's normal props/events:

- `wire`: required consumer-owned installer-interface wire. The block never creates or ends it.
- `request?: CloudflareApiConnectOptions`: optional manager-supplied settings. When supplied, use the validated object and show its read-only summary. When omitted or `undefined`, show the user selection form. There is no separate mode parameter or string sentinel. A supplied invalid object is a validation error and must not silently fall back to user selection. The final request sent to the owner always requires at least one permission policy.
- `data`: required `{ connectionIds: readonly string[] }`, initially empty or hydrated from the consumer's settings.
- `onDataChange` in React/Svelte, `data-change` in Vue, and `dataChange` in Angular: emit the next selection for the parent to feed back and persist if desired.
- `resourceId`: optional pin to one registered Cloudflare API resource UUID.
- `autoSelectSingleConnection`: optional, defaults to true, with deliberate removal suppressing reselection while mounted.
- `title` and `description`: optional display text.

Allow one selected connection. Render a resource selector, existing connection choices, selected ID with Remove, a Create Cloudflare API connection action, and loading/status/error states. Remove only clears the selection. Revocation remains in the Cloudflare owner's management interface.

Creating requires a valid current request even when existing connections are available. Invalid request drafts disable creation and show field validation; they do not prevent the user from choosing or removing an existing connection. Changing the request does not silently replace or delete a saved selection. Requests describe new connection creation; selecting an existing connection is an explicit reuse choice, not a claim that its grants exactly match the current creation draft. Document that consumers validate their own required permissions against the actual connection when deploying.

## Manager-supplied mode

Passing a request object sends exactly its validated account constraint, separate policies, scopes, and optional expiration to the owner. Show a nonsecret read-only request summary so users understand what creating a connection will request. Do not expose fields that override the manager's request.

Example:

```tsx
<CloudflareApiConnectionBlock
  wire={wire}
  request={{
    policies: [
      { permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone" } },
    ],
  }}
  data={data}
  onDataChange={setData}
/>
```

The owner still lets the operator choose an account, choose zones/buckets when their identities are omitted, and choose an earlier expiration. It resolves permission selectors and grants nothing without explicit approval.

## User-supplied mode

Omitting `request` renders a structured form within the connection block. The consuming manager chooses the behavior by supplying or omitting this one optional parameter; users cannot toggle a manager-supplied request into an editable request.

```tsx
<CloudflareApiConnectionBlock
  wire={wire}
  data={data}
  onDataChange={setData}
/>
```

The prompt has an optional account ID; an editable list of separate policies; one or more permission selectors per policy, each using either an exact name or an ID; account, zone, or R2 bucket scope; and optional expiration. Start with one policy, one blank permission selector, account scope, and no expiration. No permission or wildcard is preselected.

For zone and bucket scopes, offer three explicit choices: choose specific items in the owner (omit identities), require exact supplied items, or request all items in the selected account (`all: true`). Exact zones use ID fields. Exact buckets use name plus jurisdiction, default/eu/us/fedramp. Changing scope mode removes incompatible draft fields. All-items selection is visibly explicit and is still reviewed by the owner. Provide add/remove controls for policies, permission selectors, and exact resource selectors. Enforce the owner's existing limits and schema without merging policies. Accept expiration as UTC RFC3339 input with a clear label; omission means no requested maximum, and a supplied time must still be in the future at submission.

Do not fetch Cloudflare catalogs, accounts, zones, or buckets in this form. Names and IDs entered here are request selectors, validated and resolved authoritatively in the owner's interface. Preserve the nonsecret draft on cancellation or failure so users can correct and retry. Snapshot and validate it on Create; lock resource/request edits and duplicate creation while its owner interface is open.

## Shared contracts and owner integration

Extract the existing request and connection types/parsers from `frontend/src/cloudflare-api-contracts.ts` into the shared core's contracts module, preserving behavior. Define the jurisdiction union in the shared module so the library does not import frontend Cloudflare code. Keep a frontend compatibility re-export and existing import paths. Update the frontend to consume the packed/local core through a declared local package dependency, without requiring the four adapters or their dev dependencies to build the owner.

Use one canonical implementation of the schema. Run the current owner contract tests against the re-export and new core tests against the package export. The frontend must still install and build from its own directory using documented commands. Document the required core build before frontend install/build in a fresh checkout and maintain the frontend lockfile. Do not pull all connection-block development tooling into the owner frontend.

## Discovery, invocation, and validation

Discover public summaries for external resources of type `cloudflare-api` named `Cloudflare API`, owned by another manager. These match the existing registration. Check the same eligibility for a pinned resource; a pin is not an authorization bypass. Do not require a public `connect` label that the current registration does not publish. Public summaries cannot prove private registration metadata, so the owner remains responsible for validating its registration and supported action before any Cloudflare work.

Use typed SDK actions / installer-interface RPC to read the current consumer identity, resources, and consumer-scoped connections. Paginate fully with progress/offset validation. Validate IDs, consumer/resource ownership, eligible resource and external status, matching config identity, and the existing versioned connection metadata before treating a connection as usable. Do not put `apiToken` into reactive UI state: retain sanitized summaries and selected IDs only. Expired and not-yet-valid connections are not usable. A malformed row is not selectable; report a safe problem without rendering its private config.

On Create, recheck the resource and current request, then call:

```ts
wire.startInterface({
  manager: resource.manager,
  metadata: { action: "connect", resource: resource.id, metadata: request },
});
```

Wait for the child close response. Check the responding owner and the exact result union. For `created`, require the requested resource ID, refresh the consumer's authorized connections, require the returned connection ID to be present, and validate its current detail before emitting that ID. Check caller identity/resource/config relationships; do not trust a successful close payload alone. For `cancelled`, preserve selection and draft. Show safe failures without raw RPC error details, token values, or private config. There is no automatic retry of the owner invocation after an uncertain result.

Guard resource and connection reads, hydrated selection validation, and child completion against changed wire, pin, resource, mode, or request and unmount. A late result cannot select a connection for another resource/context or overwrite a newer selection. Release loading state after recoverable failures and offer retry. Reuse SDK selection behavior where possible and cover any additional generation guards in core tests.

Export a preflight helper taking the current wire, connection ID, and optional pinned resource ID. It reads fresh authorized data, performs identity, eligibility, metadata, expiration and not-before checks, and returns typed connection metadata for immediate deployment use. It must not cache credentials or print response contents. The consumer is responsible for checking application-specific required grants and passing secrets through Commander's supported secret channels. Document this distinction from basic picker eligibility and show a deployment example.

## Framework UI and integration documentation

Use the matching SDK stylesheet and configuration/status components. Accessible labels, field validation, keyboard operation, disabled pending controls, and consistent wording apply to all adapters. Avoid framework-specific divergences in defaults or request behavior. Small textual layout:

```text
Cloudflare API
  Resource: [Cloudflare API owner / resource ID]
  Existing connections: [Select ID]
  Selected: ID [Remove]
  Request summary OR editable request form
  [Create Cloudflare API connection]
  Status / validation feedback
```

The feature README documents package installation, supported peer versions, building and packing, wire lifetime, controlled selection, both modes in all four frameworks, pinning, explicit all-item requests, owner approval/cancellation, reuse semantics, deployment preflight, and revocation through the owner. Add a short link from the repository README and Cloudflare integration guide. Standalone consumer smoke examples stay in `connection-blocks/examples/` and must consume built package exports.

## Verification and completion

Core recording-wire tests cover eligible discovery/pinning, full pagination, consumer scoping, request envelope and separate policies, validation before invocation, child responder identity, cancellation, malformed and forged success results, authorized completion read, invalid/expired/not-yet-valid metadata, nonsecret emitted state, duplicate-create prevention, stale reads and child completions, selected-ID hydration, deliberate removal after auto-selection, and disposal. Never assert only implementation internals where observable behavior can be tested.

Adapter interaction tests in each actual framework cover supplied request summary versus omitted/undefined request form, invalid supplied settings without fallback, request-form editing and conversion, invalid creation, successful selection emission, cancellation preservation, and Remove. Build and typecheck each adapter, including Angular's library compilation and a real consumer template. Pack every package and smoke-build consumer examples using the packed artifacts so undeclared workspace dependencies, missing styles/source/metadata, declaration errors, and framework import problems are caught.

Run the existing frontend tests and production build after contract extraction, including S3 regressions. Compare the delivered implementation against the entire approved plan before claiming completion. Local recordings/builds do not establish live Commander/Cloudflare behavior; preserve a live owner/consumer smoke checklist and state if it was unavailable.

No implementation worktree is created during planning. If Luna uses a worktree, report whether it is merged and offer the user a merge option when it remains unmerged. Track unfinished tasks and verification in the implementation plan across interruptions and context transitions.
