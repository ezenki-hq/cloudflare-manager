import { RPC, type Wire } from "@ezenki/deploy-commander-installer-interface";
import type { CloudflareClient } from "./cloudflare";
import { compileApiPolicies, type ApiSelection, type CloudflareApiClient } from "./cloudflare-api";
import type { ApiAuthorizedResource, ApiPermissionPolicy, CloudflareApiConnection, CloudflareApiConnectOptions } from "./cloudflare-api-contracts";
import { createCredentialOperation, type CredentialAdapter, type CredentialOperation, type PreparedSelection } from "./credential-operation";
import type { ResolvedApiConnectRequest } from "./registrations";

export interface ApiOperationClients { api: CloudflareApiClient; cloudflare: CloudflareClient; requiredOAuthScopes?: readonly string[] }

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
async function fingerprint(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function resourcesFor(selection: ApiSelection): ApiAuthorizedResource[] {
  const result: ApiAuthorizedResource[] = [];
  for (const scope of selection.scopes) {
    if (scope.type === "account") result.push({ type: "account", accountId: selection.accountId });
    else if (scope.type === "zone") {
      if ("all" in scope) result.push({ type: "all-zones", accountId: selection.accountId });
      else result.push(...scope.ids.map((zoneId) => ({ type: "zone" as const, accountId: selection.accountId, zoneId })));
    } else if ("all" in scope) result.push({ type: "all-r2-buckets", accountId: selection.accountId });
    else result.push(...scope.buckets.map((bucket) => ({ type: "r2-bucket" as const, accountId: selection.accountId, ...bucket })));
  }
  return result.filter((item, index) => result.findIndex((candidate) => canonical(candidate) === canonical(item)) === index);
}
function policyCanonical(value: unknown): string {
  if (!Array.isArray(value)) return "invalid";
  return canonical(value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const policy = item as Record<string, unknown>;
    const permissionGroups = Array.isArray(policy.permission_groups) ? policy.permission_groups.map((group) => {
      if (!group || typeof group !== "object" || Array.isArray(group)) return group;
      const item = group as Record<string, unknown>;
      return { id: item.id, name: item.name };
    }).sort((a, b) => canonical(a).localeCompare(canonical(b))) : policy.permission_groups;
    return { effect: policy.effect, permission_groups: permissionGroups, resources: policy.resources };
  }).sort((a, b) => canonical(a).localeCompare(canonical(b))));
}
function canonicalConnection(value: Record<string, unknown>): string {
  return canonical({ ...value, ...(Array.isArray(value.policies) ? { policies: policyCanonical(value.policies) } : {}), ...(Array.isArray(value.authorizedResources) ? { authorizedResources: [...value.authorizedResources].sort((a, b) => canonical(a).localeCompare(canonical(b))) } : {}) });
}
function exactPolicy(actual: unknown, expected: ApiPermissionPolicy[]): boolean { return policyCanonical(actual) === policyCanonical(expected); }

