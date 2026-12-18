import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import type { CloudflareClient, IssuedToken, R2Bucket } from "./cloudflare";
import type { ResolvedConnectRequest } from "./registrations";
import { createConnectionOperation } from "./connection-operation";

const consumer = "consumer-manager";
const owner = "cloudflare-manager";
const resourceId = "resource-1";
const attemptId = "11111111-1111-4111-8111-111111111111";
const bucket: R2Bucket = { accountId: "0123456789abcdef0123456789abcdef", jurisdiction: "eu", name: "application-assets" };
const issued: IssuedToken = {
  id: "abcdef0123456789abcdef0123456789",
  accessKeyId: "abcdef0123456789abcdef0123456789",
  secretAccessKey: "fixture-secret",
};
const request: ResolvedConnectRequest = {
  resourceId,
  resourceName: "Cloudflare R2 S3",
  managerId: owner,
  callingManagerId: consumer,
  registration: { key: "cloudflare-r2-s3", kind: "s3", name: "Cloudflare R2 S3", external: true, labels: { cdn: "supported" }, actions: ["connect"] },
  options: { access: "read-write", cdnRequired: false },
};
const selection = { bucket, cdnDomain: "assets.example.com" };

function envelope(result: unknown) { return { ok: true, result }; }
function page(items: unknown[] = [], total = items.length, offset = 0) {
  return envelope({ items, total, offset, limit: 50 });
}

function summary(id = "connection-1", labels: Record<string, string> = { "connection-attempt": attemptId }) {
  return {
    id, manager: consumer, resource: resourceId, external: true,
    created_at: "", updated_at: "", labels,
  };
}

function created(id = "connection-1", metadata?: unknown, labels: Record<string, string> = { "connection-attempt": attemptId }) {
  return {
    connection: summary(id, labels),
    config: { id, manager: consumer, resource: resourceId, created_at: "", updated_at: "", external: true, metadata: metadata ?? {
      endpoint: `https://${bucket.accountId}.eu.r2.cloudflarestorage.com`,
      region: "auto", bucket: bucket.name, accessKeyId: issued.accessKeyId,
      secretAccessKey: issued.secretAccessKey, forcePathStyle: true, cdnDomain: "assets.example.com",
    } },
  };
}

function makeCloudflare(overrides: Partial<CloudflareClient> = {}): CloudflareClient {
  return {
    listAccounts: vi.fn(async () => []),
    listBuckets: vi.fn(async () => []),
    listDomains: vi.fn(async () => ["assets.example.com"]),
    issueToken: vi.fn(async () => issued),
    findAttemptTokens: vi.fn(async () => []),
    revokeToken: vi.fn(async () => undefined),
    ...overrides,
  };
}

