import { Component, Input, Output, EventEmitter, signal } from '@angular/core';
import { ConfigurationSection, ConfigurationSectionBody, SectionStatus } from '@ezenki/deploy-commander-manager-sdk-angular';
import { createApiRequestDraft, createCloudflareApiBlockController } from '@ezenki/deploy-commander-cloudflare-api-connection-core';
import { CloudflareApiRequestForm } from './cloudflare-api-request-form.js';
import * as i0 from "@angular/core";
const initial = { resources: [], resourceId: undefined, connections: [], selected: [], connectionIds: [], canAdd: true, loading: true, status: { kind: 'loading' }, userSupplied: true, draft: createApiRequestDraft(), validationErrors: [], pending: false, canCreate: false };
export class CloudflareApiConnectionBlock {
    constructor() {
        this.autoSelectSingleConnection = true;
        this.title = 'Cloudflare API connection';
        this.dataChange = new EventEmitter();
        this.state = signal(initial, ...(ngDevMode ? [{ debugName: "state" }] : /* istanbul ignore next */ []));
    }
    ngOnChanges(_changes) {
        if (!this.controller && this.wire)
            this.controller = createCloudflareApiBlockController(this.wire, (state) => this.state.set(state));
        if (this.controller && this.data)
            this.controller.configure(this.options());
    }
    ngOnDestroy() { this.controller?.dispose(); }
    options() { return { request: this.request, resourceId: this.resourceId, autoSelectSingleConnection: this.autoSelectSingleConnection, data: this.data, onDataChange: (next) => this.dataChange.emit(next) }; }
    get sectionData() { return { data: { state: this.state() }, onDataChange: () => undefined }; }
    updateDraft(next) { this.controller?.setDraft(next); }
    create() { void this.controller?.create(); }
    retry() { void this.controller?.retry(); }
    chooseResource(id) { this.controller?.chooseResource(id); }
    select(id) { this.controller?.select(id); }
    remove(id) { this.controller?.remove(id); }
    static { this.ɵfac = i0.ɵɵngDeclareFactory({ minVersion: "12.0.0", version: "21.2.28", ngImport: i0, type: CloudflareApiConnectionBlock, deps: [], target: i0.ɵɵFactoryTarget.Component }); }
    static { this.ɵcmp = i0.ɵɵngDeclareComponent({ minVersion: "17.0.0", version: "21.2.28", type: CloudflareApiConnectionBlock, isStandalone: true, selector: "dc-cloudflare-api-connection-block", inputs: { wire: "wire", data: "data", request: "request", resourceId: "resourceId", autoSelectSingleConnection: "autoSelectSingleConnection", title: "title", description: "description" }, outputs: { dataChange: "dataChange" }, usesOnChanges: true, ngImport: i0, template: "<dcmsdk-configuration-section #section [title]=\"title\" [description]=\"description\" [sectionData]=\"sectionData\">\n  <ng-template [dcmsdkSectionBodyFor]=\"section\">\n    <section class=\"dcmsdk-section-body space-y-4\" [attr.aria-busy]=\"state().loading || state().pending\">\n      @if (state().resources.length > 1) {\n        <label class=\"dcmsdk-field\"><span class=\"dcmsdk-label\">Resource</span><select class=\"dcmsdk-input\" aria-label=\"Cloudflare API resource\" [value]=\"state().resourceId\" (change)=\"chooseResource($any($event.target).value)\">@for (resource of state().resources; track resource.id) {<option [value]=\"resource.id\">{{resource.name}} \u00B7 {{resource.manager}} \u00B7 {{resource.id}}</option>}</select></label>\n      }\n      @for (connection of state().connections; track connection.id) {<button type=\"button\" class=\"dcmsdk-button dcmsdk-button-secondary\" [disabled]=\"state().pending || state().connectionIds.includes(connection.id)\" (click)=\"select(connection.id)\">Select {{connection.id}}</button>}\n      @for (connection of state().selected; track connection.id) {<span class=\"dcmsdk-connection-id\">{{connection.id}} <button type=\"button\" [attr.aria-label]=\"'Remove ' + connection.id\" (click)=\"remove(connection.id)\">Remove</button></span>}\n      @if (state().userSupplied) {\n        <dc-cloudflare-api-request-form [draft]=\"state().draft\" [disabled]=\"state().pending\" [errors]=\"state().validationErrors\" (draftChange)=\"updateDraft($event)\" />\n      } @else {\n        <section aria-label=\"Requested Cloudflare API permissions\"><h3>Requested permissions</h3>@for (policy of state().requestSummary?.policies ?? []; track $index) {<p>{{policy.permissionGroups.map(x => 'name' in x ? x.name : x.id).join(', ')}} \u00B7 {{policy.scope.type}}</p>}@for (error of state().validationErrors; track error) {<p role=\"alert\">{{error}}</p>}</section>\n      }\n      <button type=\"button\" class=\"dcmsdk-button dcmsdk-button-primary\" [disabled]=\"!state().canCreate\" (click)=\"create()\">Create Cloudflare API connection</button>\n      <button type=\"button\" class=\"dcmsdk-button dcmsdk-button-secondary\" [disabled]=\"state().pending\" (click)=\"retry()\">Retry</button>\n      <dcmsdk-section-status [status]=\"state().status\" />\n    </section>\n  </ng-template>\n</dcmsdk-configuration-section>\n", dependencies: [{ kind: "component", type: ConfigurationSection, selector: "dcmsdk-configuration-section", inputs: ["title", "description", "id", "sectionData", "actions", "runAction", "coreActions", "readOnly", "loading", "error", "className"], exportAs: ["dcmsdkConfigurationSection"] }, { kind: "directive", type: ConfigurationSectionBody, selector: "ng-template[dcmsdkSectionBodyFor]", inputs: ["dcmsdkSectionBodyFor"] }, { kind: "component", type: SectionStatus, selector: "dcmsdk-section-status", inputs: ["status", "className"] }, { kind: "component", type: CloudflareApiRequestForm, selector: "dc-cloudflare-api-request-form", inputs: ["draft", "disabled", "errors"], outputs: ["draftChange"] }] }); }
}
i0.ɵɵngDeclareClassMetadata({ minVersion: "12.0.0", version: "21.2.28", ngImport: i0, type: CloudflareApiConnectionBlock, decorators: [{
            type: Component,
            args: [{ selector: 'dc-cloudflare-api-connection-block', standalone: true, imports: [ConfigurationSection, ConfigurationSectionBody, SectionStatus, CloudflareApiRequestForm], template: "<dcmsdk-configuration-section #section [title]=\"title\" [description]=\"description\" [sectionData]=\"sectionData\">\n  <ng-template [dcmsdkSectionBodyFor]=\"section\">\n    <section class=\"dcmsdk-section-body space-y-4\" [attr.aria-busy]=\"state().loading || state().pending\">\n      @if (state().resources.length > 1) {\n        <label class=\"dcmsdk-field\"><span class=\"dcmsdk-label\">Resource</span><select class=\"dcmsdk-input\" aria-label=\"Cloudflare API resource\" [value]=\"state().resourceId\" (change)=\"chooseResource($any($event.target).value)\">@for (resource of state().resources; track resource.id) {<option [value]=\"resource.id\">{{resource.name}} \u00B7 {{resource.manager}} \u00B7 {{resource.id}}</option>}</select></label>\n      }\n      @for (connection of state().connections; track connection.id) {<button type=\"button\" class=\"dcmsdk-button dcmsdk-button-secondary\" [disabled]=\"state().pending || state().connectionIds.includes(connection.id)\" (click)=\"select(connection.id)\">Select {{connection.id}}</button>}\n      @for (connection of state().selected; track connection.id) {<span class=\"dcmsdk-connection-id\">{{connection.id}} <button type=\"button\" [attr.aria-label]=\"'Remove ' + connection.id\" (click)=\"remove(connection.id)\">Remove</button></span>}\n      @if (state().userSupplied) {\n        <dc-cloudflare-api-request-form [draft]=\"state().draft\" [disabled]=\"state().pending\" [errors]=\"state().validationErrors\" (draftChange)=\"updateDraft($event)\" />\n      } @else {\n        <section aria-label=\"Requested Cloudflare API permissions\"><h3>Requested permissions</h3>@for (policy of state().requestSummary?.policies ?? []; track $index) {<p>{{policy.permissionGroups.map(x => 'name' in x ? x.name : x.id).join(', ')}} \u00B7 {{policy.scope.type}}</p>}@for (error of state().validationErrors; track error) {<p role=\"alert\">{{error}}</p>}</section>\n      }\n      <button type=\"button\" class=\"dcmsdk-button dcmsdk-button-primary\" [disabled]=\"!state().canCreate\" (click)=\"create()\">Create Cloudflare API connection</button>\n      <button type=\"button\" class=\"dcmsdk-button dcmsdk-button-secondary\" [disabled]=\"state().pending\" (click)=\"retry()\">Retry</button>\n      <dcmsdk-section-status [status]=\"state().status\" />\n    </section>\n  </ng-template>\n</dcmsdk-configuration-section>\n" }]
        }], propDecorators: { wire: [{
                type: Input,
                args: [{ required: true }]
            }], data: [{
                type: Input,
                args: [{ required: true }]
            }], request: [{
                type: Input
            }], resourceId: [{
                type: Input
            }], autoSelectSingleConnection: [{
                type: Input
            }], title: [{
                type: Input
            }], description: [{
                type: Input
            }], dataChange: [{
                type: Output
            }] } });
