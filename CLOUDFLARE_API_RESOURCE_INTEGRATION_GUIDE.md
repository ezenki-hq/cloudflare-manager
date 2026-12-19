# Cloudflare API resource integration guide

Use the Cloudflare Manager's `cloudflare-api` resource when another manager needs an account-owned Cloudflare API token. The consumer requests policies, a user reviews and approves them in the owner interface, and Commander assigns a connection to the requesting manager. Persist the connection ID and read the credential again immediately before deployment.

For installation and operator setup, see the [Cloudflare Manager integration guide](CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md). For React, Vue, Svelte, and Angular bindings, see the [connection block guide](connection-blocks/README.md). Consumers that need the portable S3 connection shape can use the separate [S3 resource connection guide](S3_RESOURCE_CONNECTION_GUIDE.md).

## Resource identity and prerequisites

| Field | Value |
| --- | --- |
| Display name | `Cloudflare API` |
| Resource type | `cloudflare-api` |
| External | `true` |
| Registration key (owner metadata) | `cloudflare-api` |
| Supported action (owner metadata) | `connect` |
| Public labels required by consumer | None |

The resource UUID identifies the registered Commander resource. The owning manager UUID identifies the interface to open. Cloudflare account, zone, permission-group, and token IDs are separate identifiers; they are 32 hexadecimal characters.

