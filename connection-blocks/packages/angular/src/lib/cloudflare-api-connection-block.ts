import { Component, Input, Output, EventEmitter, signal } from '@angular/core';
import type { OnChanges, OnDestroy, SimpleChanges } from '@angular/core';
import { ConfigurationSection, ConfigurationSectionBody, SectionStatus } from '@ezenki/deploy-commander-manager-sdk-angular';
import { createApiRequestDraft, createCloudflareApiBlockController } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
import type { CloudflareApiBlockState, CloudflareApiConnectionBlockData, CloudflareApiConnectionBlockOptions, CloudflareApiConnectionBlockProps, CloudflareApiConnectOptions } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
import { CloudflareApiRequestForm } from './cloudflare-api-request-form.js';

const initial: CloudflareApiBlockState = { resources: [], resourceId: undefined, connections: [], selected: [], connectionIds: [], canAdd: true, loading: true, status: { kind: 'loading' }, userSupplied: true, draft: createApiRequestDraft(), validationErrors: [], pending: false, canCreate: false };

@Component({
  selector: 'dc-cloudflare-api-connection-block',
  standalone: true,
  imports: [ConfigurationSection, ConfigurationSectionBody, SectionStatus, CloudflareApiRequestForm],
  templateUrl: './cloudflare-api-connection-block.html',
})
export class CloudflareApiConnectionBlock implements OnChanges, OnDestroy {
  @Input({ required: true }) wire!: CloudflareApiConnectionBlockProps['wire'];
  @Input({ required: true }) data!: CloudflareApiConnectionBlockData;
  @Input() request?: CloudflareApiConnectOptions;
  @Input() resourceId?: string;
  @Input() autoSelectSingleConnection = true;
  @Input() title = 'Cloudflare API connection';
  @Input() description?: string;
  @Output() readonly dataChange = new EventEmitter<CloudflareApiConnectionBlockData>();
  readonly state = signal(initial);
  private controller?: ReturnType<typeof createCloudflareApiBlockController>;

  ngOnChanges(_changes: SimpleChanges): void {
    if (!this.controller && this.wire) this.controller = createCloudflareApiBlockController(this.wire, (state) => this.state.set(state));
    if (this.controller && this.data) this.controller.configure(this.options());
  }
  ngOnDestroy(): void { this.controller?.dispose(); }
  private options(): CloudflareApiConnectionBlockOptions { return { request: this.request, resourceId: this.resourceId, autoSelectSingleConnection: this.autoSelectSingleConnection, data: this.data, onDataChange: (next) => this.dataChange.emit(next) }; }
  get sectionData() { return { data: { state: this.state() }, onDataChange: () => undefined }; }
  updateDraft(next: import('@ezenki/deploy-commander-cloudflare-api-connection-core').ApiRequestDraft): void { this.controller?.setDraft(next); }
  create(): void { void this.controller?.create(); }
  retry(): void { void this.controller?.retry(); }
  chooseResource(id: string): void { this.controller?.chooseResource(id); }
  select(id: string): void { this.controller?.select(id); }
  remove(id: string): void { this.controller?.remove(id); }
  requestSummary(): string { return JSON.stringify(this.state().requestSummary, null, 2) ?? ''; }
}
