import { useEffect, useState, type ReactNode } from "react";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import type { ConnectionResult } from "./contracts";
import type { ManagerConfig } from "./config";
import { ManagerInvocationSection } from "@ezenki/deploy-commander-manager-sdk-react";
import { ConnectView } from "./ConnectView";
import { inspectRegistration, registerResource, RegistrationUnresolvedError, registrations, type RegistrationState } from "./registrations";

const invocationDefinition = {
  parseMetadata: (value: unknown) => value,
  validateResult(result: ConnectionResult) {
    if (result.kind === "cancelled") return;
    if (result.kind !== "created" || !result.resourceId.trim() || !result.connectionId.trim()) {
      throw new TypeError("Connection result is invalid");
    }
  },
};

function RegistrationHome({ wire }: { wire: Wire }): ReactNode {
  const [state, setState] = useState<RegistrationState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const definition = registrations[0];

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
    <main className="dcmsdk-installer-shell">
      <div className="dcmsdk-installer-content">
        <p className="dcmsdk-installer-eyebrow">Deploy Commander · Cloudflare</p>
        <h1 className="dcmsdk-installer-title">Cloudflare Manager</h1>
        <p>Register this manager’s existing Cloudflare R2 bucket connection resource. Buckets are selected when a consuming manager requests a connection.</p>
        {error && <p role="alert" className="dcmsdk-alert">{error}</p>}
        {loading && <p role="status">Checking resource registration…</p>}
        {state?.kind === "registered" && (
          <section aria-label="Registered resource">
            <h2>{state.resource.resource.name}</h2>
            <p>Resource ID: <code>{state.resource.resource.id}</code></p>
            <p>Kind: <code>{state.resource.resource.type}</code></p>
            <p>CDN support: <code>{state.resource.resource.labels?.cdn === "supported" ? "supported" : "not registered"}</code></p>
            <button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={loading} onClick={() => void refresh()}>Check registration</button>
          </section>
        )}
        {state?.kind === "missing" && (
          <section>
            <h2>Resource not registered</h2>
            <p>The manager needs one external <code>s3</code> resource before consumers can request connections.</p>
            <button className="dcmsdk-button dcmsdk-button-primary" type="button" disabled={loading} onClick={() => void setup("create")}>Register Cloudflare R2 S3</button>
          </section>
        )}
        {state?.kind === "legacy" && (
          <section>
            <h2>Existing Cloudflare resource found</h2>
            <p>Adoption keeps the resource ID and adds the <code>cdn: supported</code> label and the <code>connect</code> action. Confirm that consumers are ready for the new request contract.</p>
            <button className="dcmsdk-button dcmsdk-button-primary" type="button" disabled={loading} onClick={() => void setup("adopt")}>Adopt existing resource</button>
          </section>
        )}
        {state?.kind === "conflict" && <p role="alert" className="dcmsdk-alert">More than one resource matches this registration. Resolve the conflict in Commander before continuing.</p>}
        {state?.kind === "unresolved" && <section aria-label="Unresolved resource registration"><h2>Registration outcome unresolved</h2><p role="alert">A registration change may have completed. Check registration before taking another action.</p><button className="dcmsdk-button dcmsdk-button-secondary" type="button" disabled={loading} onClick={() => void refresh()}>Check registration</button></section>}
        {!state && !loading && <button className="dcmsdk-button dcmsdk-button-secondary" type="button" onClick={() => void refresh()}>Check registration</button>}
      </div>
    </main>
  );
}

export function App({ wire, config }: { wire: Wire; config: ManagerConfig }): ReactNode {
  return (
    <ManagerInvocationSection<unknown, ConnectionResult>
      wire={wire}
      definition={invocationDefinition}
      standalone={() => <RegistrationHome wire={wire} />}
      called={({ metadata, callingManagerId, complete, fail }) => (
        <ConnectView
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
