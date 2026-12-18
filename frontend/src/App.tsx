import { useEffect, useState, type ReactNode } from "react";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import type { ConnectionResult } from "./contracts";
import type { ManagerConfig } from "./config";
import { ManagerInvocationSection } from "@ezenki/deploy-commander-manager-sdk-react";
import { ConnectView } from "./ConnectView";
import { CloudflareApiConnectView } from "./CloudflareApiConnectView";
import { ApiConnectionsView } from "./ApiConnectionsView";
import { inspectRegistration, registerResource, RegistrationUnresolvedError, registrations, resolveActionRequest, type RegistrationState } from "./registrations";

const invocationDefinition = {
  parseMetadata: (value: unknown) => value,
  validateResult(result: ConnectionResult) {
    if (result.kind === "cancelled") return;
    if (result.kind !== "created" || !result.resourceId.trim() || !result.connectionId.trim()) {
      throw new TypeError("Connection result is invalid");
    }
  },
};

function RegistrationCard({ wire, definition }: { wire: Wire; definition: typeof registrations[number] }): ReactNode {
  const [state, setState] = useState<RegistrationState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const next = await inspectRegistration(wire, definition);
      if (state?.kind === "unresolved" && ["missing", "legacy", "unresolved"].includes(next.kind)) {
        setState(next.kind === "unresolved" ? next : { kind: "unresolved" });
      } else setState(next);
    } catch {
      setError("Commander could not verify this resource registration. Check the manager connection and retry.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void refresh(); }, [wire]);

  async function setup(mode: "create" | "adopt") {
    setLoading(true);
    setError(null);
    try {
      setState({ kind: "registered", resource: await registerResource(wire, definition, mode) });
    } catch (error) {
      setError("Commander could not confirm the registration change. Check registration before trying again.");
      if (error instanceof RegistrationUnresolvedError) setState({ kind: "unresolved" });
      else { try { setState(await inspectRegistration(wire, definition)); } catch { setState(null); } }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="dcmsdk-installer-content">
      <div className="dcmsdk-installer-content">
        <p className="dcmsdk-installer-eyebrow">Deploy Commander · Cloudflare</p>
        <h2>{definition.name}</h2>
        <p>Register the external Cloudflare resources that consuming managers can connect to.</p>
        {error && <p role="alert" className="dcmsdk-alert">{error}</p>}
        {loading && <p role="status">Checking resource registration…</p>}
        {state?.kind === "registered" && (
          <section aria-label="Registered resource">
            <h2>{state.resource.resource.name}</h2>
            <p>Resource ID: <code>{state.resource.resource.id}</code></p>
            <p>Kind: <code>{state.resource.resource.type}</code></p>
            {definition.kind === "s3" && <p>CDN support: <code>{state.resource.resource.labels?.cdn === "supported" ? "supported" : "not registered"}</code></p>}
            <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={loading} onClick={() => void refresh()}>Check registration</button>
          </section>
        )}
        {state?.kind === "missing" && (
          <section>
            <h2>Resource not registered</h2>
            <p>The manager needs one external <code>{definition.kind}</code> resource before consumers can request connections.</p>
            <button className="dcmsdk-button dcmsdk-button-primary" type="button" disabled={loading} onClick={() => void setup("create")}>Register {definition.name}</button>
          </section>
        )}
        {state?.kind === "legacy" && (
          <section>
            <h2>Existing Cloudflare resource found</h2>
            <p>Adoption keeps the resource ID and adds the supported <code>connect</code> action. Confirm that consumers are ready for the new request contract.</p>
            <button className="dcmsdk-button dcmsdk-button-primary" type="button" disabled={loading} onClick={() => void setup("adopt")}>Adopt existing resource</button>
          </section>
        )}
        {state?.kind === "conflict" && <p role="alert" className="dcmsdk-alert">More than one resource matches this registration. Resolve the conflict in Commander before continuing.</p>}
        {state?.kind === "unresolved" && <section aria-label="Unresolved resource registration"><h2>Registration outcome unresolved</h2><p role="alert">A registration change may have completed. Check registration before taking another action.</p><button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={loading} onClick={() => void refresh()}>Check registration</button></section>}
        {!state && !loading && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" onClick={() => void refresh()}>Check registration</button>}
      </div>
    </div>
  );
}

function RegistrationHome({ wire, config }: { wire: Wire; config: ManagerConfig }): ReactNode {
  const [managing, setManaging] = useState(false);
  return <main className="dcmsdk-installer-shell"><header className="dcmsdk-installer-content"><p className="dcmsdk-installer-eyebrow">Deploy Commander · Cloudflare</p><h1 className="dcmsdk-installer-title">Cloudflare Manager</h1></header><div>
    {registrations.map((definition) => <RegistrationCard key={definition.key} wire={wire} definition={definition} />)}
    <div className="dcmsdk-installer-content"><button className="dcmsdk-button dcmsdk-button-secondary" type="button" onClick={() => setManaging((value) => !value)}>{managing ? "Hide API connections" : "Manage API connections"}</button></div>
    {managing && <ApiConnectionsView wire={wire} config={config} />}
  </div></main>;
}

function RequestRouter(props: { wire: Wire; request: unknown; callingManagerId: string; config: ManagerConfig; complete(result: ConnectionResult): void; fail(error: { message: string; status?: number; details?: unknown }): void }): ReactNode {
  const [route, setRoute] = useState<{ identity: string; kind: string } | null>(null);
  let identity: string;
  try { identity = `${props.callingManagerId}:${JSON.stringify(props.request) ?? ""}`; }
  catch { identity = `${props.callingManagerId}:invalid-request`; }
  useEffect(() => {
    let active = true;
    void resolveActionRequest(props.wire, props.request).then((action) => {
      if (action.callingManagerId !== props.callingManagerId) throw new Error("Caller changed");
      if (active) setRoute({ identity, kind: action.registration.kind });
    }).catch(() => { if (active) { setRoute({ identity, kind: "invalid" }); props.fail({ message: "The connection request is invalid or the resource is unavailable.", status: 400 }); } });
    return () => { active = false; };
  }, [props.wire, props.request, props.callingManagerId, identity]);
  if (!route || route.identity !== identity) return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content"><p role="status">Verifying the requested Cloudflare resource…</p></div></main>;
  if (route.kind === "s3") return <ConnectView {...props} />;
  if (route.kind === "cloudflare-api") return <CloudflareApiConnectView {...props} />;
  return <main className="dcmsdk-installer-shell"><div className="dcmsdk-installer-content"><p role="alert">This resource kind is not supported.</p></div></main>;
}

export function App({ wire, config }: { wire: Wire; config: ManagerConfig }): ReactNode {
  return (
    <ManagerInvocationSection<unknown, ConnectionResult>
      wire={wire}
      definition={invocationDefinition}
      standalone={() => <RegistrationHome wire={wire} config={config} />}
      called={({ metadata, callingManagerId, complete, fail }) => (
        <RequestRouter
          wire={wire}
          request={metadata}
          callingManagerId={callingManagerId}
          config={config}
          complete={complete}
          fail={fail}
        />
      )}
    />
  );
}
