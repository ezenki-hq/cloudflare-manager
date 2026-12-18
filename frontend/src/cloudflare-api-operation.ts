export interface IssuanceReceiptTuple {
  resourceId: string;
  connectionId: string;
  consumerManagerId: string;
  accountId: string;
  tokenId: string;
}

export async function issuanceReceiptKey(tuple: IssuanceReceiptTuple): Promise<string> {
  for (const [name, value] of Object.entries(tuple)) {
    if (typeof value !== "string" || !value || value !== value.trim()) throw new TypeError(`${name} must be a nonblank string`);
  }
  const value = [tuple.resourceId, tuple.connectionId, tuple.consumerManagerId, tuple.accountId, tuple.tokenId].join(":");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `cloudflare-issued-${hex}`;
}
