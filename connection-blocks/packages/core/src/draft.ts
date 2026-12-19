import { parseCloudflareApiConnectOptions, type CloudflareApiConnectOptions, type Jurisdiction } from "./contracts.js";

export interface ApiPolicyDraft {
  permissionGroups: { kind: "id" | "name"; value: string }[];
  scopeType: "account" | "zone" | "r2-bucket";
  scopeMode: "owner" | "exact" | "all";
  zoneIds: string[];
  buckets: { name: string; jurisdiction: Jurisdiction }[];
}
export interface ApiRequestDraft { accountId: string; expiresAt: string; policies: ApiPolicyDraft[] }

export function createApiRequestDraft(): ApiRequestDraft {
  return { accountId: "", expiresAt: "", policies: [{ permissionGroups: [{ kind: "name", value: "" }], scopeType: "account", scopeMode: "owner", zoneIds: [], buckets: [] }] };
}
export function changeApiPolicyScope(policy: ApiPolicyDraft, scopeType: ApiPolicyDraft["scopeType"], scopeMode: ApiPolicyDraft["scopeMode"]): ApiPolicyDraft {
  return { ...policy, scopeType, scopeMode, zoneIds: [], buckets: [] };
}
export function parseApiRequestDraft(draft: ApiRequestDraft): CloudflareApiConnectOptions {
  const value = {
    ...(draft.accountId.trim() ? { accountId: draft.accountId.trim() } : {}),
    ...(draft.expiresAt.trim() ? { expiresAt: draft.expiresAt.trim() } : {}),
    policies: draft.policies.map((policy) => ({
      permissionGroups: policy.permissionGroups.map((selector) => ({ [selector.kind]: selector.value.trim() })),
      scope: policy.scopeType === "account" ? { type: "account" } : policy.scopeMode === "all" ? { type: policy.scopeType, all: true } : policy.scopeMode === "exact"
        ? policy.scopeType === "zone" ? { type: "zone", ids: [...policy.zoneIds] } : { type: "r2-bucket", buckets: policy.buckets.map((bucket) => ({ ...bucket })) }
        : { type: policy.scopeType },
    })),
  };
  return parseCloudflareApiConnectOptions(value);
}
