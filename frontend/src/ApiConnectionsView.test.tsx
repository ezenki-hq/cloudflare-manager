// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { ApiConnectionsView } from "./ApiConnectionsView";

afterEach(cleanup);

describe("Cloudflare API connection management", () => {
  it("lists only Cloudflare API connections and leaves S3 connections out", async () => {
    const apiResource = {
      resource: { id: "api-resource", name: "Cloudflare API", type: "cloudflare-api", manager: "owner", external: true, created_at: "", updated_at: "", labels: {} },
      config: { id: "api-resource", name: "Cloudflare API", resource_type: "cloudflare-api", manager: "owner", agent: "agent", external: true, created_at: "", updated_at: "", metadata: { registrationKey: "cloudflare-api", actions: ["connect"] } },
    };
    const wire = { sendRPC: vi.fn(async ({ request }: { request: string }) => {
      if (request === "getMyResources") return { ok: true, result: { items: [apiResource.resource], total: 1, offset: 0, limit: 50 } };
      if (request === "getResource") return { ok: true, result: apiResource };
      if (request === "getConnections") return { ok: true, result: { items: [], total: 0, offset: 0, limit: 50 } };
      return { ok: false, error: { message: "not available" } };
    }) } as unknown as Wire;
    render(<ApiConnectionsView wire={wire} config={{ oauth: { kind: "missing", message: "S3 OAuth missing" }, apiOAuth: { kind: "missing", message: "API OAuth missing" } }} />);
    await waitFor(() => expect(screen.getByText("No Cloudflare API connections were found.")).toBeTruthy());
    expect(screen.queryByText("Cloudflare R2 S3")).toBeNull();
    expect(screen.getByText("API OAuth missing")).toBeTruthy();
  });
});
