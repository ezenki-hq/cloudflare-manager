# Cloudflare Manager for Deploy Commander

Cloudflare Manager is a frontend-only Deploy Commander manager with two external resources: `s3` connects one existing Cloudflare R2 bucket using the provider-independent S3 contract, and `cloudflare-api` issues an account-owned Cloudflare API token with reviewed permission policies and resource scopes.

The frontend uses the published Deploy Commander Manager SDK and interface wire. Cloudflare authorization comes from the OAuth extension, discovery and provisioning API calls go through the HTTP Sender extension, and credentials are assigned through Commander. API-token revocation runs through the standard deployment runner with a stock Python image. No backend, database, separate S3 account resource, or custom image is included.

## Requirements and local commands

Use a current Node.js release supported by Vite, npm, and the Deploy Commander publisher CLI when publishing. Build the shared core contracts before installing the owner frontend. Run these commands from the repository root:

```sh
npm --prefix connection-blocks ci
npm --prefix connection-blocks run build:core
npm --prefix frontend ci --install-links=true
npm --prefix frontend test -- --run
npm --prefix frontend run build
npm --prefix frontend run publish:manager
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
| `VITE_CLOUDFLARE_OAUTH_API_SCOPES` | Separate exact API OAuth scope IDs; include `account_api_tokens:create` and `account_api_tokens:write` |
| `VITE_COMMANDER_OAUTH_MANAGER_ID` | Optional preferred OAuth extension manager ID |
| `VITE_COMMANDER_SENDER_MANAGER_ID` | Optional preferred HTTP Sender extension manager ID |

S3 profiles must cover R2/account discovery and account-owned token permission lookup, creation, exact-name reconciliation, and revocation. The API profile is independent and is checked against Cloudflare's authenticated scope catalog. Account token creation and deletion require the configured OAuth capabilities and Cloudflare account token-provisioning authority; Cloudflare limits issued permissions to the authorizer's own grants. Review each API token's policies and scopes before approval.

The user selects a Cloudflare account, existing bucket, and—when available—an active custom CDN hostname. `cdn: supported` means a resource can provide a CDN hostname; it does not guarantee a domain on every bucket. `cdnRequired: true` prevents completion without an active custom domain. The manager excludes `r2.dev` development URLs and does not change bucket or CDN settings.

See the [Cloudflare Manager integration guide](CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md) for both resource contracts, extension setup, consumers, and revocation; the [multi-resource manager guide](docs/integrations/MULTI_RESOURCE_MANAGER_GUIDE.md) for request discovery and validation; and the [S3 connection standard](S3_RESOURCE_CONNECTION_GUIDE.md) for the unchanged portable S3 schema.

For consuming the API resource from another manager, start with the [Cloudflare API resource integration guide](CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md). It covers discovery, requests, verified completion, deployment grants, and revocation. Consumer SDK connection blocks for React, Vue, Svelte, and Angular are documented in [connection-blocks](connection-blocks/README.md). They use the optional `request` parameter to choose manager-supplied read-only settings or user-selected permissions and scopes.

## Existing installations

The publisher cannot replace a manager's deployed interface redirect. A fresh manager can publish and open this static interface directly. Existing installations need an operator cutover to the hosted interface; the prior services and legacy records require separate handling. Publishing the new static interface does not remove old infrastructure or records automatically. See the publishing notes in the [Manager Interface Guide](docs/integrations/MANAGER_INTERFACE_GUIDE.md#publishing-a-built-manager-interface).

## Local verification

The test suite includes unit tests for SDK actions, both resource registrations, request validation, Cloudflare policy and scope discovery, credential assignment recovery, runner revocation payloads, and the manager interface boundary. Recording-wire tests do not replace live checks against a configured Deploy Commander and disposable Cloudflare account described in the Cloudflare integration guide.
