// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { CloudflareApiConnectionBlock } from "./index.js";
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
});
