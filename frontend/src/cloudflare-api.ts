import type { Sender } from "./extensions";
import type { JSONValue } from "@ezenki/deploy-commander-installer-interface";
import { createCloudflareHttp } from "./cloudflare-http";
import type { ApiPermissionPolicy, CloudflareApiConnectOptions, PermissionSelector } from "./cloudflare-api-contracts";

export interface CloudflareApiPermissionGroup { id: string; name: string; scopes: string[]; is_selectable: boolean }
export interface CloudflareZone { id: string; name: string; accountId: string }
export type ApiResolvedScope =
  | { type: "account" }
  | { type: "zone"; ids: string[] }
  | { type: "zone"; all: true }
  | { type: "r2-bucket"; buckets: { name: string; jurisdiction: "default" | "eu" | "us" | "fedramp" }[] }
  | { type: "r2-bucket"; all: true };
export interface ApiSelection { accountId: string; scopes: ApiResolvedScope[]; expiresAt: string | null }
export interface IssuedApiToken { id: string; value: string; policies: ApiPermissionPolicy[]; expiresAt: string | null; notBefore?: string }
export interface CloudflareApiClient {
  listPermissionGroups(accountId: string): Promise<CloudflareApiPermissionGroup[]>;
  listZones(accountId: string): Promise<CloudflareZone[]>;
  listOAuthScopes(): Promise<string[]>;
  issueApiToken(accountId: string, policies: ApiPermissionPolicy[], tokenName: string, expiresAt?: string): Promise<IssuedApiToken>;
  getApiToken(accountId: string, tokenId: string): Promise<Record<string, unknown>>;
}

const ID = /^[a-f\d]{32}$/i;
const PAGE_SIZE = 50;
function isRecord(value: unknown): value is Record<string, any> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function validId(value: unknown): value is string { return typeof value === "string" && ID.test(value); }
function account(value: string): void { if (!validId(value)) throw new TypeError("Cloudflare account ID is invalid"); }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function canonicalPolicies(value: unknown): string {
  if (!Array.isArray(value)) return "invalid";
  const normalized = value.map((item) => {
    if (!isRecord(item)) return item;
    const groups = Array.isArray(item.permission_groups) ? item.permission_groups.map((group) => isRecord(group) ? { id: group.id, name: group.name } : group).sort((a, b) => canonical(a).localeCompare(canonical(b))) : item.permission_groups;
    return { effect: item.effect, permission_groups: groups, resources: item.resources };
  }).sort((a, b) => canonical(a).localeCompare(canonical(b)));
  return canonical(normalized);
}

export function compileApiPolicies(options: CloudflareApiConnectOptions, selection: ApiSelection, catalog: readonly CloudflareApiPermissionGroup[]): ApiPermissionPolicy[] {
  account(selection.accountId);
  if (options.accountId && options.accountId !== selection.accountId) throw new Error("Selected Cloudflare account does not match the request");
  if (options.policies.length !== selection.scopes.length) throw new Error("Cloudflare policy selection changed");
  const scopes = { account: "com.cloudflare.api.account", zone: "com.cloudflare.api.account.zone", "r2-bucket": "com.cloudflare.edge.r2.bucket" } as const;
  return options.policies.map((request, index) => {
    const selected = selection.scopes[index];
    if (selected.type !== request.scope.type) throw new Error("Cloudflare policy scope changed");
    const groups = request.permissionGroups.map((selector: PermissionSelector) => {
      const matches = catalog.filter((item) => ("id" in selector ? item.id === selector.id : item.name === selector.name));
      if (matches.length !== 1 || !matches[0].is_selectable || !validId(matches[0].id) || !matches[0].scopes.includes(scopes[request.scope.type])) {
        throw new Error("Requested Cloudflare permission group is unavailable or not selectable for this scope");
      }
      return { id: matches[0].id, name: matches[0].name };
    });
    const resources: ApiPermissionPolicy["resources"] = {};
    if (selected.type === "account") resources[`com.cloudflare.api.account.${selection.accountId}`] = "*";
    else if (selected.type === "zone") {
      if ("all" in selected) resources[`com.cloudflare.api.account.${selection.accountId}`] = { "com.cloudflare.api.account.zone.*": "*" };
      else {
        if (!selected.ids.length) throw new Error("Select at least one zone or explicitly select all zones");
        for (const zoneId of selected.ids) { if (!validId(zoneId)) throw new TypeError("Cloudflare zone ID is invalid"); resources[`com.cloudflare.api.account.zone.${zoneId}`] = "*"; }
      }
    } else if (selected.type === "r2-bucket") {
      if ("all" in selected) resources[`com.cloudflare.api.account.${selection.accountId}`] = { "com.cloudflare.edge.r2.bucket.*": "*" };
      else {
        if (!selected.buckets.length) throw new Error("Select at least one R2 bucket or explicitly select all buckets");
        for (const bucket of selected.buckets) resources[`com.cloudflare.edge.r2.bucket.${selection.accountId}_${bucket.jurisdiction}_${bucket.name}`] = "*";
      }
    }
    return { effect: "allow", permission_groups: groups, resources };
  });
}

