import { createCoreActions, type ConnectionDetail, type CreatedConnection } from "@ezenki/deploy-commander-manager-sdk-core";
import type { JSONValue, Wire } from "@ezenki/deploy-commander-installer-interface";

export type CredentialOutcome =
  | { kind: "created"; connectionId: string }
  | { kind: "selectionChanged"; message: string }
  | { kind: "failed"; message: string; retryable: true }
  | { kind: "unresolved"; attemptReference: string; message: string }
  | { kind: "cleanupFailed"; attemptReference: string; message: string };

export interface CredentialOperation<S> {
  confirm(selection: S): Promise<CredentialOutcome>;
  check(): Promise<CredentialOutcome>;
  retryCleanup(): Promise<CredentialOutcome>;
}

export interface PreparedSelection {
  accountId: string;
  snapshot: Record<string, unknown>;
}
export interface SelectionChanged { kind: "selectionChanged"; message: string }
export interface CredentialAdapter<S> {
  prepare(selection: S): Promise<PreparedSelection | SelectionChanged>;
  issue(prepared: PreparedSelection, tokenName: string): Promise<{ tokenId: string; metadata: Record<string, unknown> }>;
  matchesConfig(actual: unknown, expected: Record<string, unknown>): boolean | Promise<boolean>;
  publicConfig(metadata: Record<string, unknown>): Record<string, unknown> | Promise<Record<string, unknown>>;
  findAttemptTokens(accountId: string, tokenName: string): Promise<string[]>;
  revokeToken(accountId: string, tokenId: string): Promise<void>;
  finalizeAssigned?(connectionId: string, verifiedNonsecretState: Record<string, unknown>): Promise<void>;
  tokenName?(attemptId: string): string;
}
export interface CredentialIdentity { resourceId: string; consumerManagerId: string }

type WriteResult = { kind: "acknowledged"; connectionId: string } | { kind: "rejected" } | { kind: "invalidAcknowledgement" };
interface Attempt {
  id: string; tokenName: string; prepared: PreparedSelection; tokenId?: string; issuanceUncertain: boolean;
  expected?: Record<string, unknown>; write?: Promise<WriteResult>; writeResult?: WriteResult; dispatched: boolean;
  outcome?: CredentialOutcome; assignedConnectionId?: string; metadata?: Record<string, unknown>;
}
const PAGE_SIZE = 50, MAX_PAGES = 100, MAX_READS = 3, READ_DELAY = 150, WRITE_WAIT = 8_000;
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function labelsMatch(value: unknown, id: string): boolean { return isRecord(value) && isRecord(value.labels) && value.labels["connection-attempt"] === id; }
function safeErrorResult(message: string): CredentialOutcome { return { kind: "failed", message, retryable: true }; }
function preparedValue(value: PreparedSelection | SelectionChanged): value is PreparedSelection { return !Object.hasOwn(value, "kind"); }
function ack(attempt: Attempt): string | null { return attempt.writeResult?.kind === "acknowledged" ? attempt.writeResult.connectionId : null; }
function unresolved(attempt: Attempt): CredentialOutcome { return { kind: "unresolved", attemptReference: attempt.id, message: "Commander has not confirmed whether the connection was assigned. Check this attempt before starting another." }; }
function cleanupFailed(attempt: Attempt): CredentialOutcome { return { kind: "cleanupFailed", attemptReference: attempt.id, message: "The connection was not confirmed and the Cloudflare credential could not be revoked. Retry cleanup before trying again." }; }
function writeWait(write: Promise<WriteResult>): Promise<WriteResult | null> { return new Promise((resolve) => { const timer = setTimeout(() => resolve(null), WRITE_WAIT); write.then((result) => { clearTimeout(timer); resolve(result); }); }); }

