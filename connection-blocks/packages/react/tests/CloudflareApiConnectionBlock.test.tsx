// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach } from "vitest";
import { useState } from "react";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { CloudflareApiConnectionBlock } from "../src/index.js";
const calls: any[] = []; const wire = { sendRPC: async (call: any) => { calls.push(call); if (call.request === "getManager") return { ok: true, result: "consumer" }; const item = { id: "resource-1", name: "Cloudflare API", type: "cloudflare-api", manager: "owner", external: true, created_at: "", updated_at: "" }; return { ok: true, result: { items: call.request === "getResources" ? [item] : [], total: call.request === "getResources" ? 1 : 0, limit: 50, offset: call.payload.offset ?? 0 } }; } } as unknown as Wire;
afterEach(cleanup);
describe("React Cloudflare API connection block", () => {
  it("renders the editable request form when request is omitted", () => {
    render(<CloudflareApiConnectionBlock wire={wire} data={{ connectionIds: [] }} onDataChange={() => {}} />);
    expect(screen.getByLabelText("Permission group name")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create Cloudflare API connection" })).toBeTruthy();
  });
  it("shows manager supplied request as read-only", async () => {
    render(<CloudflareApiConnectionBlock wire={wire} data={{ connectionIds: [] }} onDataChange={() => {}} request={{ policies: [{ permissionGroups: [{ name: "DNS Read" }], scope: { type: "account" } }] }} />);
    const summary = await screen.findByRole("region", { name: "Requested Cloudflare API permissions" }); expect(summary.textContent).toContain("DNS Read");
    expect(screen.queryByLabelText("Permission group name")).toBeNull();
  });
  it("keeps invalid supplied settings out of user-edit mode", async () => {
    render(<CloudflareApiConnectionBlock wire={wire} data={{ connectionIds: [] }} onDataChange={() => {}} request={{ policies: [] }} />);
    expect(await screen.findByText("Manager supplied an invalid Cloudflare API request")).toBeTruthy();
    expect(screen.queryByLabelText("Permission group name")).toBeNull();
  });
  it("emits a verified created ID and Remove clears only the controlled selection", async () => {
    const resource = { id: "resource-1", name: "Cloudflare API", type: "cloudflare-api", manager: "owner", external: true, created_at: "", updated_at: "" };
    const connection = { id: "connection-1", resource: resource.id, manager: "consumer", external: true, created_at: "", updated_at: "" };
    const accountId = "0123456789abcdef0123456789abcdef";
    const credential = { version: 1, apiToken: "private-token", tokenId: accountId, accountId, policies: [{ effect: "allow", permission_groups: [{ id: accountId, name: "Account Reader" }], resources: { [`com.cloudflare.api.account.${accountId}`]: "*" } }], authorizedResources: [{ type: "account", accountId }], expiresAt: null };
    let created = false;
    const startInterface = vi.fn(async () => { created = true; return { close: Promise.resolve({ manager: "owner", ok: true, result: { kind: "created", resourceId: resource.id, connectionId: connection.id } }) }; });
    const actionWire = { sendRPC: async ({ request, payload }: any) => {
      if (request === "getManager") return { ok: true, result: "consumer" };
      if (request === "getResources") return { ok: true, result: { items: [resource], total: 1, limit: 50, offset: payload.offset ?? 0 } };
      if (request === "getConnections") return { ok: true, result: { items: created ? [connection] : [], total: created ? 1 : 0, limit: 50, offset: payload.offset ?? 0 } };
      if (request === "getConnection") return { ok: true, result: { connection, config: { ...connection, metadata: credential } } };
      if (request === "getResource") return { ok: true, result: { resource, config: { id: resource.id, manager: resource.manager, metadata: {} } } };
      throw new Error(`Unexpected RPC ${request}`);
    }, startInterface } as unknown as Wire;
    const changes = vi.fn();
    function Controlled() {
      const [data, setData] = useState<{ connectionIds: readonly string[] }>({ connectionIds: [] });
      return <CloudflareApiConnectionBlock wire={actionWire} data={data} onDataChange={(next) => { changes(next); setData(next); }} />;
    }
    render(<Controlled />);
    await fireEvent.change(screen.getByLabelText("Permission group name"), { target: { value: "DNS Read" } });
    const create = screen.getByRole("button", { name: "Create Cloudflare API connection" });
    await waitFor(() => expect((create as HTMLButtonElement).disabled).toBe(false));
    await fireEvent.click(create);
    await waitFor(() => expect(changes).toHaveBeenCalledWith({ connectionIds: ["connection-1"] }));
    expect(startInterface).toHaveBeenCalledOnce();
    await fireEvent.click(await screen.findByRole("button", { name: "Remove connection-1" }));
    await waitFor(() => expect(changes).toHaveBeenLastCalledWith({ connectionIds: [] }));
  });
});
