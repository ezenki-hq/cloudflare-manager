import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { ConfigurationSection } from "@ezenki/deploy-commander-manager-sdk-react";
import type { ConnectionResult } from "./contracts";
import { createCloudflare, type CloudflareAccount, type Jurisdiction, type R2Bucket } from "./cloudflare";
import { createOAuth, type OAuthStatus } from "./oauth";
import type { ManagerConfig } from "./config";
import { createSender, discoverExtensions, resolveExtension, type Sender } from "./extensions";
import { createConnectionOperation, type OperationOutcome } from "./connection-operation";
import { resolveRequest, type ResolvedConnectRequest } from "./registrations";

interface ConnectViewProps {
  wire: Wire;
  request: unknown;
  callingManagerId: string;
  config: ManagerConfig;
  complete(result: ConnectionResult): void;
  fail(error: { message: string; status?: number; details?: unknown }): void;
}

interface FormData {
  accountId: string;
  bucketKey: string;
  cdnDomain: string;
}

type ExtensionLoad = "loading" | "ready" | "failed";
type SenderApproval = "checking" | "missing" | "pending" | "approved" | "denied" | "failed";
type BucketInventory = {
  status: "loading" | "loaded" | "unavailable";
  buckets: readonly R2Bucket[];
  unavailable: readonly Jurisdiction[];
};

const jurisdictions: readonly Jurisdiction[] = ["default", "eu", "us", "fedramp"];
const emptyForm: FormData = { accountId: "", bucketKey: "", cdnDomain: "" };

function safeExtensionMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
    if (error.code === "insufficient_scope") return "Cloudflare authorization is missing a permission needed for this request.";
    if (error.code === "domain_not_approved") return "The HTTP Sender does not currently have approval for api.cloudflare.com.";
  }
  return "The manager extension could not complete this request. Check its status and retry.";
}

function accessLabel(access: "read-only" | "read-write"): string {
  return access === "read-only" ? "Read and list objects" : "Read, list, upload, overwrite, and delete objects";
}

function bucketKey(bucket: R2Bucket): string {
  return `${bucket.accountId}|${bucket.jurisdiction}|${bucket.name}`;
}

function sameBucket(bucket: R2Bucket, key: string): boolean {
  return bucketKey(bucket) === key;
}

function extensionSelection(
  selected: string,
  preferred: string | undefined,
  rows: readonly { manager_id: string }[],
): string {
  if (selected && rows.some((row) => row.manager_id === selected)) return selected;
  if (preferred && rows.some((row) => row.manager_id === preferred)) return preferred;
  return !preferred && rows.length === 1 ? rows[0].manager_id : "";
}

function oauthStatusKind(status: OAuthStatus | "checking" | "failed"): string {
  return typeof status === "string" ? status : status.kind;
}

