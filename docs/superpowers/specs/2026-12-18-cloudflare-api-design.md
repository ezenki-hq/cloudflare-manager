# Cloudflare API resource design

## Intent and decisions

Extend the existing static Cloudflare manager so consuming managers can request scoped Cloudflare credentials through an external resource named **Cloudflare API**, kind `cloudflare-api`, action `connect`. Consumers describe permissions and scopes; this manager owns authorization, selection, approval, issuance, assignment, and recovery. Preserve Cloudflare R2 S3 and its public contract.

The user approved runner-based revocation on 2026-12-18: use the existing runner and a stock image with an HTTP command; no custom image. Planning happens in Sol; implementation must wait for the user to switch to Luna. Contract details below are planning decisions for review, rather than claims that the user specified these field names.

## Constraints

- Keep the manager frontend-only; no backend, database, or custom image.
- Continue using the existing OAuth and HTTP Sender extensions for authorization, discovery, provisioning, and failed-attempt cleanup.
- Successful connection revocation and Commander removal run together in the existing deployment runner, not chained browser mutations.
- Preserve the existing `s3` resource, connection contract, and behavior. Do not add `s3-account`.
- Leave the provider-independent S3 resource connection standard unchanged, including the user's existing move of that document.
- Never silently broaden permissions, resource scopes, expiration, or an insufficient OAuth grant.
- Never put credentials in invocation results, labels, logs, browser storage, or runner metadata.

## Existing implementation and approaches

`registrations.ts` already validates ownership and dispatches resource/action pairs, but `resolveRequest`, `ConnectView`, and `connection-operation.ts` assume S3. Registration home renders only `registrations[0]`. Cloudflare requests already use HTTP Sender with a fixed origin. OAuth has two configured S3 profiles. Provisioning uses unique attempt names and conservative assignment reconciliation. There is failed-attempt cleanup but no completed-connection revocation UI.

Use a second registration, separate API request/selection UI, and a shared credential assignment/recovery engine extracted from the existing operation. Keep S3 selection and contract building in its adapter. This avoids duplicating the subtle ambiguous-assignment rules. Reusing S3 metadata for generic API credentials would break its portable contract. A backend or a custom runner image is excluded by the user.

For revocation use a one-time `role: runner` service in the standard runner's plan, followed by `connections.remove`. A stock `python:3.14-alpine` image and a small standard-library HTTP/JSON script provide a curl-equivalent action without runtime package installation. Python permits strict validation of the Cloudflare response rather than treating any HTTP 200 as success. This image choice is an implementation proposal within the approved stock-image approach.

## Request and connection contracts

Use the existing `{ action: "connect", resource: registeredResourceId, metadata }` envelope. Add strict, separately exported API parsers; do not relax the S3 parsers.

```ts
type PermissionSelector = { id: string; name?: never } | { name: string; id?: never };
type ApiScopeRequest =
  | { type: "account" }
  | { type: "zone"; ids?: string[]; all?: true }
  | { type: "r2-bucket"; buckets?: { name: string; jurisdiction: Jurisdiction }[]; all?: true };
interface CloudflareApiConnectOptions {
  accountId?: string;
  policies: { permissionGroups: PermissionSelector[]; scope: ApiScopeRequest }[];
  expiresAt?: string;
}
```

Require nonempty policies and permission lists, nonblank exact names or valid 32-character hexadecimal IDs, valid future UTC RFC3339 expiration, valid bucket identities, no duplicate selectors/identities, and only supported fields. Reject `all` combined with explicit IDs/buckets, empty explicit arrays, arbitrary resource keys, user-owned scopes, deny policies, and unsupported scope types. Multiple policies may use different scope types. Do not merge policies and create unintended permission/resource cross-products.

An optional account ID fixes which discovered account may be chosen. Explicit zone IDs or bucket identities are exact required selections; discover and verify all of them. If omitted, the user selects one or more objects. `all: true` requests a continuing account-local wildcard, displayed separately for explicit approval. Without it, only concrete selected identifiers are granted. Account-wide permissions must be requested using the account scope; never substitute them for a missing bucket/zone permission.

API connection metadata is versioned and contains:

