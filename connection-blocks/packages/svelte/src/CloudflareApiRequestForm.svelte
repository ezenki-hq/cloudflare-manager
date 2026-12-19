<script lang="ts">
  import type { ApiPolicyDraft, ApiRequestDraft } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
  type Props = { draft: ApiRequestDraft; disabled: boolean; errors: readonly string[]; onChange(next: ApiRequestDraft): void };
  let { draft, disabled, errors, onChange }: Props = $props();
  function policyChange(index: number, next: ApiPolicyDraft) {
    onChange({ ...draft, policies: draft.policies.map((policy, i) => i === index ? next : policy) });
  }
</script>
<div class="space-y-4">
  <label class="dcmsdk-field"><span class="dcmsdk-label">Account ID (optional)</span><input class="dcmsdk-input" aria-label="Account ID" value={draft.accountId} {disabled} oninput={(event) => onChange({ ...draft, accountId: event.currentTarget.value })} /></label>
  <label class="dcmsdk-field"><span class="dcmsdk-label">Expiration (optional, UTC)</span><input class="dcmsdk-input" aria-label="Expiration" type="datetime-local" value={draft.expiresAt ? draft.expiresAt.slice(0, 16) : ''} {disabled} oninput={(event) => onChange({ ...draft, expiresAt: event.currentTarget.value ? new Date(event.currentTarget.value).toISOString().replace(/\.\d{3}Z$/, 'Z') : '' })} /></label>
  {#each draft.policies as policy, index (index)}
    <fieldset class="dcmsdk-field"><legend class="dcmsdk-label">Policy {index + 1}</legend>
      {#each policy.permissionGroups as selector, selectorIndex (selectorIndex)}
        <div class="dcmsdk-field"><label class="dcmsdk-field"><span class="dcmsdk-label">Permission group</span><select class="dcmsdk-input" aria-label="Permission selector type" value={selector.kind} {disabled} onchange={(event) => policyChange(index, { ...policy, permissionGroups: policy.permissionGroups.map((item, i) => i === selectorIndex ? { ...item, kind: event.currentTarget.value as 'name' | 'id' } : item) })}><option value="name">Name</option><option value="id">ID</option></select><input class="dcmsdk-input" aria-label={selector.kind === 'name' ? 'Permission group name' : 'Permission group ID'} value={selector.value} {disabled} oninput={(event) => policyChange(index, { ...policy, permissionGroups: policy.permissionGroups.map((item, i) => i === selectorIndex ? { ...item, value: event.currentTarget.value } : item) })} /></label><button type="button" aria-label="Remove permission group {selectorIndex + 1}" {disabled} onclick={() => policyChange(index, { ...policy, permissionGroups: policy.permissionGroups.filter((_, i) => i !== selectorIndex) })}>Remove permission group</button></div>
      {/each}
      <button type="button" {disabled} onclick={() => policyChange(index, { ...policy, permissionGroups: [...policy.permissionGroups, { kind: 'name', value: '' }] })}>Add permission group</button>
      <label class="dcmsdk-field"><span class="dcmsdk-label">Scope</span><select class="dcmsdk-input" aria-label="Scope" value={policy.scopeType} {disabled} onchange={(event) => policyChange(index, { ...policy, scopeType: event.currentTarget.value as ApiPolicyDraft['scopeType'], scopeMode: 'owner', zoneIds: [], buckets: [] })}><option value="account">Account</option><option value="zone">Zones</option><option value="r2-bucket">R2 buckets</option></select></label>
      {#if policy.scopeType !== 'account'}
        <label class="dcmsdk-field"><span class="dcmsdk-label">Scope selection</span><select class="dcmsdk-input" aria-label="Scope selection" value={policy.scopeMode} {disabled} onchange={(event) => policyChange(index, { ...policy, scopeMode: event.currentTarget.value as ApiPolicyDraft['scopeMode'], zoneIds: [], buckets: [] })}><option value="owner">Choose in owner</option><option value="exact">Exact resources</option><option value="all">All in selected account</option></select></label>
      {/if}
      {#if policy.scopeType === 'zone' && policy.scopeMode === 'exact'}
        {#each policy.zoneIds as zone, zoneIndex (zoneIndex)}<label class="dcmsdk-field"><span class="dcmsdk-label">Zone ID {zoneIndex + 1}</span><input class="dcmsdk-input" aria-label="Zone ID {zoneIndex + 1}" value={zone} {disabled} oninput={(event) => policyChange(index, { ...policy, zoneIds: policy.zoneIds.map((item, i) => i === zoneIndex ? event.currentTarget.value : item) })} /><button type="button" aria-label="Remove zone ID {zoneIndex + 1}" {disabled} onclick={() => policyChange(index, { ...policy, zoneIds: policy.zoneIds.filter((_, i) => i !== zoneIndex) })}>Remove zone ID</button></label>{/each}
        <button type="button" {disabled} onclick={() => policyChange(index, { ...policy, zoneIds: [...policy.zoneIds, ''] })}>Add zone ID</button>
      {/if}
      {#if policy.scopeType === 'r2-bucket' && policy.scopeMode === 'exact'}
        {#each policy.buckets as bucket, bucketIndex (bucketIndex)}<fieldset class="dcmsdk-field"><legend>Bucket {bucketIndex + 1}</legend><label class="dcmsdk-field"><span class="dcmsdk-label">Bucket name</span><input class="dcmsdk-input" aria-label="Bucket name {bucketIndex + 1}" value={bucket.name} {disabled} oninput={(event) => policyChange(index, { ...policy, buckets: policy.buckets.map((item, i) => i === bucketIndex ? { ...item, name: event.currentTarget.value } : item) })} /></label><label class="dcmsdk-field"><span class="dcmsdk-label">Jurisdiction</span><select class="dcmsdk-input" aria-label="Jurisdiction {bucketIndex + 1}" value={bucket.jurisdiction} {disabled} onchange={(event) => policyChange(index, { ...policy, buckets: policy.buckets.map((item, i) => i === bucketIndex ? { ...item, jurisdiction: event.currentTarget.value as ApiPolicyDraft['buckets'][number]['jurisdiction'] } : item) })}><option>default</option><option>eu</option><option>us</option><option>fedramp</option></select></label><button type="button" aria-label="Remove bucket {bucketIndex + 1}" {disabled} onclick={() => policyChange(index, { ...policy, buckets: policy.buckets.filter((_, i) => i !== bucketIndex) })}>Remove bucket</button></fieldset>{/each}
        <button type="button" {disabled} onclick={() => policyChange(index, { ...policy, buckets: [...policy.buckets, { name: '', jurisdiction: 'default' }] })}>Add bucket</button>
      {/if}
      <button type="button" {disabled} onclick={() => onChange({ ...draft, policies: draft.policies.filter((_, i) => i !== index) })}>Remove policy</button>
    </fieldset>
  {/each}
  <button type="button" class="dcmsdk-button dcmsdk-button-secondary" {disabled} onclick={() => onChange({ ...draft, policies: [...draft.policies, { permissionGroups: [{ kind: 'name', value: '' }], scopeType: 'account', scopeMode: 'owner', zoneIds: [], buckets: [] }] })}>Add policy</button>
  {#each errors as error}<p role="alert">{error}</p>{/each}
</div>
