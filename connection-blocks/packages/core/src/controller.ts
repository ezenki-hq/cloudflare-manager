import { createConnectionSelectionController, type ConnectionSelectionState } from "@ezenki/deploy-commander-manager-sdk-core";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createCloudflareApiConsumerActions } from "./consumer.js";
import { createApiRequestDraft, parseApiRequestDraft, type ApiRequestDraft } from "./draft.js";
import { parseCloudflareApiConnectOptions, type CloudflareApiConnectOptions } from "./contracts.js";
import type { CloudflareApiBlockController, CloudflareApiBlockState, CloudflareApiConnectionBlockOptions } from "./types.js";

export function createCloudflareApiBlockController(wire: Wire, onStateChange: (state: CloudflareApiBlockState) => void): CloudflareApiBlockController {
  let options: CloudflareApiConnectionBlockOptions | undefined;
  let draft: ApiRequestDraft = createApiRequestDraft();
  let selection: ReturnType<typeof createConnectionSelectionController> | undefined;
  let selectionState: ConnectionSelectionState = { resources: [], resourceId: undefined, connections: [], selected: [], connectionIds: [], canAdd: true, loading: true, status: { kind: "loading" } };
  let generation = 0; let disposed = false; let pending = false; let requestKey = "";
  const emit = (validationErrors: readonly string[] = []) => {
    if (!options || disposed) return;
    let requestSummary: CloudflareApiConnectOptions | undefined;
    let errors = [...validationErrors];
    if (options.request !== undefined) {
      try { requestSummary = parseCloudflareApiConnectOptions(options.request); }
      catch { errors = ["Manager supplied an invalid Cloudflare API request"]; }
    } else {
      try { parseApiRequestDraft(draft); }
      catch (error) { errors = [error instanceof Error ? error.message : "Complete the connection request"]; }
    }
    const valid = errors.length === 0;
    onStateChange({ ...selectionState, userSupplied: options.request === undefined, draft, ...(requestSummary ? { requestSummary } : {}), validationErrors: errors, pending, canCreate: valid && !pending && !selectionState.loading && !!selectionState.resourceId && selectionState.canAdd });
  };
  const configure = (next: CloudflareApiConnectionBlockOptions) => {
    const nextKey = JSON.stringify([next.request, next.resourceId, next.data.connectionIds]);
    const changed = nextKey !== requestKey;
    options = next;
    if (changed) {
      requestKey = nextKey; generation++;
      selection?.dispose();
      const ownGeneration = generation;
      const getRequest = () => {
        if (disposed || ownGeneration !== generation || !options) throw new Error("Connection request changed");
        return options.request === undefined ? parseApiRequestDraft(draft) : parseCloudflareApiConnectOptions(options.request);
      };
      selection = createConnectionSelectionController(createCloudflareApiConsumerActions(wire, getRequest), (state) => {
        if (disposed || ownGeneration !== generation) return;
        selectionState = state; emit();
      });
      selection.configure({ resource: next.resourceId ? { resourceId: next.resourceId } : { filters: { type: "cloudflare-api", external: true } }, maxConnections: 1, autoSelectSingleConnection: next.autoSelectSingleConnection ?? true, data: next.data, onDataChange: (data) => options?.onDataChange(data) });
    } else {
      selection?.configure({ resource: options.resourceId ? { resourceId: options.resourceId } : { filters: { type: "cloudflare-api", external: true } }, maxConnections: 1, autoSelectSingleConnection: options.autoSelectSingleConnection ?? true, data: options.data, onDataChange: (data) => options?.onDataChange(data) });
    }
    emit();
  };
  return {
    configure,
    setDraft(next) {
      if (pending) return;
      draft = {
        accountId: next.accountId,
        expiresAt: next.expiresAt,
        policies: next.policies.map((policy) => ({
          permissionGroups: policy.permissionGroups.map((selector) => ({ kind: selector.kind, value: selector.value })),
          scopeType: policy.scopeType,
          scopeMode: policy.scopeMode,
          zoneIds: [...policy.zoneIds],
          buckets: policy.buckets.map((bucket) => ({ name: bucket.name, jurisdiction: bucket.jurisdiction })),
        })),
      };
      emit();
    },
    chooseResource(id) { selection?.chooseResource(id); },
    select(id) { selection?.select(id); },
    remove(id) { selection?.remove(id); },
    async create() { if (pending || !selection) return; try { parseCloudflareApiConnectOptions(options?.request === undefined ? parseApiRequestDraft(draft) : options.request); } catch { emit(["Complete a valid Cloudflare API request before continuing"]); return; } pending = true; emit(); await selection.create(); pending = false; emit(); },
    async retry() { if (!options) return; const current = options; requestKey = ""; configure(current); },
    dispose() { disposed = true; generation++; selection?.dispose(); },
  };
}
