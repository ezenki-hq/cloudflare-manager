import type { Jurisdiction } from "./cloudflare";

export type PermissionSelector = { id: string; name?: never } | { name: string; id?: never };
export type ApiScopeRequest =
  | { type: "account" }
  | { type: "zone"; ids?: string[]; all?: true }
  | { type: "r2-bucket"; buckets?: { name: string; jurisdiction: Jurisdiction }[]; all?: true };
export interface CloudflareApiConnectOptions {
  accountId?: string;
  policies: { permissionGroups: PermissionSelector[]; scope: ApiScopeRequest }[];
  expiresAt?: string;
}
export interface ApiPermissionPolicy {
  effect: "allow";
  permission_groups: { id: string; name: string }[];
  resources: Record<string, "*" | Record<string, "*">>;
}
export type ApiAuthorizedResource =
  | { type: "account"; accountId: string }
  | { type: "zone"; accountId: string; zoneId: string }
  | { type: "r2-bucket"; accountId: string; name: string; jurisdiction: Jurisdiction }
  | { type: "all-zones" | "all-r2-buckets"; accountId: string };
export interface CloudflareApiConnection {
  version: 1;
  apiToken: string;
  tokenId: string;
  accountId: string;
  policies: ApiPermissionPolicy[];
  authorizedResources: ApiAuthorizedResource[];
  expiresAt: string | null;
  notBefore?: string;
}

const ID = /^[a-f\d]{32}$/i;
const jurisdictions: readonly Jurisdiction[] = ["default", "eu", "us", "fedramp"];
function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null); }
function exact(value: Record<string, unknown>, keys: readonly string[]): void {
  if (Reflect.ownKeys(value).some((key) => typeof key !== "string" || !keys.includes(key))) throw new TypeError("Unsupported Cloudflare API request field");
}
function text(value: unknown, label: string): asserts value is string { if (typeof value !== "string" || !value.trim() || value !== value.trim()) throw new TypeError(`${label} must be a nonblank string`); }
function id(value: unknown, label: string): asserts value is string { if (typeof value !== "string" || !ID.test(value)) throw new TypeError(`${label} must be a 32-character hexadecimal ID`); }

export function parseCloudflareApiConnectOptions(value: unknown): CloudflareApiConnectOptions {
  if (!record(value)) throw new TypeError("Cloudflare API metadata must be an object");
  exact(value, ["accountId", "policies", "expiresAt"]);
  if (value.accountId !== undefined) id(value.accountId, "accountId");
  if (!Array.isArray(value.policies) || value.policies.length < 1 || value.policies.length > 20) throw new TypeError("policies must contain between 1 and 20 policies");
  const policies = value.policies.map((item) => {
    if (!record(item)) throw new TypeError("Policy must be an object");
    exact(item, ["permissionGroups", "scope"]);
    if (!Array.isArray(item.permissionGroups) || item.permissionGroups.length < 1 || item.permissionGroups.length > 50) throw new TypeError("permissionGroups must be nonempty");
    const selectors = item.permissionGroups.map((selector) => {
      if (!record(selector)) throw new TypeError("Permission selector must be an object");
      exact(selector, ["id", "name"]);
      if (Object.hasOwn(selector, "id") === Object.hasOwn(selector, "name")) throw new TypeError("Select a permission group by ID or name");
      if (Object.hasOwn(selector, "id")) { id(selector.id, "permission group ID"); return { id: selector.id }; }
      text(selector.name, "permission group name"); return { name: selector.name };
    });
    const identities = selectors.map((x) => "id" in x ? `id:${x.id}` : `name:${x.name}`);
    if (new Set(identities).size !== identities.length) throw new TypeError("Duplicate permission group selector");
    if (!record(item.scope)) throw new TypeError("Policy scope must be an object");
    const scope = item.scope;
    if (scope.type === "account") { exact(scope, ["type"]); return { permissionGroups: selectors, scope: { type: "account" as const } }; }
    if (scope.type === "zone") {
      exact(scope, ["type", "ids", "all"]);
      if (scope.all === true && Object.hasOwn(scope, "ids")) throw new TypeError("All zones cannot be combined with explicit IDs");
      if (scope.all !== undefined && scope.all !== true) throw new TypeError("all must be true when specified");
      if (scope.all === true) return { permissionGroups: selectors, scope: { type: "zone" as const, all: true as const } };
      if (scope.ids === undefined) return { permissionGroups: selectors, scope: { type: "zone" as const } };
      if (!Array.isArray(scope.ids) || !scope.ids.length || scope.ids.length > 500) throw new TypeError("Zone IDs must be nonempty");
      scope.ids.forEach((zoneId) => id(zoneId, "zone ID"));
      if (new Set(scope.ids).size !== scope.ids.length) throw new TypeError("Duplicate zone ID");
      return { permissionGroups: selectors, scope: { type: "zone" as const, ids: [...scope.ids] } };
    }
    if (scope.type === "r2-bucket") {
      exact(scope, ["type", "buckets", "all"]);
      if (scope.all === true && Object.hasOwn(scope, "buckets")) throw new TypeError("All buckets cannot be combined with explicit buckets");
      if (scope.all !== undefined && scope.all !== true) throw new TypeError("all must be true when specified");
      if (scope.all === true) return { permissionGroups: selectors, scope: { type: "r2-bucket" as const, all: true as const } };
      if (scope.buckets === undefined) return { permissionGroups: selectors, scope: { type: "r2-bucket" as const } };
      if (!Array.isArray(scope.buckets) || !scope.buckets.length || scope.buckets.length > 500) throw new TypeError("Buckets must be nonempty");
      const buckets = scope.buckets.map((bucket) => {
        if (!record(bucket)) throw new TypeError("Bucket selector must be an object");
        exact(bucket, ["name", "jurisdiction"]); text(bucket.name, "bucket name");
        if (bucket.name.length > 64 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])$/.test(bucket.name)) throw new TypeError("Invalid bucket name");
        if (!jurisdictions.includes(bucket.jurisdiction as Jurisdiction)) throw new TypeError("Unsupported bucket jurisdiction");
        return { name: bucket.name, jurisdiction: bucket.jurisdiction as Jurisdiction };
      });
      const keys = buckets.map((b) => `${b.jurisdiction}:${b.name}`);
      if (new Set(keys).size !== keys.length) throw new TypeError("Duplicate bucket");
      return { permissionGroups: selectors, scope: { type: "r2-bucket" as const, buckets } };
    }
    throw new TypeError("Unsupported Cloudflare API scope type");
  });
  let expiresAt: string | undefined;
  if (value.expiresAt !== undefined) {
    text(value.expiresAt, "expiresAt");
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value.expiresAt) || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= Date.now()) throw new TypeError("expiresAt must be a future UTC timestamp");
    expiresAt = new Date(value.expiresAt).toISOString();
  }
  return { ...(value.accountId === undefined ? {} : { accountId: value.accountId }), policies, ...(expiresAt === undefined ? {} : { expiresAt }) };
}

