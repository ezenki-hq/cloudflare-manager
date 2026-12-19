import type { ResourceSummary } from "@ezenki/deploy-commander-manager-sdk-core";
import { parseCloudflareApiConnection, type CloudflareApiConnection } from "./contracts.js";

export function isCloudflareApiResource(resource: ResourceSummary, consumerManagerId: string, resourceId?: string): boolean {
  return resource.type === "cloudflare-api" && resource.name === "Cloudflare API" && resource.external === true &&
    resource.manager !== consumerManagerId && (!resourceId || resource.id === resourceId);
}

export function parseUsableCloudflareApiConnection(value: unknown, now = Date.now()): CloudflareApiConnection {
  const credential = parseCloudflareApiConnection(value);
  if (credential.expiresAt !== null && Date.parse(credential.expiresAt) <= now) throw new TypeError("Cloudflare API connection has expired");
  if (credential.notBefore !== undefined && Date.parse(credential.notBefore) > now) throw new TypeError("Cloudflare API connection is not active yet");
  return credential;
}