```ts
interface CloudflareApiConnection {
  version: 1;
  apiToken: string;
  tokenId: string;
  accountId: string;
  policies: ApiPermissionPolicy[]; // resolved group IDs + names and exact Cloudflare resources
  authorizedResources: ApiAuthorizedResource[]; // typed account/zone/bucket identities or explicit all marker
  expiresAt: string | null; // null means no scheduled expiration
  notBefore?: string;
}
```

`ApiPermissionPolicy` has `effect: "allow"`, `permission_groups: { id: string; name: string }[]`, and `resources: Record<string, "*" | Record<string, "*">>`. `ApiAuthorizedResource` is `{ type: "account"; accountId: string }`, `{ type: "zone"; accountId: string; zoneId: string }`, `{ type: "r2-bucket"; accountId: string; name: string; jurisdiction: Jurisdiction }`, or `{ type: "all-zones" | "all-r2-buckets"; accountId: string }`. Store the actual accepted policy and expiration, checked against the approved request. Resource entries are deduplicated without losing per-policy scope associations. Secret-bearing config is returned only through Commander-authorized connection reads. Interface completion remains `{ kind: "created", resourceId, connectionId }` or cancellation.

## Permission discovery, OAuth, and supported scopes

Discover permission groups from `GET /accounts/{account_id}/tokens/permission_groups`. Prefer stable ID selectors; exact name selectors must resolve uniquely. Require `is_selectable === true`, valid IDs, and a compatible `scopes` entry on every group. Token creation remains the authoritative permission check. Fetch all pages, including APIs reporting `total_count`/`per_page` rather than `total_pages`; reject repeated, inconsistent, or incomplete pagination.

Initial scope adapters:

| Selection | Required group scope | Cloudflare policy resource |
| --- | --- | --- |
| Account | `com.cloudflare.api.account` | `com.cloudflare.api.account.<ACCOUNT>` = `*` |
| Concrete zones in selected account | `com.cloudflare.api.account.zone` | `com.cloudflare.api.account.zone.<ZONE>` = `*` |
| All zones in selected account | same | `com.cloudflare.api.account.<ACCOUNT>` = `{ "com.cloudflare.api.account.zone.*": "*" }` |
| Concrete R2 buckets | `com.cloudflare.edge.r2.bucket` | `com.cloudflare.edge.r2.bucket.<ACCOUNT>_<JURISDICTION>_<BUCKET>` = `*` |
| All R2 buckets in selected account | same | `com.cloudflare.api.account.<ACCOUNT>` = `{ "com.cloudflare.edge.r2.bucket.*": "*" }` |

Discover zones with account-filtered `/zones`, verify returned account IDs, and paginate. Reuse R2 discovery in default, EU, US, and FedRAMP jurisdictions. A failed relevant inventory blocks validation of required selections. Do not silently drop a failed required object or replace it with a wildcard. Other Cloudflare resource scope families are unsupported until an adapter validates their grammar, ownership, and discovery. Account-level permissions for other products work through the account adapter when the catalog permits them.

Add optional `VITE_CLOUDFLARE_OAUTH_API_SCOPES`, independent of both S3 profiles. Missing API settings disable API connections and revocation with a setup message, while S3 continues working. Extend OAuth with a distinct stable API profile/token name; preserve S3 names and behavior. Operator-specified scope IDs must be verified against Cloudflare's authenticated `/oauth/scopes` catalog in API flows. Never infer an OAuth action grant from a permission group's resource namespace or automatically request the entire catalog. A grant may need account/zone/bucket discovery and token list/read/create/delete capabilities plus the requested application permissions. Verify granted scopes before use; fail visibly on insufficient authorization. Catalog errors fail closed and permit retry.

Cloudflare documents OAuth token creation with `account_api_tokens:create`, API Token Provisioning or Super Administrator membership, and grants bounded by member permissions and OAuth authorization. This creation scope alone does not establish list/delete rights. Current references establish the API contract, not effective authorization of a particular deployed client. Live staging verification must record exact working OAuth scope IDs and any unavailable cases honestly.

## Selection, approval, and issuance

Route by verified registration kind and action before extension/provider work. Register both capabilities independently; only S3 offers legacy adoption. Keep one embedded wire and SDK-owned invocation completion.

The API form shows calling manager, account, one panel per policy, exact resolved permission names/IDs, concrete scope selections or account-local all scope, and expiration. Default expiration is **No scheduled expiration**. A consumer's explicit expiration cannot be extended by the user; the user may choose an earlier future date. Without a consumer date, the user may choose a future date. Any selection or expiration change invalidates the previously reviewed summary. No credential is generated on mount, discovery, field edits, authorization, or cancellation.

