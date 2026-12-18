import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import type { ConnectionResult } from "./contracts";
import type { ManagerConfig } from "./config";
import { createCloudflare, type CloudflareAccount, type Jurisdiction } from "./cloudflare";
import { createCloudflareApi, compileApiPolicies, type ApiResolvedScope, type ApiSelection, type CloudflareApiPermissionGroup, type CloudflareZone } from "./cloudflare-api";
import { parseCloudflareApiConnectOptions } from "./cloudflare-api-contracts";
import { createApiConnectionOperation } from "./cloudflare-api-operation";
import { createApiOAuth, type OAuthStatus } from "./oauth";
import { useCloudflareAuthorization } from "./useCloudflareAuthorization";
import { resolveActionRequest, type ResolvedApiConnectRequest } from "./registrations";

interface Props { wire: Wire; request: unknown; callingManagerId: string; config: ManagerConfig; complete(result: ConnectionResult): void; fail(error: { message: string; status?: number; details?: unknown }): void }
const jurisdictions: readonly Jurisdiction[] = ["default", "eu", "us", "fedramp"];
const oauthKind = (value: OAuthStatus | "checking" | "failed") => typeof value === "string" ? value : value.kind;

export function CloudflareApiConnectView({ wire, request, callingManagerId, config, complete, fail }: Props): ReactNode {
  const [resolved, setResolved] = useState<ResolvedApiConnectRequest | null>(null);
  const [validating, setValidating] = useState(true);
  const makeOAuth = useCallback((id: string) => config.apiOAuth.kind === "configured" ? createApiOAuth(wire, id, config.apiOAuth.settings) : null, [wire, config.apiOAuth]);
  const authorization = useCloudflareAuthorization({ wire, enabled: !validating && Boolean(resolved), preferredOauthId: config.oauthManagerId, preferredSenderId: config.senderManagerId, createOAuth: makeOAuth });
  const { oauthId, senderId, oauthExtensions: oauthRows, senderExtensions: senderRows, oauth, sender } = authorization;
  const [oauthStatus, setOauthStatus] = useState<OAuthStatus | "checking" | "failed">("checking"), [senderStatus, setSenderStatus] = useState("checking");
  const [accounts, setAccounts] = useState<readonly CloudflareAccount[]>([]), [accountId, setAccountId] = useState("");
  const [groups, setGroups] = useState<CloudflareApiPermissionGroup[]>([]), [zones, setZones] = useState<CloudflareZone[]>([]);
  const [oauthCatalogValid, setOauthCatalogValid] = useState(false);
  const [buckets, setBuckets] = useState<Array<{ name: string; jurisdiction: Jurisdiction }>>([]);
  const [scopes, setScopes] = useState<ApiResolvedScope[]>([]), [groupIds, setGroupIds] = useState<string[][]>([]);
  const [expiresAt, setExpiresAt] = useState<string | null>(null), [approvedSummary, setApprovedSummary] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [outcome, setOutcome] = useState<string | null>(null);
  const accountGeneration = useRef(0);
  const clients = useMemo(() => oauth && sender && config.apiOAuth.kind === "configured" ? { cloudflare: createCloudflare(sender, () => oauth.accessToken()), api: createCloudflareApi(sender, () => oauth.accessToken()), requiredOAuthScopes: config.apiOAuth.settings.scopes } : null, [oauth, sender, config.apiOAuth]);
  const operation = useMemo(() => clients && resolved ? createApiConnectionOperation(wire, clients, resolved) : null, [wire, clients, resolved]);
  const expiryInput = expiresAt ? new Date(Date.parse(expiresAt) - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "";

  useEffect(() => {
    let active = true;
    void resolveActionRequest(wire, request).then((action) => {
      if (action.action !== "connect" || action.registration.kind !== "cloudflare-api" || action.callingManagerId !== callingManagerId) throw new Error("wrong route");
      if (!active) return;
      setResolved({ ...action, options: parseCloudflareApiConnectOptions(action.options) });
      setValidating(false);
    }).catch(() => { if (active) { setValidating(false); fail({ message: "The Cloudflare API request is invalid or the resource is not owned by this manager.", status: 400 }); } });
    return () => { active = false; };
  }, [wire, request, callingManagerId]);

  useEffect(() => { if (!oauth) { setOauthStatus({ kind: "missing" }); return; } let active = true; setOauthStatus("checking");
    void oauth.status().then((s) => active && setOauthStatus(s)).catch(() => active && setOauthStatus("failed"));
    return () => { active = false; };
  }, [oauth]);
  useEffect(() => { if (!sender) { setSenderStatus("checking"); return; } let active = true; setSenderStatus("checking");
    void sender.approval().then((s) => active && setSenderStatus(s)).catch(() => active && setSenderStatus("failed"));
    return () => { active = false; };
  }, [sender]);
  useEffect(() => {
    let active = true; setOauthCatalogValid(false);
    if (!clients || !accountId || oauthKind(oauthStatus) !== "authorized" || config.apiOAuth.kind !== "configured") return;
    void clients.api.listOAuthScopes().then((available) => {
      const valid = config.apiOAuth.kind === "configured" && config.apiOAuth.settings.scopes.every((scope) => available.includes(scope));
      if (active) { setOauthCatalogValid(valid); if (!valid) setError("The configured Cloudflare OAuth scope IDs are not present in the authenticated scope catalog."); }
    }).catch(() => { if (active) setError("Cloudflare OAuth scope catalog could not be verified."); });
    return () => { active = false; };
  }, [clients, accountId, oauthStatus, config.apiOAuth]);

  async function beginAuthorization() {
    if (!oauth) return;
    const popup = window.open("about:blank", "_blank"); if (!popup) { setError("Allow a new tab to open, then retry authorization."); return; }
    try { const attempt = await oauth.begin(); popup.opener = null; popup.location.href = attempt.launchUrl; setOauthStatus({ kind: "pending" }); }
    catch { popup.close(); setError("Cloudflare authorization could not be started."); }
  }
  async function checkAuthorization() {
    if (!oauth) return;
    setOauthStatus("checking");
    try { setOauthStatus(await oauth.status()); }
    catch { setOauthStatus("failed"); setError("Cloudflare authorization status could not be checked."); }
  }
  async function loadAccountData(id: string) {
    if (!clients || oauthKind(oauthStatus) !== "authorized" || senderStatus !== "approved") return;
    const generation = ++accountGeneration.current;
    setAccountId(id); setGroups([]); setZones([]); setBuckets([]); setApprovedSummary(false);
    setError(null);
    if (!id) { setBusy(false); return; }
    setBusy(true);
    try {
      const [catalog, accountZones, ...bucketRows] = await Promise.all([clients.api.listPermissionGroups(id), clients.api.listZones(id), ...jurisdictions.map((j) => clients.cloudflare.listBuckets(id, j))]);
      if (generation !== accountGeneration.current) return;
      setGroups(catalog); setZones(accountZones); setBuckets(bucketRows.flatMap((items) => items.map((b) => ({ name: b.name, jurisdiction: b.jurisdiction }))));
      const opts = resolved?.options;
      setScopes(opts?.policies.map((policy) => {
        const req = policy.scope;
        if (req.type === "account") return { type: "account" };
        if (req.type === "zone") return req.all ? { type: "zone", all: true } : { type: "zone", ids: req.ids ? [...req.ids] : [] };
        return req.all ? { type: "r2-bucket", all: true } : { type: "r2-bucket", buckets: req.buckets ? [...req.buckets] : [] };
      }) ?? []);
      setGroupIds(opts?.policies.map((p) => p.permissionGroups.flatMap((selector) => {
        const matches = catalog.filter((g) => "id" in selector ? g.id === selector.id : g.name === selector.name);
        return matches.length === 1 && matches[0].is_selectable ? [matches[0].id] : [];
      })) ?? []);
      setExpiresAt(opts?.expiresAt ?? null);
    } catch { if (generation === accountGeneration.current) setError("Cloudflare account, permission, zone, or bucket discovery failed. Retry before approving."); }
    finally { if (generation === accountGeneration.current) setBusy(false); }
  }
  function updateScope(index: number, scope: ApiResolvedScope) { setScopes((all) => all.map((current, i) => i === index ? scope : current)); setApprovedSummary(false); }
  async function approve() {
    if (!operation || !resolved || !accountId || scopes.length !== resolved.options.policies.length) return;
    setBusy(true); setError(null);
    try {
      const selection: ApiSelection = { accountId, scopes, expiresAt };
      const policyOptions = { ...resolved.options, policies: resolved.options.policies.map((policy, i) => ({ ...policy, permissionGroups: groupIds[i].map((id) => ({ id })) })) };
      compileApiPolicies(policyOptions, selection, groups);
      const result = await operation.confirm(selection);
      setOutcome(result.kind === "created" ? "Connection created." : result.message);
      if (result.kind === "created") complete({ kind: "created", resourceId: resolved.resourceId, connectionId: result.connectionId });
      else if (result.kind === "unresolved" || result.kind === "cleanupFailed") setError(result.message);
      else if (result.kind === "selectionChanged") { setApprovedSummary(false); setError(result.message); }
      else setError(result.message);
    } catch { setError("Cloudflare did not accept the exact requested permissions. No broader token was created."); }
    finally { setBusy(false); }
  }
  function cancel() { complete({ kind: "cancelled" }); }

  if (validating) return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content"><p role="status">Validating Cloudflare API request…</p></div></main>;
  if (!resolved) return null;
  const selection: ApiSelection = { accountId, scopes, expiresAt };
  const policies = (() => { try { return accountId ? compileApiPolicies({ ...resolved.options, policies: resolved.options.policies.map((p, i) => ({ ...p, permissionGroups: (groupIds[i] ?? []).map((id) => ({ id })) })) }, selection, groups) : []; } catch { return []; } })();
  const canReview = Boolean(clients && oauthCatalogValid && accountId && scopes.length === resolved.options.policies.length && resolved.options.policies.every((policy, index) => groupIds[index]?.length === policy.permissionGroups.length) && policies.length === scopes.length && oauthKind(oauthStatus) === "authorized" && senderStatus === "approved" && !busy);
  return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content">
    <p className="dcmsdk-installer-eyebrow">Cloudflare API · Connection request</p><h1 className="dcmsdk-installer-title">Connect Cloudflare API</h1>
    <p className="dcmsdk-installer-description">{resolved.resourceName} · requesting manager <code>{callingManagerId}</code></p>
    <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={busy} onClick={cancel}>Cancel request</button>
    <section className="dcmsdk-section"><h2 className="dcmsdk-section-title">Cloudflare authorization</h2>
      {config.apiOAuth.kind === "missing" && <p role="alert">{config.apiOAuth.message}</p>}
      {authorization.extensionError && <p role="alert">{authorization.extensionError}</p>}{authorization.extensionLoad === "failed" && <button className="dcmsdk-button dcmsdk-button-secondary" onClick={authorization.retryDiscovery}>Retry extension discovery</button>}
      {oauthRows.length > 1 && <label className="dcmsdk-field">OAuth extension<select className="dcmsdk-input" value={oauthId} onChange={(e) => authorization.setOauthId(e.currentTarget.value)}><option value="">Select OAuth extension</option>{oauthRows.map((x) => <option key={x.manager_id}>{x.manager_id}</option>)}</select></label>}
      <p>OAuth status: <strong>{oauthKind(oauthStatus)}</strong></p>{oauth && oauthKind(oauthStatus) !== "authorized" && <button className="dcmsdk-button dcmsdk-button-primary" disabled={busy} onClick={() => void beginAuthorization()}>Authorize Cloudflare API access</button>}{oauth && <button className="dcmsdk-button dcmsdk-button-secondary" disabled={busy} onClick={() => void checkAuthorization()}>Check Cloudflare authorization</button>}
      {senderRows.length > 1 && <label className="dcmsdk-field">HTTP Sender extension<select className="dcmsdk-input" value={senderId} onChange={(e) => authorization.setSenderId(e.currentTarget.value)}><option value="">Select HTTP Sender</option>{senderRows.map((x) => <option key={x.manager_id}>{x.manager_id}</option>)}</select></label>}
      <p>HTTP Sender approval: <strong>{senderStatus}</strong></p>{sender && senderStatus !== "approved" && <button className="dcmsdk-button dcmsdk-button-secondary" disabled={busy} onClick={() => void sender.register().then(setSenderStatus).catch(() => setError("HTTP Sender approval request failed."))}>Request api.cloudflare.com approval</button>}
      {clients && <button className="dcmsdk-button dcmsdk-button-secondary" disabled={busy || oauthKind(oauthStatus) !== "authorized" || senderStatus !== "approved"} onClick={() => void clients.cloudflare.listAccounts().then(setAccounts).catch(() => setError("Cloudflare accounts could not be loaded."))}>Load accounts</button>}
    </section>
    {accounts.length > 0 && <section className="dcmsdk-section"><h2 className="dcmsdk-section-title">Permission and scope selection</h2>
      <label className="dcmsdk-field">Cloudflare account<select className="dcmsdk-input" value={accountId} disabled={busy} onChange={(e) => void loadAccountData(e.currentTarget.value)}><option value="">Select account</option>{accounts.filter((a) => !resolved.options.accountId || a.id === resolved.options.accountId).map((a) => <option key={a.id} value={a.id}>{a.name} · {a.id}</option>)}</select></label>
      {resolved.options.policies.map((policy, index) => <fieldset key={index} className="dcmsdk-field"><legend>Policy {index + 1} · {policy.scope.type}</legend>
        {(groupIds[index] ?? []).map((id) => { const group = groups.find((item) => item.id === id); return <p key={id} role="status">{group ? `${group.name} · ${group.id}` : "A requested permission group is unavailable."}</p>; })}
        {groupIds[index]?.length !== policy.permissionGroups.length && <p role="alert">One or more requested Cloudflare permission groups are unavailable or not selectable.</p>}
        {policy.scope.type === "zone" && <>
          {policy.scope.all && <p>All zones were requested.</p>}
          {!policy.scope.all && <><label><input type="checkbox" disabled={"ids" in policy.scope && policy.scope.ids !== undefined} checked={"all" in scopes[index]} onChange={(e) => updateScope(index, e.target.checked ? { type: "zone", all: true } : { type: "zone", ids: [] })} /> All zones (account-wide)</label>{zones.map((zone) => <label key={zone.id} className="dcmsdk-checkbox"><input type="checkbox" disabled={"all" in scopes[index] || ("ids" in policy.scope && policy.scope.ids !== undefined)} checked={"ids" in scopes[index] && scopes[index].ids.includes(zone.id)} onChange={(e) => { const ids = "ids" in scopes[index] ? scopes[index].ids : []; updateScope(index, { type: "zone", ids: e.target.checked ? [...ids, zone.id] : ids.filter((id) => id !== zone.id) }); }} />{zone.name} · {zone.id}</label>)}</>}
        </>}
        {policy.scope.type === "r2-bucket" && <>
          {policy.scope.all && <p>All R2 buckets were requested.</p>}
          {!policy.scope.all && <><label><input type="checkbox" disabled={"buckets" in policy.scope && policy.scope.buckets !== undefined} checked={"all" in scopes[index]} onChange={(e) => updateScope(index, e.target.checked ? { type: "r2-bucket", all: true } : { type: "r2-bucket", buckets: [] })} /> All R2 buckets (account-wide)</label>{buckets.map((bucket) => <label key={`${bucket.jurisdiction}:${bucket.name}`} className="dcmsdk-checkbox"><input type="checkbox" disabled={"all" in scopes[index] || ("buckets" in policy.scope && policy.scope.buckets !== undefined)} checked={"buckets" in scopes[index] && scopes[index].buckets.some((b) => b.name === bucket.name && b.jurisdiction === bucket.jurisdiction)} onChange={(e) => { const current = "buckets" in scopes[index] ? scopes[index].buckets : []; updateScope(index, { type: "r2-bucket", buckets: e.target.checked ? [...current, bucket] : current.filter((b) => b.name !== bucket.name || b.jurisdiction !== bucket.jurisdiction) }); }} />{bucket.name} · {bucket.jurisdiction}</label>)}</>}
        </>}
      </fieldset>)}
      <label className="dcmsdk-field">Expiration <input className="dcmsdk-input" aria-label="Token expiration" type="datetime-local" value={expiryInput} max={resolved.options.expiresAt ? new Date(Date.parse(resolved.options.expiresAt) - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : undefined} onChange={(e) => { setExpiresAt(e.currentTarget.value ? new Date(e.currentTarget.value).toISOString() : null); setApprovedSummary(false); }} /><span>Leave blank for no scheduled expiration{resolved.options.expiresAt ? `; the requested maximum is ${resolved.options.expiresAt}.` : "."}</span></label>
      <section className="dcmsdk-info-bg dcmsdk-info-border dcmsdk-border" aria-label="Approval summary"><h3>Approval summary</h3><p>Account: <code>{accountId}</code></p><p>Permissions: {policies.map((p) => p.permission_groups.map((g) => g.name).join(", ")).join("; ")}</p><p>Policies remain separate and retain their individual scopes.</p><p>Expiration: {expiresAt ?? "No scheduled expiration"}</p><p>All-scope grants, if selected, apply across this account.</p></section>
      {!approvedSummary ? <button className="dcmsdk-button dcmsdk-button-primary" disabled={!canReview} onClick={() => setApprovedSummary(true)}>Review these permissions</button> : <button className="dcmsdk-button dcmsdk-button-primary" disabled={!canReview} onClick={() => void approve()}>Approve and create connection</button>}
    </section>}
    {busy && <p role="status">Checking and creating the approved Cloudflare credential…</p>}{error && <p role="alert" className="dcmsdk-error-text">{error}</p>}{outcome && <p role="status">{outcome}</p>}
  </div></main>;
}
