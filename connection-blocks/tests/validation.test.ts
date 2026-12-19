import { afterEach, describe, expect, it, vi } from "vitest";
import { preflightCloudflareApiConnection } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
import { credential, fixture } from "./wire-fixture.js";
describe("Cloudflare API deployment preflight", () => {
  afterEach(() => vi.useRealTimers());
  it("returns a freshly verified credential for the selected consumer connection", async () => {
    const { wire } = fixture();
    const result = await preflightCloudflareApiConnection(wire, "connection-1", "resource-1"); expect(result.credential).toEqual(credential);
  });
  it("rejects expired credentials and mismatched configuration identity", async () => {
    const { wire } = fixture({ detail: { connection: { id: "connection-1", resource: "resource-1", manager: "consumer", external: true }, config: { id: "wrong", manager: "consumer", resource: "resource-1", created_at: "", updated_at: "", external: true, metadata: credential } } });
    await expect(preflightCloudflareApiConnection(wire, "connection-1")).rejects.toThrow();
  });
  it("rejects an expired credential on every fresh preflight read", async () => {
    const expired = { ...credential, expiresAt: "2000-01-01T00:00:00Z" };
    const { wire, sendRPC } = fixture({ detail: { connection: { id: "connection-1", resource: "resource-1", manager: "consumer", external: true }, config: { id: "connection-1", manager: "consumer", resource: "resource-1", created_at: "", updated_at: "", external: true, metadata: expired } } });
    await expect(preflightCloudflareApiConnection(wire, "connection-1")).rejects.toThrow("not currently usable");
    await expect(preflightCloudflareApiConnection(wire, "connection-1")).rejects.toThrow("not currently usable");
    expect(sendRPC.mock.calls.filter(([call]) => call.request === "getConnection")).toHaveLength(2);
  });
  it("never leaks a secret in user-facing errors", async () => {
    const { wire } = fixture({ detail: null });
    await expect(preflightCloudflareApiConnection(wire, "missing")).rejects.toThrow("could not be verified");
    try { await preflightCloudflareApiConnection(wire, "missing"); } catch (error) {
      expect(String(error)).not.toContain("top-secret-token");
    }
  });
});