/** Shared conservative credential assignment and recovery for all credential-bearing resources. */
export function createCredentialOperation<S>(wire: Wire, identity: CredentialIdentity, adapter: CredentialAdapter<S>): CredentialOperation<S> {
  let current: Attempt | null = null;
  let confirming: Promise<CredentialOutcome> | null = null;
  let assigning: Attempt | null = null;
  const tracked: Wire = { ...wire, sendRPC: (call) => { if (call.request === "createConnection" && assigning) assigning.dispatched = true; return wire.sendRPC(call); } };
  const core = createCoreActions(tracked);

  const validate = async (value: unknown, attempt: Attempt): Promise<string | null> => {
    if (!isRecord(value) || !isRecord(value.connection) || !isRecord(value.config)) return null;
    const c = value.connection, config = value.config;
    return typeof c.id === "string" && c.id && c.manager === identity.consumerManagerId && c.resource === identity.resourceId && c.external === true && labelsMatch(c, attempt.id) &&
      config.id === c.id && config.manager === identity.consumerManagerId && config.resource === identity.resourceId && await adapter.matchesConfig(config.metadata, attempt.expected ?? {}) ? c.id : null;
  };
  const revoke = async (attempt: Attempt, tokenId: string): Promise<CredentialOutcome> => {
    attempt.tokenId = tokenId;
    try { await adapter.revokeToken(attempt.prepared.accountId, tokenId); const out = safeErrorResult("The connection could not be assigned. The newly created Cloudflare credential was revoked; you can try again."); attempt.outcome = out; if (current === attempt) current = null; return out; }
    catch { const out = cleanupFailed(attempt); attempt.outcome = out; current = attempt; return out; }
  };
  const findAndRevoke = async (attempt: Attempt, tokenId?: string): Promise<CredentialOutcome> => {
    if (tokenId) return revoke(attempt, tokenId);
    try { const ids = await adapter.findAttemptTokens(attempt.prepared.accountId, attempt.tokenName); if (ids.length === 1) return revoke(attempt, ids[0]); } catch { /* uncertain lookup */ }
    return unresolved(attempt);
  };
  const read = async (attempt: Attempt): Promise<"empty" | { kind: "created"; connectionId: string } | "uncertain"> => {
    try {
      const rows: Array<{ id: string; manager: string; resource: string; external: boolean; labels?: Record<string, string> }> = [];
      for (let offset = 0, total = Number.POSITIVE_INFINITY, pages = 0; offset < total && pages < MAX_PAGES; pages += 1) {
        const page = await core.getConnections({ resource: identity.resourceId, manager: identity.consumerManagerId, labels: { "connection-attempt": attempt.id }, include_labels: true, limit: PAGE_SIZE, offset });
        if (page.offset !== offset || !Number.isSafeInteger(page.total) || page.total < 0 || (!page.items.length && offset < page.total)) return "uncertain";
        rows.push(...page.items); total = page.total; offset += page.items.length;
      }
      if (rows.length === 0) return "empty";
      if (rows.length !== 1) return "uncertain";
      const row = rows[0]; if (row.manager !== identity.consumerManagerId || row.resource !== identity.resourceId || row.external !== true || !labelsMatch(row, attempt.id)) return "uncertain";
      const detail: ConnectionDetail = await core.getConnection(row.id); const connectionId = await validate(detail, attempt);
      return connectionId ? { kind: "created", connectionId } : "uncertain";
    } catch { return "uncertain"; }
  };
  const finalize = async (attempt: Attempt, connectionId: string): Promise<CredentialOutcome> => {
    attempt.assignedConnectionId = connectionId;
    if (!adapter.finalizeAssigned) { const out = { kind: "created", connectionId } as const; attempt.outcome = out; return out; }
    try { await adapter.finalizeAssigned(connectionId, { ...attempt.expected, accountId: attempt.prepared.accountId, tokenId: attempt.tokenId }); const out = { kind: "created", connectionId } as const; attempt.outcome = out; return out; }
    catch { const out: CredentialOutcome = { kind: "unresolved", attemptReference: attempt.id, message: "The connection is assigned, but its verification receipt could not be saved. Check this attempt to retry verification." }; attempt.outcome = out; return out; }
  };
  const reconcile = async (attempt: Attempt): Promise<CredentialOutcome> => {
    const initialAck = ack(attempt); if (initialAck) return finalize(attempt, initialAck);
    for (let i = 0; i < MAX_READS; i += 1) {
      const before = ack(attempt); if (before) return finalize(attempt, before);
      const result = await read(attempt);
      const after = ack(attempt); if (after) return finalize(attempt, after);
      if (result !== "empty") return result === "uncertain" ? unresolved(attempt) : finalize(attempt, result.connectionId);
      if (i + 1 < MAX_READS) await new Promise((resolve) => setTimeout(resolve, READ_DELAY));
    }
    return unresolved(attempt);
  };
  const confirmOnce = async (selection: S): Promise<CredentialOutcome> => {
    let prepared: PreparedSelection | SelectionChanged;
    try { prepared = await adapter.prepare(selection); } catch { return safeErrorResult("Could not verify the selected Cloudflare permissions and resources. Retry after discovery succeeds."); }
    if (!preparedValue(prepared)) return prepared;
    const id = crypto.randomUUID();
    const attempt: Attempt = { id, tokenName: adapter.tokenName?.(id) ?? `dc-api-${id}`, prepared, dispatched: false, issuanceUncertain: false };
    current = attempt;
    let issued: { tokenId: string; metadata: Record<string, unknown> };
    try { issued = await adapter.issue(prepared, attempt.tokenName); attempt.tokenId = issued.tokenId; }
    catch (error) {
      const tokenId = isRecord(error) && typeof error.tokenId === "string" ? error.tokenId : undefined;
      const stage = isRecord(error) ? error.stage : undefined;
      const code = isRecord(error) && typeof error.code === "string" ? error.code : "";
      const status = isRecord(error) && typeof error.status === "number" ? error.status : undefined;
      const definite = stage === "permission-group-lookup" || (stage === "token-create" && (["domain_not_approved", "unauthorized", "forbidden", "invalid_destination", "invalid_request", "invalid_operation"].includes(code) || (code === "cloudflare_rejected" && status !== undefined && status >= 400 && status < 500)));
      if (definite) { current = null; return safeErrorResult("Cloudflare did not create the requested credential. Review the account permissions and authorization."); }
      attempt.issuanceUncertain = true; const out = await findAndRevoke(attempt, tokenId); attempt.outcome = out; if (out.kind !== "failed") current = attempt; return out;
    }
    attempt.metadata = issued.metadata;
    try { attempt.expected = await adapter.publicConfig(issued.metadata); }
    catch { return revoke(attempt, issued.tokenId); }
    assigning = attempt;
    try {
      const payload = { metadata: issued.metadata as unknown as JSONValue, managerId: identity.consumerManagerId, resourceId: identity.resourceId, external: true, labels: { "connection-attempt": attempt.id } };
      const write = core.createConnection(payload).then(async (result: CreatedConnection): Promise<WriteResult> => { const id = await validate(result, attempt); return id ? { kind: "acknowledged", connectionId: id } : { kind: "invalidAcknowledgement" }; }, (): WriteResult => ({ kind: "rejected" }));
      attempt.write = write; void write.then((result) => { attempt.writeResult = result; });
      attempt.metadata = undefined;
      const observed = await writeWait(write);
      if (observed?.kind === "acknowledged") { attempt.writeResult = observed; return finalize(attempt, observed.connectionId); }
      if (observed && !attempt.dispatched) return revoke(attempt, issued.tokenId);
      if (observed) attempt.writeResult = observed;
      return await reconcile(attempt);
    } catch { if (!attempt.dispatched) return revoke(attempt, issued.tokenId); return reconcile(attempt); }
    finally { assigning = null; }
  };
  return {
    confirm(selection) { if (confirming) return confirming; if (current) return Promise.resolve(current.outcome ?? unresolved(current)); const p = confirmOnce(selection); confirming = p.finally(() => { confirming = null; }); return confirming; },
    async check() {
      const attempt = current; if (!attempt) return safeErrorResult("There is no unresolved connection attempt to check.");
      if (attempt.assignedConnectionId) return finalize(attempt, attempt.assignedConnectionId);
      if (attempt.outcome?.kind === "cleanupFailed") return attempt.outcome;
      if (attempt.issuanceUncertain) { const out = await findAndRevoke(attempt, attempt.tokenId); attempt.outcome = out; if (out.kind === "failed") current = null; return out; }
      const out = await reconcile(attempt); attempt.outcome = out; return out;
    },
    async retryCleanup() { const attempt = current; if (!attempt || attempt.outcome?.kind !== "cleanupFailed" || !attempt.tokenId) return safeErrorResult("There is no confirmed cleanup to retry."); return revoke(attempt, attempt.tokenId); },
  };
}