export function ConnectView({ wire, request, callingManagerId, config, complete, fail }: ConnectViewProps): ReactNode {
  const [resolved, setResolved] = useState<ResolvedConnectRequest | null>(null);
  const [validation, setValidation] = useState<"checking" | "ready" | "failed">("checking");
  const [oauthExtensions, setOauthExtensions] = useState<readonly { manager_id: string; kind: string; url: string; metadata: unknown }[]>([]);
  const [senderExtensions, setSenderExtensions] = useState<readonly { manager_id: string; kind: string; url: string; metadata: unknown }[]>([]);
  const [extensionLoad, setExtensionLoad] = useState<ExtensionLoad>("loading");
  const [extensionError, setExtensionError] = useState<string | null>(null);
  const [oauthSelection, setOauthSelection] = useState("");
  const [senderSelection, setSenderSelection] = useState("");
  const [oauthValidated, setOauthValidated] = useState(false);
  const [senderValidated, setSenderValidated] = useState(false);
  const [oauthStatus, setOauthStatus] = useState<OAuthStatus | "checking" | "failed">("checking");
  const [oauthAttemptId, setOauthAttemptId] = useState<string | null>(null);
  const [senderApproval, setSenderApproval] = useState<SenderApproval>("checking");
  const [senderError, setSenderError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<readonly CloudflareAccount[]>([]);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [inventory, setInventory] = useState<BucketInventory>({ status: "loaded", buckets: [], unavailable: [] });
  const [bucketRetry, setBucketRetry] = useState(0);
  const [domainRetry, setDomainRetry] = useState(0);
  const [domains, setDomains] = useState<readonly string[] | null>(null);
  const [domainsLoading, setDomainsLoading] = useState(false);
  const [domainError, setDomainError] = useState<string | null>(null);
  const [form, setForm] = useState<FormData>(emptyForm);
  const [workBusy, setWorkBusy] = useState(false);
  const [assignmentBusy, setAssignmentBusy] = useState(false);
  const [outcome, setOutcome] = useState<OperationOutcome | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const didFailValidation = useRef(false);
  const completed = useRef(false);
  const validationGeneration = useRef(0);
  const extensionGeneration = useRef(0);
  const authGeneration = useRef(0);
  const senderGeneration = useRef(0);
  const bucketGeneration = useRef(0);
  const accountsGeneration = useRef(0);
  const domainGeneration = useRef(0);
  const formRef = useRef(form);
  formRef.current = form;

  const selectedOauthId = extensionSelection(oauthSelection, config.oauthManagerId, oauthExtensions);
  const selectedSenderId = extensionSelection(senderSelection, config.senderManagerId, senderExtensions);
  const oauth = useMemo(() => config.oauth.kind === "configured" && selectedOauthId && oauthValidated
    ? createOAuth(wire, selectedOauthId, config.oauth.settings, resolved?.options.access ?? "read-only")
    : null, [wire, config.oauth, selectedOauthId, oauthValidated, resolved?.options.access]);
  const sender: Sender | null = useMemo(() => selectedSenderId && senderValidated ? createSender(wire, selectedSenderId) : null, [wire, selectedSenderId, senderValidated]);
  const cloudflare = useMemo(() => oauth && sender ? createCloudflare(sender, () => oauth.accessToken()) : null, [oauth, sender]);
  const operation = useMemo(() => resolved && cloudflare ? createConnectionOperation(wire, cloudflare, resolved) : null, [wire, resolved, cloudflare]);
  const selectedAccount = accounts.find((account) => account.id === form.accountId);
  const selectedBucket = inventory.buckets.find((bucket) => sameBucket(bucket, form.bucketKey));
  const domainComplete = selectedBucket !== undefined && domains !== null && !domainsLoading && !domainError;
  const selectedDomain = form.cdnDomain && domains?.includes(form.cdnDomain)
    ? form.cdnDomain
    : domains?.length === 1 ? domains[0] : undefined;
  const operationLocked = outcome?.kind === "unresolved" || outcome?.kind === "cleanupFailed";
  const canConfirm = Boolean(resolved && accountsLoaded && selectedAccount && selectedBucket && domainComplete &&
    (domains?.length !== undefined) && (domains.length <= 1 || Boolean(selectedDomain)) &&
    (!resolved.options.cdnRequired || Boolean(selectedDomain)) && oauthStatusKind(oauthStatus) === "authorized" && senderApproval === "approved" && !workBusy && !operationLocked);

  useEffect(() => {
    const generation = ++validationGeneration.current;
    let active = true;
    setValidation("checking");
    void (async () => {
      try {
        const next = await resolveRequest(wire, request);
        if (next.callingManagerId !== callingManagerId) throw new Error("The calling manager context changed");
        if (!active || generation !== validationGeneration.current) return;
        setResolved(next);
        setValidation("ready");
        await loadExtensions();
      } catch {
        if (!active || generation !== validationGeneration.current || didFailValidation.current) return;
        didFailValidation.current = true;
        setValidation("failed");
        fail({ message: "The connection request is invalid, unsupported, or no longer owned by this manager.", status: 400 });
      }
    })();
    return () => { active = false; };
  }, [wire, request, callingManagerId]);

  async function loadExtensions() {
    const generation = ++extensionGeneration.current;
    setExtensionLoad("loading");
    setExtensionError(null);
    const [oauthResult, senderResult] = await Promise.allSettled([
      discoverExtensions(wire, "oauth"), discoverExtensions(wire, "sender"),
    ]);
    if (generation !== extensionGeneration.current) return;
    if (oauthResult.status === "fulfilled") setOauthExtensions(oauthResult.value);
    if (senderResult.status === "fulfilled") setSenderExtensions(senderResult.value);
    if (oauthResult.status === "rejected" || senderResult.status === "rejected") {
      setExtensionLoad("failed");
      setExtensionError("Commander could not discover all required extensions. Check manager extension access and retry.");
    } else {
      setExtensionLoad("ready");
    }
  }

  useEffect(() => {
    const generation = ++authGeneration.current;
    setOauthValidated(false);
    if (!selectedOauthId || extensionLoad !== "ready") return;
    let active = true;
    void resolveExtension(wire, "oauth", selectedOauthId).then(() => {
      if (active && generation === authGeneration.current) setOauthValidated(true);
    }).catch(() => {
      if (active && generation === authGeneration.current) setExtensionError("The selected OAuth manager is unavailable or has the wrong extension kind.");
    });
    return () => { active = false; };
  }, [wire, selectedOauthId, extensionLoad]);

  useEffect(() => {
    const generation = ++senderGeneration.current;
    setSenderValidated(false);
    if (!selectedSenderId || extensionLoad !== "ready") return;
    let active = true;
    void resolveExtension(wire, "sender", selectedSenderId).then(() => {
      if (active && generation === senderGeneration.current) setSenderValidated(true);
    }).catch(() => {
      if (active && generation === senderGeneration.current) setExtensionError("The selected HTTP Sender is unavailable or has the wrong extension kind.");
    });
    return () => { active = false; };
  }, [wire, selectedSenderId, extensionLoad]);

  useEffect(() => {
    if (!oauth || extensionLoad !== "ready") {
      setOauthStatus({ kind: "missing" });
      return;
    }
    const generation = ++authGeneration.current;
    let active = true;
    setOauthStatus("checking");
    setOauthAttemptId(null);
    void oauth.status().then((status) => {
      if (active && generation === authGeneration.current) setOauthStatus(status);
    }).catch(() => {
      if (active && generation === authGeneration.current) setOauthStatus("failed");
    });
    return () => { active = false; };
  }, [oauth, extensionLoad, config.oauth.kind]);

  useEffect(() => {
    if (!sender || extensionLoad !== "ready") {
      setSenderApproval("checking");
      return;
    }
    const generation = ++senderGeneration.current;
    let active = true;
    setSenderApproval("checking");
    setSenderError(null);
    void sender.approval().then((status) => {
      if (active && generation === senderGeneration.current) setSenderApproval(status);
    }).catch(() => {
      if (active && generation === senderGeneration.current) {
        setSenderApproval("failed");
        setSenderError("HTTP Sender approval status could not be checked.");
      }
    });
    return () => { active = false; };
  }, [sender, extensionLoad]);

  useEffect(() => {
    const generation = ++bucketGeneration.current;
    setInventory({ status: selectedAccount ? "loading" : "loaded", buckets: [], unavailable: [] });
    setForm((previous) => previous.accountId === selectedAccount?.id
      ? previous
      : { accountId: selectedAccount?.id ?? "", bucketKey: "", cdnDomain: "" });
    if (!selectedAccount || !cloudflare) return () => { bucketGeneration.current += 1; };
    void Promise.allSettled(jurisdictions.map((jurisdiction) => cloudflare.listBuckets(selectedAccount.id, jurisdiction))).then((results) => {
      if (generation !== bucketGeneration.current) return;
      const found: R2Bucket[] = [];
      const unavailable: Jurisdiction[] = [];
      results.forEach((result, index) => {
        if (result.status === "fulfilled") found.push(...result.value);
        else unavailable.push(jurisdictions[index]);
      });
      setInventory({ status: unavailable.length ? "unavailable" : "loaded", buckets: found, unavailable });
    });
    return () => { bucketGeneration.current += 1; };
  }, [selectedAccount?.id, cloudflare, bucketRetry]);

  useEffect(() => {
    const generation = ++domainGeneration.current;
    setDomains(null);
    setDomainError(null);
    if (!selectedBucket || !cloudflare) {
      setDomainsLoading(false);
      setForm((previous) => previous.cdnDomain ? { ...previous, cdnDomain: "" } : previous);
      return () => { domainGeneration.current += 1; };
    }
    setDomainsLoading(true);
    void cloudflare.listDomains(selectedBucket).then((found) => {
      if (generation !== domainGeneration.current) return;
      setDomains(found);
      setForm((previous) => ({ ...previous, cdnDomain: found.length === 1 ? found[0] : "" }));
    }).catch(() => {
      if (generation !== domainGeneration.current) return;
      setDomainError("Active CDN domains could not be verified. Retry domain discovery before creating a connection.");
    }).finally(() => {
      if (generation === domainGeneration.current) setDomainsLoading(false);
    });
    return () => { domainGeneration.current += 1; };
  }, [selectedBucket?.accountId, selectedBucket?.jurisdiction, selectedBucket?.name, cloudflare, domainRetry]);

  useEffect(() => {
    if (oauthStatusKind(oauthStatus) !== "authorized" || senderApproval !== "approved") {
      setAccounts([]);
      setAccountsLoaded(false);
      setForm(emptyForm);
      setInventory({ status: "loaded", buckets: [], unavailable: [] });
      setDomains(null);
    }
  }, [oauthStatus, senderApproval]);

  async function checkAuthorization(): Promise<OAuthStatus | null> {
    if (!oauth) return null;
    const generation = ++authGeneration.current;
    setOauthStatus("checking");
    try {
      const status = await oauth.status(oauthAttemptId ?? undefined);
      if (generation !== authGeneration.current) return null;
      setOauthStatus(status);
      return status;
    } catch {
      if (generation === authGeneration.current) setOauthStatus("failed");
      setGeneralError("Cloudflare authorization status could not be checked.");
      return null;
    }
  }

  async function beginAuthorization() {
    if (!oauth || !resolved) return;
    setGeneralError(null);
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setGeneralError("Allow a new tab to open, then retry Cloudflare authorization.");
      return;
    }
    try {
      const attempt = await oauth.begin();
      if (completed.current) {
        popup.close();
        await Promise.race([oauth.cancel(attempt.authorizationId).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 1_000))]);
        return;
      }
      setOauthAttemptId(attempt.authorizationId);
      setOauthStatus({ kind: "pending" });
      popup.opener = null;
      popup.location.href = attempt.launchUrl;
    } catch {
      popup.close();
      if (completed.current) return;
      setOauthStatus("failed");
      setGeneralError("Cloudflare authorization could not be started. Check the OAuth extension and deployment settings.");
    }
  }

  async function cancelAuthorization() {
    if (!oauth || !oauthAttemptId) return;
    const id = oauthAttemptId;
    setOauthAttemptId(null);
    setOauthStatus({ kind: "missing" });
    await Promise.race([oauth.cancel(id).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 1_000))]);
  }

  async function checkSenderApproval() {
    if (!sender) return;
    setSenderApproval("checking");
    setSenderError(null);
    try { setSenderApproval(await sender.approval()); }
    catch {
      setSenderApproval("failed");
      setSenderError("HTTP Sender approval status could not be checked.");
    }
  }

  async function registerSenderDomain() {
    if (!sender) return;
    setWorkBusy(true);
    setSenderError(null);
    try { setSenderApproval(await sender.register()); }
    catch {
      setSenderApproval("failed");
      setSenderError("HTTP Sender could not request approval for api.cloudflare.com.");
    } finally { setWorkBusy(false); }
  }

  async function loadAccounts() {
    if (!cloudflare || oauthStatusKind(oauthStatus) !== "authorized" || senderApproval !== "approved") return;
    setAccountsLoading(true);
    setAccountError(null);
    setGeneralError(null);
    const generation = ++accountsGeneration.current;
    try {
      const found = await cloudflare.listAccounts();
      if (generation !== accountsGeneration.current) return;
      setAccounts(found);
      setAccountsLoaded(true);
      setForm({ accountId: "", bucketKey: "", cdnDomain: "" });
      if (!found.length) setAccountError("No Cloudflare accounts are available to this authorization.");
    } catch {
      if (generation === accountsGeneration.current) setAccountError("Cloudflare accounts could not be loaded. Check OAuth scope grants and retry.");
    } finally {
      if (generation === accountsGeneration.current) setAccountsLoading(false);
    }
  }

  async function createConnection(data: Readonly<FormData>) {
    if (!operation || !resolved || !canConfirm) return;
    const bucket = inventory.buckets.find((item) => sameBucket(item, data.bucketKey));
    if (!bucket) {
      setGeneralError("Select an available R2 bucket before confirming.");
      return;
    }
    setWorkBusy(true);
    setAssignmentBusy(true);
    setGeneralError(null);
    try {
      const result = await operation.confirm({ bucket, ...(selectedDomain ? { cdnDomain: selectedDomain } : {}) });
      setOutcome(result);
      if (result.kind === "created" && !completed.current) {
        completed.current = true;
        complete({ kind: "created", resourceId: resolved.resourceId, connectionId: result.connectionId });
      }
      if (result.kind === "selectionChanged") {
        setDomainError(result.message);
        setDomains(null);
      }
      if (result.kind === "failed") setGeneralError(result.message);
      if (result.kind === "unresolved" || result.kind === "cleanupFailed") setGeneralError(result.message);
    } catch {
      setGeneralError("The connection request could not be completed. Review the connection state before retrying.");
    } finally { setWorkBusy(false); setAssignmentBusy(false); }
  }

  async function checkConnection() {
    if (!operation || workBusy) return;
    setWorkBusy(true);
    try {
      const result = await operation.check();
      setOutcome(result);
      if (result.kind === "created" && resolved && !completed.current) {
        completed.current = true;
        complete({ kind: "created", resourceId: resolved.resourceId, connectionId: result.connectionId });
      } else if (result.kind === "unresolved" || result.kind === "cleanupFailed") setGeneralError(result.message);
      else if (result.kind === "failed") setGeneralError(result.message);
    } catch { setGeneralError("Connection status could not be checked. The attempt remains unresolved."); }
    finally { setWorkBusy(false); }
  }

  async function retryCleanup() {
    if (!operation || workBusy) return;
    setWorkBusy(true);
    try {
      const result = await operation.retryCleanup();
      setOutcome(result);
      setGeneralError(result.kind === "failed" ? result.message : result.kind === "cleanupFailed" ? result.message : null);
    } catch { setGeneralError("Credential cleanup could not be confirmed. Retry cleanup before creating another connection."); }
    finally { setWorkBusy(false); }
  }

  async function cancelInvocation() {
    if (assignmentBusy || operationLocked || completed.current) return;
    completed.current = true;
    if (oauthAttemptId) await cancelAuthorization();
    complete({ kind: "cancelled" });
  }

  function returnUnresolvedFailure() {
    if (outcome?.kind !== "unresolved" && outcome?.kind !== "cleanupFailed") return;
    if (completed.current) return;
    completed.current = true;
    fail({
      message: "The connection outcome is unresolved. An operator must reconcile this attempt before retrying.",
      details: { attemptReference: outcome.attemptReference },
    });
  }

  if (validation === "checking") return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content"><h1 className="dcmsdk-installer-title">Checking connection request</h1><p role="status">Verifying the registered resource and requested access…</p></div></main>;
  if (validation === "failed") return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content"><p role="alert">The connection request could not be accepted.</p></div></main>;

  if (!resolved) return null;
  const oauthId = selectedOauthId;
  const senderId = selectedSenderId;
  const canStartAccounts = Boolean(cloudflare && oauthStatusKind(oauthStatus) === "authorized" && senderApproval === "approved");

  return (
    <main className="dcmsdk-installer-shell">
      <div className="dcmsdk-installer-content">
        <p className="dcmsdk-installer-eyebrow">Cloudflare R2 · Connection request</p>
        <h1 className="dcmsdk-installer-title">Connect an existing R2 bucket</h1>
        <p className="dcmsdk-installer-description">{resolved.resourceName} · requesting manager <code>{callingManagerId}</code></p>
        <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={assignmentBusy || operationLocked || completed.current} onClick={() => void cancelInvocation()}>Cancel request</button>
        <section className="dcmsdk-section" aria-label="Requested access">
          <h2 className="dcmsdk-section-title">Requested permissions</h2>
          <p>{accessLabel(resolved.options.access)}</p>
          <p>Bucket administration is not included.</p>
          <p>CDN required: <strong>{resolved.options.cdnRequired ? "Yes" : "No"}</strong></p>
        </section>

        {extensionLoad === "loading" && <p role="status">Discovering OAuth and HTTP Sender extensions…</p>}
        {extensionError && <p role="alert" className="dcmsdk-error-text">{extensionError}</p>}
        {extensionLoad === "failed" && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" onClick={() => void loadExtensions()}>Retry extension discovery</button>}
        {extensionLoad === "ready" && (
          <section className="dcmsdk-section" aria-label="Cloudflare extensions">
            <h2 className="dcmsdk-section-title">Commander extensions</h2>
            {oauthExtensions.length === 0 && <p role="alert">No Cloudflare OAuth extension is available to this manager.</p>}
            {(oauthExtensions.length > 1 || (oauthExtensions.length === 1 && !oauthId)) && <label className="dcmsdk-field"><span className="dcmsdk-label">OAuth extension</span><select className="dcmsdk-input" value={oauthId} disabled={operationLocked} onChange={(event) => { setOauthSelection(event.currentTarget.value); setOauthAttemptId(null); }}><option value="">Select an OAuth extension</option>{oauthExtensions.map((row) => <option key={row.manager_id} value={row.manager_id}>{row.manager_id}</option>)}</select></label>}
            {config.oauth.kind === "missing" && <p role="alert" className="dcmsdk-error-text">{config.oauth.message}</p>}
            {config.oauth.kind === "configured" && oauthExtensions.length > 0 && !oauthId && <p role="status">Select a Cloudflare OAuth extension.</p>}
            {oauth && <div>
              {oauthStatus === "checking" && <p role="status">Checking Cloudflare authorization…</p>}
              {oauthStatus === "failed" && <p role="alert">{safeExtensionMessage(new Error("status"))}</p>}
              {oauthStatusKind(oauthStatus) === "missing" && <p>Cloudflare authorization is needed for the requested object permissions.</p>}
              {oauthStatusKind(oauthStatus) === "expired" && <p role="alert">Cloudflare authorization expired. Authorize again to continue.</p>}
              {oauthStatusKind(oauthStatus) === "insufficient_scope" && <p role="alert">This grant lacks one or more requested Cloudflare permissions. Update the OAuth scope configuration and authorize again.</p>}
              {oauthStatusKind(oauthStatus) === "pending" && <p role="status">Waiting for the new Cloudflare authorization. Existing grants do not satisfy this attempt.</p>}
              {oauthStatusKind(oauthStatus) === "authorized" && <p role="status">Cloudflare authorization has the requested scope profile.</p>}
              <div className="dcmsdk-actions">
                <button className="dcmsdk-button dcmsdk-button-primary" type="button" disabled={workBusy || operationLocked || !oauth} onClick={() => void beginAuthorization()}>Authorize Cloudflare</button>
                {oauthAttemptId && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={workBusy || operationLocked} onClick={() => void checkAuthorization()}>Check authorization</button>}
                {oauthAttemptId && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={workBusy || operationLocked} onClick={() => void cancelAuthorization()}>Cancel authorization</button>}
                {oauthStatusKind(oauthStatus) === "authorized" && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={workBusy || operationLocked} onClick={() => void loadAccounts()}>Load Cloudflare accounts</button>}
              </div>
            </div>}

            {senderExtensions.length === 0 && <p role="alert">No HTTP Sender extension is available to this manager.</p>}
            {(senderExtensions.length > 1 || (senderExtensions.length === 1 && !senderId)) && <label className="dcmsdk-field"><span className="dcmsdk-label">HTTP Sender extension</span><select className="dcmsdk-input" value={senderId} disabled={operationLocked} onChange={(event) => setSenderSelection(event.currentTarget.value)}><option value="">Select an HTTP Sender extension</option>{senderExtensions.map((row) => <option key={row.manager_id} value={row.manager_id}>{row.manager_id}</option>)}</select></label>}
            {senderExtensions.length > 0 && !senderId && <p role="status">Select an HTTP Sender extension.</p>}
            {sender && <div>
              <p>Cloudflare API approval: <strong>{senderApproval}</strong></p>
              {senderError && <p role="alert">{senderError}</p>}
              <div className="dcmsdk-actions">
                {(senderApproval === "missing" || senderApproval === "denied" || senderApproval === "failed") && <button className="dcmsdk-button dcmsdk-button-primary" type="button" disabled={workBusy || operationLocked} onClick={() => void registerSenderDomain()}>Request HTTP Sender approval</button>}
                <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={workBusy || operationLocked} onClick={() => void checkSenderApproval()}>Check HTTP Sender approval</button>
              </div>
            </div>}
          </section>
        )}

        {extensionLoad === "ready" && oauthStatusKind(oauthStatus) === "insufficient_scope" && <p role="alert">Cloudflare did not grant the requested OAuth scope set. No connection will be created.</p>}
        {generalError && <p role="alert" className="dcmsdk-error-text">{generalError}</p>}

        {canStartAccounts && accountsLoading && <p role="status">Loading Cloudflare accounts…</p>}
        {accountError && <p role="alert">{accountError}</p>}
        {accountsLoaded && (
          <ConfigurationSection<FormData>
            title="Bucket and CDN configuration"
            description="Choose one existing bucket. The manager will create a bucket-scoped credential only after you confirm."
            data={form}
            onDataChange={(next) => setForm(next)}
            loading={workBusy || accountsLoading || inventory.status === "loading" || domainsLoading || operationLocked}
            error={accountError ?? domainError ?? undefined}
            actions={{
              create: {
                label: "Create connection",
                variant: "primary",
                disabled: () => !canConfirm,
                visible: accounts.length > 0,
                execute: ({ data }) => createConnection(data),
              },
            }}
          >
            {({ data, setData, loading, readOnly }) => (
              <div className="dcmsdk-installer-fields">
                <label className="dcmsdk-field">
                  <span className="dcmsdk-label">Cloudflare account</span>
                  <select className="dcmsdk-input" aria-label="Cloudflare account" value={data.accountId} disabled={loading || readOnly || operationLocked} onChange={(event) => setData({ accountId: event.currentTarget.value, bucketKey: "", cdnDomain: "" })}>
                    <option value="">Select an account</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.id}</option>)}
                  </select>
                </label>
                <label className="dcmsdk-field">
                  <span className="dcmsdk-label">R2 bucket</span>
                  <select className="dcmsdk-input" aria-label="R2 bucket" value={data.bucketKey} disabled={loading || readOnly || !data.accountId || operationLocked} onChange={(event) => setData({ ...data, bucketKey: event.currentTarget.value, cdnDomain: "" })}>
                    <option value="">Select a bucket</option>{inventory.buckets.map((item) => <option key={bucketKey(item)} value={bucketKey(item)}>{item.name} · {item.jurisdiction}</option>)}
                  </select>
                </label>
                {inventory.unavailable.length > 0 && <p role="alert" className="dcmsdk-error-text">R2 discovery was unavailable for: {inventory.unavailable.join(", ")}. Other jurisdictions remain available.</p>}
                {inventory.unavailable.length > 0 && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={loading} onClick={() => setBucketRetry((value) => value + 1)}>Retry unavailable bucket discovery</button>}
                {selectedBucket && domainsLoading && <p role="status">Checking active CDN domains…</p>}
                {selectedBucket && domainError && <p role="alert">{domainError}</p>}
                {selectedBucket && domainError && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={loading} onClick={() => setDomainRetry((value) => value + 1)}>Retry domain discovery</button>}
                {selectedBucket && domains?.length === 0 && <p>No active custom CDN domain is configured for this bucket.</p>}
                {selectedBucket && (domains?.length ?? 0) > 1 && <label className="dcmsdk-field">
                  <span className="dcmsdk-label">CDN domain</span>
                  <select className="dcmsdk-input" aria-label="CDN domain" value={data.cdnDomain} disabled={loading || readOnly || operationLocked} onChange={(event) => setData({ ...data, cdnDomain: event.currentTarget.value })}>
                    <option value="">Select a CDN domain</option>{domains?.map((domain) => <option key={domain} value={domain}>{domain}</option>)}
                  </select>
                </label>}
                {selectedBucket && domains?.length === 1 && <p>CDN domain: <strong>{domains[0]}</strong></p>}
                {selectedBucket && resolved.options.cdnRequired && domains?.length === 0 && <p role="alert">This request requires a CDN domain. Choose another bucket with an active custom domain.</p>}
                {selectedBucket && <section className="dcmsdk-info-bg dcmsdk-info-border dcmsdk-border" aria-label="Connection confirmation">
                  <h3>Connection summary</h3>
                  <p>Endpoint: <code>https://{selectedBucket.accountId}{selectedBucket.jurisdiction === "default" ? "" : `.${selectedBucket.jurisdiction}`}.r2.cloudflarestorage.com</code></p>
                  <p>Bucket: <code>{selectedBucket.name}</code> · Jurisdiction: <code>{selectedBucket.jurisdiction}</code></p>
                  <p>Permissions: {accessLabel(resolved.options.access)}</p>
                  {selectedDomain && <p>CDN domain: <code>{selectedDomain}</code></p>}
                </section>}
              </div>
            )}
          </ConfigurationSection>
        )}

        {accountsLoaded && accounts.length === 0 && <p role="status">No Cloudflare accounts were returned. Check account discovery permissions and retry.</p>}
        {outcome?.kind === "unresolved" && <section className="dcmsdk-error-bg dcmsdk-error-border dcmsdk-border" aria-label="Unresolved attempt">
          <h2>Connection outcome unresolved</h2><p>{outcome.message}</p><p>Attempt reference: <code>{outcome.attemptReference}</code></p>
          <div className="dcmsdk-actions"><button className="dcmsdk-button dcmsdk-button-secondary" disabled={workBusy} onClick={() => void checkConnection()}>Check connection</button><button className="dcmsdk-button dcmsdk-button-danger" disabled={workBusy} onClick={returnUnresolvedFailure}>Return unresolved result</button></div>
        </section>}
        {outcome?.kind === "cleanupFailed" && <section className="dcmsdk-error-bg dcmsdk-error-border dcmsdk-border" aria-label="Credential cleanup required">
          <h2>Credential cleanup required</h2><p>{outcome.message}</p><p>Attempt reference: <code>{outcome.attemptReference}</code></p>
          <div className="dcmsdk-actions"><button className="dcmsdk-button dcmsdk-button-danger" disabled={workBusy} onClick={() => void retryCleanup()}>Retry credential cleanup</button><button className="dcmsdk-button dcmsdk-button-secondary" disabled={workBusy} onClick={returnUnresolvedFailure}>Return unresolved result</button></div>
        </section>}
        {outcome?.kind === "selectionChanged" && <p role="alert">{outcome.message}</p>}
      </div>
    </main>
  );
}
