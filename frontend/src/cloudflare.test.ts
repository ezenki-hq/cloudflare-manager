import { describe, expect, it, vi } from "vitest";
import { buildS3Connection, bucketEndpoint, createCloudflare, type R2Bucket } from "./cloudflare";
import type { Sender, SenderRequest } from "./extensions";

const accountId = "0123456789abcdef0123456789abcdef";
const tokenId = "abcdef0123456789abcdef0123456789";
const bucket: R2Bucket = { accountId, jurisdiction: "eu", name: "application-assets" };

function apiResult(result: unknown, status = 200, resultInfo?: unknown) {
  return {
    status,
    headers: { "content-type": ["application/json"] },
    bytes: new TextEncoder().encode(JSON.stringify({ success: status < 400, result, errors: [], ...(resultInfo ? { result_info: resultInfo } : {}) })),
  };
}

function senderFor(respond: (request: SenderRequest) => unknown): Sender {
  return {
    approval: vi.fn(async () => "approved"),
    register: vi.fn(async () => "approved"),
    request: vi.fn(async (request: SenderRequest) => respond(request) as any),
  } as unknown as Sender;
}

const headersFor = (token: string, extra?: Record<string, string[]>) => ({
  Accept: ["application/json"],
  Authorization: [`Bearer ${token}`],
  ...extra,
});

