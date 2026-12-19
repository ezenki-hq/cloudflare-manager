<script lang="ts">
  import { CloudflareApiConnectionBlock } from '@ezenki/deploy-commander-cloudflare-api-connection-svelte';
  import type { CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-svelte';
  import type { Wire } from '@ezenki/deploy-commander-installer-interface';
  let data = $state({ connectionIds: [] as readonly string[] });
  const wire = {} as Wire;
  const request: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] };
</script>
<CloudflareApiConnectionBlock {wire} {data} {request} onDataChange={(next) => data = next} />
<CloudflareApiConnectionBlock {wire} {data} onDataChange={(next) => data = next} />