The Cloudflare operator must register the API resource, configure the API OAuth profile and HTTP Sender extension, and have permission to provision account-owned tokens. See [API OAuth setup](CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md#api-oauth-profile-and-cloudflare-permission-handling) for the implemented profile requirements. The owner discovers permission groups and checks their selectability and scope compatibility. Cloudflare describes account-owned token issuance in its [token creation API](https://developers.cloudflare.com/api/accounts/tokens/methods/create/) and policy selection in its [provisioning guide](https://developers.cloudflare.com/fundamentals/api/how-to/create-via-api/).

## Connect with an SDK block

Install the core and the adapter for your framework. Package manifests currently use version `0.1.0`; registry installation requires those versions to have been published. See the [build and pack commands](connection-blocks/README.md#development-and-verification) for local tarball use.

```sh
npm install @ezenki/deploy-commander-cloudflare-api-connection-core \
  @ezenki/deploy-commander-cloudflare-api-connection-react react@^19
```

The tested baseline is Manager SDK `1.1.0` and installer interface `0.9.0`; framework peers are React 19, Vue 3.5, Svelte 5.20 or newer within major 5, and Angular 21. The host owns one stable `wire` and ends it when the application is destroyed. The block uses that wire throughout its mounted lifetime.

```tsx
import { useState } from 'react';
import type { Wire } from '@ezenki/deploy-commander-installer-interface';
import {
  CloudflareApiConnectionBlock,
  type CloudflareApiConnectionBlockData,
  type CloudflareApiConnectOptions,
} from '@ezenki/deploy-commander-cloudflare-api-connection-react';
import '@ezenki/deploy-commander-manager-sdk-react/styles.css';

const request: CloudflareApiConnectOptions = {
  policies: [{
    permissionGroups: [{ name: 'DNS Read' }],
    scope: { type: 'zone' },
  }],
};

export function CloudflareSettings({ wire }: { wire: Wire }) {
  const [data, setData] = useState<CloudflareApiConnectionBlockData>({
    connectionIds: [],
  });
  return <CloudflareApiConnectionBlock
    wire={wire}
    data={data}
    onDataChange={setData}
    request={request}
  />;
}
```

Supplying `request` displays validated manager settings read-only. Omit the prop or pass `undefined` to show the user form for account, separate policies, permission selectors, scopes, and expiration. An invalid supplied object remains a validation error. There is no additional mode prop.

The block holds one controlled selection. Feed changes back through `data` and persist `{ connectionIds }` in the consuming manager's settings. Vue emits `data-change`, Angular emits `dataChange`, and React/Svelte use `onDataChange`. The [framework examples](connection-blocks/README.md#framework-use) show both request behaviors in every framework.

`resourceId` optionally pins discovery to a registered resource UUID. `autoSelectSingleConnection` defaults to `true`; set it to `false` to require explicit selection. Remove clears the selection and suppresses automatic reselection while mounted. It does not revoke the token. An existing connection can be reused independently of the current creation request; check its actual grants before deploying.

## Request schema

The `metadata` inside the `connect` envelope uses `CloudflareApiConnectOptions`:

```ts
type PermissionSelector = { id: string } | { name: string };
type Jurisdiction = 'default' | 'eu' | 'us' | 'fedramp';
type ApiScopeRequest =
  | { type: 'account' }
  | { type: 'zone'; ids?: string[]; all?: true }
  | {
      type: 'r2-bucket';
      buckets?: { name: string; jurisdiction: Jurisdiction }[];
      all?: true;
    };
interface CloudflareApiConnectOptions {
  accountId?: string;
  policies: {
    permissionGroups: PermissionSelector[];
    scope: ApiScopeRequest;
  }[];
  expiresAt?: string;
}
```

Use the package's `parseCloudflareApiConnectOptions` to validate requests. Unknown fields are rejected. Supply 1–20 policies and 1–50 permission selectors per policy. Each selector contains exactly one ID or exact name, with no duplicates in that policy. The owner must resolve each selector uniquely against its authenticated catalog. IDs avoid dependence on permission display names.

Policies remain separate: each policy applies its own permission groups to its own scope. Arbitrary Cloudflare policy JSON, deny policies, user scopes, and other scope families are not accepted by this contract.

| Scope | Meaning |
| --- | --- |
| `{ type: 'account' }` | Account permissions in the selected account |
| `{ type: 'zone', ids: [zoneId] }` | Require the exact supplied zones, verified against the account |
| `{ type: 'zone' }` | Operator chooses zones or explicitly approves all in the owner |
| `{ type: 'zone', all: true }` | Request all zones within the selected account |
| `{ type: 'r2-bucket', buckets: [{ name: 'media', jurisdiction: 'eu' }] }` | Require the exact bucket identities |
| `{ type: 'r2-bucket' }` | Operator chooses buckets or explicitly approves all in the owner |
| `{ type: 'r2-bucket', all: true }` | Request all R2 buckets within the selected account |

Omitted identities never implicitly mean all. `all: true` cannot be combined with exact identities. Exact lists contain 1–500 unique items. Bucket identity includes jurisdiction as well as name. An optional `accountId` constrains the operator to that account; otherwise the operator chooses one.

`expiresAt`, when present, must be a future UTC RFC3339 timestamp such as one produced by `new Date(Date.now() + 86_400_000).toISOString()`. It is the consumer's maximum expiration; the operator can choose an earlier time. Omission requests no consumer maximum. The owner validates expiration again immediately before issuance.

## Connect without a framework adapter

The shared core exposes resource discovery and the parameterized owner action. This example receives the host's existing wire, discovers eligible resources, requires a chosen resource UUID, and returns a verified connection ID:

```ts
import type { Wire } from '@ezenki/deploy-commander-installer-interface';
import {
  createCloudflareApiReadActions,
  createCloudflareApiConsumerActions,
  parseCloudflareApiConnectOptions,
  type CloudflareApiConnectOptions,
} from '@ezenki/deploy-commander-cloudflare-api-connection-core';

export async function connectCloudflare(
  wire: Wire,
  resourceId: string,
  request: CloudflareApiConnectOptions,
): Promise<string | undefined> {
  const reads = createCloudflareApiReadActions(wire);
  const eligible = await reads.getResources({ resourceId });
  if (eligible.length !== 1) throw new Error('Select an eligible Cloudflare API resource');

  const actions = createCloudflareApiConsumerActions(
    wire,
    () => parseCloudflareApiConnectOptions(request),
  );
  const result = await actions.requestConnection(resourceId);
  if (result.kind === 'cancelled') return undefined;
  return result.connection.id;
}
```

Discovery checks type, display name, external status, and ownership by another manager, and paginates the available resources. A pin undergoes the same checks. Public summaries do not expose the private registration key or supported actions; the owner validates its registration before provider work. No public `connect` label is required.

The core sends this exact envelope:

```ts
const child = await wire.startInterface({
  manager: resource.manager,
  metadata: {
    action: 'connect',
    resource: resource.id,
    metadata: validatedRequest,
  },
});
const response = await child.close;
```

The successful close payload is one of:

```ts
type ConnectionResult =
  | { kind: 'created'; resourceId: string; connectionId: string }
  | { kind: 'cancelled' };
```

The core verifies `response.manager` against the owner and `response.ok`, validates the exact result shape and resource ID, refreshes connections scoped to the current consumer/resource, and validates the returned connection detail. A success payload alone is insufficient. Cancellation preserves selection and draft. Credentials are read from the authorized connection, never from the close payload. Do not automatically replay creation after an uncertain result.

## Connection configuration and deployment

An authorized `getConnection(connectionId)` returns the credential under `config.metadata`. Import `CloudflareApiConnection` from the core package; its version 1 shape is:

```ts
interface CloudflareApiConnection {
  version: 1;
  apiToken: string;
  tokenId: string;
  accountId: string;
  policies: {
    effect: 'allow';
    permission_groups: { id: string; name: string }[];
    resources: Record<string, '*' | Record<string, '*'>>;
  }[];
  authorizedResources: (
    | { type: 'account'; accountId: string }
    | { type: 'zone'; accountId: string; zoneId: string }
    | { type: 'r2-bucket'; accountId: string; name: string; jurisdiction: Jurisdiction }
    | { type: 'all-zones' | 'all-r2-buckets'; accountId: string }
  )[];
  expiresAt: string | null;
  notBefore?: string;
}
```

`parseCloudflareApiConnection` validates the stored schema and agreement between policies and authorized resources. `parseUsableCloudflareApiConnection` additionally rejects expired or not-yet-valid credentials. For deployment, use `preflightCloudflareApiConnection(wire, connectionId, resourceId?)`: it performs fresh identity, ownership, resource eligibility, config identity, metadata, and time checks. These local/Commander checks do not make a Cloudflare request to prove the token is still active or its permissions remain effective.

Check the permission and resource together in the same policy. For example, an application that requires a known DNS permission-group ID on one exact zone can require the exact zone grant:

```ts
import { preflightCloudflareApiConnection } from
  '@ezenki/deploy-commander-cloudflare-api-connection-core';

// All values come from the consuming manager's saved settings and requirements.
const { credential } = await preflightCloudflareApiConnection(
  wire, connectionId, pinnedResourceId,
);
const zoneKey = `com.cloudflare.api.account.zone.${requiredZoneId}`;
const permitted = credential.accountId === requiredAccountId &&
  credential.policies.some((policy) =>
    policy.permission_groups.some((group) => group.id === requiredPermissionGroupId) &&
    policy.resources[zoneKey] === '*',
  );
if (!permitted) throw new Error('Select a connection granting the required zone permission');

// Deliver credential.apiToken through Commander's supported deployment secret channel.
```

This example deliberately requires an exact zone grant. If your application accepts account-local all-zone grants, explicitly validate that nested resource shape in the same policy as the required permission. The aggregate `authorizedResources` list alone cannot establish which permission applies to which resource.

Use `apiToken` as a bearer token for authorized Cloudflare API operations in your deployment. Persist only the connection ID in ordinary settings. Keep credentials out of reactive block state, logs, browser storage, labels, and public interface results. Fetch fresh credentials for each deployment and pass them through the runner's supported secret mechanism. For R2 S3 credential derivation, see the [owner guide](CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md#cloudflare-api-connection-configuration-and-consumer-use).

## Approval, recovery, and revocation

The owner validates the request and registration, authorizes OAuth and HTTP Sender, discovers the selected account's permission groups and inventory, and presents the resolved policies and expiration for explicit approval. The operator cannot override an exact account/resource constraint or extend a supplied expiration maximum. Unsupported permissions and discovery failures stop creation; the owner does not broaden policies to recover from an error.

Credential creation and Commander assignment use a nonsecret attempt reference and scoped reconciliation reads. A lost token response or uncertain assignment may require recovery or operator investigation. Do not create another token or revoke a possibly assigned token just because a response was lost. Keep the attempt reference available when reporting an unresolved operation.

Remove in a consumer block only clears selection. To revoke, open the Cloudflare Manager's **Manage API connections** view. The owner verifies issuance provenance, obtains explicit confirmation, and schedules token revocation through the deployment runner. Commander connection removal follows a verified revocation receipt; unresolved deletion outcomes require reconciliation. See the [revocation lifecycle](CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md#api-connection-revocation).

## Integration checks

Before relying on a deployment, check discovery/pinning, supplied and omitted request modes, exact and all-item scopes, approval and cancellation, existing connection reuse, controlled persistence and Remove, and fresh deployment preflight. Exercise missing grants, mismatched identity, expiry, future `notBefore`, and owner revocation. Confirm that no credential appears in block events or interface results.

Use the [local package verification commands](connection-blocks/README.md#development-and-verification) for recording-wire and framework coverage, and the [live checklist](CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md#live-verification-checklist) with a configured staging Commander and disposable Cloudflare resources. Local tests and packaged consumer builds do not establish live provider access.