export function createCloudflareApi(sender: Sender, accessToken: () => Promise<string>): CloudflareApiClient {
  const http = createCloudflareHttp(sender, accessToken);
  const request = http.request;
  const pages = http.pageList.bind(http);
  return {
    async listPermissionGroups(accountId) {
      account(accountId);
      const rows = await pages<Record<string, unknown>>((page) => `/accounts/${accountId}/tokens/permission_groups?page=${page}&per_page=${PAGE_SIZE}`);
      return rows.map((row) => {
        if (!validId(row.id) || typeof row.name !== "string" || !row.name || !Array.isArray(row.scopes) || row.scopes.some((s) => typeof s !== "string") || typeof row.is_selectable !== "boolean") throw new Error("Cloudflare returned an invalid permission group");
        return { id: row.id, name: row.name, scopes: row.scopes as string[], is_selectable: row.is_selectable };
      });
    },
    async listZones(accountId) {
      account(accountId);
      const rows = await pages<Record<string, unknown>>((page) => `/zones?account.id=${accountId}&page=${page}&per_page=${PAGE_SIZE}`);
      return rows.map((row) => {
        if (!validId(row.id) || typeof row.name !== "string" || !isRecord(row.account) || row.account.id !== accountId) throw new Error("Cloudflare returned a zone outside the selected account");
        return { id: row.id, name: row.name, accountId };
      });
    },
    async listOAuthScopes() {
      const rows = await pages<Record<string, unknown>>((page) => `/oauth/scopes?page=${page}&per_page=${PAGE_SIZE}`);
      if (rows.some((row) => typeof row.id !== "string" || !row.id)) throw new Error("Cloudflare returned an invalid OAuth scope");
      return rows.map((row) => row.id as string);
    },
    async issueApiToken(accountId, policies, tokenName, expiresAt) {
      account(accountId);
      if (!tokenName.trim() || tokenName !== tokenName.trim() || tokenName.length > 90) throw new TypeError("Credential name is invalid");
      const created = await request<Record<string, unknown>>({ method: "POST", path: `/accounts/${accountId}/tokens`, body: { name: tokenName, policies: policies as unknown as JSONValue, ...(expiresAt === undefined ? {} : { expires_on: expiresAt }) } });
      const row = created.result;
      if (!isRecord(row) || !validId(row.id) || typeof row.value !== "string" || !row.value) throw Object.assign(new Error("Cloudflare created an incomplete credential"), { code: "credential_response_incomplete", stage: "token-create", ...(isRecord(row) && validId(row.id) ? { tokenId: row.id } : {}) });
      const details = Array.isArray(row.policies) && typeof row.expires_on !== "undefined" ? row : await this.getApiToken(accountId, row.id);
      const returnedPolicies = Array.isArray(details.policies) ? details.policies as ApiPermissionPolicy[] : [];
      if (canonicalPolicies(returnedPolicies) !== canonicalPolicies(policies)) throw Object.assign(new Error("Cloudflare returned an unexpected credential policy"), { code: "credential_policy_mismatch", stage: "token-create", tokenId: row.id });
      const expiry = typeof details.expires_on === "string" ? details.expires_on : null;
      if ((expiresAt ?? null) !== expiry) throw Object.assign(new Error("Cloudflare returned an unexpected credential expiration"), { code: "credential_expiration_mismatch", stage: "token-create", tokenId: row.id });
      return { id: row.id, value: row.value, policies: returnedPolicies, expiresAt: expiry, ...(typeof details.not_before === "string" ? { notBefore: details.not_before } : {}) };
    },
    async getApiToken(accountId, tokenId) {
      account(accountId); if (!validId(tokenId)) throw new TypeError("Cloudflare token ID is invalid");
      return (await request<Record<string, unknown>>({ method: "GET", path: `/accounts/${accountId}/tokens/${tokenId}` })).result;
    },
  };
}
