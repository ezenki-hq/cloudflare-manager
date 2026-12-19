import { describe, expect, it } from "vitest";
import { changeApiPolicyScope, createApiRequestDraft, parseApiRequestDraft } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
describe("Cloudflare API request drafts", () => {
  it("starts with one blank account policy and no implicit grant", () => {
    expect(createApiRequestDraft()).toEqual({ accountId: "", expiresAt: "", policies: [{ permissionGroups: [{ kind: "name", value: "" }], scopeType: "account", scopeMode: "owner", zoneIds: [], buckets: [] }] });
  });
  it("converts exact zone and bucket selections without merging policies", () => {
    const draft = createApiRequestDraft();
    draft.accountId = "0123456789abcdef0123456789abcdef";
    draft.policies[0].permissionGroups[0].value = "Zone Reader";
    draft.policies[0] = changeApiPolicyScope(draft.policies[0], "zone", "exact");
    draft.policies[0].zoneIds = ["11111111111111111111111111111111"];
    draft.policies.push({ ...draft.policies[0], permissionGroups: [{ kind: "id", value: "22222222222222222222222222222222" }], scopeType: "r2-bucket", scopeMode: "exact", buckets: [{ name: "assets", jurisdiction: "eu" }] });
    expect(parseApiRequestDraft(draft).policies).toEqual([
      { permissionGroups: [{ name: "Zone Reader" }], scope: { type: "zone", ids: ["11111111111111111111111111111111"] } },
      { permissionGroups: [{ id: "22222222222222222222222222222222" }], scope: { type: "r2-bucket", buckets: [{ name: "assets", jurisdiction: "eu" }] } },
    ]);
  });
  it("clears incompatible selections when the scope changes", () => {
    const next = changeApiPolicyScope({ ...createApiRequestDraft().policies[0], zoneIds: ["zone"] }, "r2-bucket", "all");
    expect(next).toMatchObject({ scopeType: "r2-bucket", scopeMode: "all", zoneIds: [], buckets: [] });
  });
  it("rejects blank selectors and malformed expiry through the canonical parser", () => {
    const draft = createApiRequestDraft();
    expect(() => parseApiRequestDraft(draft)).toThrow();
    draft.policies[0].permissionGroups[0].value = "Reader";
    draft.expiresAt = "tomorrow";
    expect(() => parseApiRequestDraft(draft)).toThrow();
  });
});
