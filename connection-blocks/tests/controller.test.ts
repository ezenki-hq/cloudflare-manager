import { describe, expect, it, vi } from "vitest";
import type { CloudflareApiConnectOptions } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
import { createCloudflareApiBlockController } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
import { fixture } from "./wire-fixture.js";
const valid: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: "Account Reader" }], scope: { type: "account" } }] };
const options = (data = { connectionIds: [] as readonly string[] }, request?: CloudflareApiConnectOptions) => ({ data, request, onDataChange: () => {} });
describe("Cloudflare API block controller", () => {
  it("uses the form only when request is omitted and validates supplied requests without fallback", () => {
    const { wire } = fixture(); const states: any[] = [];
    const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    controller.configure(options()); expect(states.at(-1).userSupplied).toBe(true);
    controller.configure(options({ connectionIds: [] }, valid)); expect(states.at(-1).userSupplied).toBe(false);
    expect(states.at(-1).requestSummary).toEqual(valid);
    controller.configure(options({ connectionIds: [] }, { policies: [] }));
    expect(states.at(-1).userSupplied).toBe(false); expect(states.at(-1).canCreate).toBe(false);
    expect(states.at(-1).validationErrors.length).toBeGreaterThan(0);
    controller.dispose();
  });
  it("ignores a late owner completion after the request changes", async () => {
    const base = fixture({ connections: { items: [], total: 0, limit: 50, offset: 0 } });
    let release!: (value: any) => void;
    const child = { close: new Promise((resolve) => { release = resolve; }) };
    const row = base.connection;
    let connectionReads = 0;
    const originalSend = base.wire.sendRPC;
    const wire = { ...base.wire, sendRPC: vi.fn(async (call: any) => {
      if (call.request === "getConnections") { connectionReads++; return connectionReads === 1 ? { ok: true, result: { items: [], total: 0, limit: 50, offset: 0 } } : { ok: true, result: { items: [row], total: 1, limit: 50, offset: 0 } }; }
      return originalSend(call);
    }), startInterface: vi.fn(async () => child) } as any;
    const changed = vi.fn(); const states: any[] = [];
    const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    controller.configure({ ...options({ connectionIds: [] }, valid), onDataChange: changed });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const pending = controller.create();
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.configure({
      ...options({ connectionIds: [] }, { policies: [{ permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone" } }] }),
      autoSelectSingleConnection: false,
      onDataChange: changed,
    });
    changed.mockClear();
    release({ manager: "owner", ok: true, result: { kind: "created", resourceId: "resource-1", connectionId: "connection-1" } });
    await pending;
    expect(changed).not.toHaveBeenCalled();
    expect(wire.startInterface).toHaveBeenCalledOnce();
    controller.dispose();
  });
  it("starts invalid user draft without blocking resource discovery", async () => {
    const { wire } = fixture(); const states: any[] = [];
    const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    controller.configure(options());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states.at(-1).canCreate).toBe(false); expect(states.at(-1).resources).toHaveLength(1);
    controller.dispose();
  });
});
