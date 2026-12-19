# Cloudflare Manager integration guide

Cloudflare Manager publishes two independent external resources: **Cloudflare R2 S3** (`s3`, key `cloudflare-r2-s3`) and **Cloudflare API** (`cloudflare-api`, key `cloudflare-api`). Both expose `connect`. S3 advertises `cdn: supported`; individual buckets may or may not have an active CDN domain. API connections issue reviewed account-owned Cloudflare API tokens. Resource kind determines which request metadata and connection contract apply.

This guide covers Cloudflare-specific setup and operation. For consumer implementation, use the dedicated [Cloudflare API resource integration guide](CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md) or the [S3 resource connection standard](S3_RESOURCE_CONNECTION_GUIDE.md). The shared action envelope is described in the [multi-resource manager guide](docs/integrations/MULTI_RESOURCE_MANAGER_GUIDE.md).

| Consumer needs | Resource | Integration guide |
| --- | --- | --- |
| Reviewed account, zone, or R2 API permissions | `cloudflare-api` | [API requests, connection blocks, and deployment checks](CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md) |
| Portable endpoint/bucket/access-key S3 credentials | `s3` | [S3 connection standard](S3_RESOURCE_CONNECTION_GUIDE.md) |

## Consumer request

For an S3 connection, discover a public resource summary from the Cloudflare Manager's resource list, verify its owner, external flag, kind, display name, and `cdn: supported` label, then open its published interface with the standard request envelope. For an API connection, use the [API consumer flow](CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md#connect-without-a-framework-adapter); it requires no public CDN or action label.

```ts
const child = await wire.startInterface({
  manager: cloudflareManagerId,
  metadata: {
    action: "connect",
    resource: s3Resource.id,
    metadata: { access: "read-write", cdnRequired: false },
  },
});

const response = await child.close;
if (!response.ok) throw new Error(response.error?.message ?? "Connection was not created");
const result = response.result as { kind: "created"; resourceId: string; connectionId: string };
if (response.manager !== cloudflareManagerId || result.kind !== "created" || result.resourceId !== s3Resource.id) {
  throw new Error("Cloudflare Manager returned an unexpected result");
}

// Read through the consumer's own authorized scope and verify the result.
const saved = await caller.getConnection(result.connectionId);
if (saved.connection.id !== result.connectionId || saved.connection.resource !== s3Resource.id || saved.connection.manager !== await caller.getManager()) {
  throw new Error("The connection is not authorized for this resource and consumer");
}
```

For read-only access use `access: "read-only"`; read-write access permits object upload, overwrite, and delete. `cdnRequired` defaults to false. If true, the request cannot complete without an active custom domain. Cancellation returns `{ "kind": "cancelled" }`; neither credentials nor provider tokens appear in the interface result.

## Extension setup

The published interface uses the public Manager SDK and its wire lifecycle. It discovers OAuth and HTTP Sender extensions through SDK extension actions. It does not call the Cloudflare API from a backend or browser `fetch` path.

### OAuth extension

