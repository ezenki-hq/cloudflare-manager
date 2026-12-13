# Cloudflare Manager integration guide

Cloudflare Manager publishes one external `s3` resource named **Cloudflare R2 S3**, labeled `cdn: supported`, with the `connect` action. The label advertises a capability; individual buckets may or may not have an active CDN domain. The manager discovers existing buckets during a request and connects one bucket at a time.

This guide covers Cloudflare-specific setup. The portable resource and action contract is in the [multi-resource manager guide](docs/integrations/MULTI_RESOURCE_MANAGER_GUIDE.md) and [S3 resource connection standard](docs/integrations/S3_RESOURCE_CONNECTION_GUIDE.md).

## Consumer request

Discover a public resource summary from the Cloudflare Manager's resource list, verify its owner, external flag, kind, display name, and `cdn: supported` label, then open its published interface with the standard request envelope:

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

Configure a public Cloudflare OAuth client in the OAuth extension. Register the exact HTTPS return URL in the extension and Cloudflare client. The interface accepts a configured client ID, HTTPS return URL, and two space-separated lists of exact OAuth scope IDs at build time. It shows a setup message and leaves resource registration available when those values are missing.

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

The standalone manager view registers the single logical S3 capability. If it finds the verified legacy Cloudflare provisioner resource, it offers explicit adoption. Adoption preserves that resource ID and unrelated metadata and labels while adding the current registration key, supported action, and `cdn: supported` label. It does not create a duplicate resource or modify buckets. If ownership, legacy markers, name, kind, or external status do not match, resolve the conflict in Commander instead of adopting it.

Bucket discovery supports the default, EU, US, and FedRAMP jurisdictions where Cloudflare exposes them to the account. Endpoint hostnames are jurisdiction-specific; every connection still uses S3 signing region `auto` and path-style addressing. A jurisdiction discovery error is shown separately so the user can retry while using other available buckets.

Buckets are identified by account, jurisdiction, and name so same-name buckets do not collide. Domain discovery is repeated immediately before token creation. If the domain is no longer eligible, the user must review the updated selection. The manager does not change bucket privacy, bucket settings, domains, or DNS.

Each confirmed attempt has a unique nonsecret attempt reference. If the Cloudflare create response is lost, the manager looks up that exact token name and only uses a unique match. If the Commander assignment response is ambiguous, it performs bounded reads scoped to the consumer, resource, and attempt label. It does not replay assignment or revoke while the outcome is ambiguous. A definitively established non-assignment permits cleanup; if cleanup fails, the UI keeps the same attempt available for cleanup retry. An operator receiving an unresolved attempt reference should inspect the matching consumer/resource connection and Cloudflare token before taking manual action.

The published Commander interface contract does not expose a verified structured marker that distinguishes a dispatched assignment rejected before persistence from a response lost after persistence. Therefore dispatched assignment failures remain unresolved until a scoped read confirms one valid assigned connection or an operator establishes the terminal state. A status code alone is not treated as proof of non-assignment.

## Build, publish, and cutover

The maintained project lives in `frontend/`:

```sh
cd frontend
npm ci
npm test -- --run
npm run build
npm run publish:manager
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

Record any unavailable extension, account, jurisdiction, permission, or test resource as an unverified live case. Unit and recording-wire tests do not prove Cloudflare's effective scopes or real API behavior.
