import { describe, expect, it } from "vitest";
import { parseCloudflareApiConnectOptions, parseCloudflareApiConnection } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
const account = "0123456789abcdef0123456789abcdef";

describe("shared Cloudflare API contracts", () => {
  it("preserves separate policies and omitted scope identities", () => {
    expect(parseCloudflareApiConnectOptions({ policies: [
      { permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone" } },
      { permissionGroups: [{ name: "R2 Reader" }], scope: { type: "r2-bucket" } },
    ] })).toEqual({ policies: [
      { permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone" } },
      { permissionGroups: [{ name: "R2 Reader" }], scope: { type: "r2-bucket" } },
    ] });
  });
  it("rejects unknown fields, duplicate selectors, and wildcard plus explicit resources", () => {
    const base = { permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone" } };
    expect(() => parseCloudflareApiConnectOptions({ policies: [base], extra: true })).toThrow();
    expect(() => parseCloudflareApiConnectOptions({ policies: [{ ...base, permissionGroups: [{ name: "DNS Read" }, { name: "DNS Read" }] }] })).toThrow();
    expect(() => parseCloudflareApiConnectOptions({ policies: [{ permissionGroups: [{ name: "DNS Read" }], scope: { type: "zone", all: true, ids: [account] } }] })).toThrow();
  });
  it("accepts owner connection contract with exact account scope", () => {
    const value = { version: 1, apiToken: "secret", tokenId: account, accountId: account,
      policies: [{ effect: "allow", permission_groups: [{ id: account, name: "Account Reader" }], resources: { [`com.cloudflare.api.account.${account}`]: "*" } }],
      authorizedResources: [{ type: "account", accountId: account }], expiresAt: null };
    expect(parseCloudflareApiConnection(value)).toEqual(value);
  });
});
