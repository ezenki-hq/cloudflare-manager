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
  it.each([undefined, { policies: [] }])("ignores a late owner completion after request becomes %s", async (request) => {
    const base = fixture({ connections: { items: [], total: 0, limit: 50, offset: 0 } });
    let release!: (value: any) => void;
    const child = { close: new Promise((resolve) => { release = resolve; }) };
    let reads = 0;
    const originalSend = base.wire.sendRPC;
    const wire = { ...base.wire, sendRPC: vi.fn(async (call: any) => {
      if (call.request === "getConnections") { reads++; return reads === 1 ? { ok: true, result: { items: [], total: 0, limit: 50, offset: 0 } } : { ok: true, result: { items: [base.connection], total: 1, limit: 50, offset: 0 } }; }
      return originalSend(call);
    }), startInterface: vi.fn(async () => child) } as any;
    const changed = vi.fn(); const states: any[] = []; const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    controller.configure({ ...options({ connectionIds: [] }, valid), onDataChange: changed });
    await vi.waitFor(() => expect(states.at(-1)?.canCreate).toBe(true));
    const pending = controller.create();
    await vi.waitFor(() => expect(wire.startInterface).toHaveBeenCalledOnce());
    controller.configure({ ...options({ connectionIds: [] }, request as CloudflareApiConnectOptions | undefined), autoSelectSingleConnection: false, onDataChange: changed });
    changed.mockClear();
    release({ manager: "owner", ok: true, result: { kind: "created", resourceId: "resource-1", connectionId: "connection-1" } });
    await pending;
    expect(changed).not.toHaveBeenCalled();
    expect(wire.startInterface).toHaveBeenCalledOnce();
    controller.dispose();
  });
  it("does not publish a stale hydrated detail error after the resource pin changes", async () => {
    const base = fixture();
    let rejectFirst!: (error: Error) => void;
    let detailCalls = 0;
    const originalSend = base.wire.sendRPC;
    const wire = { ...base.wire, sendRPC: vi.fn(async (call: any) => {
      if (call.request === "getConnection" && detailCalls++ === 0) return new Promise((_resolve, reject) => { rejectFirst = reject; });
      return originalSend(call);
    }) } as any;
    const states: any[] = [];
    const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    controller.configure({ ...options({ connectionIds: ["connection-1"] }, valid), onDataChange: () => {} });
    await vi.waitFor(() => expect(detailCalls).toBeGreaterThan(0));
    controller.configure({ ...options({ connectionIds: ["connection-1"] }, valid), resourceId: "resource-2", onDataChange: () => {} });
    await vi.waitFor(() => expect(detailCalls).toBeGreaterThan(1));
    const afterPinChange = states.length;
    rejectFirst(new Error("private config detail failed"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states.slice(afterPinChange).some((state) => state.status.kind === "error")).toBe(false);
    controller.dispose();
  });
  it("preserves the parent selection changed while owner creation is pending", async () => {
    const base = fixture({ connections: { items: [], total: 0, limit: 50, offset: 0 } });
    let release!: (value: any) => void;
    const child = { close: new Promise((resolve) => { release = resolve; }) };
    let reads = 0;
    const originalSend = base.wire.sendRPC;
    const wire = { ...base.wire, sendRPC: vi.fn(async (call: any) => {
      if (call.request === "getConnections") { reads++; return reads === 1 ? { ok: true, result: { items: [], total: 0, limit: 50, offset: 0 } } : { ok: true, result: { items: [base.connection], total: 1, limit: 50, offset: 0 } }; }
      return originalSend(call);
    }), startInterface: vi.fn(async () => child) } as any;
    let data = { connectionIds: [] as readonly string[] };
    const events: { connectionIds: readonly string[] }[] = []; const states: any[] = [];
    const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    const configure = () => controller.configure({ ...options(data, valid), onDataChange(next) { events.push(next); data = next; } });
    configure();
    await vi.waitFor(() => expect(states.at(-1)?.canCreate).toBe(true));
    const pending = controller.create();
    await vi.waitFor(() => expect(wire.startInterface).toHaveBeenCalledOnce());
    data = { connectionIds: ["parent-selected"] };
    configure();
    release({ manager: "owner", ok: true, result: { kind: "created", resourceId: "resource-1", connectionId: "connection-1" } });
    await pending;
    expect(events.at(-1)?.connectionIds).toEqual(["parent-selected"]);
    expect(events.at(-1)?.connectionIds).not.toContain("connection-1");
    controller.dispose();
  });
  it("does not publish late wire results after disposal", async () => {
    const base = fixture();
    let release!: (value: any) => void;
    const originalSend = base.wire.sendRPC;
    const wire = { ...base.wire, sendRPC: vi.fn((call: any) => call.request === "getResources" ? new Promise((resolve) => { release = resolve; }) : originalSend(call)) } as any;
    const states: any[] = [];
    const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    controller.configure(options());
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    controller.dispose();
    const countAtDispose = states.length;
    release({ ok: true, result: { items: [base.resourceSummary], total: 1, limit: 50, offset: 0 } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(states).toHaveLength(countAtDispose);
  });
  it("keeps one owner interface open across request reconfiguration", async () => {
    const base = fixture({ connections: { items: [], total: 0, limit: 50, offset: 0 } });
    let release!: (value: any) => void;
    const child = { close: new Promise((resolve) => { release = resolve; }) };
    const wire = { ...base.wire, startInterface: vi.fn(async () => child) } as any;
    const states: any[] = []; const controller = createCloudflareApiBlockController(wire, (state) => states.push(state));
    controller.configure(options({ connectionIds: [] }, valid));
    await vi.waitFor(() => expect(states.at(-1)?.canCreate).toBe(true));
    const first = controller.create();
    await vi.waitFor(() => expect(wire.startInterface).toHaveBeenCalledOnce());
    controller.configure(options({ connectionIds: [] }, { policies: [{ permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone" } }] }));
    await controller.create();
    expect(wire.startInterface).toHaveBeenCalledOnce();
    release({ manager: "owner", ok: true, result: { kind: "cancelled" } });
    await first;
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
  it("keeps deliberate removal suppressed across controlled parent updates", async () => {
    const { wire } = fixture();
    let data = { connectionIds: [] as readonly string[] };
    const events: { connectionIds: readonly string[] }[] = [];
    let controller: ReturnType<typeof createCloudflareApiBlockController>;
    const configure = () => controller.configure({ ...options(data), onDataChange(next) { events.push(next); data = next; configure(); } });
    controller = createCloudflareApiBlockController(wire, () => {});
    configure();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(data.connectionIds).toEqual(["connection-1"]);
    controller.remove("connection-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(events.map((event) => event.connectionIds)).toEqual([["connection-1"], []]);
    expect(data.connectionIds).toEqual([]);
    controller.dispose();
  });
});
