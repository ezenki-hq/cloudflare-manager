import { isBareHostname, parseS3Connection, type S3Access, type S3Connection } from "./contracts";
import type { OriginResponse, Sender, SenderRequest } from "./extensions";

export type Jurisdiction = "default" | "eu" | "us" | "fedramp";

export interface CloudflareAccount {
  id: string;
  name: string;
}

export interface R2Bucket {
  accountId: string;
  jurisdiction: Jurisdiction;
  name: string;
}

export interface IssuedToken {
  id: string;
  accessKeyId: string;
  secretAccessKey: string;
}

interface CloudflareEnvelope<T> {
  success: boolean;
  result: T;
  result_info?: { total_pages?: number; cursor?: string };
  errors?: Array<{ message?: string }>;
}

interface CloudflareRequest {
  method: string;
  path: string;
  headers?: Record<string, string[]>;
  body?: SenderRequest["body"];
}

export interface CloudflareClient {
  listAccounts(): Promise<readonly CloudflareAccount[]>;
  listBuckets(accountId: string, jurisdiction: Jurisdiction): Promise<readonly R2Bucket[]>;
  listDomains(bucket: R2Bucket): Promise<readonly string[]>;
  issueToken(bucket: R2Bucket, access: S3Access, tokenName: string): Promise<IssuedToken>;
  findAttemptTokens(accountId: string, tokenName: string): Promise<readonly string[]>;
  revokeToken(accountId: string, tokenId: string): Promise<void>;
}

function errorRecord(error: unknown): Record<string, unknown> | null {
  return typeof error === "object" && error !== null ? error as Record<string, unknown> : null;
}

function stagedError(error: unknown, stage: "permission-group-lookup" | "token-create", fallbackCode: string): Error {
  const source = errorRecord(error);
  return Object.assign(new Error(stage === "permission-group-lookup"
    ? "Cloudflare permission lookup failed"
    : "Cloudflare credential creation could not be confirmed"), {
    code: typeof source?.code === "string" ? source.code : fallbackCode,
    ...(typeof source?.status === "number" ? { status: source.status } : {}),
    stage,
    ...(typeof source?.tokenId === "string" ? { tokenId: source.tokenId } : {}),
  });
}

const TOKEN_PERMISSION_GROUPS = {
  "read-only": "Workers R2 Storage Bucket Item Read",
  "read-write": "Workers R2 Storage Bucket Item Write",
} as const;
const MAX_PAGES = 100;

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseOriginJson<T>(response: OriginResponse): CloudflareEnvelope<T> {
  if (response.status < 200 || response.status >= 300) {
    throw Object.assign(new Error(`Cloudflare API request failed (${response.status})`), {
      status: response.status,
      code: response.status >= 500 ? "cloudflare_server_error" : "cloudflare_rejected",
    });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(response.bytes));
  } catch {
    throw new Error("Cloudflare API returned an invalid response");
  }
  if (!isRecord(payload) || typeof payload.success !== "boolean" || !Object.hasOwn(payload, "result")) {
    throw new Error("Cloudflare API returned an invalid response");
  }
  if (!payload.success) {
    throw Object.assign(new Error("Cloudflare API rejected the request"), {
      status: response.status,
      code: "cloudflare_rejected",
    });
  }
  return payload as CloudflareEnvelope<T>;
}

function validateAccountId(value: string): void {
  if (!/^[a-f\d]{32}$/i.test(value)) throw new TypeError("Cloudflare account ID is invalid");
}

function validateBucketName(value: string): void {
  if (value.length < 3 || value.length > 64 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])$/.test(value)) {
    throw new TypeError("R2 bucket name is invalid");
  }
}

function validateBucket(bucket: R2Bucket): void {
  validateAccountId(bucket.accountId);
  validateBucketName(bucket.name);
  if (!["default", "eu", "us", "fedramp"].includes(bucket.jurisdiction)) throw new TypeError("R2 jurisdiction is unsupported");
}

function endpointFor(accountId: string, jurisdiction: Jurisdiction): string {
  const prefix = jurisdiction === "default" ? "" : `.${jurisdiction}`;
  return `https://${accountId}${prefix}.r2.cloudflarestorage.com`;
}

function matchingPolicy(actual: unknown, expected: { permissionGroupId: string; resource: string }): boolean {
  if (!Array.isArray(actual) || actual.length !== 1 || !isRecord(actual[0])) return false;
  const [policy] = actual;
  if (policy.effect !== "allow" || !isRecord(policy.resources) || !Array.isArray(policy.permission_groups)) return false;
  const resources = Object.entries(policy.resources);
  return resources.length === 1 && resources[0][0] === expected.resource && resources[0][1] === "*" &&
    policy.permission_groups.length === 1 &&
    isRecord(policy.permission_groups[0]) && policy.permission_groups[0].id === expected.permissionGroupId;
}

