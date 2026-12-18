// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createCoreActions } from "@ezenki/deploy-commander-manager-sdk-core";
import { ManagerInvocationSection } from "@ezenki/deploy-commander-manager-sdk-react";
import { App } from "./App";

const config = { oauth: { kind: "missing" as const, message: "OAuth setup missing" }, apiOAuth: { kind: "missing" as const, message: "API OAuth setup missing" } };
const configured = { oauth: { kind: "configured" as const, settings: {
  clientId: "public-client",
  returnUrl: "https://manager.example/callback",
  scopes: { "read-only": ["account.read", "r2.read", "tokens.manage"], "read-write": ["account.read", "r2.read", "tokens.manage"] },
} }, apiOAuth: { kind: "missing" as const, message: "API OAuth setup missing" } };

function base64Json(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function extensionReply(result: unknown) {
  return { status: 200, content_type: "application/json", body_base64: base64Json({ ok: true, result }) };
}

function cloudflareReply(result: unknown) {
  return { success: true, result, errors: [], messages: [], result_info: { total_pages: 1 } };
}
function fakeWire(metadata: unknown, caller: string | null) {
  const close = vi.fn();
  const calls: Array<{ request: string; payload: any }> = [];
  const wire = {
    sendRPC: vi.fn(async ({ request, payload }: { request: string; payload: unknown }) => {
      calls.push({ request, payload });
      if (request === "getManager") return { ok: true, result: "cloudflare-manager" };
      if (request === "getCallingManager") return { ok: true, result: caller };
      if (request === "getMetadata") return { ok: true, result: metadata };
      if (request === "getResource") return { ok: true, result: {
        resource: { id: "r1", name: "Cloudflare R2 S3", type: "s3", manager: "cloudflare-manager", external: true, created_at: "now", updated_at: "now", labels: { cdn: "supported" } },
        config: { id: "r1", name: "Cloudflare R2 S3", resource_type: "s3", manager: "cloudflare-manager", agent: "agent", created_at: "now", updated_at: "now", external: true, metadata: { registrationKey: "cloudflare-r2-s3", actions: ["connect"] } },
      } };
      if (request === "getConnection") return { ok: true, result: { connection: { id: "c1", manager: "consumer", resource: "r1", external: true, created_at: "now", updated_at: "now" }, config: { id: "c1", manager: "consumer", resource: "r1", external: true, created_at: "now", updated_at: "now", agent: "", name: "R2", resource_type: "s3", metadata: { bucket: "assets" } } } };
      return { ok: false, error: { message: "unavailable" } };
    }), close, end: vi.fn(), sendToParent: vi.fn(), sendToChild: vi.fn(), startInterface: vi.fn(),
  } as unknown as Wire;
  return { wire, close, calls };
}

afterEach(cleanup);

describe("SDK invocation boundary", () => {
  it("uses the SDK standalone callback when no consumer is calling", async () => {
    const { wire, calls } = fakeWire(null, null);
    render(<App wire={wire} config={config} />);
    expect(await screen.findByRole("heading", { name: "Cloudflare Manager" })).toBeTruthy();
    expect(calls.map((call) => call.request).slice(0, 2)).toEqual(["getManager", "getCallingManager"]);
  });

  it("keeps an uncertain standalone registration read-only until a check finds the created resource", async () => {
    const calls: string[] = [];
    const resource = {
      resource: { id: "r1", name: "Cloudflare R2 S3", type: "s3", manager: "cloudflare-manager", external: true, created_at: "now", updated_at: "now", labels: { cdn: "supported" } },
      config: { id: "r1", name: "Cloudflare R2 S3", resource_type: "s3", manager: "cloudflare-manager", agent: "agent", created_at: "now", updated_at: "now", external: true, metadata: { registrationKey: "cloudflare-r2-s3", actions: ["connect"] } },
    };
    const wire = { sendRPC: vi.fn(async ({ request }: any) => {
      calls.push(request);
      if (request === "getManager") return { ok: true, result: "cloudflare-manager" };
      if (request === "getCallingManager") return { ok: true, result: null };
      if (request === "getMyResources") {
        const reads = calls.filter((item) => item === "getMyResources").length;
        return { ok: true, result: { items: reads >= 4 ? [resource.resource] : [], total: reads >= 4 ? 1 : 0, offset: 0, limit: 50 } };
      }
      if (request === "getResource") return { ok: true, result: resource };
      if (request === "createResource") throw new Error("create acknowledgement lost");
      return { ok: false, error: { message: "unavailable" } };
    }), end: vi.fn() } as unknown as Wire;
    render(<App wire={wire} config={config} />);
    fireEvent.click(await screen.findByRole("button", { name: "Register Cloudflare R2 S3" }));
    fireEvent.click(await screen.findByRole("button", { name: "Check registration" }));
    expect(await screen.findAllByRole("heading", { name: "Cloudflare R2 S3" })).toHaveLength(2);
    expect(calls.filter((request) => request === "createResource")).toHaveLength(1);
  });

  it("validates an incoming standard request before extension discovery", async () => {
    const { wire, close, calls } = fakeWire({ action: "delete", resource: "r1", metadata: {} }, "consumer");
    render(<App wire={wire} config={config} />);
    await waitFor(() => expect(close).toHaveBeenCalledWith({ manager: "cloudflare-manager", ok: false, error: expect.objectContaining({ status: 400 }) }));
    expect(calls.some((call) => call.request === "getExtensions")).toBe(false);
  });

  it("cancels a valid request before authorization without issuing or assigning credentials", async () => {
    const { wire, close, calls } = fakeWire({ action: "connect", resource: "r1", metadata: { access: "read-only" } }, "consumer");
    render(<App wire={wire} config={config} />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(close).toHaveBeenCalledWith({ manager: "cloudflare-manager", ok: true, result: { kind: "cancelled" } }));
    expect(calls.some((call) => call.request === "createConnection")).toBe(false);
  });

  it("cancels a request while OAuth startup is pending and cancels the late authorization without opening it", async () => {
    const metadata = { action: "connect", resource: "r1", metadata: { access: "read-only" } };
    const base = fakeWire(metadata, "consumer");
    let finishAuthorization!: (value: any) => void;
    const opened = vi.fn(() => ({ opener: window, location: { href: "about:blank" }, close: vi.fn() }));
    vi.spyOn(window, "open").mockImplementation(opened as any);
    base.wire.sendRPC = vi.fn(async ({ request, payload }: any) => {
      base.calls.push({ request, payload });
      if (request === "getManager") return { ok: true, result: "cloudflare-manager" };
      if (request === "getCallingManager") return { ok: true, result: "consumer" };
      if (request === "getMetadata") return { ok: true, result: metadata };
      if (request === "getResource") return { ok: true, result: {
        resource: { id: "r1", name: "Cloudflare R2 S3", type: "s3", manager: "cloudflare-manager", external: true, created_at: "now", updated_at: "now", labels: { cdn: "supported" } },
        config: { id: "r1", name: "Cloudflare R2 S3", resource_type: "s3", manager: "cloudflare-manager", agent: "agent", created_at: "now", updated_at: "now", external: true, metadata: { registrationKey: "cloudflare-r2-s3", actions: ["connect"] } },
      } };
      if (request === "getExtensions") {
        const kind = payload.kind;
        const id = kind === "oauth" ? "oauth-extension" : "sender-extension";
        return { ok: true, result: { items: [{ manager_id: id, kind, url: "", metadata: {} }], total: 1, offset: payload.offset, limit: 25 } };
      }
      if (request === "getExtension") return { ok: true, result: { manager_id: payload.manager_id, kind: payload.manager_id === "oauth-extension" ? "oauth" : "sender", url: "", metadata: {} } };
      if (request === "callExtension") {
        const operation = payload.metadata.operation;
        if (operation === "get_token_status") return { ok: true, result: extensionReply({ status: "missing" }) };
        if (operation === "get_authorization_url") return await new Promise((resolve) => { finishAuthorization = (value) => resolve({ ok: true, result: extensionReply(value) }); });
        if (operation === "cancel_authorization") return { ok: true, result: extensionReply({ cancelled: true }) };
        if (operation === "listDomains") return { ok: true, result: extensionReply([]) };
      }
      return { ok: false, error: { message: `Unexpected RPC request: ${request}` } };
    }) as any;

    render(<App wire={base.wire} config={configured} />);
    fireEvent.click(await screen.findByRole("button", { name: "Authorize Cloudflare" }));
    await waitFor(() => expect(base.calls.some((call) => call.request === "callExtension" && call.payload.metadata.operation === "get_authorization_url")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
    await waitFor(() => expect(base.close).toHaveBeenCalledWith({ manager: "cloudflare-manager", ok: true, result: { kind: "cancelled" } }));

    finishAuthorization({ authorization_id: "late-auth", expires_at: "2030-01-01T00:00:00Z", authorization_url: "https://dash.cloudflare.com/oauth2/auth", callback_url: "https://oauth.example/callback" });
    await waitFor(() => expect(base.calls.some((call) => call.request === "callExtension" && call.payload.metadata.operation === "cancel_authorization" && call.payload.metadata.authorization_id === "late-auth")).toBe(true));
    expect(opened).toHaveBeenCalledOnce();
    expect(opened.mock.results[0].value.location.href).toBe("about:blank");
    expect(opened.mock.results[0].value.close).toHaveBeenCalledOnce();
    expect(base.calls.some((call) => call.request === "createConnection")).toBe(false);
    expect(base.calls.some((call) => call.request === "callExtension" && call.payload.metadata.operation === "sendRequest")).toBe(false);
  });

  it("closes the SDK invocation with nonsecret identity and verifies the consumer-scoped connection", async () => {
    const { wire, close } = fakeWire({ action: "connect", resource: "r1", metadata: { access: "read-only" } }, "consumer");
    render(<ManagerInvocationSection
      wire={wire}
      definition={{ parseMetadata: (value) => value, validateResult: (result: any) => { if (result.kind !== "created") throw new Error("invalid"); } }}
      called={({ complete }) => <button onClick={() => complete({ kind: "created", resourceId: "r1", connectionId: "c1" })}>Finish test invocation</button>}
    />);
    fireEvent.click(await screen.findByRole("button", { name: "Finish test invocation" }));
    expect(close).toHaveBeenCalledExactlyOnceWith({ manager: "cloudflare-manager", ok: true, result: { kind: "created", resourceId: "r1", connectionId: "c1" } });
    const saved = await createCoreActions(wire).getConnection("c1");
    expect(saved.connection).toMatchObject({ id: "c1", manager: "consumer", resource: "r1" });
  });

  it("drives a recorded SDK request through Cloudflare discovery, explicit creation, and consumer read", async () => {
    const metadata = { action: "connect", resource: "r1", metadata: { access: "read-only", cdnRequired: true } };
    const base = fakeWire(metadata, "consumer");
    let createdDetail: unknown;
    const accountId = "0123456789abcdef0123456789abcdef";
    const tokenId = "abcdef0123456789abcdef0123456789";
    base.wire.sendRPC = vi.fn(async ({ request, payload }: any) => {
      base.calls.push({ request, payload });
      if (request === "getManager") return { ok: true, result: "cloudflare-manager" };
      if (request === "getCallingManager") return { ok: true, result: "consumer" };
      if (request === "getMetadata") return { ok: true, result: metadata };
      if (request === "getResource") return { ok: true, result: {
        resource: { id: "r1", name: "Cloudflare R2 S3", type: "s3", manager: "cloudflare-manager", external: true, created_at: "now", updated_at: "now", labels: { cdn: "supported" } },
        config: { id: "r1", name: "Cloudflare R2 S3", resource_type: "s3", manager: "cloudflare-manager", agent: "agent", created_at: "now", updated_at: "now", external: true, metadata: { registrationKey: "cloudflare-r2-s3", actions: ["connect"] } },
      } };
      if (request === "getExtensions") {
        const kind = payload.kind;
        const id = kind === "oauth" ? "oauth-extension" : "sender-extension";
        return { ok: true, result: { items: [{ manager_id: id, kind, url: "", metadata: {} }], total: 1, offset: payload.offset, limit: 25 } };
      }
      if (request === "getExtension") return { ok: true, result: { manager_id: payload.manager_id, kind: payload.manager_id === "oauth-extension" ? "oauth" : "sender", url: "", metadata: {} } };
      if (request === "callExtension") {
        const operation = payload.metadata.operation;
        if (payload.manager_id === "oauth-extension") {
          if (operation === "get_token_status") return { ok: true, result: extensionReply({ status: "authorized", authorization_id: "existing-grant", granted_scopes: configured.oauth.settings.scopes["read-only"] }) };
          if (operation === "get_token") return { ok: true, result: extensionReply({ access_token: "synthetic-provider-token", granted_scopes: configured.oauth.settings.scopes["read-only"] }) };
        }
        if (operation === "listDomains") return { ok: true, result: extensionReply([{ domain: "api.cloudflare.com", status: "approved" }]) };
        if (operation === "sendRequest") {
          const path = new URL(payload.metadata.request.url).pathname + new URL(payload.metadata.request.url).search;
          const jurisdiction = payload.metadata.request.headers["cf-r2-jurisdiction"]?.[0] ?? "default";
          let result: unknown;
          if (path === "/client/v4/accounts?page=1&per_page=50") result = [{ id: accountId, name: "Assets" }];
          else if (path.endsWith("/r2/buckets")) result = { buckets: [{ name: "assets", jurisdiction }], cursor: "" };
          else if (path.endsWith("/domains/custom")) result = { domains: [{ domain: "assets.example.com", enabled: true, status: { ownership: "active", ssl: "active" } }] };
          else if (path.includes("/tokens/permission_groups")) result = [{ id: "read-group", name: "Workers R2 Storage Bucket Item Read", is_selectable: true, scopes: ["com.cloudflare.edge.r2.bucket"] }];
          else if (path.endsWith("/tokens") && payload.metadata.request.method === "POST") result = { id: tokenId, value: "synthetic-one-time-token", policies: JSON.parse(payload.metadata.request.body.data).policies };
          else throw new Error(`Unexpected recorded Cloudflare request: ${path}`);
          return { ok: true, result: extensionReply({ status: 200, headers: { "content-type": ["application/json"] }, body: base64Json(cloudflareReply(result)), encoding: "base64" }) };
        }
        throw new Error(`Unexpected extension operation: ${operation}`);
      }
      if (request === "createConnection") {
        const connection = { id: "created-connection", manager: payload.connect_manager_id, resource: payload.resource_id, external: true, labels: payload.labels, created_at: "now", updated_at: "now" };
        createdDetail = { connection, config: { id: connection.id, manager: connection.manager, resource: connection.resource, external: true, created_at: "now", updated_at: "now", agent: "agent", name: "assets", resource_type: "s3", metadata: payload.config } };
        return { ok: true, result: createdDetail };
      }
      if (request === "getConnection") return { ok: true, result: createdDetail };
      return { ok: false, error: { message: `Unexpected RPC request: ${request}` } };
    }) as any;

    render(<App wire={base.wire} config={configured} />);
    await screen.findByText("Cloudflare authorization has the requested scope profile.");
    fireEvent.click(screen.getByRole("button", { name: "Load Cloudflare accounts" }));
    const account = await screen.findByRole("combobox", { name: "Cloudflare account" });
    fireEvent.change(account, { target: { value: accountId } });
    const bucket = await screen.findByRole("combobox", { name: "R2 bucket" });
    await waitFor(() => expect(bucket.querySelectorAll("option")).toHaveLength(5));
    fireEvent.change(bucket, { target: { value: `${accountId}|default|assets` } });
    const confirm = await screen.findByRole("button", { name: "Create connection" });
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(confirm);
    await waitFor(() => expect(base.close).toHaveBeenCalledWith({ manager: "cloudflare-manager", ok: true, result: { kind: "created", resourceId: "r1", connectionId: "created-connection" } }));

    const assigned = base.calls.find((call) => call.request === "createConnection");
    expect(assigned?.payload).toMatchObject({ connect_manager_id: "consumer", resource_id: "r1", external: true, config: {
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`, region: "auto", bucket: "assets", accessKeyId: tokenId, forcePathStyle: true, cdnDomain: "assets.example.com",
    } });
    expect(assigned?.payload.config.secretAccessKey).toBeTruthy();
    expect(base.close.mock.calls[0][0]).not.toHaveProperty("result.secretAccessKey");
    const serializedResult = JSON.stringify(base.close.mock.calls[0][0]);
    expect(serializedResult).not.toContain("synthetic-provider-token");
    expect(serializedResult).not.toContain("synthetic-one-time-token");
    expect(serializedResult).not.toContain(assigned?.payload.config.secretAccessKey);
    expect(base.calls.filter((call) => call.request === "createConnection")).toHaveLength(1);
    const tokenCreates = base.calls.filter((call) => call.request === "callExtension" && call.payload.metadata.operation === "sendRequest" && call.payload.metadata.request.method === "POST");
    expect(tokenCreates).toHaveLength(1);
    const consumerRead = await createCoreActions(base.wire).getConnection("created-connection");
    expect(consumerRead.connection).toMatchObject({ id: "created-connection", manager: "consumer", resource: "r1" });
  });
});
