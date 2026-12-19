import { describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createCloudflareApiConsumerActions } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
import { accountId, credential, fixture } from "./wire-fixture.js";
const request = { policies: [{ permissionGroups: [{ name: "Account Reader" }], scope: { type: "account" } }] };
describe("owner approval invocation", () => {
  it("sends the exact connect envelope and verifies returned authorized connection", async () => {
    const recording = fixture();
    const child = { close: Promise.resolve({ manager: "owner", ok: true, result: { kind: "created", resourceId: "resource-1", connectionId: "connection-1" } }) };
    const wire = { ...recording.wire, startInterface: vi.fn(async () => child) } as unknown as Wire;
    const actions = createCloudflareApiConsumerActions(wire, () => request);
    const result = await actions.requestConnection("resource-1");
    expect((wire.startInterface as ReturnType<typeof vi.fn>).mock.calls[0][0]).toEqual({ manager: "owner", metadata: { action: "connect", resource: "resource-1", metadata: request } });
    expect(result).toMatchObject({ kind: "created", connection: { id: "connection-1" } });
    expect(JSON.stringify(result)).not.toContain(credential.apiToken);
  });
  it("preserves explicit owner cancellation and rejects a forged owner response", async () => {
    const recording = fixture();
    const wire = { ...recording.wire, startInterface: vi.fn(async () => ({ close: Promise.resolve({ manager: "attacker", ok: true, result: { kind: "cancelled" } }) })) } as unknown as Wire;
    await expect(createCloudflareApiConsumerActions(wire, () => request).requestConnection("resource-1")).rejects.toThrow();
  });
  it("validates current request immediately before opening the owner", async () => {
    const recording = fixture();
    const startInterface = vi.fn();
    const wire = { ...recording.wire, startInterface } as unknown as Wire;
    await expect(createCloudflareApiConsumerActions(wire, () => ({ policies: [] })).requestConnection("resource-1")).rejects.toThrow();
    expect(startInterface).not.toHaveBeenCalled();
  });
});