describe("Cloudflare R2 API client", () => {
  it("lists accounts and every cursor page of buckets with authorization", async () => {
    const sender = senderFor((request) => {
      if (request.path === "/accounts?page=1&per_page=50") return apiResult([{ id: accountId, name: "Assets" }]);
      if (request.path.includes("/r2/buckets")) return request.path.includes("cursor=next")
        ? apiResult({ buckets: [{ name: bucket.name, jurisdiction: "eu" }], cursor: "" })
        : apiResult({ buckets: [], cursor: "next" });
      throw new Error("unexpected URL");
    });
    const cloudflare = createCloudflare(sender, async () => "token");
    await expect(cloudflare.listAccounts()).resolves.toEqual([{ id: accountId, name: "Assets" }]);
    await expect(cloudflare.listBuckets(accountId, "eu")).resolves.toEqual([bucket]);
    expect(sender.request).toHaveBeenNthCalledWith(1, {
      method: "GET", path: "/accounts?page=1&per_page=50", headers: headersFor("token"),
    });
    expect(sender.request).toHaveBeenNthCalledWith(2, {
      method: "GET", path: `/accounts/${accountId}/r2/buckets`, headers: headersFor("token", { "cf-r2-jurisdiction": ["eu"] }),
    });
  });

  it("paginates accounts and detects a missing or repeated bucket cursor", async () => {
    const pageSender = senderFor((request) => request.path.includes("page=1")
      ? apiResult([{ id: accountId, name: "Assets" }], 200, { total_pages: 2 })
      : apiResult([{ id: "abcdef0123456789abcdef0123456789", name: "Archive" }], 200, { total_pages: 2 }));
    await expect(createCloudflare(pageSender, async () => "token").listAccounts()).resolves.toHaveLength(2);

    const repeated = senderFor(() => apiResult({ buckets: [], cursor: "same" }));
    await expect(createCloudflare(repeated, async () => "token").listBuckets(accountId, "default"))
      .rejects.toThrow(/repeated.*cursor/i);

    const missing = senderFor(() => apiResult({ buckets: [] }));
    await expect(createCloudflare(missing, async () => "token").listBuckets(accountId, "default"))
      .resolves.toEqual([]);
    expect(missing.request).toHaveBeenCalledTimes(1);

    let next = 0;
    const excessive = senderFor(() => apiResult({ buckets: [], cursor: `cursor-${++next}` }));
    await expect(createCloudflare(excessive, async () => "token").listBuckets(accountId, "default"))
      .rejects.toThrow(/pagination.*limit/i);
  });

  it("keeps bucket identity distinct across jurisdictions and rejects malformed bucket replies", async () => {
    const euBuckets = senderFor(() => apiResult({ buckets: [{ name: "application-assets" }], cursor: "" }));
    const usBuckets = senderFor(() => apiResult({ buckets: [{ name: "application-assets" }], cursor: "" }));
    const euFound = await createCloudflare(euBuckets, async () => "token").listBuckets(accountId, "eu");
    const usFound = await createCloudflare(usBuckets, async () => "token").listBuckets(accountId, "us");
    expect(euFound).toEqual([bucket]);
    expect(usFound).toEqual([{ ...bucket, jurisdiction: "us" }]);
    expect(euFound[0]).not.toEqual(usFound[0]);
    expect(() => bucketEndpoint({ ...bucket, jurisdiction: "fedramp-high" as any })).toThrow(/jurisdiction/i);

    const mismatch = senderFor(() => apiResult({ buckets: [{ name: "application-assets", jurisdiction: "us" }], cursor: "" }));
    await expect(createCloudflare(mismatch, async () => "token").listBuckets(accountId, "eu"))
      .rejects.toThrow(/another jurisdiction/i);
    const invalid = senderFor(() => apiResult({ buckets: [{ name: "../bad", jurisdiction: "eu" }], cursor: "" }));
    await expect(createCloudflare(invalid, async () => "token").listBuckets(accountId, "eu"))
      .rejects.toThrow(/bucket name/i);
    await expect(createCloudflare(senderFor(() => apiResult({ buckets: [null], cursor: "" })), async () => "token")
      .listBuckets(accountId, "eu")).rejects.toThrow(/invalid bucket/i);
  });

  it("returns only active, valid custom CDN domains and excludes r2.dev", async () => {
    const sender = senderFor(() => apiResult({ domains: [
      { domain: "assets.example.com", enabled: true, status: { ownership: "active", ssl: "active" } },
      { domain: "ASSETS.example.com", enabled: true, status: { ownership: "active", ssl: "active" } },
      { domain: "static.example.com", enabled: true, status: { ownership: "active", ssl: "active" } },
      { domain: "disabled.example.com", enabled: false, status: { ownership: "active", ssl: "active" } },
      { domain: "pending.example.com", enabled: true, status: { ownership: "pending", ssl: "active" } },
      { domain: "ssl-pending.example.com", enabled: true, status: { ownership: "active", ssl: "pending" } },
      { domain: "dev.r2.dev", enabled: true, status: { ownership: "active", ssl: "active" } },
      { domain: "r2.dev", enabled: true, status: { ownership: "active", ssl: "active" } },
      { domain: "https://bad.example.com/path", enabled: true, status: { ownership: "active", ssl: "active" } },
      { domain: "127.0.0.1", enabled: true, status: { ownership: "active", ssl: "active" } },
    ] }));
    await expect(createCloudflare(sender, async () => "token").listDomains(bucket))
      .resolves.toEqual(["assets.example.com", "static.example.com"]);
    expect(sender.request).toHaveBeenCalledWith({
      method: "GET",
      path: `/accounts/${accountId}/r2/buckets/${bucket.name}/domains/custom`,
      headers: headersFor("token", { "cf-r2-jurisdiction": ["eu"] }),
    });
  });

  it.each([
    ["read-only", "Workers R2 Storage Bucket Item Read"],
    ["read-write", "Workers R2 Storage Bucket Item Write"],
  ] as const)("creates only the requested bucket-scoped %s permission", async (access, permissionName) => {
    const calls: SenderRequest[] = [];
    const group = { id: "bucket-group", name: permissionName, is_selectable: true, scopes: ["com.cloudflare.edge.r2.bucket"] };
    const sender = senderFor((request) => {
      calls.push(request);
      if (request.path.includes("permission_groups")) return apiResult([group]);
      if (request.path === `/accounts/${accountId}/tokens` && request.method === "POST") {
        const body = request.body as Record<string, any>;
        return apiResult({ id: tokenId, value: "secret-value", policies: body.policies });
      }
      throw new Error("unexpected URL");
    });
    const issued = await createCloudflare(sender, async () => "oauth-token").issueToken(bucket, access, "dc-r2-attempt");
    const expectedResource = { [`com.cloudflare.edge.r2.bucket.${accountId}_eu_${bucket.name}`]: "*" };
    expect(calls[0]).toEqual({
      method: "GET",
      path: `/accounts/${accountId}/tokens/permission_groups?name=${encodeURIComponent(permissionName)}&scope=com.cloudflare.edge.r2.bucket`,
      headers: headersFor("oauth-token"),
    });
    expect(calls[1]).toEqual({
      method: "POST",
      path: `/accounts/${accountId}/tokens`,
      headers: headersFor("oauth-token", { "Content-Type": ["application/json"] }),
      body: {
        name: "dc-r2-attempt",
        policies: [{ effect: "allow", permission_groups: [{ id: group.id }], resources: expectedResource }],
      },
    });
    expect(issued).toEqual({
      id: tokenId,
      accessKeyId: tokenId,
      secretAccessKey: "31160254d1297393d2ad00e1c01851aec834361e02c524b89fe06aff2879ce6a",
    });
    expect(buildS3Connection(bucket, issued)).toEqual({
      endpoint: `https://${accountId}.eu.r2.cloudflarestorage.com`,
      region: "auto", bucket: bucket.name, accessKeyId: tokenId,
      secretAccessKey: issued.secretAccessKey, forcePathStyle: true,
    });
    expect(buildS3Connection(bucket, issued)).not.toHaveProperty("sessionToken");
    expect(buildS3Connection(bucket, issued)).not.toHaveProperty("cdnDomain");
  });

  it("maps every supported jurisdiction to its S3 endpoint", () => {
    for (const jurisdiction of ["default", "eu", "us", "fedramp"] as const) {
      const prefix = jurisdiction === "default" ? "" : `.${jurisdiction}`;
      expect(bucketEndpoint({ ...bucket, jurisdiction })).toBe(`https://${accountId}${prefix}.r2.cloudflarestorage.com`);
    }
  });

  it("rejects a missing permission group and does not try a broader group", async () => {
    const sender = senderFor(() => apiResult([{ id: "account-wide", name: "Workers R2 Storage Read", is_selectable: true, scopes: ["com.cloudflare.api.account"] }]));
    await expect(createCloudflare(sender, async () => "token").issueToken(bucket, "read-only", "attempt"))
      .rejects.toThrow(/required bucket permission/i);
    expect(sender.request).toHaveBeenCalledTimes(1);
  });

  it("preserves an ambiguous lost create response without replaying the token POST", async () => {
    let calls = 0;
    const group = { id: "bucket-group", name: "Workers R2 Storage Bucket Item Read", is_selectable: true, scopes: ["com.cloudflare.edge.r2.bucket"] };
    const sender = senderFor((request) => {
      calls += 1;
      if (request.path.includes("permission_groups")) return apiResult([group]);
      throw new Error("transport interrupted");
    });
    await expect(createCloudflare(sender, async () => "token").issueToken(bucket, "read-only", "attempt"))
      .rejects.toMatchObject({ stage: "token-create", code: "credential_creation_uncertain" });
    expect(calls).toBe(2);
  });

  it("marks permission lookup failures and definitive API 4xx create rejections as non-issuance", async () => {
    const lookupFailure = senderFor(() => apiResult(null, 403));
    await expect(createCloudflare(lookupFailure, async () => "token").issueToken(bucket, "read-only", "attempt"))
      .rejects.toMatchObject({ stage: "permission-group-lookup", code: "cloudflare_rejected", status: 403 });

    const group = { id: "bucket-group", name: "Workers R2 Storage Bucket Item Read", is_selectable: true, scopes: ["com.cloudflare.edge.r2.bucket"] };
    const createFailure = senderFor((request) => request.path.includes("permission_groups")
      ? apiResult([group]) : apiResult(null, 403));
    await expect(createCloudflare(createFailure, async () => "token").issueToken(bucket, "read-only", "attempt"))
      .rejects.toMatchObject({ stage: "token-create", code: "cloudflare_rejected", status: 403 });
  });

  it("rejects incomplete or broader credential responses without exposing the token value", async () => {
    const group = { id: "bucket-group", name: "Workers R2 Storage Bucket Item Read", is_selectable: true, scopes: ["com.cloudflare.edge.r2.bucket"] };
    const issueWith = (created: unknown) => senderFor((request) => request.path.includes("permission_groups")
      ? apiResult([group]) : apiResult(created));
    const incomplete = issueWith({ id: tokenId });
    await expect(createCloudflare(incomplete, async () => "token").issueToken(bucket, "read-only", "attempt"))
      .rejects.toThrow(/incomplete credential/i);
    const broadPolicy = [{ effect: "allow", permission_groups: [{ id: "bucket-group" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" } }];
    const broader = issueWith({ id: tokenId, value: "never-show-this", policies: broadPolicy });
    await expect(createCloudflare(broader, async () => "token").issueToken(bucket, "read-only", "attempt"))
      .rejects.toMatchObject({ code: "credential_policy_mismatch", tokenId });
  });

  it("finds exact attempt token names across all list pages", async () => {
    const sender = senderFor((request) => request.path.includes("page=1")
      ? apiResult([{ id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", name: "dc-r2-attempt" }], 200, { total_pages: 2 })
      : apiResult([{ id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", name: "dc-r2-attempt-extra" }, { id: "cccccccccccccccccccccccccccccccc", name: "dc-r2-attempt" }], 200, { total_pages: 2 }));
    await expect(createCloudflare(sender, async () => "token").findAttemptTokens(accountId, "dc-r2-attempt"))
      .resolves.toEqual(["aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "cccccccccccccccccccccccccccccccc"]);
  });

  it("treats confirmed missing-token deletion as already revoked", async () => {
    const sender = senderFor((request) => request.method === "DELETE"
      ? { status: 404, headers: { "content-type": ["application/json"] }, bytes: new TextEncoder().encode(JSON.stringify({ success: false, result: null, errors: [] })) }
      : apiResult(null));
    await expect(createCloudflare(sender, async () => "token").revokeToken(accountId, tokenId)).resolves.toBeUndefined();
    expect(sender.request).toHaveBeenCalledWith({
      method: "DELETE", path: `/accounts/${accountId}/tokens/${tokenId}`, headers: headersFor("token"),
    });
  });
});
