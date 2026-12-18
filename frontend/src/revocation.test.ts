import { describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { buildRevocationRun, createRevocationOperation, loadRevocationTarget, revocationReceiptKey, type RevocationTarget } from "./revocation";

const target: RevocationTarget = { resourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", connectionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", consumerManagerId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", accountId: "0123456789abcdef0123456789abcdef", tokenId: "abcdef0123456789abcdef0123456789" };

describe("Cloudflare API runner revocation", () => {
  it("builds a stock-image HTTP action, receipt dependency, and exact removal plan", async () => {
    const plan = await buildRevocationRun(target, "oauth-access", false);
    expect(plan.action).toBe("deploy");
    expect(plan.sub_queue).toBe(`cloudflare-revoke-${target.connectionId}`);
    expect(plan.target).toEqual({ kind: "connection", id: target.connectionId });
    expect(plan.secrets).toEqual({ CLOUDFLARE_AUTHORIZATION: "oauth-access" });
    const metadata = plan.metadata as any;
    expect(metadata.values_version).toBe(1);
    expect(metadata.services["cloudflare-token-revoke"]).toMatchObject({ image: "python:3.14-alpine", role: "runner", stream_output: false, environment: { CLOUDFLARE_API_TOKEN: "[[secret:run:CLOUDFLARE_AUTHORIZATION]]" } });
    expect(metadata.services["cloudflare-token-revoke"]).not.toHaveProperty("save_secrets");
    expect(metadata.services["cloudflare-revocation-receipt"]).toMatchObject({ image: "python:3.14-alpine", role: "runner", depends_on: ["cloudflare-token-revoke"], command: ["python", "-c", "pass"], save_secrets: [{ owner: { kind: "resource", id: target.resourceId }, key: await revocationReceiptKey(target), value: "1" }] });
    expect(metadata.connections).toEqual({ remove: [{ id: target.connectionId, resource: { id: target.resourceId } }] });
    expect(JSON.stringify(plan)).not.toContain("teardown");
  });

  it("allows a removal-only retry only as a separate non-authorized plan", async () => {
    const plan = await buildRevocationRun(target, "", true);
    expect(plan.secrets).toBeUndefined();
    expect((plan.metadata as any).services).toBeUndefined();
    expect((plan.metadata as any).connections).toEqual({ remove: [{ id: target.connectionId, resource: { id: target.resourceId } }] });
    await expect(buildRevocationRun(target, "", false)).rejects.toThrow("authorization");
  });

  it("requires a protected issuance receipt matching the connection config tuple", async () => {
    const receipt = await import("./cloudflare-api-operation").then((module) => module.issuanceReceiptKey(target));
    const calls: Array<{ request: string; payload: any }> = [];
    const owned = { resource: { id: target.resourceId, name: "Cloudflare API", type: "cloudflare-api", manager: "owner", external: true, created_at: "", updated_at: "", labels: {} }, config: { id: target.resourceId, name: "Cloudflare API", resource_type: "cloudflare-api", manager: "owner", agent: "agent", external: true, created_at: "", updated_at: "", metadata: { registrationKey: "cloudflare-api" } } };
    const metadata = { version: 1, apiToken: "secret", tokenId: target.tokenId, accountId: target.accountId, policies: [{ effect: "allow", permission_groups: [{ id: target.tokenId, name: "read" }], resources: { [`com.cloudflare.api.account.${target.accountId}`]: "*" } }], authorizedResources: [{ type: "account", accountId: target.accountId }], expiresAt: null };
    const detail = { connection: { id: target.connectionId, resource: target.resourceId, manager: target.consumerManagerId, external: true, created_at: "", updated_at: "", labels: {} }, config: { id: target.connectionId, resource: target.resourceId, manager: target.consumerManagerId, name: "API", resource_type: "cloudflare-api", external: true, created_at: "", updated_at: "", agent: "", metadata } };
    let receiptPresent = true;
    const wire = { sendRPC: vi.fn(async ({ request, payload }: any) => {
      calls.push({ request, payload });
      if (request === "getManager") return { ok: true, result: "owner" };
      if (request === "getResource") return { ok: true, result: owned };
      if (request === "getConnection") return { ok: true, result: detail };
      if (request === "getSecretKeys") return { ok: true, result: receiptPresent ? [{ key: receipt, created_at: "", updated_at: "" }] : [] };
      return { ok: false, error: { message: "unexpected" } };
    }) } as unknown as Wire;
    await expect(loadRevocationTarget(wire, target.resourceId, target.connectionId)).resolves.toEqual(target);
    expect(calls.some((call) => call.request === "getSecretKeys")).toBe(true);
    await expect(loadRevocationTarget(wire, target.resourceId, "different-connection")).rejects.toThrow();
    detail.config.metadata.accountId = "22222222222222222222222222222222";
    detail.config.metadata.authorizedResources[0].accountId = "22222222222222222222222222222222";
    await expect(loadRevocationTarget(wire, target.resourceId, target.connectionId)).rejects.toThrow(/different account/);
    detail.config.metadata.accountId = target.accountId;
    detail.config.metadata.authorizedResources[0].accountId = target.accountId;
    receiptPresent = false;
    await expect(loadRevocationTarget(wire, target.resourceId, target.connectionId)).rejects.toThrow(/provenance is missing/);
  });

  it("starts only after verifying provenance and keeps authorization in the initial secret field", async () => {
    const receipt = await import("./cloudflare-api-operation").then((module) => module.issuanceReceiptKey(target));
    const resource = { resource: { id: target.resourceId, type: "cloudflare-api", name: "Cloudflare API", manager: "owner", external: true, created_at: "", updated_at: "", labels: {} }, config: { id: target.resourceId, name: "Cloudflare API", resource_type: "cloudflare-api", manager: "owner", agent: "agent", external: true, created_at: "", updated_at: "", metadata: { registrationKey: "cloudflare-api" } } };
    const connection = { connection: { id: target.connectionId, resource: target.resourceId, manager: target.consumerManagerId, external: true, created_at: "", updated_at: "", labels: {} }, config: { id: target.connectionId, resource: target.resourceId, manager: target.consumerManagerId, name: "API", resource_type: "cloudflare-api", external: true, created_at: "", updated_at: "", agent: "", metadata: { version: 1, apiToken: "secret", tokenId: target.tokenId, accountId: target.accountId, policies: [{ effect: "allow", permission_groups: [{ id: target.tokenId, name: "read" }], resources: { [`com.cloudflare.api.account.${target.accountId}`]: "*" } }], authorizedResources: [{ type: "account", accountId: target.accountId }], expiresAt: null } } };
    const calls: Array<{ request: string; payload: any }> = [];
    const wire = { sendRPC: vi.fn(async ({ request, payload }: any) => {
      calls.push({ request, payload });
      if (request === "getManager") return { ok: true, result: "owner" };
      if (request === "getResource") return { ok: true, result: resource };
      if (request === "getConnection") return { ok: true, result: connection };
      if (request === "getSecretKeys") return { ok: true, result: [{ key: receipt, created_at: "", updated_at: "" }] };
      if (request === "start") return { ok: true, result: { id: "run-1", queued_at: "", status: 1 } };
      return { ok: false, error: { message: "unexpected" } };
    }) } as unknown as Wire;
    const oauth = { accessToken: vi.fn(async () => "oauth-secret") } as any;
    const outcome = await createRevocationOperation(wire, oauth).start(target);
    expect(outcome).toEqual({ kind: "pending", runId: "run-1" });
    const run = calls.find((call) => call.request === "start")?.payload;
    expect(run).toMatchObject({ action: "deploy", sub_queue: `cloudflare-revoke-${target.connectionId}`, target: { kind: "connection", id: target.connectionId }, secrets: { CLOUDFLARE_AUTHORIZATION: "oauth-secret" } });
    expect(JSON.stringify(run.metadata)).not.toContain("oauth-secret");
    expect(oauth.accessToken).toHaveBeenCalledOnce();
  });
});