Configure a public Cloudflare OAuth client in the OAuth extension. Register the exact HTTPS return URL in the extension and Cloudflare client. The interface accepts a configured client ID, HTTPS return URL, two S3 scope profiles, and a separate API scope profile at build time. It shows a setup message and leaves resource registration available when those values are missing. See the [environment variables](README.md#cloudflare-and-commander-setup).

OAuth scope identifiers and permissions may change. Confirm the available IDs in Cloudflare's [`GET /oauth/scopes` catalog](https://developers.cloudflare.com/api/typescript/resources/iam/subresources/oauth_scopes/methods/list/) and test the extension's granted-scope response before publishing. The authorization profiles need enough access for the manager's operations below. Both profiles need credential lifecycle capabilities because even read-only object access requires issuing and later reconciling an account-owned token. For OAuth token provisioning, verify Cloudflare's `account_api_tokens:create` scope and the current account token list/create/delete requirements; do not assume that the S3 object's read-only permission makes the manager's setup OAuth profile read-only.

The selected account member must have Cloudflare's API Token Provisioning capability or Super Administrator rights to create account-owned tokens. Cloudflare limits provisioned token permissions to the actor's own permissions and OAuth grants. A denied or incomplete scope grant blocks the flow; it never falls back to broader access.

### HTTP Sender extension

The HTTP Sender must approve the fixed hostname `api.cloudflare.com`. The manager displays approval status and can request approval through the documented Sender operations. It sends all Cloudflare API calls through that extension and rejects a request unless the origin remains `https://api.cloudflare.com`.

## Cloudflare API capability and permission verification

Before release, verify the following calls against a disposable account and the exact OAuth extension/client. The IDs in OAuth profiles are Cloudflare OAuth scope IDs; they are separate from the named S3 permission groups selected for a resulting bucket token.

| Manager operation | Cloudflare API capability to verify | Required result |
| --- | --- | --- |
| List accounts | Account list visibility for the authorizing member | Only accounts available to that member are shown |
| Discover buckets | R2 bucket list/read for selected account and each supported jurisdiction | Existing buckets only; unsupported jurisdictions show a retryable error |
| Discover domains | Custom-domain list for the selected R2 bucket | Include only enabled domains with active ownership and active SSL; exclude `r2.dev` |
| Select token permission group | Account token permission-group list for `com.cloudflare.edge.r2.bucket` | Resolve the exact `Workers R2 Storage Bucket Item Read` or `... Write` group ID; fail if missing or ambiguous |
| Create token | Account-owned token create and `account_api_tokens:create` OAuth capability | One account-owned token, one bucket resource, one selected object permission |
| Reconcile token | Account token list/read with visibility of the exact manager token name | Recover only a unique matching token ID; never choose by approximate name |
| Clean up token | Account token delete for a token created by this attempt | Revoke only after non-assignment is established; confirm cleanup or expose retry |
| Verify resulting S3 permission | R2 S3 API with the issued credential | Read-only cannot mutate; read-write can mutate; neither can administer buckets |

The application token policy uses the exact resource key `com.cloudflare.edge.r2.bucket.<ACCOUNT>_<JURISDICTION>_<BUCKET>` and the single selected group. The API discovery permission for the OAuth actor and the permission on the resulting S3 token are different grants. Confirm the permission name and resource scope in the current [Cloudflare R2 token guide](https://developers.cloudflare.com/r2/api/tokens/), [account token create API](https://developers.cloudflare.com/api/accounts/tokens/methods/create/), [permission group list API](https://developers.cloudflare.com/api/accounts/tokens/permission-groups/methods/list/), and [custom domain list API](https://developers.cloudflare.com/api/r2/buckets/domains/custom/methods/list/).

Cloudflare returns the new API token's one-time value on creation. The manager uses it only to derive the S3 secret key, assigns the flat connection configuration, and discards the token value. Never put the Cloudflare bearer token or S3 secret in logs, local storage, UI errors, or invocation results.

## User flow and failure recovery

The user chooses an OAuth extension and Sender extension when more than one candidate is available, authorizes the requested access profile, confirms Sender approval, then chooses an account, bucket, and eligible domain. The summary shows the endpoint, bucket, jurisdiction, object permissions, and selected domain before the user confirms **Create connection**. Credential generation happens only after that explicit confirmation.

The standalone manager view exposes separate S3 and API registrations. For the S3 registration, if it finds the verified legacy Cloudflare provisioner resource, it offers explicit adoption. Adoption preserves that resource ID and unrelated metadata and labels while adding the current registration key, supported action, and `cdn: supported` label. It does not create a duplicate resource or modify buckets. If ownership, legacy markers, name, kind, or external status do not match, resolve the conflict in Commander instead of adopting it.

Bucket discovery supports the default, EU, US, and FedRAMP jurisdictions where Cloudflare exposes them to the account. Endpoint hostnames are jurisdiction-specific; every connection still uses S3 signing region `auto` and path-style addressing. A jurisdiction discovery error is shown separately so the user can retry while using other available buckets.

Buckets are identified by account, jurisdiction, and name so same-name buckets do not collide. Domain discovery is repeated immediately before token creation. If the domain is no longer eligible, the user must review the updated selection. The manager does not change bucket privacy, bucket settings, domains, or DNS.

Each confirmed attempt has a unique nonsecret attempt reference. If the Cloudflare create response is lost, the manager looks up that exact token name and only uses a unique match. If the Commander assignment response is ambiguous, it performs bounded reads scoped to the consumer, resource, and attempt label. It does not replay assignment or revoke while the outcome is ambiguous. A definitively established non-assignment permits cleanup; if cleanup fails, the UI keeps the same attempt available for cleanup retry. An operator receiving an unresolved attempt reference should inspect the matching consumer/resource connection and Cloudflare token before taking manual action.

The published Commander interface contract does not expose a verified structured marker that distinguishes a dispatched assignment rejected before persistence from a response lost after persistence. Therefore dispatched assignment failures remain unresolved until a scoped read confirms one valid assigned connection or an operator establishes the terminal state. A status code alone is not treated as proof of non-assignment.

## Build, publish, and cutover

The maintained owner interface lives in `frontend/` and imports the shared API contracts from `connection-blocks/packages/core`. From the repository root, build core before installing and building the owner:

```sh
npm --prefix connection-blocks ci
npm --prefix connection-blocks run build:core
npm --prefix frontend ci --install-links=true
npm --prefix frontend test -- --run
npm --prefix frontend run build
npm --prefix frontend run publish:manager
```

The Vite build uses relative asset paths and outputs to `frontend/dist`. `frontend/deploy-commander.json` publishes that directory only. Build-time `VITE_` configuration is public interface configuration, never a secret.

The existing publisher does not replace an already-deployed manager redirect. A new manager can publish and open the static frontend directly. An existing service installation requires an operator-controlled cutover to the hosted interface; separately inspect and retire its old service, redirects, and records. Publishing alone does not migrate or delete them. See [Manager Interface Guide: publishing behavior](docs/integrations/MANAGER_INTERFACE_GUIDE.md#publishing-a-built-manager-interface).

## Live verification checklist

Use a configured staging Commander and disposable Cloudflare account. Do not run this against production resources.

1. Verify extension discovery, selected extension identity, OAuth callback, granted scope profile, Sender approval, and account selection.
2. Verify bucket pagination in default, EU, US, and FedRAMP jurisdictions available to the test account; verify same-name buckets remain distinct.
3. Verify domain filtering for disabled, inactive ownership, inactive SSL, duplicate, `r2.dev`, and multiple active custom domains.
4. Verify that no-domain buckets work when CDN is optional and are blocked when `cdnRequired` is true.
5. Create read-only and read-write connections. Check exact account-owned token policy, one bucket resource, matching access key/secret, and authorized consumer connection read.
6. Verify read-only object list/read succeeds and upload/overwrite/delete fail. Verify read-write object operations succeed and bucket administration remains unavailable.
7. Simulate a lost token creation response and ambiguous Commander assignment. Confirm exact-name reconciliation, no write replay, and no premature revocation. Verify cleanup only after non-assignment is established.
8. Cancel before confirmation and verify no token is created or connection assigned.
9. For a consumer connection block, discover and pin an eligible Cloudflare API resource, select an existing consumer connection, create once with an omitted request, then create with a manager-supplied request; approve and cancel both owner flows.
10. Verify Remove clears only selection, fresh Deploy preflight rejects expired/not-yet-valid connections, required policy checks succeed/fail as expected, and revocation remains in the Cloudflare API owner.

Record any unavailable extension, account, jurisdiction, permission, or test resource as an unverified live case. Unit and recording-wire tests do not prove Cloudflare's effective scopes or real API behavior.

## Cloudflare API resource

The dedicated [Cloudflare API resource integration guide](CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md) covers discovery, SDK and direct-core flows, request limits, completion validation, connection configuration, and deployment permission checks. This section covers owner setup and lifecycle details.

The **Cloudflare API** resource is an external `cloudflare-api` resource registered with key `cloudflare-api` and action `connect`. It does not replace or alter the `s3` resource. Requests use the same resource-ID envelope, but API requests have a separate strict metadata schema:

```ts
await wire.startInterface({
  manager: cloudflareManagerId,
  metadata: {
    action: "connect",
    resource: cloudflareApiResource.id,
    metadata: {
      accountId: "0123456789abcdef0123456789abcdef", // optional account constraint
      policies: [
        {
          permissionGroups: [{ id: "<cloudflare-permission-group-id>" }],
          scope: { type: "account" },
        },
        {
          permissionGroups: [{ name: "Workers R2 Storage Bucket Item Read" }],
          scope: { type: "r2-bucket", buckets: [{ name: "media", jurisdiction: "eu" }] },
        },
      ],
      expiresAt: "2027-06-01T00:00:00Z", // optional maximum; omit for no consumer-set maximum
    },
  },
});
```

Each policy has one or more exact permission-group selectors by Cloudflare ID or exact name and a separate scope. Selectors must resolve uniquely, be selectable for the authenticated account, and support the selected scope family. Multiple policies are retained as separate Cloudflare policies; the manager does not combine their permission groups or scopes into a broader cross-product.

Supported scopes are:

| Request scope | What the user selects | Resulting grant |
| --- | --- | --- |
| `{ type: "account" }` | No child resource | This Cloudflare account |
| `{ type: "zone", ids: ["<zone-id>"] }` | Each requested zone must still belong to the selected account | The exact zone IDs |
| `{ type: "zone" }` | Discovered zones or explicit all-zones approval | Selected zone IDs, or account-local all-zones grant after approval |
| `{ type: "zone", all: true }` | Explicit approval of all zones in the chosen account | Account-local all-zones grant |
| `{ type: "r2-bucket", buckets: [{ name, jurisdiction }] }` | Each requested bucket is rediscovered in its jurisdiction | Exact bucket identities |
| `{ type: "r2-bucket" }` | Discovered buckets or explicit all-buckets approval | Selected buckets, or account-local all-buckets grant after approval |
| `{ type: "r2-bucket", all: true }` | Explicit approval of all R2 buckets in the chosen account | Account-local all-buckets grant |

Only the account, zone, and R2 bucket scope adapters are supported. Other resource families are rejected until the manager can validate their permission grammar, account ownership, and inventory. An explicit `all: true` never means every account accessible to the authorizer. Do not pass arbitrary Cloudflare resource keys or a user scope.

`expiresAt` is a future UTC timestamp and acts as the consumer's maximum expiration. The review form defaults to the requested maximum when one is supplied and otherwise to **No scheduled expiration**. A user can select an earlier timestamp. The final preflight checks the timestamp again before creation. Cloudflare's account token API supports optional `expires_on`; omitting it requests no scheduled expiration.

### API OAuth profile and Cloudflare permission handling

Configure `VITE_CLOUDFLARE_OAUTH_API_SCOPES` independently from the two S3 OAuth profiles. The API profile must include the exact catalog IDs `account_api_tokens:create` and `account_api_tokens:write`: the former enables OAuth token provisioning, while account token write permissions are required to create/list/reconcile and delete account-owned tokens. The manager checks the authenticated OAuth scope catalog and the granted scope response before enabling issuance. Confirm IDs in Cloudflare's [OAuth scope catalog](https://developers.cloudflare.com/api/iam/oauth-scopes/methods/list/).

The authenticated actor also needs Cloudflare's **API Token Provisioning** role or Super Administrator authority to create account-owned tokens. Cloudflare constrains the token permissions to the actor's account permissions and the OAuth grant. Permission-group inventory is discovered from `GET /accounts/{account_id}/tokens/permission_groups`; `is_selectable` and each group's compatible scopes are checked before creation. Cloudflare remains authoritative and can still reject a token. The manager then stops and shows a safe error; it never retries with broader policies. Listing groups/details accepts Account API Tokens Read or Write, and deletion requires Account API Tokens Write. See Cloudflare's [token provisioning guide](https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/), [account token permission-group endpoint](https://developers.cloudflare.com/api/accounts/tokens/permission-groups/methods/list/), and [account token deletion endpoint](https://developers.cloudflare.com/api/accounts/tokens/methods/delete/).

The manager uses the existing OAuth and HTTP Sender extensions. HTTP Sender approval remains limited to `api.cloudflare.com`. Discovery failures, incomplete pagination, inaccessible requested scopes, stale inventories, nonselectable groups, mismatched returned policies, and mismatched expiration all block issuance.

### Cloudflare API connection configuration and consumer use

After user approval, a consumer's authorized connection read returns a versioned configuration of this shape:

```ts
interface CloudflareApiConnection {
  version: 1;
  apiToken: string; // secret; only read through the consumer's authorized connection
  tokenId: string;
  accountId: string;
  policies: Array<{
    effect: "allow";
    permission_groups: Array<{ id: string; name: string }>;
    resources: Record<string, "*" | Record<string, "*">>;
  }>;
  authorizedResources: Array<
    | { type: "account"; accountId: string }
    | { type: "zone"; accountId: string; zoneId: string }
    | { type: "r2-bucket"; accountId: string; name: string; jurisdiction: "default" | "eu" | "us" | "fedramp" }
    | { type: "all-zones" | "all-r2-buckets"; accountId: string }
  >;
  expiresAt: string | null;
  notBefore?: string;
}
```

Validate the result against the requested resource and consumer before using it. Do not put `apiToken` into logs, invocation completion, browser storage, service labels, or ordinary metadata. For ordinary Cloudflare APIs, use the token as a bearer token and only call endpoints covered by the returned policy list:

```ts
const saved = await caller.getConnection(result.connectionId);
if (saved.connection.manager !== await caller.getManager() ||
    saved.connection.resource !== cloudflareApiResource.id ||
    saved.connection.id !== result.connectionId) throw new Error("Unexpected connection");
const credential = parseCloudflareApiConnection(saved.config.metadata);
const response = await fetch("https://api.cloudflare.com/client/v4/accounts/...", {
  headers: { Authorization: `Bearer ${credential.apiToken}` },
});
```

When the granted policy includes the R2 bucket object permission, the account API token also contains enough information to derive R2 S3 credentials. Cloudflare documents the Access Key ID as the account token `id` and the Secret Access Key as the lowercase hexadecimal SHA-256 digest of the one-time token `value`:

```ts
const accessKeyId = credential.tokenId;
const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(credential.apiToken));
const secretAccessKey = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
const endpoint = `https://${credential.accountId}${jurisdiction === "default" ? "" : `.${jurisdiction}`}.r2.cloudflarestorage.com`;
```

Use only bucket scopes that the approved policy authorizes. The generic API resource does not change the portable [S3 resource connection standard](S3_RESOURCE_CONNECTION_GUIDE.md); an S3 consumer should continue requesting and validating the `s3` connection instead. See Cloudflare's [R2 token documentation](https://developers.cloudflare.com/r2/api/tokens/) for the credential derivation and jurisdiction endpoint behavior.

### SDK consumer connection blocks

The optional consumer blocks are in the independent [`connection-blocks/` workspace](connection-blocks/README.md). Install the core plus one of the React, Vue, Svelte, or Angular adapters. The host supplies its existing `wire` and controlled `{ connectionIds }` state; the block never creates or ends the wire. Each adapter supports a pinned `resourceId`, defaults `autoSelectSingleConnection` to true, and lets Remove clear selection without deleting or revoking the resource connection.

There is one request parameter. If the manager supplies it, the block validates and displays those policies read-only before opening the Cloudflare API owner's existing `connect` interface. If the manager omits it or passes `undefined`, the user can select permission groups, expiration, and account/zone/R2 bucket scope. An invalid supplied value shows a validation error and never unlocks the user form. The owner still controls approval and cancellation; cancellation keeps the consumer's draft.

All four frameworks and their event bindings are shown in the [connection block integration README](connection-blocks/README.md#framework-use). The request contract uses explicit `all: true` when every item in the selected account is intended. Omitting scope identities does not mean “all”.

The blocks verify resource eligibility, connection ownership, resource identity, expiry, and the returned connection contract. These checks do not prove that a token grant covers every API call the application needs. Before Deploy, make a fresh authorized read and validate the granted policy list against the application's required operations:

```ts
import { preflightCloudflareApiConnection } from '@ezenki/deploy-commander-cloudflare-api-connection-core';

const { resource, connection, credential } = await preflightCloudflareApiConnection(wire, connectionId, pinnedResourceId);
const zoneKey = `com.cloudflare.api.account.zone.${requiredZoneId}`;
if (credential.accountId !== requiredAccountId || !credential.policies.some((policy) =>
  policy.permission_groups.some((group) => group.id === requiredPermissionGroupId) &&
  policy.resources[zoneKey] === '*',
)) {
  throw new Error('The selected connection lacks the required permission on the exact zone');
}
// Pass credential through the host's supported deployment secret channel.
// Do not log it, store it in browser storage, or return it in a public interface result.
```

The required account, zone, and permission-group IDs above are application requirements. This example requires an exact zone grant; applications accepting all-zone grants must also validate the account-local nested resource shape. Check permission and resource in the same policy, as explained in the [deployment guide](CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md#connection-configuration-and-deployment). The credential is freshly read for immediate deployment use; fetch it again on the next Deploy rather than persisting it in ordinary application state. Remove only clears selection. Connection revocation remains the Cloudflare API owner's responsibility; use the owner's revoke flow below.

For frontend owner development, the owner imports only the core contracts. Build the core package before independently installing/building the frontend:

```sh
npm --prefix connection-blocks ci
npm --prefix connection-blocks run build:core
npm --prefix frontend ci --install-links=true
npm --prefix frontend test -- --run
npm --prefix frontend run build
```

### API connection revocation

The standalone manager's **Manage API connections** view lists only verified `cloudflare-api` connections. It excludes S3 connections. Before each revocation, it verifies manager ownership, resource kind, connection owner, parsed token/account IDs, and a protected resource-owned issuance receipt. Editable connection metadata cannot create that receipt.

After explicit user confirmation, the manager starts a normal `deploy` run on the connection-scoped `cloudflare-revoke-<connection-id>` queue. The plan uses the existing runner and stock `python:3.14-alpine` image. A one-time runner service makes a fixed HTTPS `DELETE /accounts/{account_id}/tokens/{token_id}` request to `api.cloudflare.com`, with redirects disabled, a bounded timeout, and output suppressed. The OAuth access token is supplied only as an initial run secret; it is not copied to a manager, resource, or connection secret. The script reports success only for Cloudflare's successful response with the expected token ID.

A second runner service depends on successful HTTP revocation and writes a protected revocation receipt to the manager-owned API resource. The runner removes the exact Commander connection only after that service succeeds. If token deletion is successful but receipt persistence or connection removal fails, the manager can start a removal-only run after verifying the matching receipt; that run contains no authorization secret and performs no HTTP request. A failed or ambiguous DELETE without a receipt stays unresolved and never triggers connection removal. A missing connection record by itself is not proof that the Cloudflare token was revoked. If an operator deletes a record out of band or provenance is missing, resolve Cloudflare token state manually.

The OAuth grant must remain valid while a queued runner executes. The standard runner must support `values_version: 1`, run-scoped initial secrets, config maps, service dependencies, `save_secrets` to an owned resource, target connection runs, and `connections.remove`. No custom image is built or published.
