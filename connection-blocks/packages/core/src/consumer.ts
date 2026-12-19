import { createCoreActions, type ConnectionConsumerActions, type ConnectionSummary, type ResourceSummary } from "@ezenki/deploy-commander-manager-sdk-core";
import { RPC, type Wire } from "@ezenki/deploy-commander-installer-interface";
import { parseUsableCloudflareApiConnection } from "./validation.js";
import type { CloudflareApiConnection } from "./contracts.js";
import type { SafeConnectionSummary } from "./types.js";
import { isCloudflareApiResource } from "./validation.js";

const PAGE_SIZE = 50;
async function readPages<T>(read: (offset: number) => Promise<{ items: T[]; total: number; offset: number }>): Promise<T[]> {
  const items: T[] = [];
  const seen = new Set<string>();
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;
  while (offset < total) {
    const page = await read(offset);
    if (page.offset !== offset || !Number.isSafeInteger(page.total) || page.total < 0 || !page.items.length || offset + page.items.length > page.total)
      throw new TypeError("Commander returned an invalid page");
    for (const item of page.items) {
      const id = (item as { id?: unknown }).id;
      if (typeof id !== "string" || !id || seen.has(id)) throw new TypeError("Commander returned duplicate or invalid records");
      seen.add(id);
    }
    items.push(...page.items);
    total = page.total;
    offset += page.items.length;
  }
  if (offset !== total) throw new TypeError("Commander returned an incomplete page set");
  return items;
}
function safeConnection(row: ConnectionSummary): SafeConnectionSummary {
  return { id: row.id, resource: row.resource, manager: row.manager, external: row.external, created_at: row.created_at, updated_at: row.updated_at, ...(row.labels ? { labels: { ...row.labels } } : {}) };
}

export function createCloudflareApiReadActions(wire: Wire): Pick<ConnectionConsumerActions, "getResources" | "getConnections" | "getConnection"> {
  const core = createCoreActions(wire);
  const caller = RPC.SetupRPCCaller(wire);
  const consumer = caller.getManager;
  return {
    async getResources(query) {
      const consumerId = await consumer();
      const resources = await readPages<ResourceSummary>((offset) => core.getResources({ type: "cloudflare-api", external: true, limit: PAGE_SIZE, offset }));
      const eligible = resources.filter((resource) => isCloudflareApiResource(resource, consumerId, "resourceId" in query ? query.resourceId : undefined));
      return eligible;
    },
    async getConnections(resourceId) {
      const consumerId = await consumer();
      const rows = await readPages<ConnectionSummary>((offset) => core.getConnections({ resource: resourceId, manager: consumerId, limit: PAGE_SIZE, offset }));
      const safe: SafeConnectionSummary[] = [];
      for (const row of rows) {
        if (row.manager === consumerId && row.resource === resourceId && row.external === true) safe.push(safeConnection(row));
      }
      return safe as readonly ConnectionSummary[];
    },
    async getConnection(id) {
      const [consumerId, detail] = await Promise.all([consumer(), core.getConnection(id)]);
      const { connection, config } = detail;
      const resource = await core.getResource(connection.resource);
      if (!resource || !isCloudflareApiResource(resource, consumerId) || connection.id !== id || connection.manager !== consumerId || connection.external !== true ||
          config.id !== id || config.manager !== consumerId || config.resource !== connection.resource) throw new Error("Cloudflare API connection could not be verified");
      parseUsableCloudflareApiConnection(config.metadata);
      return safeConnection(connection) as ConnectionSummary;
    },
  };
}

export async function preflightCloudflareApiConnection(wire: Wire, connectionId: string, resourceId?: string): Promise<{ resource: ResourceSummary; connection: ConnectionSummary; credential: CloudflareApiConnection }> {
  try {
    const caller = RPC.SetupRPCCaller(wire);
    const [consumerId, detail] = await Promise.all([caller.getManager(), createCoreActions(wire).getConnection(connectionId)]);
    const { connection, config } = detail;
    if (connection.id !== connectionId || connection.manager !== consumerId || connection.external !== true ||
        config.id !== connectionId || config.manager !== consumerId || config.resource !== connection.resource) throw new Error();
    const resource = await createCoreActions(wire).getResource(connection.resource);
    if (!resource || !isCloudflareApiResource(resource, consumerId, resourceId)) throw new Error();
    const credential = parseUsableCloudflareApiConnection(config.metadata);
    return { resource, connection: safeConnection(connection) as ConnectionSummary, credential };
  } catch {
    throw new Error("Cloudflare API connection could not be verified or is not currently usable");
  }
}
