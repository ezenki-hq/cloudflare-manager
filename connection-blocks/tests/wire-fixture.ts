import { vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
export const accountId = "0123456789abcdef0123456789abcdef";
export const resource = { id: "resource-1", name: "Cloudflare API", type: "cloudflare-api", manager: "owner", external: true, created_at: "", updated_at: "" };
export const credential = { version: 1, apiToken: "top-secret-token", tokenId: accountId, accountId,
  policies: [{ effect: "allow", permission_groups: [{ id: accountId, name: "Account Reader" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" } }],
  authorizedResources: [{ type: "account", accountId }], expiresAt: null };
export function fixture(overrides: Record<string, unknown> = {}) {
  const calls: { request: string; payload: any }[] = [];
  const resourceSummary = { ...resource };
  const connection = { id: "connection-1", resource: resource.id, manager: "consumer", external: true, created_at: "", updated_at: "" };
  const sendRPC = vi.fn(async ({ request, payload }: { request: string; payload: any }) => {
    calls.push({ request, payload });
    if (request === "getManager") return { ok: true, result: "consumer" };
    if (request === "getResources") return { ok: true, result: overrides.resources ?? { items: [resourceSummary], total: 1, limit: 50, offset: payload.offset ?? 0 } };
    if (request === "getConnections") return { ok: true, result: overrides.connections ?? { items: [connection], total: 1, limit: 50, offset: payload.offset ?? 0 } };
    if (request === "getConnection") return { ok: true, result: overrides.detail ?? { connection, config: { id: connection.id, manager: connection.manager, resource: resource.id, created_at: "", updated_at: "", external: true, metadata: credential } } };
    if (request === "getResource") return { ok: true, result: { resource: resourceSummary, config: { id: resource.id, manager: resource.manager, metadata: {} } } };
    return { ok: false, error: { message: "unexpected" } };
  });
  const wire = { sendRPC, startInterface: vi.fn() } as unknown as Wire;
  return { wire, calls, sendRPC, connection, resourceSummary };
}
