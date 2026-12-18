# S3 resource connection standard

This guide defines the portable contract for managers that expose S3-compatible object storage through Deploy Commander. It applies to Cloudflare R2 and other S3-compatible providers. Provider-specific connection behavior belongs in the provider's own guide.

## Register the capability

Register an external resource with kind `s3` and the supported action `connect`. Store a stable registration key and supported actions in the owner's private resource configuration. A manager can register multiple S3 resources; consumers select a resource ID, not a kind. Individual buckets are discovered when the user configures a connection and are not separately registered.

The optional resource label `cdn: supported` declares that the resource can supply an eligible CDN hostname. It does not assert that every available bucket has a CDN hostname. An eligible domain is an existing domain that the provider reports as active and usable. Never enable, disable, attach, or otherwise change CDN configuration as part of this connection contract.

## Request metadata

Use the provider-independent envelope from the [multi-resource manager guide](MULTI_RESOURCE_MANAGER_GUIDE.md):

```json
{
  "action": "connect",
  "resource": "resource-id",
  "metadata": {
    "access": "read-write",
    "cdnRequired": false
  }
}
```

`resource` is the registered resource ID. For `s3/connect`, `access` is required and is either `read-only` or `read-write`. `cdnRequired` is optional and defaults to `false`; when `true`, the user cannot complete the connection unless the selected provider object has an eligible CDN domain. If multiple eligible domains exist, ask the user to choose. Include the selected domain in the connection when one is available, even when it is not required.

Read-only permits reading and listing objects. Read-write additionally permits uploading, overwriting, and deleting objects. Neither grants bucket administration, bucket configuration, or credential administration to the resulting S3 connection. Reject unknown metadata keys and malformed values.

## Resulting connection shape

Store standard S3 connection values as flat configuration metadata:

```json
{
  "endpoint": "https://account-id.r2.cloudflarestorage.com",
  "region": "auto",
  "bucket": "application-assets",
  "accessKeyId": "example-access-key-id",
  "secretAccessKey": "example-secret-access-key",
  "forcePathStyle": true,
  "cdnDomain": "assets.example.com"
}
```

Required fields are `endpoint`, `region`, `bucket`, `accessKeyId`, `secretAccessKey`, and `forcePathStyle`. `cdnDomain` is optional and contains only a hostname, without scheme or path. `sessionToken` is optional for temporary S3 credentials. Omit either optional field when it does not apply. Preserve flat fields in Commander connection configuration; do not wrap them in a second `metadata` object.

The shape is provider-independent. Providers may map their own endpoint, signing region, path-style requirements, and credential format to these fields. Validate the endpoint as an absolute HTTP(S) origin without embedded credentials, query, or fragment, and validate `cdnDomain` as a bare hostname. A consumer should read the authorized connection detail, validate it against its schema, and keep secret fields out of logs and user-visible results.

## Discovery and connection configuration

The resource owner should:

1. Validate `{ action, resource, metadata }` and resolve the registered resource by ID.
2. Check resource ownership, kind, supported action, and request metadata before extension or provider API calls.
3. Obtain provider authorization through the documented Commander extension and let the user choose among available accounts.
4. Discover existing provider objects and their current eligible domains. Keep account and jurisdiction identity with each object so equal names remain distinct.
5. Allow the user to choose one provider object and, where needed, one eligible domain. Ignore stale asynchronous discovery results.
6. Show the exact requested object, access level, optional domain, and permission limits before explicit confirmation.
7. Generate the least-privilege object credential only after confirmation, then assign one connection using the SDK's typed actions.
8. Return the created resource and connection IDs, but no credentials. The consumer reads the returned connection ID through its own authorized scope and confirms owner, resource, and connection identity.

Issue credentials scoped to one selected bucket/object namespace and the requested access. Do not silently broaden permissions. Do not change provider object accessibility or CDN configuration. Prevent duplicate submissions and honor cancellation before credential creation. Correlate writes with a unique attempt value. If assignment may have succeeded, reconcile it before retrying or revoking the credential. If a terminal assignment failure is definitively established, attempt credential cleanup and expose a safe retry path if cleanup fails.

For the general request envelope, same-kind resource discovery, ownership rules, and SDK lifecycle, see the [multi-resource manager guide](MULTI_RESOURCE_MANAGER_GUIDE.md).