After **Approve and create connection**, revalidate the selected account, group catalog, selected identifiers, and expiration. If anything material changed, return to review without creating a token. Create exactly one account-owned token per connection with all separate allow policies. Omit `expires_on` for no expiration. Validate the one-time value, ID, full returned policy set and expiry; if needed read token detail through the account API to verify fields omitted by creation. Never accept broader, missing, or mismatched effective policies, or a later expiry. A provider-imposed earlier expiry requires a new review rather than silently assigning unexpected credentials. Reject malformed responses and clean up only after non-assignment is known.

## Shared assignment and failure recovery

Extract the existing attempt/write/reconciliation mechanism into a small generic credential operation with resource adapters providing preflight, issuance/config building, public-config matching, token lookup, and cleanup. Preserve S3's current confirmation behavior and all existing tests. API attempts use `dc-api-<UUID>` and the existing `connection-attempt` label.

Nested API policy/resource objects require canonical structural comparison, not JavaScript reference equality or order-sensitive JSON serialization. Retain only nonsecret expected config and a secret fingerprint in attempt state; never keep a raw API token beyond the assignment's required lifetime. Exclude `apiToken` from public state and error paths. Reject a reconciliation candidate with a different token/secret, owner, resource, policy, expiry, attempt label, or extra config fields. Existing S3 matching semantics remain unchanged.

Reuse single-flight confirmation, bounded scoped reads, exact token-name lookup, no assignment replay, no revoke after ambiguous assignment, and cleanup retry. A lost issuance response cannot recover a one-time token value: safely revoke only a unique proven unassigned attempt token, then require a fresh confirmation. Empty or duplicate lookup results remain unresolved. Safe messages carry only nonsecret attempt/run references.

For API connections only, after assignment is authoritatively confirmed, persist an issuance receipt on the owned API resource using `setSecret("resource", resourceId, key, "1")`. Key: `cloudflare-issued-<hex SHA256(resourceId + ":" + connectionId + ":" + consumerManagerId + ":" + accountId + ":" + tokenId)>`. Compute it from the operation's verified issuance/assignment state, never a later user-editable config. Do not report completion before receipt persistence. If saving it fails, keep the assigned connection, lock new issuance, show an unresolved finalization outcome, and let `check()` retry saving the same receipt without reassignment or revocation. Only nonsecret tuple state needs retention. After a reload with no receipt and no trusted pending tuple, require operator verification; never mint provenance from arbitrary saved metadata. S3 has no new receipt requirement.

## Runner revocation lifecycle

Add management of completed API connections in the standalone Cloudflare manager. List only connections attached to its verified API registration, then load and verify connection/config IDs, resource ownership, external status, versioned metadata, account ID, token ID, and consumer identity. Require the matching issuance receipt from the owned resource's secret keys before privileged revocation. Changing connection account/token/consumer IDs therefore cannot target another credential. Revalidate the tuple and receipt immediately before submitting the run. Show a confirmation summary without the secret. Do not modify S3 connection config to support this feature.

After explicit **Revoke connection**, obtain a fresh API-profile OAuth access token and start a standard SDK run with `action: "deploy"` and a connection-specific `sub_queue`. Use a nonsecret connection target and labels to find the durable run. Supply authorization only in `StartRunConfig.secrets.CLOUDFLARE_AUTHORIZATION`. Metadata uses `values_version: 1` and an environment reference `[[secret:run:CLOUDFLARE_AUTHORIZATION]]` for the stock Python job. The job calls only the fixed Cloudflare account-token endpoint, validates `success: true` and the exact returned token ID, suppresses output, and exits nonzero for failure. It has bounded timeouts and no redirects or shell interpolation. The consumer token is never granted additional token-management permissions.

Add a second stock-image runner service `record-revocation`, depending on the successful HTTP service, with a fixed no-op command and `save_secrets` writing value `1` to the owned API resource. Its key is `cloudflare-revoked-<hex SHA256(resourceId + ":" + connectionId + ":" + accountId + ":" + tokenId)>`. This nonsecret receipt uses the existing agent secret-key mechanism, not a database. The consumer cannot write the manager-owned resource receipt. Do not put this write on the HTTP service itself: the runner can perform that service's secret writes even after a nonzero exit. The dependency is the success gate.

