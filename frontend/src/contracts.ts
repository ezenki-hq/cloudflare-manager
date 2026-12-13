export interface ManagerRequest {
  action: string;
  resource: string;
  metadata: Record<string, unknown>;
}

export type S3Access = "read-only" | "read-write";

export interface S3ConnectOptions {
  access: S3Access;
  cdnRequired: boolean;
}

export interface S3Connection {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  cdnDomain?: string;
  sessionToken?: string;
}

export type ConnectionResult =
  | { kind: "created"; resourceId: string; connectionId: string }
  | { kind: "cancelled" };

const requiredConnectionKeys = [
  "endpoint",
  "region",
  "bucket",
  "accessKeyId",
  "secretAccessKey",
  "forcePathStyle",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Object.getOwnPropertySymbols(value).length === 0;
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function requireNonblankString(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.trim() === "" || value !== value.trim()) {
    throw new TypeError(`${name} must be a nonblank string without surrounding whitespace`);
  }
}

function assertOnlyKeys(value: Record<string, unknown>, keys: readonly string[], name: string): void {
  const unknown = Reflect.ownKeys(value).find((key) => typeof key !== "string" || !keys.includes(key));
  if (unknown) throw new TypeError(`${name} contains an unsupported field`);
}

export function parseManagerRequest(value: unknown): ManagerRequest {
  if (!isRecord(value)) throw new TypeError("Request must be an object");
  assertOnlyKeys(value, ["action", "resource", "metadata"], "Request");
  if (!hasOwn(value, "action") || !hasOwn(value, "resource") || !hasOwn(value, "metadata")) {
    throw new TypeError("Request must contain its own action, resource, and metadata fields");
  }
  requireNonblankString(value.action, "action");
  requireNonblankString(value.resource, "resource");
  if (!isRecord(value.metadata)) throw new TypeError("metadata must be an object");
  return { action: value.action, resource: value.resource, metadata: value.metadata };
}

export function parseS3ConnectOptions(value: unknown): S3ConnectOptions {
  if (!isRecord(value)) throw new TypeError("Connect metadata must be an object");
  assertOnlyKeys(value, ["access", "cdnRequired"], "Connect metadata");
  if (!hasOwn(value, "access")) throw new TypeError("Connect metadata must contain its own access field");
  if (value.access !== "read-only" && value.access !== "read-write") {
    throw new TypeError("access must be read-only or read-write");
  }
  const cdnRequired = hasOwn(value, "cdnRequired") ? value.cdnRequired : false;
  if (typeof cdnRequired !== "boolean") {
    throw new TypeError("cdnRequired must be a boolean");
  }
  return { access: value.access, cdnRequired };
}

export function parseS3Connection(value: unknown): S3Connection {
  if (!isRecord(value)) throw new TypeError("S3 connection must be an object");
  assertOnlyKeys(value, [...requiredConnectionKeys, "cdnDomain", "sessionToken"], "S3 connection");
  for (const key of requiredConnectionKeys) {
    if (!hasOwn(value, key)) throw new TypeError(`S3 connection is missing ${key}`);
  }

  requireNonblankString(value.endpoint, "endpoint");
  requireNonblankString(value.region, "region");
  requireNonblankString(value.bucket, "bucket");
  requireNonblankString(value.accessKeyId, "accessKeyId");
  requireNonblankString(value.secretAccessKey, "secretAccessKey");
  if (typeof value.forcePathStyle !== "boolean") throw new TypeError("forcePathStyle must be a boolean");
  const endpoint = new URL(value.endpoint);
  if (!(["http:", "https:"].includes(endpoint.protocol)) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== "/") {
    throw new TypeError("endpoint must be an HTTP(S) origin without credentials, path, query, or fragment");
  }

  const hasCdnDomain = hasOwn(value, "cdnDomain");
  const hasSessionToken = hasOwn(value, "sessionToken");
  if (hasCdnDomain && (typeof value.cdnDomain !== "string" || !isBareHostname(value.cdnDomain))) {
    throw new TypeError("cdnDomain must be a bare hostname");
  }
  if (hasSessionToken) requireNonblankString(value.sessionToken, "sessionToken");

  return {
    endpoint: value.endpoint,
    region: value.region,
    bucket: value.bucket,
    accessKeyId: value.accessKeyId,
    secretAccessKey: value.secretAccessKey,
    forcePathStyle: value.forcePathStyle,
    ...(!hasCdnDomain ? {} : { cdnDomain: value.cdnDomain as string }),
    ...(!hasSessionToken ? {} : { sessionToken: value.sessionToken as string }),
  };
}

export function isBareHostname(value: string): boolean {
  if (value.trim() !== value || value === "" || value.includes(":") || value.includes("/") || value.includes("@")) {
    return false;
  }
  try {
    const url = new URL(`https://${value}`);
    if (url.hostname !== value.toLowerCase() || url.port || url.pathname !== "/" || url.search || url.hash) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) || url.hostname.includes(":")) return false;
    return url.hostname.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  } catch {
    return false;
  }
}
