import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createCoreActions, type ConnectionSummary } from "@ezenki/deploy-commander-manager-sdk-core";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import type { ManagerConfig } from "./config";
import { parseCloudflareApiConnection } from "./cloudflare-api-contracts";
import { createApiOAuth } from "./oauth";
import { discoverExtensions, resolveExtension } from "./extensions";
import { createRevocationOperation, loadRevocationTarget, type RevocationOutcome, type RevocationTarget } from "./revocation";
import { inspectRegistration, registrations } from "./registrations";
import { runEventSource } from "./run-events";

interface Row { summary: ConnectionSummary; target?: RevocationTarget; error?: string; config: ReturnType<typeof parseCloudflareApiConnection> }
export function ApiConnectionsView({ wire, config }: { wire: Wire; config: ManagerConfig }): ReactNode {
  const [rows, setRows] = useState<Row[]>([]), [loading, setLoading] = useState(true), [message, setMessage] = useState<string | null>(null);
  const [oauthId, setOauthId] = useState(config.oauthManagerId ?? ""), [oauth, setOauth] = useState<ReturnType<typeof createApiOAuth> | null>(null);
  const [oauthRows, setOauthRows] = useState<Array<{ manager_id: string }>>([]);
  const [status, setStatus] = useState("checking"), [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [outcomes, setOutcomes] = useState<Record<string, RevocationOutcome>>({});
  const operation = useMemo(() => oauth ? createRevocationOperation(wire, oauth) : null, [wire, oauth]);

  async function refresh() {
    setLoading(true); setMessage(null);
    try {
      const registered = await inspectRegistration(wire, registrations[1]);
      if (registered.kind !== "registered") throw new Error("Cloudflare API resource is not registered");
      const core = createCoreActions(wire), all: ConnectionSummary[] = [];
      for (let offset = 0, total = Number.POSITIVE_INFINITY; offset < total;) {
        const page = await core.getConnections({ resource: registered.resource.resource.id, limit: 50, offset });
        if (page.offset !== offset || page.items.length === 0 && offset < page.total) throw new Error("Invalid connection list");
        all.push(...page.items); total = page.total; offset += page.items.length;
      }
      const found: Row[] = [];
      for (const summary of all) {
        try {
          const detail = await core.getConnection(summary.id);
          if (detail.connection.resource !== registered.resource.resource.id || detail.connection.manager !== summary.manager || detail.connection.external !== true) continue;
          const parsed = parseCloudflareApiConnection(detail.config.metadata);
          let target: RevocationTarget | undefined, error: string | undefined;
          try { target = await loadRevocationTarget(wire, registered.resource.resource.id, summary.id); }
          catch (issue) { error = issue instanceof Error ? issue.message : "Protected revocation provenance could not be verified."; }
          found.push({ summary, target, error, config: parsed });
        } catch { /* malformed and non-API connections are excluded */ }
      }
      setRows(found);
    } catch { setMessage("Cloudflare API connections could not be verified. Check the resource registration and retry."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [wire]);
  useEffect(() => {
    let active = true;
    if (!oauthId || config.apiOAuth.kind !== "configured") { setOauth(null); setStatus(config.apiOAuth.kind === "missing" ? "missing" : "checking"); return; }
    void resolveExtension(wire, "oauth", oauthId).then(() => {
      if (!active || config.apiOAuth.kind !== "configured") return;
      const value = createApiOAuth(wire, oauthId, config.apiOAuth.settings); setOauth(value);
      void value.status().then((state) => active && setStatus(state.kind)).catch(() => active && setStatus("failed"));
    }).catch(() => active && setStatus("failed"));
    return () => { active = false; };
  }, [wire, oauthId, config.apiOAuth]);
  useEffect(() => {
    let active = true;
    void discoverExtensions(wire, "oauth").then((items) => {
      if (!active) return;
      setOauthRows(items.map((item) => ({ manager_id: item.manager_id })));
      if (!items.some((item) => item.manager_id === oauthId)) {
        const preferred = config.oauthManagerId && items.some((item) => item.manager_id === config.oauthManagerId) ? config.oauthManagerId : items.length === 1 ? items[0].manager_id : "";
        setOauthId(preferred);
      }
    }).catch(() => active && setStatus("failed"));
    return () => { active = false; };
  }, [wire, oauthId, config.oauthManagerId]);

  async function authorize() {
    if (!oauth) return;
    const popup = window.open("about:blank", "_blank");
    if (!popup) { setMessage("Allow a new tab to open, then retry Cloudflare authorization."); return; }
    try { const attempt = await oauth.begin(); popup.opener = null; popup.location.href = attempt.launchUrl; setStatus("pending"); }
    catch { popup.close(); setStatus("failed"); setMessage("Cloudflare authorization could not be started."); }
  }
  async function checkAuthorization() {
    if (!oauth) return;
    setStatus("checking");
    try { setStatus((await oauth.status()).kind); }
    catch { setStatus("failed"); setMessage("Cloudflare authorization status could not be checked."); }
  }
  useEffect(() => {
    const source = runEventSource(wire);
    if (!source || !operation) return;
    const subscriptions = rows.flatMap((row) => {
      const target = row.target, outcome = outcomes[row.summary.id];
      if (!target || outcome?.kind !== "pending") return [];
      const queue = `cloudflare-revoke-${target.connectionId}`;
      return [source.subscribe(queue, () => {
        void operation.check(target).then((next) => {
          setOutcomes((current) => ({ ...current, [target.connectionId]: next }));
          if (next.kind === "success") void refresh();
        }).catch(() => setMessage("Revocation status could not be checked."));
      })];
    });
    return () => { subscriptions.forEach((unsubscribe) => unsubscribe()); };
  }, [wire, rows, outcomes, operation]);

  async function revoke(target: RevocationTarget) {
    if (!operation || busy) return;
    setBusy(true); setMessage(null);
    try { const next = await operation.start(target); setOutcomes((current) => ({ ...current, [target.connectionId]: next })); setConfirming(null); }
    catch { setMessage("Revocation could not be started. No connection record was removed."); }
    finally { setBusy(false); }
  }
  async function check(target: RevocationTarget) {
    if (!operation || busy) return;
    setBusy(true);
    try { const next = await operation.check(target); setOutcomes((current) => ({ ...current, [target.connectionId]: next })); if (next.kind === "success") await refresh(); }
    catch { setMessage("Revocation status could not be checked."); }
    finally { setBusy(false); }
  }
  return <section className="dcmsdk-installer-content" aria-label="Cloudflare API connections">
    <h2>Cloudflare API connections</h2>
    <p>Revoke only connections created by this resource with verified issuance provenance. Existing S3 connections are not listed.</p>
    {config.apiOAuth.kind === "missing" && <p role="alert">{config.apiOAuth.message}</p>}
    {config.apiOAuth.kind === "configured" && <><p>API OAuth authorization: <strong>{status}</strong></p>{oauthRows.length > 1 && <label className="dcmsdk-field">OAuth extension<select className="dcmsdk-input" value={oauthId} onChange={(event) => setOauthId(event.currentTarget.value)}><option value="">Select OAuth extension</option>{oauthRows.map((item) => <option key={item.manager_id} value={item.manager_id}>{item.manager_id}</option>)}</select></label>}{oauth && status !== "authorized" && <button className="dcmsdk-button dcmsdk-button-primary" disabled={busy} onClick={() => void authorize()}>Authorize API token revocation</button>}{oauth && <button className="dcmsdk-button dcmsdk-button-secondary" disabled={busy} onClick={() => void checkAuthorization()}>Check OAuth authorization</button>}</>}
    {message && <p role="alert">{message}</p>}{loading && <p role="status">Loading Cloudflare API connections…</p>}
    <button className="dcmsdk-button dcmsdk-button-secondary" disabled={loading || busy} onClick={() => void refresh()}>Refresh connections</button>
    {rows.length === 0 && !loading && <p>No Cloudflare API connections were found.</p>}
    {rows.map((row) => {
      const target = row.target, outcome = outcomes[row.summary.id];
      return <article key={row.summary.id} className="dcmsdk-info-bg dcmsdk-info-border dcmsdk-border">
        <h3>Connection <code>{row.summary.id}</code></h3><p>Consumer: <code>{row.summary.manager}</code></p><p>Account: <code>{row.config.accountId}</code></p><p>Token ID: <code>{row.config.tokenId}</code></p><p>Expiration: {row.config.expiresAt ?? "No scheduled expiration"}</p>
        {row.error && <p role="alert">Revocation is unavailable: {row.error}</p>}
        {outcome && <p role="status">{outcome.kind === "success" ? "Cloudflare token revoked and connection removed." : outcome.kind === "pending" ? `Revocation run pending: ${outcome.runId}` : outcome.message}</p>}
        {target && !confirming && !outcome && <button className="dcmsdk-button dcmsdk-button-danger" disabled={busy || status !== "authorized"} onClick={() => setConfirming(target.connectionId)}>Revoke token and connection</button>}
        {target && confirming === target.connectionId && <div><p>Cloudflare will revoke this API token and then remove this connection. This cannot be undone.</p><button className="dcmsdk-button dcmsdk-button-danger" disabled={busy || status !== "authorized"} onClick={() => void revoke(target)}>Confirm revocation</button><button className="dcmsdk-button dcmsdk-button-secondary" disabled={busy} onClick={() => setConfirming(null)}>Cancel</button></div>}
        {target && outcome && outcome.kind !== "success" && <button className="dcmsdk-button dcmsdk-button-secondary" disabled={busy} onClick={() => void check(target)}>Check or continue revocation</button>}
      </article>;
    })}
  </section>;
}
