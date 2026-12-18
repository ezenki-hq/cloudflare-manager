import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { buildS3Connection, type CloudflareClient, type R2Bucket } from "./cloudflare";
import type { ResolvedConnectRequest } from "./registrations";
import { createCredentialOperation, type CredentialAdapter, type CredentialOutcome, type CredentialOperation } from "./credential-operation";

export interface Selection { bucket: R2Bucket; cdnDomain?: string }
export type OperationOutcome = CredentialOutcome;
export type ConnectionOperation = CredentialOperation<Selection>;

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function publicMetadata(metadata: Record<string, unknown>): Record<string, unknown> { const { secretAccessKey: _secret, ...safe } = metadata; return safe; }
function matchesS3Config(actual: unknown, expected: Record<string, unknown>): boolean {
  if (!isRecord(actual) || typeof actual.secretAccessKey !== "string" || !actual.secretAccessKey) return false;
  const actualKeys = Object.keys(actual).filter((key) => key !== "secretAccessKey").sort();
  const expectedKeys = Object.keys(expected).sort();
  return actualKeys.length === expectedKeys.length && actualKeys.every((key, index) => key === expectedKeys[index] && actual[key] === expected[key]);
}

/** Backward-compatible S3 operation implemented through the shared recovery engine. */
export function createConnectionOperation(wire: Wire, cloudflare: CloudflareClient, request: ResolvedConnectRequest): ConnectionOperation {
  const adapter: CredentialAdapter<Selection> = {
    async prepare(selection) {
      const domains = await cloudflare.listDomains(selection.bucket);
      let cdnDomain = selection.cdnDomain;
      if (cdnDomain !== undefined && !domains.includes(cdnDomain)) return { kind: "selectionChanged", message: "The selected CDN domain is no longer active for this bucket. Review the updated domain list." };
      if (cdnDomain === undefined && domains.length === 1) cdnDomain = domains[0];
      if (cdnDomain === undefined && domains.length > 1) return { kind: "selectionChanged", message: "Choose one active CDN domain before confirming this connection." };
      if (request.options.cdnRequired && !cdnDomain) return { kind: "selectionChanged", message: "This request requires a bucket with an active CDN domain." };
      return { accountId: selection.bucket.accountId, snapshot: { bucket: selection.bucket, cdnDomain } };
    },
    async issue(prepared, tokenName) {
      const selection = prepared.snapshot as unknown as { bucket: R2Bucket; cdnDomain?: string };
      const token = await cloudflare.issueToken(selection.bucket, request.options.access, tokenName);
      try { return { tokenId: token.id, metadata: buildS3Connection(selection.bucket, token, selection.cdnDomain) as unknown as Record<string, unknown> }; }
      catch (error) { throw Object.assign(error instanceof Error ? error : new Error("Invalid Cloudflare credential response"), { tokenId: token.id, stage: "local-validation" }); }
    },
    matchesConfig: matchesS3Config,
    publicConfig: publicMetadata,
    tokenName: (id) => `dc-r2-${id}`,
    findAttemptTokens: async (accountId, tokenName) => [...await cloudflare.findAttemptTokens(accountId, tokenName)],
    revokeToken: (accountId, tokenId) => cloudflare.revokeToken(accountId, tokenId),
  };
  return createCredentialOperation(wire, { resourceId: request.resourceId, consumerManagerId: request.callingManagerId }, adapter);
}
