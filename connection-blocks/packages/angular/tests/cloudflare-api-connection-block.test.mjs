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
  it('clears only a hydrated selection when Remove is clicked', async () => {
    await TestBed.configureTestingModule({ imports: [Host] }).compileComponents();
    const accountId = '0123456789abcdef0123456789abcdef';
    const connection = { id: 'connection-1', resource: resource.id, manager: 'consumer', external: true, created_at: '', updated_at: '' };
    const metadata = { version: 1, apiToken: 'private-token', tokenId: accountId, accountId, policies: [{ effect: 'allow', permission_groups: [{ id: accountId, name: 'Reader' }], resources: { [`com.cloudflare.api.account.${accountId}`]: '*' } }], authorizedResources: [{ type: 'account', accountId }], expiresAt: null };
    const actionWire = { sendRPC: async ({ request, payload }) => {
      if (request === 'getManager') return { ok: true, result: 'consumer' };
      if (request === 'getResources') return { ok: true, result: { items: [resource], total: 1, limit: 50, offset: payload.offset ?? 0 } };
      if (request === 'getConnections') return { ok: true, result: { items: [connection], total: 1, limit: 50, offset: payload.offset ?? 0 } };
      if (request === 'getConnection') return { ok: true, result: { connection, config: { ...connection, metadata } } };
      if (request === 'getResource') return { ok: true, result: { resource, config: { id: resource.id, manager: resource.manager, metadata: {} } } };
      throw new Error(`Unexpected RPC ${request}`);
    } };
    const fixture = TestBed.createComponent(Host); fixture.componentInstance.wire = actionWire; fixture.componentInstance.data = { connectionIds: [connection.id] }; fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 10)); fixture.detectChanges();
    const remove = fixture.nativeElement.querySelector('[aria-label="Remove connection-1"]');
    expect(remove).not.toBeNull(); remove.click(); await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges();
    expect(fixture.componentInstance.data.connectionIds).toEqual([]);
    fixture.destroy();
  });
  it('stores the verified created connection ID and removes only that selection', async () => {
    const accountId = '0123456789abcdef0123456789abcdef';
    const connection = { id: 'connection-1', resource: resource.id, manager: 'consumer', external: true, created_at: '', updated_at: '' };
    const metadata = { version: 1, apiToken: 'private-token', tokenId: accountId, accountId, policies: [{ effect: 'allow', permission_groups: [{ id: accountId, name: 'Reader' }], resources: { [`com.cloudflare.api.account.${accountId}`]: '*' } }], authorizedResources: [{ type: 'account', accountId }], expiresAt: null };
    let created = false;
    const startInterface = vi.fn(async () => { created = true; return { close: Promise.resolve({ manager: 'owner', ok: true, result: { kind: 'created', resourceId: resource.id, connectionId: connection.id } }) }; });
    const actionWire = { sendRPC: async ({ request, payload }) => {
      if (request === 'getManager') return { ok: true, result: 'consumer' };
      if (request === 'getResources') return { ok: true, result: { items: [resource], total: 1, limit: 50, offset: payload.offset ?? 0 } };
      if (request === 'getConnections') return { ok: true, result: { items: created ? [connection] : [], total: created ? 1 : 0, limit: 50, offset: payload.offset ?? 0 } };
      if (request === 'getConnection') return { ok: true, result: { connection, config: { ...connection, metadata } } };
      if (request === 'getResource') return { ok: true, result: { resource, config: { id: resource.id, manager: resource.manager, metadata: {} } } };
      throw new Error(`Unexpected RPC ${request}`);
    }, startInterface };
    const fixture = TestBed.createComponent(Host); fixture.componentInstance.wire = actionWire; fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 10)); fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('[aria-label="Permission group name"]');
    input.value = 'DNS Read'; input.dispatchEvent(new Event('input', { bubbles: true })); fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 10)); fixture.detectChanges();
    const create = [...fixture.nativeElement.querySelectorAll('button')].find((item) => item.textContent.includes('Create Cloudflare API connection'));
    create.click(); await new Promise((resolve) => setTimeout(resolve, 20)); fixture.detectChanges();
    expect(startInterface).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.data.connectionIds).toEqual([connection.id]);
    const remove = fixture.nativeElement.querySelector('[aria-label="Remove connection-1"]');
    expect(remove).not.toBeNull(); remove.click(); await new Promise((resolve) => setTimeout(resolve, 0)); fixture.detectChanges();
    expect(fixture.componentInstance.data.connectionIds).toEqual([]);
    fixture.destroy();
  });
});
