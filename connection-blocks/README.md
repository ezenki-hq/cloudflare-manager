# Cloudflare API connection blocks

For the resource contract, direct core integration, authorized completion, deployment permission checks, and revocation, see the [Cloudflare API resource integration guide](../CLOUDFLARE_API_RESOURCE_INTEGRATION_GUIDE.md).

Install one framework adapter and pass the `Wire` owned by the host application. The optional `request` prop is the only mode switch: provide a validated Cloudflare API request to show manager settings read-only; omit it or pass `undefined` to let the user choose permissions and scopes. An invalid supplied request stays in manager mode and cannot fall back to user input.

Packages are versioned together at `0.1.0`:

| Package | Framework peer | SDK baseline |
| --- | --- | --- |
| `@ezenki/deploy-commander-cloudflare-api-connection-core` | none | Manager SDK core `1.1.0`, installer interface `0.9.0` |
| `@ezenki/deploy-commander-cloudflare-api-connection-react` | React `^19.0.0` | React SDK `1.1.0` |
| `@ezenki/deploy-commander-cloudflare-api-connection-vue` | Vue `^3.5.0` | Vue SDK `1.1.0` |
| `@ezenki/deploy-commander-cloudflare-api-connection-svelte` | Svelte `>=5.20.0 <6` | Svelte SDK `1.1.0` |
| `@ezenki/deploy-commander-cloudflare-api-connection-angular` | Angular core/common `^21.0.0` | Angular SDK `1.1.0` |

Each adapter re-exports `CloudflareApiConnectionBlockData`, `CloudflareApiConnectOptions`, and `CloudflareApiConnectionBlockOptions`. Controlled data is `{ connectionIds: readonly string[] }`. Persist it in the parent that owns the wire and send updates back to the component. By default, one eligible existing connection is selected automatically. `resourceId` pins discovery to one resource. Remove only clears the selected ID; revocation remains an owner-managed operation.

## Install

Install the core and exactly one adapter, plus its framework runtime. These package names are ready for installation from the registry when published; this project does not publish as part of its local verification.

```sh
npm install @ezenki/deploy-commander-cloudflare-api-connection-core \
  @ezenki/deploy-commander-cloudflare-api-connection-react react@^19
# Or choose the Vue, Svelte, or Angular adapter and its supported framework runtime.
```

The adapter owns SDK transport and UI dependencies. The host supplies `wire`, controlled `data`, and an `onDataChange` callback (Vue emits `data-change`; Angular emits `dataChange`). Include the matching SDK stylesheet once in the host application:

```ts
import '@ezenki/deploy-commander-manager-sdk-react/styles.css';
```

## Framework use

Every example shows both optional-request behaviors. Adapt `wire` to the wire instance already owned by the host. Do not create or end it in the connection block.

### React

```tsx
import { useState } from 'react';
import { CloudflareApiConnectionBlock } from '@ezenki/deploy-commander-cloudflare-api-connection-react';
import type { CloudflareApiConnectionBlockData, CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-react';

const request: CloudflareApiConnectOptions = {
  policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }],
};
function Settings({ wire }: { wire: Wire }) {
  const [data, setData] = useState<CloudflareApiConnectionBlockData>({ connectionIds: [] });
  return <>
    <CloudflareApiConnectionBlock wire={wire} data={data} onDataChange={setData} request={request} />
    <CloudflareApiConnectionBlock wire={wire} data={data} onDataChange={setData} />
  </>;
}
```

### Vue

```vue
<script setup lang="ts">
import { ref } from 'vue';
import { CloudflareApiConnectionBlock } from '@ezenki/deploy-commander-cloudflare-api-connection-vue';
import type { CloudflareApiConnectionBlockData, CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-vue';
const data = ref<CloudflareApiConnectionBlockData>({ connectionIds: [] });
const request: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] };
</script>
<template>
  <CloudflareApiConnectionBlock :wire="wire" :data="data" :request="request" @data-change="data = $event" />
  <CloudflareApiConnectionBlock :wire="wire" :data="data" @data-change="data = $event" />
</template>
```

### Svelte 5

```svelte
<script lang="ts">
  import { CloudflareApiConnectionBlock } from '@ezenki/deploy-commander-cloudflare-api-connection-svelte';
  import type { CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-svelte';
  let data = $state({ connectionIds: [] as readonly string[] });
  const request: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] };
</script>
<CloudflareApiConnectionBlock {wire} {data} {request} onDataChange={(next) => data = next} />
<CloudflareApiConnectionBlock {wire} {data} onDataChange={(next) => data = next} />
```

### Angular

```ts
@Component({
  standalone: true,
  imports: [CloudflareApiConnectionBlock],
  template: `
    <dc-cloudflare-api-connection-block [wire]="wire" [data]="data" [request]="request" (dataChange)="data = $event" />
    <dc-cloudflare-api-connection-block [wire]="wire" [data]="data" (dataChange)="data = $event" />
  `,
})
export class Settings {
  wire!: Wire;
  data: CloudflareApiConnectionBlockData = { connectionIds: [] };
  request: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] };
}
```

## Request and deployment behavior

- Manager-supplied requests render as a read-only summary. The owner interface still asks the user to approve or cancel. Cancellation retains the selected request draft.
- User-selected requests support permission groups, expiration, account/zone/R2 bucket scopes, exact resource IDs or names, and explicit all-item requests. “All” scopes are separate from an omitted scope identity; spell out `all: true` in a request when the whole selected account is intended.
- Eligibility checks confirm a public external Cloudflare API resource and an existing connection authorized to this consumer and resource. They cannot guarantee that a grant includes every API operation the application needs. Check the returned policy list against the application's required calls before deployment.
- Re-run the fresh preflight at Deploy. `preflightCloudflareApiConnection(wire, connectionId, resourceId?)` re-reads the owner-authorized connection and returns sanitized summaries plus the credential for immediate use. Verify the required policy before calling Cloudflare. Pass the credential through the host's supported secret channel; do not log it, put it in browser storage, or put it in an interface result.
- Remove clears controlled selection and does not delete or revoke the connection. Revoke through the Cloudflare API owner using its supported revoke flow.

## Development and verification

```sh
npm ci
npm run test
npm run typecheck
npm run build
npm run pack
npm run smoke
npm run verify
```

The independent workspace commands include `test:core`, `test:react`, `test:vue`, `test:svelte`, `test:angular` and matching `typecheck:*` and `build:*` commands. `pack` creates local tarballs and a package map in ignored `.artifacts/`. `smoke` installs the core tarball and one adapter tarball into each example in a separate temporary directory, then compiles/builds the actual framework consumer. It does not publish packages.

The Cloudflare Manager frontend imports only the core contract package. For an owner checkout, install/build the core first, then install and build the frontend independently:

```sh
npm --prefix connection-blocks ci
npm --prefix connection-blocks run build:core
npm --prefix frontend ci --install-links=true
npm --prefix frontend test -- --run
npm --prefix frontend run build
```

See the [Cloudflare Manager integration guide](../CLOUDFLARE_MANAGER_INTEGRATION_GUIDE.md#sdk-consumer-connection-blocks) for end-to-end owner/consumer flow and live verification limits.
