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
      <label class="dcmsdk-field"><span class="dcmsdk-label">Permission group name</span><input class="dcmsdk-input" aria-label="Permission group name" value={policy.permissionGroups[0]?.value ?? ''} {disabled} oninput={(event) => policyChange(index, { ...policy, permissionGroups: [{ kind: 'name', value: event.currentTarget.value }] })} /></label>
      <label class="dcmsdk-field"><span class="dcmsdk-label">Scope</span><select class="dcmsdk-input" aria-label="Scope" value={policy.scopeType} {disabled} onchange={(event) => policyChange(index, { ...policy, scopeType: event.currentTarget.value as ApiPolicyDraft['scopeType'], scopeMode: 'owner', zoneIds: [], buckets: [] })}><option value="account">Account</option><option value="zone">Zones</option><option value="r2-bucket">R2 buckets</option></select></label>
      {#if policy.scopeType !== 'account'}
        <label class="dcmsdk-field"><span class="dcmsdk-label">Scope selection</span><select class="dcmsdk-input" aria-label="Scope selection" value={policy.scopeMode} {disabled} onchange={(event) => policyChange(index, { ...policy, scopeMode: event.currentTarget.value as ApiPolicyDraft['scopeMode'] })}><option value="owner">Choose in owner</option><option value="exact">Exact resources</option><option value="all">All in selected account</option></select></label>
      {/if}
      {#if policy.scopeType === 'zone' && policy.scopeMode === 'exact'}
        <label class="dcmsdk-field"><span class="dcmsdk-label">Zone IDs</span><input class="dcmsdk-input" aria-label="Zone IDs" value={policy.zoneIds.join(', ')} {disabled} oninput={(event) => policyChange(index, { ...policy, zoneIds: event.currentTarget.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
      {/if}
      {#if policy.scopeType === 'r2-bucket' && policy.scopeMode === 'exact'}
        <label class="dcmsdk-field"><span class="dcmsdk-label">Bucket name</span><input class="dcmsdk-input" aria-label="Bucket name" value={policy.buckets[0]?.name ?? ''} {disabled} oninput={(event) => policyChange(index, { ...policy, buckets: [{ name: event.currentTarget.value, jurisdiction: policy.buckets[0]?.jurisdiction ?? 'default' }] })} /></label>
        <label class="dcmsdk-field"><span class="dcmsdk-label">Jurisdiction</span><select class="dcmsdk-input" aria-label="Jurisdiction" value={policy.buckets[0]?.jurisdiction ?? 'default'} {disabled} onchange={(event) => policyChange(index, { ...policy, buckets: [{ name: policy.buckets[0]?.name ?? '', jurisdiction: event.currentTarget.value as ApiPolicyDraft['buckets'][number]['jurisdiction'] }] })}><option>default</option><option>eu</option><option>us</option><option>fedramp</option></select></label>
      {/if}
    </fieldset>
  {/each}
  <button type="button" class="dcmsdk-button dcmsdk-button-secondary" {disabled} onclick={() => onChange({ ...draft, policies: [...draft.policies, { permissionGroups: [{ kind: 'name', value: '' }], scopeType: 'account', scopeMode: 'owner', zoneIds: [], buckets: [] }] })}>Add policy</button>
  {#each errors as error}<p role="alert">{error}</p>{/each}
</div>
