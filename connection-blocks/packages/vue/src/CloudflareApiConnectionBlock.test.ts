import { describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import CloudflareApiConnectionBlock from "./CloudflareApiConnectionBlock.vue";
const wire = { sendRPC: async ({ request, payload }: any) => ({ ok: true, result: request === "getManager" ? "consumer" : { items: [], total: 0, limit: 50, offset: payload.offset ?? 0 } }) } as unknown as Wire;
describe("Vue Cloudflare API connection block", () => {
  it("renders user request form when request is omitted", () => {
    const wrapper = mount(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] } } });
    expect(wrapper.get('[aria-label="Permission group name"]')).toBeTruthy();
  });
  it("keeps malformed supplied request out of edit mode", async () => {
    const wrapper = mount(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, request: { policies: [] } } });
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain("Manager supplied an invalid Cloudflare API request");
    expect(wrapper.find("[aria-label=\"Permission group name\"]").exists()).toBe(false);
  });
  it("renders a supplied request read-only", () => {
    const wrapper = mount(CloudflareApiConnectionBlock, { props: { wire, data: { connectionIds: [] }, request: { policies: [{ permissionGroups: [{ name: "DNS Read" }], scope: { type: "account" } }] } } });
    expect(wrapper.text()).toContain("DNS Read");
    expect(wrapper.find('[aria-label="Permission group name"]').exists()).toBe(false);
  });
  it("sends the edited request to the owner and keeps the draft after cancellation", async () => {
    const resource = { id: "resource-1", name: "Cloudflare API", type: "cloudflare-api", manager: "owner", external: true, created_at: "", updated_at: "" };
    const startInterface = vi.fn(async (_input: any) => ({ close: Promise.resolve({ manager: "owner", ok: true, result: { kind: "cancelled" } }) }));
    const actionWire = { sendRPC: async ({ request, payload }: any) => ({ ok: true, result: request === "getManager" ? "consumer" : { items: request === "getResources" ? [resource] : [], total: request === "getResources" ? 1 : 0, limit: 50, offset: payload.offset ?? 0 } }), startInterface } as unknown as Wire;
    const wrapper = mount(CloudflareApiConnectionBlock, { props: { wire: actionWire, data: { connectionIds: [] } } });
    const input = wrapper.get('[aria-label="Permission group name"]');
    await input.setValue("DNS Read");
    await wrapper.findAll("button").find((button) => button.text() === "Add policy")?.trigger("click");
    await flushPromises();
    const groups = wrapper.findAll('[aria-label="Permission group name"]');
    await groups[1].setValue("R2 Write");
    const scopes = wrapper.findAll('[aria-label="Scope"]');
    await scopes[1].setValue("r2-bucket");
    await wrapper.get('[aria-label="Scope selection"]').setValue("exact");
    await wrapper.get('[aria-label="Bucket name"]').setValue("archive");
    await wrapper.get('[aria-label="Jurisdiction"]').setValue("eu");
    await flushPromises();
    const button = wrapper.findAll("button").find((item) => item.text() === "Create Cloudflare API connection");
    expect(button?.attributes("disabled")).toBeUndefined();
    await button?.trigger("click"); await flushPromises();
    expect(startInterface).toHaveBeenCalledOnce();
    expect(startInterface.mock.calls[0][0].metadata.metadata.policies).toEqual([
      { permissionGroups: [{ name: "DNS Read" }], scope: { type: "account" } },
      { permissionGroups: [{ name: "R2 Write" }], scope: { type: "r2-bucket", buckets: [{ name: "archive", jurisdiction: "eu" }] } },
    ]);
    expect((input.element as HTMLInputElement).value).toBe("DNS Read");
    expect(wrapper.emitted("data-change")).toBeUndefined();
    wrapper.unmount();
  });
});
