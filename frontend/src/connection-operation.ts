import { createCoreActions, type ConnectionDetail, type CreatedConnection } from "@ezenki/deploy-commander-manager-sdk-core";
import type { JSONValue, Wire } from "@ezenki/deploy-commander-installer-interface";
import { buildS3Connection, type CloudflareClient, type R2Bucket } from "./cloudflare";
import type { ResolvedConnectRequest } from "./registrations";

export interface Selection {
  bucket: R2Bucket;
  cdnDomain?: string;
}

export type OperationOutcome =
  | { kind: "created"; connectionId: string }
  | { kind: "selectionChanged"; message: string }
  | { kind: "failed"; message: string; retryable: true }
  | { kind: "unresolved"; attemptReference: string; message: string }
  | { kind: "cleanupFailed"; attemptReference: string; message: string };

export interface ConnectionOperation {
  confirm(selection: Selection): Promise<OperationOutcome>;
  check(): Promise<OperationOutcome>;
  retryCleanup(): Promise<OperationOutcome>;
}

type WriteResult =
  | { kind: "acknowledged"; connectionId: string }
  | { kind: "rejected" }
  | { kind: "invalidAcknowledgement" };

interface Attempt {
  id: string;
  tokenName: string;
  bucket: R2Bucket;
  tokenId?: string;
  issuanceUncertain?: boolean;
  accessKeyId?: string;
  expectedMetadata?: Record<string, unknown>;
  write?: Promise<WriteResult>;
  writeResult?: WriteResult;
  dispatched: boolean;
  outcome?: OperationOutcome;
}

const PAGE_SIZE = 50;
const MAX_PAGES = 100;
const MAX_RECONCILIATION_READS = 3;
const RECONCILIATION_DELAY_MS = 150;
const WRITE_OBSERVATION_MS = 8_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function publicMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  const { secretAccessKey: _secretAccessKey, ...safe } = metadata;
  return safe;
}

function hasExpectedMetadata(value: unknown, expected: Record<string, unknown>): boolean {
  if (!isRecord(value) || typeof value.secretAccessKey !== "string" || value.secretAccessKey.length === 0) return false;
  const expectedKeys = Object.keys(expected).sort();
  const actualKeys = Object.keys(value).sort();
  if (actualKeys.length !== expectedKeys.length + 1 ||
    actualKeys.some((key) => key !== "secretAccessKey" && !expectedKeys.includes(key))) return false;
  return expectedKeys.every((key) => value[key] === expected[key]);
}

function hasAttemptLabel(value: unknown, attemptId: string): boolean {
  return isRecord(value) && isRecord(value.labels) && value.labels["connection-attempt"] === attemptId;
}

function acknowledgementId(value: unknown, request: ResolvedConnectRequest, attempt: Attempt): string | null {
  if (!isRecord(value) || !isRecord(value.connection) || !isRecord(value.config)) return null;
  const connection = value.connection;
  const config = value.config;
  if (typeof connection.id !== "string" || !connection.id || connection.manager !== request.callingManagerId ||
    connection.resource !== request.resourceId || connection.external !== true || !hasAttemptLabel(connection, attempt.id) ||
    config.id !== connection.id || config.manager !== request.callingManagerId || config.resource !== request.resourceId ||
    !hasExpectedMetadata(config.metadata, attempt.expectedMetadata ?? {})) return null;
  return connection.id;
}

function detailMatches(detail: ConnectionDetail, request: ResolvedConnectRequest, attempt: Attempt): boolean {
  const connection = detail.connection;
  const config = detail.config;
  return connection.id.length > 0 && connection.manager === request.callingManagerId &&
    connection.resource === request.resourceId && connection.external === true && hasAttemptLabel(connection, attempt.id) &&
    config.id === connection.id && config.manager === request.callingManagerId && config.resource === request.resourceId &&
    hasExpectedMetadata(config.metadata, attempt.expectedMetadata ?? {});
}

function attemptReference(attempt: Attempt): string {
  return attempt.id;
}

function unresolved(attempt: Attempt): OperationOutcome {
  return {
    kind: "unresolved",
    attemptReference: attemptReference(attempt),
    message: "Commander has not confirmed whether the connection was assigned. Check this attempt before starting another.",
  };
}

function acknowledgedOutcome(attempt: Attempt): OperationOutcome | null {
  const result = attempt.writeResult;
  return result?.kind === "acknowledged" ? { kind: "created", connectionId: result.connectionId } : null;
}

function cleanupFailed(attempt: Attempt): OperationOutcome {
  return {
    kind: "cleanupFailed",
    attemptReference: attemptReference(attempt),
    message: "The connection was not confirmed and the Cloudflare credential could not be revoked. Retry cleanup before trying again.",
  };
}

function stageOf(error: unknown): string | undefined {
  return isRecord(error) && typeof error.stage === "string" ? error.stage : undefined;
}

function codeOf(error: unknown): string | undefined {
  return isRecord(error) && typeof error.code === "string" ? error.code : undefined;
}

function statusOf(error: unknown): number | undefined {
  return isRecord(error) && typeof error.status === "number" ? error.status : undefined;
}

