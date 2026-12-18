import { createCoreActions, type StartRunConfig } from "@ezenki/deploy-commander-manager-sdk-core";
import { RPC, STATUS_DONE, STATUS_FAILED, STATUS_QUEUED, STATUS_RUNNING, type Wire } from "@ezenki/deploy-commander-installer-interface";
import type { OAuthAuthorization } from "./oauth";
import { parseCloudflareApiConnection } from "./cloudflare-api-contracts";
import { issuanceReceiptKey } from "./cloudflare-api-operation";
import script from "./revocation-command.py?raw";

export interface RevocationTarget { resourceId: string; connectionId: string; consumerManagerId: string; accountId: string; tokenId: string }
export type RevocationOutcome =
  | { kind: "pending"; runId: string }
  | { kind: "success"; connectionId: string }
  | { kind: "failed"; runId?: string; message: string }
  | { kind: "unresolved"; runId?: string; message: string };
export interface RevocationOperation { start(target: RevocationTarget): Promise<RevocationOutcome>; check(target: RevocationTarget): Promise<RevocationOutcome> }

const RECORD_KEY = "registrationKey";
const ISSUED_TOKEN_ID = /^[a-f\d]{32}$/i;
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-[1-8][a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const REVOKE_PREFIX = "cloudflare-revoke-";
const RUN_LABELS = { "cloudflare-revocation": "api-token" } as const;

async function tupleKey(prefix: string, values: string[]): Promise<string> {
  if (values.some((value) => !value || value !== value.trim())) throw new TypeError("Receipt tuple fields must be nonblank");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(values.join(":")));
  const hash = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}${hash}`;
}
export function revocationReceiptKey(target: RevocationTarget): Promise<string> {
  return tupleKey("cloudflare-revoked-", [target.resourceId, target.connectionId, target.consumerManagerId, target.accountId, target.tokenId]);
}

async function ownsKey(wire: Wire, kind: "resource" | "connection", id: string, key: string): Promise<boolean> {
  const keys = await RPC.SetupRPCCaller(wire).getSecretKeys(kind, id);
  return keys.some((item) => item.key === key);
}

export async function loadRevocationTarget(wire: Wire, resourceId: string, connectionId: string): Promise<RevocationTarget> {
  const [managerId, detail, owned] = await Promise.all([
    RPC.SetupRPCCaller(wire).getManager(), createCoreActions(wire).getConnection(connectionId), createCoreActions(wire).getMyResource(resourceId),
  ]);
  const resourceMetadata = owned.config.metadata;
  if (!resourceMetadata || typeof resourceMetadata !== "object" || Array.isArray(resourceMetadata) ||
    owned.resource.id !== resourceId || owned.config.id !== resourceId || owned.resource.manager !== managerId || owned.config.manager !== managerId ||
    owned.resource.type !== "cloudflare-api" || owned.resource.external !== true || (resourceMetadata as Record<string, unknown>)[RECORD_KEY] !== "cloudflare-api") throw new Error("Cloudflare API resource ownership could not be verified");
  const connection = detail.connection;
  if (connection.id !== connectionId || connection.resource !== resourceId || connection.manager === managerId || connection.external !== true || detail.config.id !== connectionId || detail.config.resource !== resourceId || detail.config.manager !== connection.manager) throw new Error("Connection ownership could not be verified");
  const config = parseCloudflareApiConnection(detail.config.metadata);
  const target: RevocationTarget = { resourceId, connectionId, consumerManagerId: connection.manager, accountId: config.accountId, tokenId: config.tokenId };
  const receipt = await issuanceReceiptKey(target);
  if (!await ownsKey(wire, "resource", resourceId, receipt)) throw new Error("Protected Cloudflare issuance provenance is missing");
  return target;
}

export async function buildRevocationRun(target: RevocationTarget, authorization: string, removalOnly: boolean): Promise<StartRunConfig> {
  if (!UUID.test(target.connectionId) || !UUID.test(target.resourceId) || !target.consumerManagerId.trim()) throw new TypeError("Revocation target identifiers are invalid");
  if (!ISSUED_TOKEN_ID.test(target.accountId) || !ISSUED_TOKEN_ID.test(target.tokenId)) throw new TypeError("Revocation IDs are invalid");
  const common = { remove: [{ id: target.connectionId, resource: { id: target.resourceId } }] };
  if (removalOnly) return { action: "deploy", sub_queue: `${REVOKE_PREFIX}${target.connectionId}`, target: { kind: "connection", id: target.connectionId }, labels: { ...RUN_LABELS, "cloudflare-revoke-connection": target.connectionId }, metadata: { connections: common } };
  if (!authorization.trim()) throw new TypeError("Cloudflare revocation authorization is required");
  const receipt = await revocationReceiptKey(target);
  return {
    action: "deploy", sub_queue: `${REVOKE_PREFIX}${target.connectionId}`,
    target: { kind: "connection", id: target.connectionId },
    labels: { ...RUN_LABELS, "cloudflare-revoke-connection": target.connectionId },
    secrets: { CLOUDFLARE_AUTHORIZATION: authorization },
    metadata: {
      values_version: 1,
      config_maps: { "cloudflare-revocation": { "revoke.py": script } },
      services: {
        "cloudflare-token-revoke": {
          image: "python:3.14-alpine", role: "runner", command: ["python", "/run/revocation/revoke.py"],
          config_maps: [{ name: "cloudflare-revocation", mount_path: "/run/revocation" }],
          environment: {
            CLOUDFLARE_API_TOKEN: "[[secret:run:CLOUDFLARE_AUTHORIZATION]]",
            CLOUDFLARE_ACCOUNT_ID: target.accountId,
            CLOUDFLARE_TOKEN_ID: target.tokenId,
          }, stream_output: false,
        },
        "cloudflare-revocation-receipt": {
          image: "python:3.14-alpine", role: "runner", command: ["python", "-c", "pass"], depends_on: ["cloudflare-token-revoke"], stream_output: false,
          save_secrets: [{ owner: { kind: "resource", id: target.resourceId }, key: receipt, value: "1" }],
        },
      },
      connections: common,
    },
  };
}

interface Attempt { target: RevocationTarget; runId?: string; attemptId: string; outcome: RevocationOutcome }
export function createRevocationOperation(wire: Wire, oauth: OAuthAuthorization): RevocationOperation {
  const core = createCoreActions(wire), caller = RPC.SetupRPCCaller(wire), checked = RPC.SetupCheckedRPCCaller(wire);
  const attempts = new Map<string, Attempt>();
  async function hasReceipt(target: RevocationTarget): Promise<boolean> { return ownsKey(wire, "resource", target.resourceId, await revocationReceiptKey(target)); }
  async function runAttempt(target: RevocationTarget, attemptId: string): Promise<Attempt | null> {
    const queue = `${REVOKE_PREFIX}${target.connectionId}`;
    const run = await caller.getLatestRun({ target_kind: "connection", target_id: target.connectionId, include_labels: true, labels: { ...RUN_LABELS, "cloudflare-revoke-connection": target.connectionId, "cloudflare-revoke-attempt": attemptId } });
    if (!run || run.sub_queue !== queue || run.target_kind !== "connection" || run.target_id !== target.connectionId || run.labels?.["cloudflare-revoke-attempt"] !== attemptId) return null;
    return { target, attemptId, runId: run.id, outcome: { kind: "pending", runId: run.id } };
  }
  async function removeOnly(target: RevocationTarget): Promise<RevocationOutcome> {
    try {
      const current = await loadRevocationTarget(wire, target.resourceId, target.connectionId);
      if (canonicalTarget(current) !== canonicalTarget(target)) return { kind: "unresolved", message: "The connection changed after token revocation. Verify provenance before removing it." };
    } catch { return { kind: "unresolved", message: "Current connection ownership and issuance provenance could not be reverified. Keep the connection." }; }
    if (!await hasReceipt(target)) return { kind: "unresolved", message: "Cloudflare revocation has no protected completion receipt. Keep the connection and reconcile manually." };
    const id = crypto.randomUUID();
    const attempt: Attempt = { target, attemptId: id, outcome: { kind: "unresolved", message: "The connection removal run was not confirmed. Check this attempt before retrying." } };
    attempts.set(target.connectionId, attempt);
    try {
      const run = await core.startRun({ ...await buildRevocationRun(target, "", true), labels: { ...RUN_LABELS, "cloudflare-revoke-connection": target.connectionId, "cloudflare-revoke-attempt": id } });
      attempt.runId = run.id; attempt.outcome = { kind: "pending", runId: run.id }; return attempt.outcome;
    } catch {
      try { const found = await runAttempt(target, id); if (found) { attempts.set(target.connectionId, found); return found.outcome; } } catch { /* retain unresolved attempt */ }
      return attempt.outcome;
    }
  }
  return {
    async start(target) {
      const verified = await loadRevocationTarget(wire, target.resourceId, target.connectionId);
      if (canonicalTarget(verified) !== canonicalTarget(target)) return { kind: "unresolved", message: "The selected connection changed. Reload the connection list before revoking." };
      const known = attempts.get(target.connectionId); if (known) return known.outcome;
      if (await hasReceipt(target)) return removeOnly(target);
      const authorization = await oauth.accessToken();
      const id = crypto.randomUUID();
      const config = await buildRevocationRun(target, authorization, false);
      const labeled: StartRunConfig = { ...config, labels: { ...RUN_LABELS, "cloudflare-revoke-connection": target.connectionId, "cloudflare-revoke-attempt": id } };
      const attempt: Attempt = { target, attemptId: id, outcome: { kind: "unresolved", message: "The runner start response was not confirmed. Check the queued revocation before retrying." } }; attempts.set(target.connectionId, attempt);
      try { const result = await core.startRun(labeled); attempt.runId = result.id; attempt.outcome = { kind: "pending", runId: result.id }; return attempt.outcome; }
      catch {
        try { const found = await runAttempt(target, id); if (found) { attempts.set(target.connectionId, found); return found.outcome; } } catch { /* preserve locked attempt */ }
        return attempt.outcome;
      }
    },
    async check(target) {
      let attempt = attempts.get(target.connectionId);
      if (!attempt) {
        try { const run = await caller.getLatestRun({ target_kind: "connection", target_id: target.connectionId, include_labels: true, labels: { ...RUN_LABELS, "cloudflare-revoke-connection": target.connectionId } });
          if (!run || run.sub_queue !== `${REVOKE_PREFIX}${target.connectionId}` || run.target_id !== target.connectionId || !run.labels?.["cloudflare-revoke-attempt"]) return { kind: "unresolved", message: "No matching Cloudflare revocation run could be verified." };
          attempt = { target, attemptId: run.labels["cloudflare-revoke-attempt"], runId: run.id, outcome: { kind: "pending", runId: run.id } }; attempts.set(target.connectionId, attempt);
        } catch { return { kind: "unresolved", message: "Cloudflare revocation status could not be checked." }; }
      }
      if (!attempt.runId) {
        try { const found = await runAttempt(attempt.target, attempt.attemptId); if (!found) return attempt.outcome; attempt = found; attempts.set(target.connectionId, found); }
        catch { return attempt.outcome; }
      }
      if (!attempt.runId) return attempt.outcome;
      try {
        const result = await checked.getRun(attempt.runId, { include_labels: true });
        const run = result.run;
        if (run.id !== attempt.runId || run.target_id !== target.connectionId || run.labels?.["cloudflare-revoke-attempt"] !== attempt.attemptId) return { kind: "unresolved", runId: attempt.runId, message: "The run does not match this revocation attempt." };
        if (run.status === STATUS_QUEUED || run.status === STATUS_RUNNING) return { kind: "pending", runId: run.id };
        const receipt = await hasReceipt(target);
        if (run.status === STATUS_FAILED) return receipt ? await removeOnly(target) : { kind: "unresolved", runId: run.id, message: "The runner failed before protected revocation completion was recorded. Keep the connection and investigate." };
        if (run.status !== STATUS_DONE || !receipt) return { kind: "unresolved", runId: run.id, message: "The runner did not provide verified Cloudflare revocation completion." };
        try { await core.getConnection(target.connectionId); return await removeOnly(target); }
        catch { return { kind: "success", connectionId: target.connectionId }; }
      } catch { return { kind: "unresolved", runId: attempt.runId, message: "Cloudflare revocation status could not be checked." }; }
    },
  };
}
function canonicalTarget(target: RevocationTarget): string { return [target.resourceId, target.connectionId, target.consumerManagerId, target.accountId, target.tokenId].join(":"); }
