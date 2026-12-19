import '@angular/compiler';
import 'zone.js';
import 'zone.js/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Component, Input } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { CloudflareApiConnectionBlock } from '../dist/fesm2022/ezenki-deploy-commander-cloudflare-api-connection-angular.mjs';

const resource = { id: 'resource-1', name: 'Cloudflare API', type: 'cloudflare-api', manager: 'owner', external: true, created_at: '', updated_at: '' };
function makeWire() { return { sendRPC: async ({ request, payload }) => ({ ok: true, result: request === 'getManager' ? 'consumer' : { items: request === 'getResources' ? [resource] : [], total: request === 'getResources' ? 1 : 0, limit: 50, offset: payload.offset ?? 0 } }), startInterface: vi.fn(async () => ({ close: Promise.resolve({ manager: 'owner', ok: true, result: { kind: 'cancelled' } }) })) }; }
class Host { wire = makeWire(); data = { connectionIds: [] }; request = undefined; }
Component({ standalone: true, imports: [CloudflareApiConnectionBlock], template: '<dc-cloudflare-api-connection-block [wire]="wire" [data]="data" [request]="request" (dataChange)="data = $event" />' })(Host);
Input()(Host.prototype, 'request');

beforeAll(() => TestBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
afterEach(() => TestBed.resetTestingModule());

describe('Angular Cloudflare API connection block', () => {
  it('renders the user request form when request is omitted', async () => {
    await TestBed.configureTestingModule({ imports: [Host] }).compileComponents();
    const fixture = TestBed.createComponent(Host); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Permission group name"]')).not.toBeNull();
    fixture.destroy();
  });
  it('shows a supplied request read-only and rejects invalid supplied values without fallback', async () => {
    await TestBed.configureTestingModule({ imports: [Host] }).compileComponents();
    const fixture = TestBed.createComponent(Host); fixture.componentInstance.request = { policies: [{ permissionGroups: [{ name: 'DNS Read' }], scope: { type: 'account' } }] }; fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('DNS Read');
    expect(fixture.nativeElement.querySelector('[aria-label="Permission group name"]')).toBeNull();
    fixture.componentRef.setInput('request', { policies: [] }); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Manager supplied an invalid Cloudflare API request');
    expect(fixture.nativeElement.querySelector('[aria-label="Permission group name"]')).toBeNull();
    fixture.destroy();
  });
  it('invokes the owner with the edited request and preserves it after cancellation', async () => {
    await TestBed.configureTestingModule({ imports: [Host] }).compileComponents();
    const fixture = TestBed.createComponent(Host); fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('[aria-label="Permission group name"]');
    input.value = 'DNS Read'; input.dispatchEvent(new Event('input', { bubbles: true })); fixture.detectChanges(); await new Promise((resolve) => setTimeout(resolve, 10)); fixture.detectChanges();
    const button = [...fixture.nativeElement.querySelectorAll('button')].find((item) => item.textContent.includes('Create Cloudflare API connection'));
    expect(button.disabled).toBe(false);
    button.click(); await fixture.whenStable(); fixture.detectChanges();
    expect(fixture.componentInstance.wire.startInterface).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.wire.startInterface.mock.calls[0][0].metadata.metadata.policies[0].permissionGroups).toEqual([{ name: 'DNS Read' }]);
    expect(fixture.nativeElement.querySelector('[aria-label="Permission group name"]').value).toBe('DNS Read');
    expect(fixture.componentInstance.data.connectionIds).toEqual([]);
    fixture.destroy();
  });
});