export function bucketEndpoint(bucket: R2Bucket): string {
  validateBucket(bucket);
  return endpointFor(bucket.accountId, bucket.jurisdiction);
}

export function buildS3Connection(bucket: R2Bucket, token: IssuedToken, cdnDomain?: string): S3Connection {
  validateBucket(bucket);
  return parseS3Connection({
    endpoint: bucketEndpoint(bucket),
    region: "auto",
    bucket: bucket.name,
    accessKeyId: token.accessKeyId,
    secretAccessKey: token.secretAccessKey,
    forcePathStyle: true,
    ...(cdnDomain === undefined ? {} : { cdnDomain }),
  });
}

export function createCloudflare(sender: Sender, accessToken: () => Promise<string>): CloudflareClient {
  async function request<T>(request: CloudflareRequest): Promise<CloudflareEnvelope<T>> {
    const token = await accessToken();
    if (typeof token !== "string" || token.length === 0) throw new Error("Cloudflare authorization is unavailable");
    const headers = {
      Accept: ["application/json"],
      Authorization: [`Bearer ${token}`],
      ...(request.body === undefined ? {} : { "Content-Type": ["application/json"] }),
      ...(request.headers ?? {}),
    };
    return parseOriginJson<T>(await sender.request({
      ...request,
      headers,
    }));
  }

  async function pageList<T>(path: (page: number) => string): Promise<T[]> {
    const items: T[] = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages && page <= MAX_PAGES) {
      const response = await request<unknown>( { method: "GET", path: path(page) });
      if (!Array.isArray(response.result)) throw new Error("Cloudflare API returned an invalid list");
      items.push(...response.result as T[]);
      const pages = response.result_info?.total_pages ?? 1;
      if (!Number.isSafeInteger(pages) || pages < 1) throw new Error("Cloudflare API returned invalid pagination");
      totalPages = pages;
      page += 1;
    }
    if (page <= totalPages) throw new Error("Cloudflare API pagination exceeded the supported limit");
    return items;
  }

  return {
    async listAccounts() {
      const accounts = await pageList<Record<string, unknown>>((page) => `/accounts?page=${page}&per_page=50`);
      return accounts.map((account) => {
        if (typeof account.id !== "string" || typeof account.name !== "string") throw new Error("Cloudflare returned an invalid account");
        validateAccountId(account.id);
        if (!account.name.trim()) throw new Error("Cloudflare returned an invalid account");
        return { id: account.id, name: account.name };
      });
    },
    async listBuckets(accountId, jurisdiction) {
      validateAccountId(accountId);
      if (!["default", "eu", "us", "fedramp"].includes(jurisdiction)) throw new TypeError("R2 jurisdiction is unsupported");
      const buckets: R2Bucket[] = [];
      let cursor = "";
      const cursors = new Set<string>();
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const path = `/accounts/${encodeURIComponent(accountId)}/r2/buckets${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`;
        const result = await request<{ buckets: Array<Record<string, unknown>>; cursor?: string }>({
          method: "GET", path, headers: { "cf-r2-jurisdiction": [jurisdiction] },
        });
        if (!Array.isArray(result.result.buckets)) throw new Error("Cloudflare returned an invalid bucket list");
        for (const item of result.result.buckets) {
          if (!isRecord(item) || typeof item.name !== "string") throw new Error("Cloudflare returned an invalid bucket");
          const bucketJurisdiction = typeof item.jurisdiction === "string" ? item.jurisdiction : jurisdiction;
          const bucket = { accountId, jurisdiction: bucketJurisdiction as Jurisdiction, name: item.name };
          validateBucket(bucket);
          if (bucket.jurisdiction !== jurisdiction) throw new Error("Cloudflare returned a bucket in another jurisdiction");
          buckets.push(bucket);
        }
        const nextValue = result.result.cursor ?? result.result_info?.cursor;
        if (nextValue !== undefined && nextValue !== null && typeof nextValue !== "string") {
          throw new Error("Cloudflare returned an invalid R2 bucket cursor");
        }
        const next = nextValue ?? "";
        if (!next) return buckets;
        if (cursors.has(next)) throw new Error("Cloudflare repeated an R2 bucket cursor");
        cursors.add(next);
        cursor = next;
      }
      throw new Error("Cloudflare R2 pagination exceeded the supported limit");
    },
    async listDomains(bucket) {
      validateBucket(bucket);
      const response = await request<{ domains: Array<Record<string, unknown>> }>({
        method: "GET",
        path: `/accounts/${encodeURIComponent(bucket.accountId)}/r2/buckets/${encodeURIComponent(bucket.name)}/domains/custom`,
        headers: { "cf-r2-jurisdiction": [bucket.jurisdiction] },
      });
      if (!Array.isArray(response.result.domains)) throw new Error("Cloudflare returned an invalid custom domain list");
      const eligible = response.result.domains.filter((domain) => {
        if (domain.enabled !== true || !isRecord(domain.status)) return false;
        if (domain.status.ownership !== "active" || domain.status.ssl !== "active") return false;
        return typeof domain.domain === "string" && isBareHostname(domain.domain) &&
          domain.domain.toLowerCase() !== "r2.dev" && !domain.domain.toLowerCase().endsWith(".r2.dev");
      }).map((domain) => (domain.domain as string).toLowerCase());
      return [...new Set(eligible)].sort();
    },
    async issueToken(bucket, access, tokenName) {
      validateBucket(bucket);
      if (access !== "read-only" && access !== "read-write") throw new TypeError("S3 access level is invalid");
      if (!tokenName.trim() || tokenName !== tokenName.trim() || tokenName.length > 90) throw new TypeError("Credential name is invalid");
      const permissionName = TOKEN_PERMISSION_GROUPS[access];
      let groups: CloudflareEnvelope<Array<Record<string, unknown>>>;
      try {
        groups = await request<Array<Record<string, unknown>>>({
          method: "GET",
          path: `/accounts/${encodeURIComponent(bucket.accountId)}/tokens/permission_groups?name=${encodeURIComponent(permissionName)}&scope=com.cloudflare.edge.r2.bucket`,
        });
      } catch (error) {
        throw stagedError(error, "permission-group-lookup", "permission_group_lookup_failed");
      }
      if (!Array.isArray(groups.result)) throw Object.assign(new Error("Cloudflare returned an invalid permission list"), { code: "permission_group_response_invalid", stage: "permission-group-lookup" });
      const group = groups.result.find((item) => item.name === permissionName && item.is_selectable === true &&
        Array.isArray(item.scopes) && item.scopes.includes("com.cloudflare.edge.r2.bucket"));
      if (typeof group?.id !== "string" || !group.id) throw Object.assign(new Error("Cloudflare does not offer the required bucket permission"), { code: "permission_group_unavailable", stage: "permission-group-lookup" });
      const policy = [{
        effect: "allow",
        permission_groups: [{ id: group.id }],
        resources: { [`com.cloudflare.edge.r2.bucket.${bucket.accountId}_${bucket.jurisdiction}_${bucket.name}`]: "*" },
      }];
      let created: CloudflareEnvelope<Record<string, unknown>>;
      try {
        created = await request<Record<string, unknown>>({
          method: "POST",
          path: `/accounts/${encodeURIComponent(bucket.accountId)}/tokens`,
          body: { name: tokenName, policies: policy },
        });
      } catch (error) {
        throw stagedError(error, "token-create", "credential_creation_uncertain");
      }
      if (!isRecord(created.result) || typeof created.result.id !== "string" || !/^[a-f\d]{32}$/i.test(created.result.id) ||
        typeof created.result.value !== "string" || !created.result.value) {
        const tokenId = isRecord(created.result) && typeof created.result.id === "string" ? created.result.id : undefined;
        throw Object.assign(new Error("Cloudflare created an incomplete credential"), {
          code: "credential_response_incomplete",
          stage: "token-create",
          ...(tokenId ? { tokenId } : {}),
        });
      }
      const resource = `com.cloudflare.edge.r2.bucket.${bucket.accountId}_${bucket.jurisdiction}_${bucket.name}`;
      if (created.result.policies !== undefined && !matchingPolicy(created.result.policies, { permissionGroupId: group.id, resource })) {
        throw Object.assign(new Error("Cloudflare returned an unexpected credential policy"), { code: "credential_policy_mismatch", stage: "token-create", tokenId: created.result.id });
      }
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(created.result.value));
      const secretAccessKey = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return { id: created.result.id, accessKeyId: created.result.id, secretAccessKey };
    },
    async findAttemptTokens(accountId, tokenName) {
      validateAccountId(accountId);
      const tokens = await pageList<Record<string, unknown>>((page) => `/accounts/${encodeURIComponent(accountId)}/tokens?page=${page}&per_page=50`);
      return tokens.filter((token) => token.name === tokenName && typeof token.id === "string").map((token) => token.id as string);
    },
    async revokeToken(accountId, tokenId) {
      validateAccountId(accountId);
      if (!/^[a-f\d]{32}$/i.test(tokenId)) throw new TypeError("Cloudflare token ID is invalid");
      try {
        await request({ method: "DELETE", path: `/accounts/${encodeURIComponent(accountId)}/tokens/${encodeURIComponent(tokenId)}` });
      } catch (error) {
        if (isRecord(error) && error.status === 404) return;
        throw error;
      }
    },
  };
}
