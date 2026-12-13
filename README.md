# Cloudflare Manager for Deploy Commander

Cloudflare Manager is a frontend-only Deploy Commander manager for connecting one existing Cloudflare R2 bucket at a time as an S3 connection. It registers an external `s3` resource with the `cdn: supported` capability label. Buckets are discovered when a consumer requests a connection; buckets are not registered individually.

The frontend uses the published Deploy Commander Manager SDK and interface wire. Cloudflare authorization comes from the OAuth extension, Cloudflare API calls go through the HTTP Sender extension, and the resulting scoped S3 credential is assigned as flat connection metadata through Commander. No backend, database, bucket administration, CDN mutation, object browser, or credential rotation service is included.

## Requirements and local commands

Use a current Node.js release supported by Vite, npm, and the Deploy Commander publisher CLI when publishing.

```sh
cd frontend
npm ci
npm test -- --run
npm run build
npm run publish:manager
```

The Vite build emits a static interface to `frontend/dist` with relative asset URLs. The publisher reads `frontend/deploy-commander.json` and publishes only that build directory. Supply the publisher's Commander credentials through its supported local environment configuration; do not commit credentials.

## Cloudflare and Commander setup

Before publishing, configure the Cloudflare OAuth extension for the Cloudflare OAuth client and callback, and configure the HTTP Sender extension so this manager can request approval for `api.cloudflare.com`. Build-time public environment values are:

| Variable | Purpose |
| --- | --- |
| `VITE_CLOUDFLARE_OAUTH_CLIENT_ID` | Public Cloudflare OAuth client ID |
| `VITE_CLOUDFLARE_OAUTH_RETURN_URL` | HTTPS return URL allowlisted by the OAuth extension |
| `VITE_CLOUDFLARE_OAUTH_READ_ONLY_SCOPES` | Space-separated exact OAuth scope IDs for the read-only request profile |
| `VITE_CLOUDFLARE_OAUTH_READ_WRITE_SCOPES` | Space-separated exact OAuth scope IDs for the read-write request profile |
| `VITE_COMMANDER_OAUTH_MANAGER_ID` | Optional preferred OAuth extension manager ID |
| `VITE_COMMANDER_SENDER_MANAGER_ID` | Optional preferred HTTP Sender extension manager ID |

Scope profiles must cover R2/account discovery and account-owned token permission lookup, creation, exact-name reconciliation, and revocation. The extension reports granted scopes and the manager checks them before API calls. Verify the precise scope IDs against Cloudflare's current OAuth scope catalog and the configured extension/client. Users who create account-owned tokens need Cloudflare's API Token Provisioning capability or Super Administrator rights, and the permissions they issue cannot exceed their own grants. The resulting S3 token is restricted to one bucket and the requested object access level.

The user selects a Cloudflare account, existing bucket, and—when available—an active custom CDN hostname. `cdn: supported` means a resource can provide a CDN hostname; it does not guarantee a domain on every bucket. `cdnRequired: true` prevents completion without an active custom domain. The manager excludes `r2.dev` development URLs and does not change bucket or CDN settings.

See the [Cloudflare Manager integration guide](CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md) for extension setup and API permission details, the [multi-resource manager guide](docs/integrations/MULTI_RESOURCE_MANAGER_GUIDE.md) for request discovery and validation, and the [S3 connection standard](docs/integrations/S3_RESOURCE_CONNECTION_GUIDE.md) for request and connection schemas.

## Existing installations

The publisher cannot replace a manager's deployed interface redirect. A fresh manager can publish and open this static interface directly. Existing installations need an operator cutover to the hosted interface; the prior services and legacy records require separate handling. Publishing the new static interface does not remove old infrastructure or records automatically. See the publishing notes in the [Manager Interface Guide](docs/integrations/MANAGER_INTERFACE_GUIDE.md#publishing-a-built-manager-interface).

## Local verification

The test suite includes unit tests for the SDK actions, resource registration and request validation, Cloudflare API parsing and credential scope, assignment recovery, and the manager interface boundary. Recording-wire tests do not replace the live checks against a configured Deploy Commander and disposable Cloudflare account described in the Cloudflare integration guide.
