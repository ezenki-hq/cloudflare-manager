import { useEffect, useMemo, useState } from "react";
import type { CloudflareApiBlockState, CloudflareApiConnectionBlockProps } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
import { createApiRequestDraft, createCloudflareApiBlockController } from "@ezenki/deploy-commander-cloudflare-api-connection-core";
import { ConfigurationSection, SectionStatus } from "@ezenki/deploy-commander-manager-sdk-react";
import { CloudflareApiRequestForm } from "./CloudflareApiRequestForm.js";

const initial: CloudflareApiBlockState = { resources: [], resourceId: undefined, connections: [], selected: [], connectionIds: [], canAdd: true, loading: true, status: { kind: "loading" }, userSupplied: true, draft: createApiRequestDraft(), validationErrors: [], pending: false, canCreate: false };
export function CloudflareApiConnectionBlock(props: CloudflareApiConnectionBlockProps) {
  const [state, setState] = useState(initial);
  const controller = useMemo(() => createCloudflareApiBlockController(props.wire, setState), [props.wire]);
  useEffect(() => { controller.configure(props); }, [controller, props.request, props.resourceId, props.autoSelectSingleConnection, props.data, props.onDataChange]);
  useEffect(() => () => controller.dispose(), [controller]);
  return <ConfigurationSection title={props.title ?? "Cloudflare API connection"} description={props.description} initialData={{ connectionIds: [] }} loading={state.loading}>
    {() => <div className="space-y-4">
      {state.resources.length > 1 && <label className="dcmsdk-field"><span className="dcmsdk-label">Resource</span><select aria-label="Cloudflare API resource" className="dcmsdk-input" value={state.resourceId ?? ""} disabled={state.loading || state.pending} onChange={(e) => controller.chooseResource(e.currentTarget.value)}>{state.resources.map((resource) => <option key={resource.id} value={resource.id}>{resource.name} · {resource.manager} · {resource.id}</option>)}</select></label>}
      {state.connections.map((connection) => <button key={connection.id} type="button" className="dcmsdk-button dcmsdk-button-secondary" disabled={state.loading || state.pending || state.connectionIds.includes(connection.id)} onClick={() => controller.select(connection.id)}>Select {connection.id}</button>)}
      {state.selected.map((connection) => <span className="dcmsdk-connection-id" key={connection.id}>{connection.id}<button type="button" aria-label={`Remove ${connection.id}`} onClick={() => controller.remove(connection.id)}>Remove</button></span>)}
      {state.userSupplied ? <CloudflareApiRequestForm draft={state.draft} disabled={state.pending} errors={state.validationErrors} onChange={(draft) => controller.setDraft(draft)} /> : <section aria-label="Requested Cloudflare API permissions"><h3>Requested permissions</h3>{state.requestSummary?.policies.map((policy, index) => <p key={index}>{policy.permissionGroups.map((group) => "name" in group ? group.name : group.id).join(", ")} · {policy.scope.type}</p>)}{state.validationErrors.map((error) => <p role="alert" key={error}>{error}</p>)}</section>}
      <button type="button" className="dcmsdk-button dcmsdk-button-primary" disabled={!state.canCreate} onClick={() => void controller.create()}>Create Cloudflare API connection</button>
      <button type="button" className="dcmsdk-button dcmsdk-button-secondary" disabled={state.pending} onClick={() => void controller.retry()}>Retry</button>
      <SectionStatus status={state.status} />
    </div>}
  </ConfigurationSection>;
}
