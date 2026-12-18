import { describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { inspectRegistration, registerResource, registrations, resolveActionRequest, resolveRequest, type ResourceRegistration } from "./registrations";

const owner = "cloudflare-manager";
const definition: ResourceRegistration = {
  key: "cloudflare-r2-s3",
  kind: "s3",
  name: "Cloudflare R2 S3",
  external: true,
  labels: { cdn: "supported" },
  actions: ["connect"],
};

function resource(id: string, metadata: Record<string, unknown>, labels: Record<string, string> = { cdn: "supported" }) {
  return {
    resource: { id, name: definition.name, type: "s3", manager: owner, external: true, created_at: "", updated_at: "", labels },
    config: { id, name: definition.name, resource_type: "s3", manager: owner, agent: "agent", created_at: "", updated_at: "", external: true, metadata },
  };
}

function fakeWire(responses: Record<string, unknown>, requests: Array<{ request: string; payload: any }> = []): Wire {
  return {
    sendRPC: vi.fn(async ({ request, payload }: any) => {
      requests.push({ request, payload });
      const response = responses[request];
      return typeof response === "function" ? response(payload) : response;
    }),
  } as unknown as Wire;
}

describe("Cloudflare resource registration", () => {
  it("publishes independent S3 and Cloudflare API registrations", () => {
    expect(registrations).toEqual([definition, {
      key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"],
    }]);
  });

  it("creates the external S3 resource with its logical key and supported action", async () => {
    const created = resource("r1", { registrationKey: definition.key, actions: ["connect"] });
    const wireRequests: Array<{ request: string; payload: any }> = [];
    const wire = fakeWire({
      getManager: { ok: true, result: owner },
      createResource: { ok: true, result: created },
      getMyResources: { ok: true, result: { items: [], total: 0, offset: 0, limit: 50 } },
      getResource: { ok: true, result: created },
    }, wireRequests);

    const result = await registerResource(wire, definition, "create");
    expect(result.resource.id).toBe("r1");
    expect(wireRequests.find((item) => item.request === "createResource")?.payload).toEqual({
      config: { name: definition.name, metadata: { registrationKey: definition.key, actions: ["connect"] } },
      external: true,
      name: definition.name,
      type: "s3",
      labels: { cdn: "supported" },
    });
  });

  it("adopts only a matching legacy provisioner while preserving its ID", async () => {
    const legacy = resource("legacy", { provider: "cloudflare-r2", role: "provisioner", contract_version: 1 }, { team: "assets" });
    const adopted = resource("legacy", { ...legacy.config.metadata, registrationKey: definition.key, actions: ["connect"] }, { team: "assets", cdn: "supported" });
    const requests: Array<{ request: string; payload: any }> = [];
    let resourceReads = 0;
    const wire = fakeWire({
      getManager: { ok: true, result: owner },
      getMyResources: { ok: true, result: { items: [legacy.resource], total: 1, offset: 0, limit: 50 } },
      getResource: () => ({ ok: true, result: ++resourceReads === 1 ? legacy : adopted }),
      updateResource: { ok: true, result: adopted },
    }, requests);

    const result = await registerResource(wire, definition, "adopt");
    expect(result.resource.id).toBe("legacy");
    expect(requests.find((item) => item.request === "updateResource")?.payload).toMatchObject({
      id: "legacy",
      config: { metadata: { provider: "cloudflare-r2", role: "provisioner", contract_version: 1, registrationKey: definition.key, actions: ["connect"] } },
    });
  });

  it("rejects duplicate, foreign, and conflicting legacy candidates", async () => {
    const legacy = resource("legacy", { provider: "cloudflare-r2", role: "provisioner", contract_version: 1 });
    const wire = fakeWire({
      getMyResources: { ok: true, result: { items: [legacy.resource, legacy.resource], total: 2, offset: 0, limit: 50 } },
      getResource: { ok: true, result: legacy },
      getManager: { ok: true, result: owner },
    });
    await expect(inspectRegistration(wire, definition)).resolves.toMatchObject({ kind: "conflict" });
    await expect(registerResource(wire, definition, "adopt")).rejects.toThrow();
  });

  it("resolves requests by resource ID for multiple registrations of the same kind", async () => {
    const second: ResourceRegistration = { ...definition, key: "other-s3", name: "Other S3" };
    const owned = resource("r2", { registrationKey: second.key, actions: ["connect"] });
    owned.resource.name = second.name;
    const wire = fakeWire({
      getManager: { ok: true, result: owner },
      getCallingManager: { ok: true, result: "consumer" },
      getMetadata: { ok: true, result: { action: "connect", resource: "r2", metadata: { access: "read-only" } } },
      getResource: { ok: true, result: owned },
    });

    await expect(resolveRequest(wire, { action: "connect", resource: "r2", metadata: { access: "read-only" } }, [definition, second])).resolves.toMatchObject({
      resourceId: "r2",
      registration: { key: "other-s3" },
      options: { access: "read-only", cdnRequired: false },
    });
  });

  it("routes another resource kind through the same resource-ID envelope and an injected action handler", async () => {
    const database: ResourceRegistration = { key: "postgres-primary", kind: "database", name: "Primary Database", external: true, labels: {}, actions: ["connect"] };
    const dbResource = resource("db-resource", { registrationKey: database.key, actions: ["connect"] });
    dbResource.resource.name = database.name;
    dbResource.resource.type = database.kind;
    dbResource.config.name = database.name;
    dbResource.config.resource_type = database.kind;
    const wire = fakeWire({
      getManager: { ok: true, result: owner },
      getCallingManager: { ok: true, result: "consumer" },
      getResource: { ok: true, result: dbResource },
    });
    const handler = vi.fn((metadata: Record<string, unknown>) => ({ schema: "postgres", role: metadata.role }));
    await expect(resolveActionRequest(
      wire,
      { action: "connect", resource: "db-resource", metadata: { role: "read-only" } },
      [database],
      { "database:connect": handler },
    )).resolves.toMatchObject({ action: "connect", resourceId: "db-resource", registration: database, options: { schema: "postgres", role: "read-only" } });
    expect(handler).toHaveBeenCalledExactlyOnceWith({ role: "read-only" });
  });

  it("rejects unsupported actions before discovering extensions", async () => {
    const wire = fakeWire({
      getManager: { ok: true, result: owner },
      getCallingManager: { ok: true, result: "consumer" },
      getMetadata: { ok: true, result: { action: "delete", resource: "r2", metadata: {} } },
      getResource: { ok: true, result: resource("r2", { registrationKey: definition.key, actions: ["connect"] }) },
    });

    await expect(resolveRequest(wire, { action: "delete", resource: "r2", metadata: {} })).rejects.toThrow("unsupported");
    expect(wire.sendRPC).not.toHaveBeenCalledWith(expect.objectContaining({ request: "getExtensions" }));
  });

  it("rejects ownership mismatch", async () => {
    const foreign = resource("r2", { registrationKey: definition.key, actions: ["connect"] });
    foreign.resource.manager = "other-manager";
    const wire = fakeWire({
      getManager: { ok: true, result: owner },
      getCallingManager: { ok: true, result: "consumer" },
      getMetadata: { ok: true, result: { action: "connect", resource: "r2", metadata: { access: "read-write" } } },
      getResource: { ok: true, result: foreign },
    });
    await expect(resolveRequest(wire, { action: "connect", resource: "r2", metadata: { access: "read-write" } })).rejects.toThrow();
  });

  it("keeps an uncertain resource create unresolved after an empty readback instead of allowing a duplicate", async () => {
    const wire = fakeWire({
      getManager: { ok: true, result: owner },
      getMyResources: () => ({ ok: true, result: { items: [], total: 0, offset: 0, limit: 50 } }),
      createResource: () => { throw new Error("response lost"); },
    });
    await expect(registerResource(wire, definition, "create")).rejects.toThrow(/outcome is unresolved/i);
    expect(wire.sendRPC).toHaveBeenCalledWith(expect.objectContaining({ request: "createResource" }));
    expect(wire.sendRPC).toHaveBeenCalledTimes(4);
  });
});
