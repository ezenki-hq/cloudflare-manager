import { Component } from '@angular/core';
import { CloudflareApiConnectionBlock } from '@ezenki/deploy-commander-cloudflare-api-connection-angular';
import type { CloudflareApiConnectionBlockData, CloudflareApiConnectOptions, CloudflareApiConnectionBlockProps } from '@ezenki/deploy-commander-cloudflare-api-connection-angular';
@Component({ selector: 'dc-cloudflare-host', standalone: true, imports: [CloudflareApiConnectionBlock], template: `
  <dc-cloudflare-api-connection-block [wire]="wire" [data]="data" [request]="request" (dataChange)="onDataChange($event)" />
  <dc-cloudflare-api-connection-block [wire]="wire" [data]="data" (dataChange)="onDataChange($event)" />
` })
export class CloudflareHost {
  wire!: CloudflareApiConnectionBlockProps['wire'];
  data: CloudflareApiConnectionBlockData = { connectionIds: [] };
  request: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] };
  onDataChange(next: CloudflareApiConnectionBlockData): void { this.data = next; }
}
