import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import type { CloudflareClient } from "./cloudflare";
import type { ResolvedApiConnectRequest } from "./registrations";
import { createApiConnectionOperation } from "./cloudflare-api-operation";
import { issuanceReceiptKey } from "./cloudflare-api-operation";
import type { CloudflareApiClient } from "./cloudflare-api";

describe("Cloudflare API issuance provenance", () => {
  it("binds a receipt key to the exact resource, connection, consumer, account and token", async () => {
    const tuple = { resourceId: "resource", connectionId: "connection", consumerManagerId: "consumer", accountId: "0123456789abcdef0123456789abcdef", tokenId: "abcdef0123456789abcdef0123456789" };
    await expect(issuanceReceiptKey(tuple)).resolves.toMatch(/^cloudflare-issued-[a-f0-9]{64}$/);
    await expect(issuanceReceiptKey({ ...tuple, tokenId: "11111111111111111111111111111111" })).resolves.not.toBe(await issuanceReceiptKey(tuple));
  });

  it("assigns the approved scoped API token and persists provenance only after acknowledgement", async () => {
    const accountId = "0123456789abcdef0123456789abcdef";
    const groupId = "abcdef0123456789abcdef0123456789";
    const tokenId = "11111111111111111111111111111111";
    const policy = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Reader" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const api = {
      listPermissionGroups: vi.fn(async () => [{ id: groupId, name: "Account Reader", scopes: ["com.cloudflare.api.account"], is_selectable: true }]),
      listZones: vi.fn(async () => []), listOAuthScopes: vi.fn(async () => []),
      issueApiToken: vi.fn(async () => ({ id: tokenId, value: "secret-api-token", policies: [policy], expiresAt: null })),
      getApiToken: vi.fn(async () => ({})),
    } satisfies CloudflareApiClient;
    const cloudflare = {
      listAccounts: vi.fn(async () => [{ id: accountId, name: "Production" }]),
      listBuckets: vi.fn(async () => []), listDomains: vi.fn(async () => []), issueToken: vi.fn(),
      findAttemptTokens: vi.fn(async () => []), revokeToken: vi.fn(async () => undefined),
    } satisfies CloudflareClient;
    const request: ResolvedApiConnectRequest = {
      resourceId: "api-resource", resourceName: "Cloudflare API", managerId: "owner", callingManagerId: "consumer",
      registration: { key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"] },
      options: { accountId, policies: [{ permissionGroups: [{ id: groupId }], scope: { type: "account" } }] },
    };
    const calls: Array<{ request: string; payload: any }> = [];
    const wire = { sendRPC: vi.fn(async ({ request: name, payload }: any) => {
      calls.push({ request: name, payload });
      if (name === "createConnection") return { ok: true, result: {
        connection: { id: "connection-1", manager: payload.connect_manager_id, resource: payload.resource_id, external: true, labels: payload.labels },
        config: { id: "connection-1", manager: payload.connect_manager_id, resource: payload.resource_id, metadata: payload.config },
      } };
      if (name === "setSecret") return { ok: true, result: undefined };
      return { ok: true, result: undefined };
    }) } as unknown as Wire;
    const operation = createApiConnectionOperation(wire, { api, cloudflare }, request);
    await expect(operation.confirm({ accountId, scopes: [{ type: "account" }], expiresAt: null })).resolves.toEqual({ kind: "created", connectionId: "connection-1" });
    expect(api.issueApiToken).toHaveBeenCalledWith(accountId, [policy], expect.any(String), undefined);
    const payload = calls.find((call) => call.request === "createConnection")?.payload;
    expect(payload.config).toMatchObject({ version: 1, apiToken: "secret-api-token", tokenId, accountId, policies: [policy], expiresAt: null });
    expect(calls.find((call) => call.request === "setSecret")?.payload).toMatchObject({ kind: "resource", owner_id: "api-resource", key: expect.stringMatching(/^cloudflare-issued-/), value: "1" });
  });

  it("returns to review without issuing when a required zone has disappeared", async () => {
    const accountId = "0123456789abcdef0123456789abcdef", zoneId = "abcdef0123456789abcdef0123456789";
    const api = { listPermissionGroups: vi.fn(async () => []), listZones: vi.fn(async () => []), listOAuthScopes: vi.fn(async () => []), issueApiToken: vi.fn(), getApiToken: vi.fn() } as unknown as CloudflareApiClient;
    const cloudflare = { listAccounts: vi.fn(async () => [{ id: accountId, name: "Production" }]), listBuckets: vi.fn(async () => []), findAttemptTokens: vi.fn(async () => []), revokeToken: vi.fn(async () => undefined) } as unknown as CloudflareClient;
    const request: ResolvedApiConnectRequest = { resourceId: "r", resourceName: "Cloudflare API", managerId: "owner", callingManagerId: "consumer", registration: { key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"] }, options: { policies: [{ permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone", ids: [zoneId] } }] } };
    const wire = { sendRPC: vi.fn() } as unknown as Wire;
    const operation = createApiConnectionOperation(wire, { api, cloudflare }, request);
    await expect(operation.confirm({ accountId, scopes: [{ type: "zone", ids: [zoneId] }], expiresAt: null })).resolves.toMatchObject({ kind: "selectionChanged" });
    expect(api.issueApiToken).not.toHaveBeenCalled();
    expect(wire.sendRPC).not.toHaveBeenCalled();
  });

  it("refuses a selected zone outside the exact consumer-requested IDs", async () => {
    const accountId = "0123456789abcdef0123456789abcdef", zoneId = "abcdef0123456789abcdef0123456789", extraZoneId = "11111111111111111111111111111111";
    const groupId = "22222222222222222222222222222222";
    const api = { listPermissionGroups: vi.fn(async () => [{ id: groupId, name: "Zone Reader", scopes: ["com.cloudflare.api.account.zone"], is_selectable: true }]), listZones: vi.fn(async () => [{ id: zoneId, name: "requested", accountId }, { id: extraZoneId, name: "extra", accountId }]), listOAuthScopes: vi.fn(async () => []), issueApiToken: vi.fn(), getApiToken: vi.fn() } as unknown as CloudflareApiClient;
    const cloudflare = { listAccounts: vi.fn(async () => [{ id: accountId, name: "Production" }]), listBuckets: vi.fn(async () => []), findAttemptTokens: vi.fn(async () => []), revokeToken: vi.fn(async () => undefined) } as unknown as CloudflareClient;
    const request: ResolvedApiConnectRequest = { resourceId: "r", resourceName: "Cloudflare API", managerId: "owner", callingManagerId: "consumer", registration: { key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"] }, options: { policies: [{ permissionGroups: [{ id: groupId }], scope: { type: "zone", ids: [zoneId] } }] } };
    const wire = { sendRPC: vi.fn() } as unknown as Wire;
    const operation = createApiConnectionOperation(wire, { api, cloudflare }, request);
    await expect(operation.confirm({ accountId, scopes: [{ type: "zone", ids: [zoneId, extraZoneId] }], expiresAt: null })).resolves.toMatchObject({ kind: "selectionChanged" });
    expect(api.issueApiToken).not.toHaveBeenCalled();
    expect(wire.sendRPC).not.toHaveBeenCalled();
  });

  it("locks a confirmed assignment and retries only receipt persistence", async () => {
    const accountId = "0123456789abcdef0123456789abcdef", groupId = "abcdef0123456789abcdef0123456789", tokenId = "11111111111111111111111111111111";
    const policy = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Reader" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const api = { listPermissionGroups: vi.fn(async () => [{ id: groupId, name: "Account Reader", scopes: ["com.cloudflare.api.account"], is_selectable: true }]), listZones: vi.fn(async () => []), listOAuthScopes: vi.fn(async () => []), issueApiToken: vi.fn(async () => ({ id: tokenId, value: "private", policies: [policy], expiresAt: null })), getApiToken: vi.fn(async () => ({})) } satisfies CloudflareApiClient;
    const cloudflare = { listAccounts: vi.fn(async () => [{ id: accountId, name: "Production" }]), listBuckets: vi.fn(async () => []), listDomains: vi.fn(async () => []), issueToken: vi.fn(), findAttemptTokens: vi.fn(async () => []), revokeToken: vi.fn(async () => undefined) } satisfies CloudflareClient;
    const request: ResolvedApiConnectRequest = { resourceId: "r", resourceName: "Cloudflare API", managerId: "owner", callingManagerId: "consumer", registration: { key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"] }, options: { policies: [{ permissionGroups: [{ id: groupId }], scope: { type: "account" } }] } };
    let receiptWrites = 0; const calls: string[] = [];
    const wire = { sendRPC: vi.fn(async ({ request: name, payload }: any) => {
      calls.push(name);
      if (name === "createConnection") return { ok: true, result: { connection: { id: "c", manager: payload.connect_manager_id, resource: payload.resource_id, external: true, labels: payload.labels }, config: { id: "c", manager: payload.connect_manager_id, resource: payload.resource_id, metadata: payload.config } } };
      if (name === "setSecret" && ++receiptWrites === 1) return { ok: false, error: { message: "temporary secret write failure" } };
      return { ok: true, result: undefined };
    }) } as unknown as Wire;
    const operation = createApiConnectionOperation(wire, { api, cloudflare }, request);
    const selection = { accountId, scopes: [{ type: "account" as const }], expiresAt: null };
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "unresolved" });
    await expect(operation.check()).resolves.toEqual({ kind: "created", connectionId: "c" });
    expect(api.issueApiToken).toHaveBeenCalledTimes(1);
    expect(calls.filter((name) => name === "createConnection")).toHaveLength(1);
    expect(calls.filter((name) => name === "setSecret")).toHaveLength(2);
  });

  it("rejects an assignment acknowledgement with a changed API token fingerprint without issuing another token", async () => {
    const accountId = "0123456789abcdef0123456789abcdef", groupId = "abcdef0123456789abcdef0123456789", tokenId = "11111111111111111111111111111111";
    const policy = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Reader" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const api = { listPermissionGroups: vi.fn(async () => [{ id: groupId, name: "Account Reader", scopes: ["com.cloudflare.api.account"], is_selectable: true }]), listZones: vi.fn(async () => []), listOAuthScopes: vi.fn(async () => []), issueApiToken: vi.fn(async () => ({ id: tokenId, value: "correct-secret", policies: [policy], expiresAt: null })), getApiToken: vi.fn(async () => ({})) } satisfies CloudflareApiClient;
    const cloudflare = { listAccounts: vi.fn(async () => [{ id: accountId, name: "Production" }]), listBuckets: vi.fn(async () => []), listDomains: vi.fn(async () => []), issueToken: vi.fn(), findAttemptTokens: vi.fn(async () => []), revokeToken: vi.fn(async () => undefined) } satisfies CloudflareClient;
    const request: ResolvedApiConnectRequest = { resourceId: "r", resourceName: "Cloudflare API", managerId: "owner", callingManagerId: "consumer", registration: { key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"] }, options: { policies: [{ permissionGroups: [{ id: groupId }], scope: { type: "account" } }] } };
    const wire = { sendRPC: vi.fn(async ({ request: name, payload }: any) => {
      if (name === "createConnection") return { ok: true, result: { connection: { id: "c", manager: payload.connect_manager_id, resource: payload.resource_id, external: true, labels: payload.labels }, config: { id: "c", manager: payload.connect_manager_id, resource: payload.resource_id, metadata: { ...payload.config, apiToken: "different-secret" } } } };
      if (name === "getConnections") return { ok: true, result: { items: [], total: 0, offset: 0, limit: 50 } };
      return { ok: true, result: undefined };
    }) } as unknown as Wire;
    const operation = createApiConnectionOperation(wire, { api, cloudflare }, request);
    await expect(operation.confirm({ accountId, scopes: [{ type: "account" }], expiresAt: null })).resolves.toMatchObject({ kind: "unresolved" });
    expect(api.issueApiToken).toHaveBeenCalledTimes(1);
    expect(cloudflare.revokeToken).not.toHaveBeenCalled();
    expect((wire.sendRPC as ReturnType<typeof vi.fn>).mock.calls.some(([call]) => call.request === "setSecret")).toBe(false);
  });
});