export function createApiConnectionOperation(wire: Wire, clients: ApiOperationClients, request: ResolvedApiConnectRequest): CredentialOperation<ApiSelection> {
  const options: CloudflareApiConnectOptions = request.options;
  let trustedIssuedToken: string | null = null;
  const adapter: CredentialAdapter<ApiSelection> = {
    async prepare(selection) {
      const accounts = await clients.cloudflare.listAccounts();
      if (!accounts.some((account) => account.id === selection.accountId) || (options.accountId && selection.accountId !== options.accountId)) return { kind: "selectionChanged", message: "The selected Cloudflare account is no longer available. Review the account list." };
      if (clients.requiredOAuthScopes?.length) {
        const availableScopes = await clients.api.listOAuthScopes();
        if (!clients.requiredOAuthScopes.every((scope) => availableScopes.includes(scope))) return { kind: "selectionChanged", message: "The configured Cloudflare OAuth scope IDs are no longer available. Review authorization setup." };
      }
      if (options.policies.length !== selection.scopes.length) return { kind: "selectionChanged", message: "The selected permission policy scopes changed. Review the request." };
      const catalog = await clients.api.listPermissionGroups(selection.accountId);
      const zonesNeeded = selection.scopes.some((scope) => scope.type === "zone");
      const zones = zonesNeeded ? await clients.api.listZones(selection.accountId) : [];
      const bucketSelections = selection.scopes.filter((scope) => scope.type === "r2-bucket");
      const inventories = new Map<string, Set<string>>();
      if (bucketSelections.length) {
        for (const jurisdiction of ["default", "eu", "us", "fedramp"] as const) {
          inventories.set(jurisdiction, new Set((await clients.cloudflare.listBuckets(selection.accountId, jurisdiction)).map((bucket) => bucket.name)));
        }
      }
      for (let index = 0; index < options.policies.length; index += 1) {
        const requested = options.policies[index].scope, selected = selection.scopes[index];
        if (requested.type !== selected.type) return { kind: "selectionChanged", message: "The selected scope type changed. Review the requested permissions." };
        if (requested.type === "zone" && selected.type === "zone") {
          if (requested.all === true && !("all" in selected)) return { kind: "selectionChanged", message: "All zones were requested and must be approved explicitly." };
          if (requested.ids && ("all" in selected || requested.ids.length !== selected.ids.length || requested.ids.some((id) => !selected.ids.includes(id)))) return { kind: "selectionChanged", message: "The selected zones do not exactly match the requested scope." };
          if (!("all" in selected) && selected.ids.some((id) => !zones.some((zone) => zone.id === id && zone.accountId === selection.accountId))) return { kind: "selectionChanged", message: "A selected zone is no longer available in this account." };
        }
        if (requested.type === "r2-bucket" && selected.type === "r2-bucket") {
          if (requested.all === true && !("all" in selected)) return { kind: "selectionChanged", message: "All R2 buckets were requested and must be approved explicitly." };
          if (requested.buckets && ("all" in selected || requested.buckets.length !== selected.buckets.length || requested.buckets.some((bucket) => !selected.buckets.some((item) => item.name === bucket.name && item.jurisdiction === bucket.jurisdiction)))) return { kind: "selectionChanged", message: "The selected R2 buckets do not exactly match the requested scope." };
          if (!("all" in selected) && selected.buckets.some((bucket) => !inventories.get(bucket.jurisdiction)?.has(bucket.name))) return { kind: "selectionChanged", message: "A selected R2 bucket is no longer available in this account." };
        }
      }
      if (options.expiresAt && (selection.expiresAt === null || Date.parse(selection.expiresAt) > Date.parse(options.expiresAt))) return { kind: "selectionChanged", message: "The selected token expiration exceeds the requested expiration. Review the approval summary." };
      if (selection.expiresAt !== null && (!Number.isFinite(Date.parse(selection.expiresAt)) || Date.parse(selection.expiresAt) <= Date.now())) return { kind: "selectionChanged", message: "The selected token expiration has passed. Choose a future expiration." };
      const policies = compileApiPolicies(options, selection, catalog);
      return { accountId: selection.accountId, snapshot: { selection: selection as unknown as Record<string, unknown>, policies: policies as unknown as Record<string, unknown>[] } };
    },
    async issue(prepared: PreparedSelection, tokenName) {
      const selection = prepared.snapshot.selection as unknown as ApiSelection;
      const policies = prepared.snapshot.policies as unknown as ApiPermissionPolicy[];
      const issued = await clients.api.issueApiToken(prepared.accountId, policies, tokenName, selection.expiresAt ?? undefined);
      trustedIssuedToken = issued.value;
      const actualPolicies = issued.policies;
      if (!exactPolicy(actualPolicies, policies) || issued.expiresAt !== selection.expiresAt) throw Object.assign(new Error("Cloudflare returned a credential that does not match the approved permissions."), { stage: "token-create", tokenId: issued.id });
      const acceptedPolicies: ApiPermissionPolicy[] = actualPolicies.map((policy) => ({
        effect: policy.effect,
        permission_groups: policy.permission_groups.map((group) => ({ id: group.id, name: group.name })),
        resources: policy.resources,
      }));
      const metadata: CloudflareApiConnection = {
        version: 1, apiToken: issued.value, tokenId: issued.id, accountId: prepared.accountId,
        policies: acceptedPolicies, authorizedResources: resourcesFor(selection), expiresAt: issued.expiresAt,
        ...(issued.notBefore ? { notBefore: issued.notBefore } : {}),
      };
      return { tokenId: issued.id, metadata: metadata as unknown as Record<string, unknown> };
    },
    async matchesConfig(actual, expected) {
      if (!actual || typeof actual !== "object" || Array.isArray(actual)) return false;
      const value = actual as Record<string, unknown>;
      const { apiTokenFingerprint, ...expectedConfig } = expected;
      if (typeof value.apiToken !== "string" || !value.apiToken || typeof apiTokenFingerprint !== "string") return false;
      const { apiToken, ...actualConfig } = value;
      return await fingerprint(apiToken) === apiTokenFingerprint && canonicalConnection(actualConfig) === canonicalConnection(expectedConfig);
    },
    async publicConfig(metadata) {
      const { apiToken, ...publicMetadata } = metadata;
      return { ...publicMetadata, apiTokenFingerprint: await fingerprint(String(apiToken ?? "")) };
    },
    findAttemptTokens: (accountId, tokenName) => clients.cloudflare.findAttemptTokens(accountId, tokenName).then((items) => [...items]),
    async revokeToken(accountId, tokenId) { await clients.cloudflare.revokeToken(accountId, tokenId); trustedIssuedToken = null; },
    async finalizeAssigned(connectionId, verified) {
      const accountId = verified.accountId, tokenId = verified.tokenId;
      if (typeof accountId !== "string" || typeof tokenId !== "string") throw new Error("Missing trusted token provenance");
      const key = await issuanceReceiptKey({ resourceId: request.resourceId, connectionId, consumerManagerId: request.callingManagerId, accountId, tokenId });
      if (!trustedIssuedToken) throw new Error("Missing trusted issued API token");
      await RPC.SetupRPCCaller(wire).setSecret("resource", request.resourceId, key, "1");
      trustedIssuedToken = null;
    },
  };
  return createCredentialOperation(wire, { resourceId: request.resourceId, consumerManagerId: request.callingManagerId }, adapter);
}

