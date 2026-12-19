import { Component, EventEmitter, Input, Output } from '@angular/core';
import type { ApiPolicyDraft, ApiRequestDraft } from '@ezenki/deploy-commander-cloudflare-api-connection-core';

@Component({ selector: 'dc-cloudflare-api-request-form', standalone: true, templateUrl: './cloudflare-api-request-form.html' })
export class CloudflareApiRequestForm {
  @Input({ required: true }) draft!: ApiRequestDraft;
  @Input() disabled = false;
  @Input() errors: readonly string[] = [];
  @Output() readonly draftChange = new EventEmitter<ApiRequestDraft>();
  changePolicy(index: number, next: ApiPolicyDraft): void { this.draftChange.emit({ ...this.draft, policies: this.draft.policies.map((policy, i) => i === index ? next : policy) }); }
  setAccountId(value: string): void { this.draftChange.emit({ ...this.draft, accountId: value }); }
  setExpiry(value: string): void { this.draftChange.emit({ ...this.draft, expiresAt: value ? new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z') : '' }); }
  setZoneIds(index: number, value: string): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, zoneIds: value.split(',').map((item) => item.trim()).filter(Boolean) }); }
  removePolicy(index: number): void { this.draftChange.emit({ ...this.draft, policies: this.draft.policies.filter((_, i) => i !== index) }); }
  addSelector(index: number): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, permissionGroups: [...policy.permissionGroups, { kind: 'name', value: '' }] }); }
  removeSelector(index: number, selectorIndex: number): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, permissionGroups: policy.permissionGroups.filter((_, i) => i !== selectorIndex) }); }
  addZone(index: number): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, zoneIds: [...policy.zoneIds, ''] }); }
  removeZone(index: number, zoneIndex: number): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, zoneIds: policy.zoneIds.filter((_, i) => i !== zoneIndex) }); }
  setZone(index: number, zoneIndex: number, value: string): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, zoneIds: policy.zoneIds.map((item, i) => i === zoneIndex ? value : item) }); }
  addBucket(index: number): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, buckets: [...policy.buckets, { name: '', jurisdiction: 'default' }] }); }
  removeBucket(index: number, bucketIndex: number): void { const policy = this.draft.policies[index]; this.changePolicy(index, { ...policy, buckets: policy.buckets.filter((_, i) => i !== bucketIndex) }); }
  addPolicy(): void { this.draftChange.emit({ ...this.draft, policies: [...this.draft.policies, { permissionGroups: [{ kind: 'name', value: '' }], scopeType: 'account', scopeMode: 'owner', zoneIds: [], buckets: [] }] }); }
}
