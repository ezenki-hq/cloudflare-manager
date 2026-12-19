# Multi-resource manager integration

This guide defines a provider-independent contract for managers that publish multiple connection resources. A manager may register several resources of one kind, several kinds, or both. A resource is the registered capability; a bucket, database, or other individual provider object is discovered later during an invocation and is not itself registered as a resource.

## Resource registration and ownership

Register each capability with a stable logical registration key, kind, display name, external flag, capability labels, supported actions, and private configuration metadata that records the logical key and actions. Keep the registered resource ID stable for consumers. More than one resource may have the same kind, so never route a request by kind alone.

Discover public resources through the SDK or the current caller's typed RPC methods. Check manager ownership, kind, external status, labels, and required capability before presenting a resource. A manager resolving its own request must load the full owned resource and configuration, then verify both resource and configuration IDs and owners. Treat a missing, duplicate, stale, or conflicting registration as an explicit setup error. Adopt a legacy resource only after verifying its identity and getting an operator's confirmation; preserve unrelated labels and metadata.

Labels describe supported capabilities. A label is not a promise that every discovered provider object has that optional feature configured. For example, `cdn: supported` means the resource can provide an eligible CDN domain when one exists. It does not mean each bucket has a CDN domain.

## Standard request envelope

Every manager request uses this top-level JSON envelope:

```json
{
  "action": "connect",
  "resource": "resource-id",
  "metadata": {}
}
```

- `action` is the requested operation.
- `resource` is the registered resource ID, never the kind or a discovered provider-object ID.
- `metadata` contains only action-specific and resource-specific parameters.

Validate the envelope, resolve the resource by ID, verify that it is owned by the invoked manager, and then route by the resource's registered kind and requested action. Validate action metadata strictly and reject unknown fields where the contract requires an exact shape. Do not start extension discovery or provider API work until request and resource validation pass. Get the calling manager ID from Deploy Commander context; never accept it as caller-supplied authorization data.

The published SDK `CreateConnectionSection` uses its fixed `purpose: "createConnection"` request and does not carry arbitrary action parameters. When a provider needs a standard parameterized request like this envelope, use the SDK invocation boundary and typed SDK/installer-interface actions directly. Do not invent a parallel Commander transport or replace the SDK wire lifecycle.

## Invocation result and safety

The SDK invocation owns closing the interface. Return only nonsecret outcome data, such as `{ "kind": "created", "resourceId": "resource-id", "connectionId": "connection-id" }`, or `{ "kind": "cancelled" }`. Return structured errors with safe messages and only nonsecret correlation details. Never put credentials, provider tokens, launch URLs, or raw extension responses in logs, browser storage, connection labels, or invocation results.

Require explicit confirmation immediately before creating provider credentials or assigning a connection. Prevent duplicate writes. On uncertain write outcomes, reconcile through scoped reads and a unique attempt correlation value; do not replay a write or revoke a credential while assignment may have succeeded. Verify the returned connection by reading it through the consumer's authorized scope before using it.

## Resource-specific contracts

For `cloudflare-api`, use the [Cloudflare API resource integration guide](../../CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md) for reviewed account/zone/R2 policies, the versioned API connection, optional-request SDK blocks, authorized completion, and deployment preflight. The [Cloudflare owner guide](../../CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md) covers OAuth/Sender configuration and token revocation.

Use the companion [S3 resource connection guide](S3_RESOURCE_CONNECTION_GUIDE.md) for the standard `s3` kind, `connect` metadata, permission semantics, and provider-independent connection shape. Keep provider-specific API calls, OAuth scope IDs, endpoint mappings, and credential lifecycle details in the provider integration guide.

The owner and consumer should test the complete recording-wire round trip: resource discovery, request validation, explicit confirmation, assignment, owner response, consumer-scoped connection read, and cancellation. Local recordings establish wire behavior; they do not establish live provider permissions or API availability.
