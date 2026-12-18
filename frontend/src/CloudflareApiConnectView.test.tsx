// @vitest-environment jsdom
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { CloudflareApiConnectView } from "./CloudflareApiConnectView";

afterEach(cleanup);

describe("Cloudflare API connect view request boundary", () => {
  it("rejects malformed API metadata before discovering extensions", async () => {
    const calls: string[] = [];
    const wire = { sendRPC: vi.fn(async ({ request }: { request: string }) => {
      calls.push(request);
      if (request === "getManager") return { ok: true, result: "cloudflare-manager" };
      if (request === "getCallingManager") return { ok: true, result: "consumer" };
      if (request === "getResource") return { ok: true, result: {
        resource: { id: "api-resource", name: "Cloudflare API", type: "cloudflare-api", manager: "cloudflare-manager", external: true, labels: {} },
        config: { id: "api-resource", manager: "cloudflare-manager", metadata: { registrationKey: "cloudflare-api", actions: ["connect"] } },
      } };
      return { ok: false, error: { message: "unexpected" } };
    }) } as unknown as Wire;
    const fail = vi.fn();
    render(<CloudflareApiConnectView wire={wire} request={{ action: "connect", resource: "api-resource", metadata: { policies: [] } }} callingManagerId="consumer" config={{ oauth: { kind: "missing", message: "S3 OAuth missing" }, apiOAuth: { kind: "missing", message: "API OAuth missing" } }} complete={vi.fn()} fail={fail} />);
    await waitFor(() => expect(fail).toHaveBeenCalledOnce());
    expect(calls).not.toContain("getExtensions");
    expect(calls).not.toContain("callExtension");
  });
});
