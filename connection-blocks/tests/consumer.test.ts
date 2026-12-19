import { describe, expect, it } from "vitest";
import { createCloudflareApiReadActions, isCloudflareApiResource } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
import { fixture, resource } from "./wire-fixture.js";
describe("Cloudflare API consumer reads", () => {
  it("discovers only external Cloudflare API resources owned by another manager", async () => {
    const { wire } = fixture();
    expect(isCloudflareApiResource(resource, "consumer")).toBe(true);
    expect(isCloudflareApiResource({ ...resource, external: false }, "consumer")).toBe(false);
    expect(isCloudflareApiResource({ ...resource, manager: "consumer" }, "consumer")).toBe(false);
    expect(isCloudflareApiResource({ ...resource, type: "s3" }, "consumer")).toBe(false);
    await expect(createCloudflareApiReadActions(wire).getResources({ resourceId: "resource-1" })).resolves.toHaveLength(1);
  });
  it("reads every consumer scoped connection page and rejects malformed progress", async () => {
    const { wire, calls } = fixture({ connections: { items: [], total: 1, limit: 50, offset: 0 } });
    await expect(createCloudflareApiReadActions(wire).getConnections("resource-1")).rejects.toThrow();
    expect(calls.some((call) => call.request === "getConnections" && call.payload.manager === "consumer")).toBe(true);
  });
});