export interface IssuanceReceiptTuple {
  resourceId: string;
  connectionId: string;
  consumerManagerId: string;
  accountId: string;
  tokenId: string;
}

export function issuanceReceiptKey(resourceId: string, connectionId: string, consumerManagerId: string, accountId: string, tokenId: string): Promise<string>;
export function issuanceReceiptKey(tuple: IssuanceReceiptTuple): Promise<string>;
export async function issuanceReceiptKey(tupleOrResourceId: IssuanceReceiptTuple | string, connectionId?: string, consumerManagerId?: string, accountId?: string, tokenId?: string): Promise<string> {
  const tuple: IssuanceReceiptTuple = typeof tupleOrResourceId === "string"
    ? { resourceId: tupleOrResourceId, connectionId: connectionId ?? "", consumerManagerId: consumerManagerId ?? "", accountId: accountId ?? "", tokenId: tokenId ?? "" }
    : tupleOrResourceId;
  for (const [name, value] of Object.entries(tuple)) {
    if (typeof value !== "string" || !value || value !== value.trim()) throw new TypeError(`${name} must be a nonblank string`);
  }
  const value = [tuple.resourceId, tuple.connectionId, tuple.consumerManagerId, tuple.accountId, tuple.tokenId].join(":");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `cloudflare-issued-${hex}`;
}
