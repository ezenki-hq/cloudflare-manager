import { describe, expect, it } from "vitest";
import { issuanceReceiptKey } from "./cloudflare-api-operation";

describe("Cloudflare API issuance provenance", () => {
  it("binds a receipt key to the exact resource, connection, consumer, account and token", async () => {
    const tuple = { resourceId: "resource", connectionId: "connection", consumerManagerId: "consumer", accountId: "0123456789abcdef0123456789abcdef", tokenId: "abcdef0123456789abcdef0123456789" };
    await expect(issuanceReceiptKey(tuple)).resolves.toMatch(/^cloudflare-issued-[a-f0-9]{64}$/);
    await expect(issuanceReceiptKey({ ...tuple, tokenId: "11111111111111111111111111111111" })).resolves.not.toBe(await issuanceReceiptKey(tuple));
  });
});