function makeWire(handler: (request: string, payload: any) => unknown): Wire {
  return {
    sendRPC: vi.fn(async ({ request: name, payload }: any) => handler(name, payload)),
  } as unknown as Wire;
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Cloudflare connection operation", () => {
  it("revalidates the chosen CDN domain before issuing credentials", async () => {
    const cloudflare = makeCloudflare({ listDomains: vi.fn(async () => ["other.example.com"]) });
    const wire = makeWire(() => page());
    const operation = createConnectionOperation(wire, cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "selectionChanged" });
    expect(cloudflare.issueToken).not.toHaveBeenCalled();
    expect(wire.sendRPC).not.toHaveBeenCalled();
  });

  it("blocks a required CDN when the bucket has no active domain", async () => {
    const required = { ...request, options: { ...request.options, cdnRequired: true } };
    const cloudflare = makeCloudflare({ listDomains: vi.fn(async () => []) });
    const wire = makeWire(() => page());
    const operation = createConnectionOperation(wire, cloudflare, required);
    await expect(operation.confirm({ bucket })).resolves.toMatchObject({ kind: "selectionChanged" });
    expect(cloudflare.issueToken).not.toHaveBeenCalled();
    expect(wire.sendRPC).not.toHaveBeenCalled();
  });

  it("locks duplicate confirmations and creates the exact flat connection once", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
    const cloudflare = makeCloudflare();
    const calls: Array<{ request: string; payload: any }> = [];
    const wire = makeWire((name, payload) => {
      calls.push({ request: name, payload });
      return name === "createConnection" ? envelope(created()) : page();
    });
    const operation = createConnectionOperation(wire, cloudflare, request);
    const [first, second] = await Promise.all([operation.confirm(selection), operation.confirm(selection)]);
    expect(first).toEqual({ kind: "created", connectionId: "connection-1" });
    expect(second).toEqual(first);
    expect(cloudflare.issueToken).toHaveBeenCalledTimes(1);
    const create = calls.find((call) => call.request === "createConnection");
    expect(create?.payload).toMatchObject({
      connect_manager_id: consumer, resource_id: resourceId, external: true,
      labels: { "connection-attempt": attemptId },
      config: {
        endpoint: `https://${bucket.accountId}.eu.r2.cloudflarestorage.com`,
        region: "auto", bucket: bucket.name, accessKeyId: issued.accessKeyId,
        secretAccessKey: issued.secretAccessKey, forcePathStyle: true, cdnDomain: "assets.example.com",
      },
    });
    expect(create?.payload.config).not.toHaveProperty("metadata");
  });

  it("keeps an assignment rejection unresolved and never revokes from an empty lookup", async () => {
    const cloudflare = makeCloudflare();
    const wire = makeWire((name) => {
      if (name === "createConnection") throw Object.assign(new Error("request failed"), { status: 400 });
      return page();
    });
    const operation = createConnectionOperation(wire, cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "unresolved" });
    expect(cloudflare.revokeToken).not.toHaveBeenCalled();
    await expect(operation.check()).resolves.toMatchObject({ kind: "unresolved" });
  });

  it("revokes a credential after a local pre-dispatch validation failure", async () => {
    const badToken = { ...issued, accessKeyId: "" };
    const cloudflare = makeCloudflare({ issueToken: vi.fn(async () => badToken) });
    const wire = makeWire(() => page());
    const operation = createConnectionOperation(wire, cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "failed", retryable: true });
    expect(wire.sendRPC).not.toHaveBeenCalledWith(expect.objectContaining({ request: "createConnection" }));
    expect(cloudflare.revokeToken).toHaveBeenCalledWith(bucket.accountId, issued.id);
  });

  it("offers retry cleanup when revocation fails before assignment", async () => {
    const badToken = { ...issued, accessKeyId: "" };
    const revokeToken = vi.fn().mockRejectedValueOnce(new Error("temporary failure")).mockResolvedValue(undefined);
    const cloudflare = makeCloudflare({ issueToken: vi.fn(async () => badToken), revokeToken });
    const operation = createConnectionOperation(makeWire(() => page()), cloudflare, request);
    const first = await operation.confirm(selection);
    expect(first).toMatchObject({ kind: "cleanupFailed", attemptReference: expect.any(String) });
    await expect(operation.retryCleanup()).resolves.toMatchObject({ kind: "failed", retryable: true });
    expect(revokeToken).toHaveBeenCalledTimes(2);
    expect(revokeToken).toHaveBeenNthCalledWith(2, bucket.accountId, issued.id);
  });

  it("keeps multiple same-name tokens unresolved and does not revoke either", async () => {
    const cloudflare = makeCloudflare({
      issueToken: vi.fn(async () => { throw Object.assign(new Error("response lost"), { stage: "token-create" }); }),
      findAttemptTokens: vi.fn(async () => [issued.id, "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"]),
    });
    vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
    const operation = createConnectionOperation(makeWire(() => page()), cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "unresolved", attemptReference: attemptId });
    expect(cloudflare.revokeToken).not.toHaveBeenCalled();
    await expect(operation.check()).resolves.toMatchObject({ kind: "unresolved" });
  });

  it("reconciles a late valid assignment acknowledgement after an empty initial lookup", async () => {
    vi.useFakeTimers();
    vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
    let resolveCreate!: (value: unknown) => void;
    const wire = makeWire((name) => {
      if (name === "createConnection") return new Promise((resolve) => { resolveCreate = resolve; });
      return page();
    });
    const operation = createConnectionOperation(wire, makeCloudflare(), request);
    const confirmation = operation.confirm(selection);
    for (let turn = 0; turn < 10 && !(wire.sendRPC as ReturnType<typeof vi.fn>).mock.calls.some(([call]) => call.request === "createConnection"); turn += 1) await Promise.resolve();
    expect(wire.sendRPC).toHaveBeenCalledWith(expect.objectContaining({ request: "createConnection" }));
    await vi.advanceTimersByTimeAsync(8_000 + 500);
    await expect(confirmation).resolves.toMatchObject({ kind: "unresolved", attemptReference: attemptId });
    resolveCreate(envelope(created()));
    await vi.advanceTimersByTimeAsync(0);
    const checked = operation.check();
    await vi.advanceTimersByTimeAsync(500);
    await expect(checked).resolves.toEqual({ kind: "created", connectionId: "connection-1" });
  }, 15_000);

  it("verifies a uniquely labeled connection detail before resolving an ambiguous write", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
    const calls: Array<{ request: string; payload: any }> = [];
    const wire = makeWire((name, payload) => {
      calls.push({ request: name, payload });
      if (name === "createConnection") throw Object.assign(new Error("lost acknowledgement"), { status: 400 });
      if (name === "getConnections") return page([summary()], 1, payload.offset);
      if (name === "getConnection") return envelope(created());
      return page();
    });
    const cloudflare = makeCloudflare();
    const operation = createConnectionOperation(wire, cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toEqual({ kind: "created", connectionId: "connection-1" });
    const lookup = calls.find((call) => call.request === "getConnections");
    expect(lookup?.payload).toMatchObject({
      resource: resourceId, manager: consumer, labels: { "connection-attempt": attemptId }, include_labels: true,
    });
    expect(calls.filter((call) => call.request === "createConnection")).toHaveLength(1);
  });

  it("does not accept a malformed or wrong-owner create acknowledgement", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
    const wire = makeWire((name) => {
      if (name === "createConnection") return envelope({
        connection: { ...summary(), manager: "another-manager" },
        config: { id: "connection-1", manager: "another-manager", resource: resourceId, metadata: created().config.metadata },
      });
      return page();
    });
    const cloudflare = makeCloudflare();
    const operation = createConnectionOperation(wire, cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "unresolved" });
    expect(cloudflare.revokeToken).not.toHaveBeenCalled();
  });

  it("does not revoke when duplicate or wrongly owned connection matches make reconciliation uncertain", async () => {
    const cases = [
      ["duplicate", [summary("first"), summary("second")]],
      ["wrong owner", [{ ...summary(), manager: "someone-else" }]],
    ] as const;
    for (const [, rows] of cases) {
      vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
      const cloudflare = makeCloudflare();
      const wire = makeWire((name, payload) => {
        if (name === "createConnection") throw new Error("lost acknowledgement");
        if (name === "getConnections") return page([...rows], rows.length, payload.offset);
        return page();
      });
      const operation = createConnectionOperation(wire, cloudflare, request);
      await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "unresolved" });
      expect(cloudflare.revokeToken).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    }
  });

  it("keeps an unreadable reconciliation unresolved without deleting the credential", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
    const cloudflare = makeCloudflare();
    const wire = makeWire((name) => {
      if (name === "createConnection") throw new Error("write acknowledgement lost");
      if (name === "getConnections") throw new Error("read unavailable");
      return page();
    });
    const operation = createConnectionOperation(wire, cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "unresolved" });
    await expect(operation.check()).resolves.toMatchObject({ kind: "unresolved" });
    expect(cloudflare.revokeToken).not.toHaveBeenCalled();
  });

  it("turns a lost one-time token response into a name lookup and revokes only its unique match", async () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue(attemptId);
    const recovered = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const cloudflare = makeCloudflare({
      issueToken: vi.fn(async () => { throw Object.assign(new Error("response lost"), { code: "credential_response_incomplete" }); }),
      findAttemptTokens: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([recovered]),
    });
    const operation = createConnectionOperation(makeWire(() => page()), cloudflare, request);
    await expect(operation.confirm(selection)).resolves.toMatchObject({ kind: "unresolved", attemptReference: attemptId });
    await expect(operation.check()).resolves.toMatchObject({ kind: "failed", retryable: true });
    expect(cloudflare.findAttemptTokens).toHaveBeenCalledWith(bucket.accountId, `dc-r2-${attemptId}`);
    expect(cloudflare.revokeToken).toHaveBeenCalledWith(bucket.accountId, recovered);
  });
});
