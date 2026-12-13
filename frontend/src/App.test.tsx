// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createCoreActions } from "@ezenki/deploy-commander-manager-sdk-core";
import { ManagerInvocationSection } from "@ezenki/deploy-commander-manager-sdk-react";
import { App } from "./App";

const config = { oauth: { kind: "missing" as const, message: "OAuth setup missing" } };
function fakeWire(metadata: unknown, caller: string | null) {
  const close = vi.fn();
  const calls: Array<{ request: string; payload: unknown }> = [];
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
});