function tokenIdOf(error: unknown): string | undefined {
  return isRecord(error) && typeof error.tokenId === "string" && error.tokenId ? error.tokenId : undefined;
}

function isDefinitelyNoToken(error: unknown): boolean {
  const stage = stageOf(error);
  const code = codeOf(error);
  const status = statusOf(error);
  if (stage === "permission-group-lookup") return true;
  if (stage !== "token-create") return false;
  if (["domain_not_approved", "unauthorized", "forbidden", "invalid_destination", "invalid_request", "invalid_operation"].includes(code ?? "")) return true;
  return code === "cloudflare_rejected" && status !== undefined && status >= 400 && status < 500;
}

function waitForWrite(write: Promise<WriteResult>, timeout: number): Promise<WriteResult | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeout);
    write.then((result) => {
      clearTimeout(timer);
      resolve(result);
    });
  });
}

export function createConnectionOperation(
  wire: Wire,
  cloudflare: CloudflareClient,
  request: ResolvedConnectRequest,
): ConnectionOperation {
  let current: Attempt | null = null;
  let confirmation: Promise<OperationOutcome> | null = null;
  let assignmentAttempt: Attempt | null = null;
  const trackedWire: Wire = {
    ...wire,
    sendRPC: (call) => {
      if (call.request === "createConnection" && assignmentAttempt) assignmentAttempt.dispatched = true;
      return wire.sendRPC(call);
    },
  };
  const core = createCoreActions(trackedWire);

  async function revoke(attempt: Attempt, tokenId: string): Promise<OperationOutcome> {
    attempt.tokenId = tokenId;
    try {
      await cloudflare.revokeToken(attempt.bucket.accountId, tokenId);
      const outcome: OperationOutcome = { kind: "failed", message: "The connection could not be assigned. The newly created Cloudflare credential was revoked; you can try again.", retryable: true };
      attempt.outcome = outcome;
      if (current === attempt) current = null;
      return outcome;
    } catch {
      const outcome = cleanupFailed(attempt);
      attempt.outcome = outcome;
      current = attempt;
      return outcome;
    }
  }

  async function findAndRevoke(attempt: Attempt, knownTokenId?: string): Promise<OperationOutcome> {
    if (knownTokenId) return revoke(attempt, knownTokenId);
    try {
      const matches = await cloudflare.findAttemptTokens(attempt.bucket.accountId, attempt.tokenName);
      if (matches.length === 1) return revoke(attempt, matches[0]);
      return unresolved(attempt);
    } catch {
      return unresolved(attempt);
    }
  }

  async function readAttemptConnections(attempt: Attempt): Promise<"empty" | { kind: "created"; connectionId: string } | "uncertain"> {
    try {
      const rows: Array<{ id: string; manager: string; resource: string; external: boolean; labels?: Record<string, string> }> = [];
      let total = Number.POSITIVE_INFINITY;
      for (let offset = 0, pageCount = 0; offset < total && pageCount < MAX_PAGES; pageCount += 1) {
        const page = await core.getConnections({
          resource: request.resourceId,
          manager: request.callingManagerId,
          labels: { "connection-attempt": attempt.id },
          include_labels: true,
          limit: PAGE_SIZE,
          offset,
        });
        if (page.offset !== offset || !Number.isSafeInteger(page.total) || page.total < 0 || (page.items.length === 0 && offset < page.total)) return "uncertain";
        rows.push(...page.items);
        total = page.total;
        offset += page.items.length;
      }
      if (rows.length === 0) return "empty";
      if (rows.length !== 1) return "uncertain";
      const row = rows[0];
      if (row.manager !== request.callingManagerId || row.resource !== request.resourceId || row.external !== true || !hasAttemptLabel(row, attempt.id)) return "uncertain";
      const detail = await core.getConnection(row.id);
      if (!detailMatches(detail, request, attempt)) return "uncertain";
      return { kind: "created", connectionId: row.id };
    } catch {
      return "uncertain";
    }
  }

  async function reconcile(attempt: Attempt): Promise<OperationOutcome> {
    const initialAck = acknowledgedOutcome(attempt);
    if (initialAck) return initialAck;
    for (let read = 0; read < MAX_RECONCILIATION_READS; read += 1) {
      const beforeReadAck = acknowledgedOutcome(attempt);
      if (beforeReadAck) return beforeReadAck;
      const result = await readAttemptConnections(attempt);
      const afterReadAck = acknowledgedOutcome(attempt);
      if (afterReadAck) return afterReadAck;
      if (result !== "empty") {
        if (result !== "uncertain") {
          attempt.outcome = result;
          return result;
        }
        return unresolved(attempt);
      }
      if (read + 1 < MAX_RECONCILIATION_READS) await new Promise((resolve) => setTimeout(resolve, RECONCILIATION_DELAY_MS));
    }
    return unresolved(attempt);
  }

  async function confirmOnce(selection: Selection): Promise<OperationOutcome> {
    let domains: readonly string[];
    try {
      domains = await cloudflare.listDomains(selection.bucket);
    } catch {
      return { kind: "failed", message: "Could not verify the selected bucket's active CDN domains. Retry after discovery succeeds.", retryable: true };
    }
    let cdnDomain = selection.cdnDomain;
    if (cdnDomain !== undefined && !domains.includes(cdnDomain)) {
      return { kind: "selectionChanged", message: "The selected CDN domain is no longer active for this bucket. Review the updated domain list." };
    }
    if (cdnDomain === undefined && domains.length === 1) cdnDomain = domains[0];
    if (cdnDomain === undefined && domains.length > 1) {
      return { kind: "selectionChanged", message: "Choose one active CDN domain before confirming this connection." };
    }
    if (request.options.cdnRequired && !cdnDomain) {
      return { kind: "selectionChanged", message: "This request requires a bucket with an active CDN domain." };
    }

    const id = crypto.randomUUID();
    const attempt: Attempt = {
      id,
      tokenName: `dc-r2-${id}`,
      bucket: selection.bucket,
      dispatched: false,
    };
    current = attempt;
    let issuedToken;
    try {
      issuedToken = await cloudflare.issueToken(selection.bucket, request.options.access, attempt.tokenName);
      attempt.tokenId = issuedToken.id;
    } catch (error) {
      if (isDefinitelyNoToken(error)) {
        current = null;
        return { kind: "failed", message: "Cloudflare did not create the requested bucket credential. Review the account's token permissions and OAuth access.", retryable: true };
      }
      attempt.issuanceUncertain = true;
      const recovered = await findAndRevoke(attempt, tokenIdOf(error));
      attempt.outcome = recovered;
      if (recovered.kind === "unresolved" || recovered.kind === "cleanupFailed") current = attempt;
      return recovered;
    }

    let metadata: Record<string, unknown>;
    try {
      metadata = buildS3Connection(selection.bucket, issuedToken, cdnDomain) as unknown as Record<string, unknown>;
      attempt.accessKeyId = issuedToken.accessKeyId;
      attempt.expectedMetadata = publicMetadata(metadata);
    } catch {
      return revoke(attempt, issuedToken.id);
    }

    assignmentAttempt = attempt;
    try {
      const payload = {
        metadata: metadata as unknown as JSONValue,
        managerId: request.callingManagerId,
        resourceId: request.resourceId,
        external: true,
        labels: { "connection-attempt": id },
      };
      const write = core.createConnection(payload).then((result: CreatedConnection): WriteResult => {
        const connectionId = acknowledgementId(result, request, attempt);
        return connectionId ? { kind: "acknowledged", connectionId } : { kind: "invalidAcknowledgement" };
      }, (): WriteResult => ({ kind: "rejected" }));
      attempt.write = write;
      void write.then((result) => { attempt.writeResult = result; });
      // After dispatch, the operation retains only nonsecret correlation data and the SDK's pending write.
      metadata = {};
      const observed = await waitForWrite(write, WRITE_OBSERVATION_MS);
      if (observed?.kind === "acknowledged") {
        const outcome: OperationOutcome = { kind: "created", connectionId: observed.connectionId };
        attempt.outcome = outcome;
        return outcome;
      }
      if (observed?.kind === "rejected" && !attempt.dispatched) return revoke(attempt, issuedToken.id);
      if (observed?.kind === "invalidAcknowledgement" && !attempt.dispatched) return revoke(attempt, issuedToken.id);
      if (observed) attempt.writeResult = observed;
      const outcome = await reconcile(attempt);
      attempt.outcome = outcome;
      return outcome;
    } catch {
      if (!attempt.dispatched) return revoke(attempt, issuedToken.id);
      const outcome = await reconcile(attempt);
      attempt.outcome = outcome;
      return outcome;
    } finally {
      assignmentAttempt = null;
    }
  }

  return {
    confirm(selection) {
      if (confirmation) return confirmation;
      if (current?.outcome?.kind === "created") return Promise.resolve(current.outcome);
      if (current) return Promise.resolve(current.outcome ?? unresolved(current));
      const pending = confirmOnce(selection);
      confirmation = pending.finally(() => { confirmation = null; });
      return confirmation;
    },
    async check() {
      const attempt = current;
      if (!attempt) return { kind: "failed", message: "There is no unresolved connection attempt to check.", retryable: true };
      if (attempt.outcome?.kind === "created" || attempt.outcome?.kind === "cleanupFailed") return attempt.outcome;
      if (attempt.outcome?.kind === "failed") return attempt.outcome;
      if (attempt.issuanceUncertain) {
        const outcome = await findAndRevoke(attempt, attempt.tokenId);
        attempt.outcome = outcome;
        if (outcome.kind === "failed") current = null;
        return outcome;
      }
      const outcome = await reconcile(attempt);
      attempt.outcome = outcome;
      return outcome;
    },
    async retryCleanup() {
      const attempt = current;
      if (!attempt || attempt.outcome?.kind !== "cleanupFailed" || !attempt.tokenId) {
        return { kind: "failed", message: "There is no confirmed cleanup to retry.", retryable: true };
      }
      return revoke(attempt, attempt.tokenId);
    },
  };
}
