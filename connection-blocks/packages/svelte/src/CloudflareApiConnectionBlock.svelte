<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { Wire } from '@ezenki/deploy-commander-installer-interface';
  import type { CloudflareApiBlockState, CloudflareApiConnectionBlockData, CloudflareApiConnectOptions, CloudflareApiConnectionBlockOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
  import { createApiRequestDraft, createCloudflareApiBlockController } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
  import { SectionStatus } from '@ezenki/deploy-commander-manager-sdk-svelte';
  import CloudflareApiRequestForm from './CloudflareApiRequestForm.svelte';
  type Props = CloudflareApiConnectionBlockOptions & { wire: Wire; title?: string; description?: string };
  let { wire, data, request, resourceId, autoSelectSingleConnection = true, onDataChange, title = 'Cloudflare API connection', description }: Props = $props();
  const initial: CloudflareApiBlockState = { resources: [], resourceId: undefined, connections: [], selected: [], connectionIds: [], canAdd: true, loading: true, status: { kind: 'loading' }, userSupplied: true, draft: createApiRequestDraft(), validationErrors: [], pending: false, canCreate: false };
  let state = $state(initial);
  const controller = untrack(() => createCloudflareApiBlockController(wire, (next) => { state = next; }));
  $effect(() => {
    const options: CloudflareApiConnectionBlockOptions = { request, resourceId, autoSelectSingleConnection, data, onDataChange };
    controller.configure(options);
  });
  onDestroy(() => controller.dispose());
</script>

<section class="dcmsdk-section" aria-busy={state.loading || state.pending}>
  <header class="dcmsdk-section-header"><h2 class="dcmsdk-section-title">{title}</h2>{#if description}<p>{description}</p>{/if}</header>
  <div class="dcmsdk-section-body space-y-4">
    {#if state.resources.length > 1}
      <label class="dcmsdk-field"><span class="dcmsdk-label">Resource</span><select class="dcmsdk-input" aria-label="Cloudflare API resource" value={state.resourceId} onchange={(event) => controller.chooseResource(event.currentTarget.value)}>{#each state.resources as resource (resource.id)}<option value={resource.id}>{resource.name} · {resource.manager} · {resource.id}</option>{/each}</select></label>
    {/if}
    {#each state.connections as connection (connection.id)}<button type="button" class="dcmsdk-button dcmsdk-button-secondary" disabled={state.pending || state.connectionIds.includes(connection.id)} onclick={() => controller.select(connection.id)}>Select {connection.id}</button>{/each}
    {#each state.selected as connection (connection.id)}<span class="dcmsdk-connection-id">{connection.id} <button type="button" aria-label="Remove {connection.id}" onclick={() => controller.remove(connection.id)}>Remove</button></span>{/each}
    {#if state.userSupplied}
      <CloudflareApiRequestForm draft={state.draft} disabled={state.pending} errors={state.validationErrors} onChange={(draft) => controller.setDraft(draft)} />
    {:else}
      <section aria-label="Requested Cloudflare API permissions"><h3>Requested permissions</h3>{#each state.requestSummary?.policies ?? [] as policy (policy)}<p>{policy.permissionGroups.map((x) => 'name' in x ? x.name : x.id).join(', ')} · {policy.scope.type}</p>{/each}{#each state.validationErrors as error}<p role="alert">{error}</p>{/each}</section>
    {/if}
    <button type="button" class="dcmsdk-button dcmsdk-button-primary" disabled={!state.canCreate} onclick={() => controller.create()}>Create Cloudflare API connection</button>
    <button type="button" class="dcmsdk-button dcmsdk-button-secondary" disabled={state.pending} onclick={() => controller.retry()}>Retry</button>
    <SectionStatus status={state.status} />
  </div>
</section>
