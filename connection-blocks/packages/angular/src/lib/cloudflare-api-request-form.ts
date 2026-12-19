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
  addPolicy(): void { this.draftChange.emit({ ...this.draft, policies: [...this.draft.policies, { permissionGroups: [{ kind: 'name', value: '' }], scopeType: 'account', scopeMode: 'owner', zoneIds: [], buckets: [] }] }); }
}