The same run contains `connections.remove: [{ id: connectionId, resource: { id: resourceId } }]`. The standard runner executes services before connection changes and stops on failure, so unsuccessful revocation or receipt persistence preserves the connection. Existing-owner secret writes survive a later operation failure. Never use top-level `teardown`, which removes manager resources. Closing the browser does not interrupt an accepted run. Use SDK run events and authoritative reads with exported status constants, and reconcile a lost start response by the exact connection/queue/attempt before allowing another start. Do not resubmit from an empty read after an ambiguous start.

Retries must distinguish revocation failure from revocation already confirmed but record removal failed. Read resource secret keys with the typed RPC and check the exact receipt key; with that receipt a retry submits a removal-only run for the same verified connection/token tuple. Keep receipts for retries rather than introducing a browser cleanup chain. A raw HTTP 404 is not proof a token was revoked. If the HTTP deletion succeeded but its response or receipt was lost, leave the attempt unresolved for operator verification; never automatically accept 404 or an unverified empty token list. This is a deliberate availability limit under uncertainty. Never pretend that deleting a Commander record elsewhere automatically revokes a Cloudflare token. Document the supported runner-managed path and the limitations of out-of-band deletion.

## Consumer usage and R2 derivation

Document discovery of either external resource, request metadata, connection read validation, and bearer API use. For an API token granting appropriate R2 permissions, consumers can derive S3 credentials from `tokenId` as access key and lowercase hexadecimal SHA-256 of `apiToken` as secret key. `accountId`, bucket identity/jurisdiction, and explicit all markers provide endpoint and scope information. Give an R2 example with account-level administrative and bucket-level object policies, and explain their separate scope/permission effects. Derivability does not imply S3 access for tokens lacking R2 permissions. Keep this provider-specific guidance out of the S3 standard.

## Verification and handoff

Use contract, recording-Sender, recording-wire, React interaction, and runner-script tests. Cover policy separation, exact scopes, wildcard opt-in, pagination, membership/selectability, stale discovery, expiration changes, response-policy mismatch, secret-safe structural reconciliation, uncertain assignment, durable revocation ordering, start/run recovery, and S3 regressions. Execute the small Python command against mocked HTTP responses locally so behavior is tested beyond payload snapshots. Build the production frontend and compare all delivered changes against the entire approved plan.

A live Commander/Cloudflare staging check verifies OAuth grants, actual multi-policy tokens and expiry, R2 derivation, stock-image execution, cancellation, and failure recovery. Missing staging credentials do not justify claiming live verification; preserve the cases and evidence in the plan. Do not publish or run destructive live changes as part of local implementation.

No implementation worktree has been created. Preserve the pre-existing modifications to `CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md`, `codex-exec.sh`, and the moved S3 standard. Luna must report whether any implementation worktree is merged and offer a merge option if one is used. Record unfinished work and checked tasks in the repository across context transitions.

## Sources verified during planning (2026-12-18)

- [Cloudflare account-owned tokens and membership/OAuth restrictions](https://developers.cloudflare.com/fundamentals/api/get-started/account-owned-tokens/)
- [Create account token: policies and optional expiration](https://developers.cloudflare.com/api/accounts/tokens/methods/create/)
- [Permission catalog: IDs, scopes, and selectability](https://developers.cloudflare.com/api/accounts/tokens/permission-groups/methods/list/)
- [Authenticated OAuth scope catalog](https://developers.cloudflare.com/api/iam/oauth-scopes/methods/list/)
- [Token policy resource grammar](https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/)
- [R2 scope grammar and S3 derivation](https://developers.cloudflare.com/r2/api/tokens/)
- [Account-token deletion](https://developers.cloudflare.com/api/accounts/tokens/methods/delete/)
- [Official Python stock images](https://hub.docker.com/_/python)
- Repository guides: `docs/integrations/MULTI_RESOURCE_MANAGER_GUIDE.md`, `MANAGER_SDK_USAGE.md`, `MANAGER_INTERFACE_GUIDE.md`, `DEPLOYMENT_RUNNER_IMPLEMENTATION_GUIDE.md`, `OAUTH_EXTENSION_GUIDE.md`, `HTTP_SENDER_MANAGER.md`, and `CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md`.