export function parseCloudflareApiConnection(value: unknown): CloudflareApiConnection {
  if (!record(value)) throw new TypeError("Cloudflare API connection must be an object");
  exact(value, ["version", "apiToken", "tokenId", "accountId", "policies", "authorizedResources", "expiresAt", "notBefore"]);
  if (value.version !== 1) throw new TypeError("Unsupported connection version");
  text(value.apiToken, "apiToken"); id(value.tokenId, "tokenId"); id(value.accountId, "accountId");
  if (!Array.isArray(value.policies) || !value.policies.length || value.policies.length > 20 || !Array.isArray(value.authorizedResources) || !value.authorizedResources.length) throw new TypeError("Connection policies and resources must be nonempty arrays");
  for (const policy of value.policies) {
    if (!record(policy)) throw new TypeError("Invalid Cloudflare policy");
    exact(policy, ["effect", "permission_groups", "resources"]);
    if (policy.effect !== "allow" || !Array.isArray(policy.permission_groups) || !policy.permission_groups.length || !record(policy.resources) || !Object.keys(policy.resources).length) throw new TypeError("Invalid Cloudflare policy");
    const groupIds: string[] = [];
    for (const group of policy.permission_groups) {
      if (!record(group)) throw new TypeError("Invalid permission group");
      exact(group, ["id", "name"]); id(group.id, "permission group ID"); text(group.name, "permission group name"); groupIds.push(group.id);
    }
    if (new Set(groupIds).size !== groupIds.length) throw new TypeError("Duplicate permission group");
    for (const [key, grant] of Object.entries(policy.resources)) {
      text(key, "resource selector");
      if (grant === "*") continue;
      if (!record(grant) || !Object.keys(grant).length || Object.entries(grant).some(([child, permission]) => !child || permission !== "*")) throw new TypeError("Invalid policy resource grant");
    }
  }
  for (const resource of value.authorizedResources) {
    if (!record(resource)) throw new TypeError("Invalid authorized resource");
    if (resource.type === "account") { exact(resource, ["type", "accountId"]); id(resource.accountId, "account ID"); }
    else if (resource.type === "zone") { exact(resource, ["type", "accountId", "zoneId"]); id(resource.accountId, "account ID"); id(resource.zoneId, "zone ID"); }
    else if (resource.type === "all-zones" || resource.type === "all-r2-buckets") { exact(resource, ["type", "accountId"]); id(resource.accountId, "account ID"); }
    else if (resource.type === "r2-bucket") { exact(resource, ["type", "accountId", "name", "jurisdiction"]); id(resource.accountId, "account ID"); text(resource.name, "bucket name"); if (!jurisdictions.includes(resource.jurisdiction as Jurisdiction)) throw new TypeError("Unsupported bucket jurisdiction"); }
    else throw new TypeError("Unsupported authorized resource type");
    if (resource.accountId !== value.accountId) throw new TypeError("Authorized resource belongs to a different account");
  }
  if (value.expiresAt !== null && (typeof value.expiresAt !== "string" || !Number.isFinite(Date.parse(value.expiresAt)))) throw new TypeError("Invalid expiration");
  if (value.notBefore !== undefined && (typeof value.notBefore !== "string" || !Number.isFinite(Date.parse(value.notBefore)))) throw new TypeError("Invalid notBefore");
  return value as unknown as CloudflareApiConnection;
}
