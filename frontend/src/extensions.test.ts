import { describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createSender, discoverExtensions, resolveExtension } from "./extensions";

function response(status: number, body: unknown) {
  return { status, content_type: "application/json", body_base64: btoa(JSON.stringify(body)) };
}

function wireFor(calls: Array<{ request: string; payload: any }>, senderResponse?: unknown): Wire {
  return {
    sendRPC: vi.fn(async ({ request, payload }: any) => {
      calls.push({ request, payload });
      if (request === "getExtensions") return { ok: true, result: { items: [{ manager_id: "s1", kind: "sender", url: "", metadata: {} }], total: 1, offset: 0, limit: 25 } };
      if (request === "getExtension") return { ok: true, result: { manager_id: payload.manager_id, kind: "sender", url: "", metadata: {} } };
      if (request === "callExtension") return { ok: true, result: senderResponse };
      return { ok: false, error: { message: "unexpected" } };
    }),
  } as unknown as Wire;
}

describe("Commander extension discovery", () => {
  it("lists all extension pages by kind", async () => {
    const calls: Array<{ request: string; payload: any }> = [];
    const wire = {
      sendRPC: vi.fn(async ({ request, payload }: any) => {
        calls.push({ request, payload });
        return { ok: true, result: payload.offset === 0
          ? { items: [{ manager_id: "s1", kind: "sender", url: "", metadata: {} }], total: 2, offset: 0, limit: 25 }
          : { items: [{ manager_id: "s2", kind: "sender", url: "", metadata: {} }], total: 2, offset: 1, limit: 25 } };
      }),
    } as unknown as Wire;
    await expect(discoverExtensions(wire, "sender")).resolves.toMatchObject([{ manager_id: "s1" }, { manager_id: "s2" }]);
    expect(calls.map((call) => call.payload.offset)).toEqual([0, 1]);
  });

  it("checks extension kind after fetching a configured manager", async () => {
    const calls: Array<{ request: string; payload: any }> = [];
    const wire = wireFor(calls);
    await expect(resolveExtension(wire, "oauth", "s1")).rejects.toThrow("not an oauth extension");
  });
});

describe("HTTP Sender", () => {
  it("reports pending approval for the exact Cloudflare hostname", async () => {
    const calls: Array<{ request: string; payload: any }> = [];
    const wire = wireFor(calls, response(200, { ok: true, result: [{ domain: "api.cloudflare.com", status: "pending" }] }));
    await expect(createSender(wire, "sender").approval()).resolves.toBe("pending");
    expect(calls.some((call) => call.request === "callExtension" && JSON.stringify(call.payload).includes("listDomains"))).toBe(true);
  });

  it("returns Cloudflare origin errors as responses while rejecting sender failures", async () => {
    const originWire = wireFor([], response(200, { ok: true, result: { status: 403, headers: {}, body: btoa("{}"), encoding: "base64" } }));
    await expect(createSender(originWire, "sender").request({ method: "GET", path: "/accounts" })).resolves.toMatchObject({ status: 403 });
    const failedWire = wireFor([], response(403, { ok: false, error: { code: "domain_not_approved", message: "not approved" } }));
    await expect(createSender(failedWire, "sender").request({ method: "GET", path: "/accounts" })).rejects.toMatchObject({ code: "domain_not_approved" });
  });

  it("rejects attacker-controlled paths before sending", async () => {
    const wire = wireFor([], response(200, { ok: true, result: {} }));
    await expect(createSender(wire, "sender").request({ method: "GET", path: "https://evil.example/" })).rejects.toThrow();
    expect(wire.sendRPC).not.toHaveBeenCalledWith(expect.objectContaining({ request: "callExtension" }));
  });
});
