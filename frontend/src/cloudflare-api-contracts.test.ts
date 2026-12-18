import { describe, expect, it } from "vitest";
import { parseCloudflareApiConnectOptions, parseCloudflareApiConnection } from "./cloudflare-api-contracts";

const account = "0123456789abcdef0123456789abcdef";

describe("Cloudflare API request contract", () => {
  it("accepts zone and bucket scope families for user selection from discovered inventory", () => {
    expect(parseCloudflareApiConnectOptions({ policies: [
      { permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone" } },
      { permissionGroups: [{ name: "R2 Reader" }], scope: { type: "r2-bucket" } },
    ] })).toMatchObject({ policies: [
      { scope: { type: "zone" } }, { scope: { type: "r2-bucket" } },
    ] });
  });

  it("parses separate permission policies and keeps the default expiration unset", () => {
    expect(parseCloudflareApiConnectOptions({
      policies: [
        { permissionGroups: [{ id: "abcdef0123456789abcdef0123456789" }], scope: { type: "account" } },
        { permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone", ids: ["11111111111111111111111111111111"] } },
      ],
    })).toEqual({ policies: [
      { permissionGroups: [{ id: "abcdef0123456789abcdef0123456789" }], scope: { type: "account" } },
      { permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone", ids: ["11111111111111111111111111111111"] } },
    ] });
  });

  it.each([
    { policies: [] },
    { policies: [{ permissionGroups: [], scope: { type: "account" } }] },
    { policies: [{ permissionGroups: [{ name: "" }], scope: { type: "account" } }] },
    { policies: [{ permissionGroups: [{ id: "short" }], scope: { type: "account" } }] },
    { policies: [{ permissionGroups: [{ name: "DNS Read" }, { name: "DNS Read" }], scope: { type: "account" } }] },
    { policies: [{ permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone", all: true, ids: ["11111111111111111111111111111111"] } }] },
    { policies: [{ permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone", ids: [] } }] },
    { policies: [{ permissionGroups: [{ name: "DNS Read" }], scope: { type: "user" } }] },
    { policies: [{ permissionGroups: [{ name: "DNS Read" }], scope: { type: "r2-bucket", buckets: [{ name: "assets", jurisdiction: "moon" }] } }] },
    { policies: [{ permissionGroups: [{ name: "DNS Read", id: "abcdef0123456789abcdef0123456789" }], scope: { type: "account" } }] },
  ])("rejects broad or malformed request %#", (value) => {
    expect(() => parseCloudflareApiConnectOptions(value)).toThrow();
  });

  it("requires a valid future UTC expiration and optional account ID", () => {
    expect(() => parseCloudflareApiConnectOptions({ accountId: "bad", policies: [{ permissionGroups: [{ name: "Read" }], scope: { type: "account" } }] })).toThrow();
    expect(() => parseCloudflareApiConnectOptions({ expiresAt: "2020-01-01T00:00:00Z", policies: [{ permissionGroups: [{ name: "Read" }], scope: { type: "account" } }] })).toThrow();
    expect(() => parseCloudflareApiConnectOptions({ expiresAt: "2099-01-01T00:00:00+01:00", policies: [{ permissionGroups: [{ name: "Read" }], scope: { type: "account" } }] })).toThrow();
    expect(account).toHaveLength(32);
  });

  it("validates Cloudflare connection policies against exact authorized resource identities", () => {
    const zone = "11111111111111111111111111111111";
    const bucketGroup = "22222222222222222222222222222222";
    const value = {
      version: 1, apiToken: "secret", tokenId: "abcdef0123456789abcdef0123456789", accountId: account,
      policies: [
        { effect: "allow", permission_groups: [{ id: bucketGroup, name: "Account Reader" }], resources: { [`com.cloudflare.api.account.${account}`]: "*" } },
        { effect: "allow", permission_groups: [{ id: bucketGroup, name: "Zone Reader" }], resources: { [`com.cloudflare.api.account.zone.${zone}`]: "*" } },
        { effect: "allow", permission_groups: [{ id: bucketGroup, name: "R2 Reader" }], resources: { [`com.cloudflare.edge.r2.bucket.${account}_eu_assets`]: "*" } },
        { effect: "allow", permission_groups: [{ id: bucketGroup, name: "All Zones Reader" }], resources: { [`com.cloudflare.api.account.${account}`]: { "com.cloudflare.api.account.zone.*": "*" } } },
      ],
      authorizedResources: [
        { type: "account", accountId: account }, { type: "zone", accountId: account, zoneId: zone },
        { type: "r2-bucket", accountId: account, name: "assets", jurisdiction: "eu" }, { type: "all-zones", accountId: account },
      ], expiresAt: null,
    };
    expect(parseCloudflareApiConnection(value)).toEqual(value);
    expect(() => parseCloudflareApiConnection({ ...value, authorizedResources: [...value.authorizedResources, { type: "all-r2-buckets", accountId: account }] })).toThrow(/do not match/);
    expect(() => parseCloudflareApiConnection({ ...value, policies: [{ ...value.policies[0], resources: { "account": "*" } }, ...value.policies.slice(1)] })).toThrow(/policy resource/);
  });
});
