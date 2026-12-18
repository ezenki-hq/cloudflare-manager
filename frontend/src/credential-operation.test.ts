import { describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createCredentialOperation, type CredentialAdapter } from "./credential-operation";

function wireFor(reply: (name: string, payload: Record<string, unknown>) => unknown): Wire {
  return { sendRPC: vi.fn(async ({ request, payload }: { request: string; payload: Record<string, unknown> }) => reply(request, payload)) } as unknown as Wire;
}
function connection(id: string, payload: Record<string, unknown>) {
  return { connection: { id, manager: payload.connect_manager_id, resource: payload.resource_id, external: true, labels: payload.labels }, config: { id, manager: payload.connect_manager_id, resource: payload.resource_id, metadata: payload.config } };
}
function adapter(overrides: Partial<CredentialAdapter<string>> = {}): CredentialAdapter<string> {
  return {
    prepare: vi.fn(async () => ({ accountId: "account", snapshot: {} })),
    issue: vi.fn(async () => ({ tokenId: "token", metadata: { secret: "credential" } })),
    matchesConfig: (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected),
    publicConfig: async (metadata) => metadata,
    findAttemptTokens: vi.fn(async () => []), revokeToken: vi.fn(async () => undefined), ...overrides,
  };
}

describe("shared credential assignment recovery", () => {
  it("single-flights confirmations and only assigns once", async () => {
    let resolvePrepare!: (value: { accountId: string; snapshot: Record<string, unknown> }) => void;
    const a = adapter({ prepare: vi.fn((_selection: string) => new Promise<{ accountId: string; snapshot: Record<string, unknown> }>((resolve) => { resolvePrepare = resolve; })) });
    const wire = wireFor((name, payload) => name === "createConnection" ? { ok: true, result: connection("c1", payload) } : { ok: true, result: undefined });
    const operation = createCredentialOperation(wire, { resourceId: "resource", consumerManagerId: "consumer" }, a);
    const one = operation.confirm("approved"), two = operation.confirm("approved");
    resolvePrepare({ accountId: "account", snapshot: {} });
    await expect(Promise.all([one, two])).resolves.toEqual([{ kind: "created", connectionId: "c1" }, { kind: "created", connectionId: "c1" }]);
    expect(a.issue).toHaveBeenCalledTimes(1);
    expect((wire.sendRPC as ReturnType<typeof vi.fn>).mock.calls.filter(([call]) => call.request === "createConnection")).toHaveLength(1);
  });

  it("does not replay or revoke a credential when assignment is uncertain", async () => {
    vi.useFakeTimers();
    const a = adapter();
    const wire = wireFor((name) => name === "createConnection" ? new Promise(() => {}) : { ok: true, result: { items: [], total: 0, offset: 0, limit: 50 } });
    const operation = createCredentialOperation(wire, { resourceId: "resource", consumerManagerId: "consumer" }, a);
    const pending = operation.confirm("approved");
    await vi.advanceTimersByTimeAsync(8_000);
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toMatchObject({ kind: "unresolved" });
    expect(a.issue).toHaveBeenCalledTimes(1);
    expect(a.revokeToken).not.toHaveBeenCalled();
    expect((wire.sendRPC as ReturnType<typeof vi.fn>).mock.calls.filter(([call]) => call.request === "createConnection")).toHaveLength(1);
    vi.useRealTimers();
  });
});
