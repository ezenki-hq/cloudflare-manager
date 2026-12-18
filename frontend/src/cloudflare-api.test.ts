import { describe, expect, it, vi } from "vitest";
import { createCloudflareApi, compileApiPolicies } from "./cloudflare-api";
import type { Sender, SenderRequest } from "./extensions";
import type { CloudflareApiConnectOptions } from "./cloudflare-api-contracts";

const accountId = "0123456789abcdef0123456789abcdef";
const groupId = "abcdef0123456789abcdef0123456789";
function envelope(result: unknown, result_info?: unknown) { return { status: 200, headers: {}, bytes: new TextEncoder().encode(JSON.stringify({ success: true, result, ...(result_info ? { result_info } : {}) })) }; }
function senderFor(handler: (request: SenderRequest) => unknown): Sender {
  return { approval: async () => "approved", register: async () => "approved", request: vi.fn(async (request: SenderRequest) => handler(request) as any) } as unknown as Sender;
}

describe("Cloudflare API discovery and policies", () => {
  it("compiles user-selected zone and bucket scopes and rejects an empty inventory selection", () => {
    const options: CloudflareApiConnectOptions = { policies: [
      { permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone" } },
      { permissionGroups: [{ name: "R2 Reader" }], scope: { type: "r2-bucket" } },
    ] };
    const groups = [
      { id: "abcdef0123456789abcdef0123456789", name: "Zone Reader", scopes: ["com.cloudflare.api.account.zone"], is_selectable: true },
      { id: "11111111111111111111111111111111", name: "R2 Reader", scopes: ["com.cloudflare.edge.r2.bucket"], is_selectable: true },
    ];
    const selected = { accountId, scopes: [
      { type: "zone" as const, ids: ["22222222222222222222222222222222"] },
      { type: "r2-bucket" as const, buckets: [{ name: "media", jurisdiction: "eu" as const }] },
    ], expiresAt: null };
    expect(compileApiPolicies(options, selected, groups)).toHaveLength(2);
    expect(() => compileApiPolicies(options, { ...selected, scopes: [{ type: "zone", ids: [] }, selected.scopes[1]] }, groups)).toThrow(/Select at least one zone/);
  });

  it("loads every permission group page using total_pages", async () => {
    const sender = senderFor((request) => request.path.includes("page=1")
      ? envelope([{ id: groupId, name: "Read", scopes: ["com.cloudflare.api.account"], is_selectable: true }], { total_pages: 2 })
      : envelope([{ id: "11111111111111111111111111111111", name: "Write", scopes: ["com.cloudflare.api.account"], is_selectable: false }], { total_pages: 2 }));
    const client = createCloudflareApi(sender, async () => "bearer");
    await expect(client.listPermissionGroups(accountId)).resolves.toHaveLength(2);
    expect(sender.request).toHaveBeenCalledTimes(2);
  });

  it("uses total_count pagination and rejects a zone belonging to another account", async () => {
    const sender = senderFor((request) => request.path.startsWith("/oauth/scopes?page=1")
      ? envelope([{ id: "account.read" }], { total_count: 2, per_page: 1 })
      : request.path.startsWith("/oauth/scopes?page=2")
        ? envelope([{ id: "zone.read" }], { total_count: 2, per_page: 1 })
        : envelope([{ id: "11111111111111111111111111111111", name: "example.com", account: { id: "22222222222222222222222222222222" } }], { total_pages: 1 }));
    const client = createCloudflareApi(sender, async () => "bearer");
    await expect(client.listOAuthScopes()).resolves.toEqual(["account.read", "zone.read"]);
    await expect(client.listZones(accountId)).rejects.toThrow(/outside the selected account/);
  });

  it("rejects invalid pagination and does not silently accept an empty incomplete page", async () => {
    const invalid = createCloudflareApi(senderFor(() => envelope([], { total_pages: 0 })), async () => "bearer");
    await expect(invalid.listOAuthScopes()).rejects.toThrow(/invalid pagination/);
    const empty = createCloudflareApi(senderFor(() => envelope([], { total_count: 51, per_page: 50 })), async () => "bearer");
    await expect(empty.listOAuthScopes()).rejects.toThrow(/incomplete page/);
  });

  it("fails closed when Cloudflare repeats a page, changes pagination totals, or omits metadata for a full page", async () => {
    const repeated = createCloudflareApi(senderFor(() => envelope([{ id: "account.read" }], { total_pages: 2 })), async () => "bearer");
    await expect(repeated.listOAuthScopes()).rejects.toThrow(/repeated a pagination page/);
    const inconsistent = createCloudflareApi(senderFor((request) => request.path.includes("page=1")
      ? envelope([{ id: "account.read" }], { total_pages: 2 })
      : envelope([{ id: "zone.read" }], { total_pages: 3 })), async () => "bearer");
    await expect(inconsistent.listOAuthScopes()).rejects.toThrow(/inconsistent pagination/);
    const inconsistentCount = createCloudflareApi(senderFor((request) => request.path.includes("page=1")
      ? envelope([{ id: "account.read" }], { total_count: 3, per_page: 2 })
      : envelope([{ id: "zone.read" }], { total_count: 4, per_page: 2 })), async () => "bearer");
    await expect(inconsistentCount.listOAuthScopes()).rejects.toThrow(/inconsistent pagination/);
    const missing = createCloudflareApi(senderFor(() => envelope(Array.from({ length: 50 }, (_, index) => ({ id: `scope.${index}` })))), async () => "bearer");
    await expect(missing.listOAuthScopes()).rejects.toThrow(/omitted pagination metadata/);
  });

  it("compiles requested account, zone and bucket policies separately", () => {
    const options: CloudflareApiConnectOptions = { accountId, policies: [
      { permissionGroups: [{ id: groupId }], scope: { type: "account" } },
      { permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone", ids: ["11111111111111111111111111111111"] } },
    ] };
    const scopes = [
      { type: "account" as const },
      { type: "zone" as const, ids: ["11111111111111111111111111111111"] },
    ];
    const groups = [
      { id: groupId, name: "Account Read", scopes: ["com.cloudflare.api.account"], is_selectable: true },
      { id: "22222222222222222222222222222222", name: "DNS Read", scopes: ["com.cloudflare.api.account.zone"], is_selectable: true },
    ];
    expect(compileApiPolicies(options, { accountId, scopes, expiresAt: null }, groups)).toEqual([
      { effect: "allow", permission_groups: [{ id: groupId, name: "Account Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" } },
      { effect: "allow", permission_groups: [{ id: groups[1].id, name: "DNS Read" }], resources: { "com.cloudflare.api.account.zone.11111111111111111111111111111111": "*" } },
    ]);
  });

  it("scopes concrete R2 buckets by account, jurisdiction, and bucket name", () => {
    const options: CloudflareApiConnectOptions = { policies: [{ permissionGroups: [{ name: "R2 Object Read" }], scope: { type: "r2-bucket", buckets: [
      { name: "assets", jurisdiction: "default" }, { name: "assets", jurisdiction: "eu" },
    ] } }] };
    const groups = [{ id: groupId, name: "R2 Object Read", scopes: ["com.cloudflare.edge.r2.bucket"], is_selectable: true }];
    expect(compileApiPolicies(options, { accountId, scopes: [{ type: "r2-bucket", buckets: options.policies[0].scope.type === "r2-bucket" && "buckets" in options.policies[0].scope ? options.policies[0].scope.buckets! : [] }], expiresAt: null }, groups)[0].resources).toEqual({
      [`com.cloudflare.edge.r2.bucket.${accountId}_default_assets`]: "*",
      [`com.cloudflare.edge.r2.bucket.${accountId}_eu_assets`]: "*",
    });
  });

  it("keeps broad zone and bucket scopes account-local and requires compatible selectable groups", () => {
    const options: CloudflareApiConnectOptions = { accountId, policies: [
      { permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone", all: true } },
      { permissionGroups: [{ id: "11111111111111111111111111111111" }], scope: { type: "r2-bucket", all: true } },
    ] };
    const groups = [
      { id: groupId, name: "DNS Read", scopes: ["com.cloudflare.api.account.zone"], is_selectable: true },
      { id: "11111111111111111111111111111111", name: "R2 Read", scopes: ["com.cloudflare.edge.r2.bucket"], is_selectable: true },
    ];
    expect(compileApiPolicies(options, { accountId, scopes: [{ type: "zone", all: true }, { type: "r2-bucket", all: true }], expiresAt: null }, groups)).toEqual([
      { effect: "allow", permission_groups: [{ id: groupId, name: "DNS Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: { "com.cloudflare.api.account.zone.*": "*" } } },
      { effect: "allow", permission_groups: [{ id: groups[1].id, name: "R2 Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: { "com.cloudflare.edge.r2.bucket.*": "*" } } },
    ]);
    expect(() => compileApiPolicies(options, { accountId: "11111111111111111111111111111111", scopes: [{ type: "zone", all: true }, { type: "r2-bucket", all: true }], expiresAt: null }, groups)).toThrow(/does not match/);
    expect(() => compileApiPolicies(options, { accountId, scopes: [{ type: "zone", all: true }, { type: "r2-bucket", all: true }], expiresAt: null }, groups.map((g) => ({ ...g, is_selectable: false })))).toThrow(/not selectable/);
    expect(() => compileApiPolicies({ ...options, policies: [{ ...options.policies[0], permissionGroups: [{ name: "Missing" }] }, options.policies[1]] }, { accountId, scopes: [{ type: "zone", all: true }, { type: "r2-bucket", all: true }], expiresAt: null }, groups)).toThrow(/unavailable/);
    expect(() => compileApiPolicies({ ...options, policies: [{ ...options.policies[0], permissionGroups: [{ name: "DNS Read" }] }, options.policies[1]] }, { accountId, scopes: [{ type: "zone", all: true }, { type: "r2-bucket", all: true }], expiresAt: null }, [...groups, groups[0]])).toThrow(/unavailable/);
  });

  it("creates one token with requested expiration and validates returned policies", async () => {
    const policy = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const requests: SenderRequest[] = [];
    const sender = senderFor((request) => {
      requests.push(request);
      return envelope({ id: groupId, value: "one-time-value", policies: [policy], expires_on: "2099-01-01T00:00:00Z" });
    });
    const client = createCloudflareApi(sender, async () => "bearer");
    await expect(client.issueApiToken(accountId, [policy], "manager-token", "2099-01-01T00:00:00Z")).resolves.toMatchObject({ id: groupId, value: "one-time-value", expiresAt: "2099-01-01T00:00:00Z" });
    expect(requests[0].body).toEqual({ name: "manager-token", policies: [policy], expires_on: "2099-01-01T00:00:00Z" });
  });

  it("compares effective policy fields while ignoring Cloudflare-generated policy IDs and group metadata", async () => {
    const requested = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const returned = { ...requested, id: "policy-id", permission_groups: [{ ...requested.permission_groups[0], meta: { scopes: "com.cloudflare.api.account" } }] };
    const sender = senderFor(() => envelope({ id: groupId, value: "one-time-value", policies: [returned] }));
    await expect(createCloudflareApi(sender, async () => "bearer").issueApiToken(accountId, [requested], "manager-token")).resolves.toMatchObject({ policies: [returned] });
  });

  it("loads the authoritative token detail when create omits policies", async () => {
    const policy = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const paths: string[] = [];
    const sender = senderFor((request) => {
      paths.push(request.path);
      return request.method === "POST"
        ? envelope({ id: groupId, value: "one-time-value" })
        : envelope({ id: groupId, policies: [policy] });
    });
    await expect(createCloudflareApi(sender, async () => "bearer").issueApiToken(accountId, [policy], "manager-token"))
      .resolves.toMatchObject({ id: groupId, policies: [policy], expiresAt: null });
    expect(paths).toEqual([`/accounts/${accountId}/tokens`, `/accounts/${accountId}/tokens/${groupId}`]);
  });

  it.each([
    { id: "bad", value: "one-time-value", policies: [] },
    { id: groupId, value: "", policies: [] },
  ])("rejects malformed token issuance data %#", async (result) => {
    await expect(createCloudflareApi(senderFor(() => envelope(result)), async () => "bearer").issueApiToken(accountId, [], "manager-token"))
      .rejects.toMatchObject({ stage: "token-create", code: "credential_response_incomplete" });
  });

  it("rejects an issued token whose returned policy grants more access", async () => {
    const policy = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const sender = senderFor(() => envelope({ id: groupId, value: "one-time-value", policies: [...[policy], { ...policy, resources: { "com.cloudflare.api.account.*": "*" } }] }));
    const client = createCloudflareApi(sender, async () => "bearer");
    await expect(client.issueApiToken(accountId, [policy], "manager-token")).rejects.toMatchObject({ stage: "token-create", tokenId: groupId, code: "credential_policy_mismatch" });
  });

  it("rejects a provider-scheduled expiration when none was requested", async () => {
    const policy = { effect: "allow" as const, permission_groups: [{ id: groupId, name: "Account Read" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" as const } };
    const sender = senderFor(() => envelope({ id: groupId, value: "one-time-value", policies: [policy], expires_on: "2099-01-01T00:00:00Z" }));
    await expect(createCloudflareApi(sender, async () => "bearer").issueApiToken(accountId, [policy], "manager-token"))
      .rejects.toMatchObject({ stage: "token-create", tokenId: groupId, code: "credential_expiration_mismatch" });
  });
});
