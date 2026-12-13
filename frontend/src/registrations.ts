import { createCoreActions, type OwnedResource } from "@ezenki/deploy-commander-manager-sdk-core";
import { RPC, type Wire } from "@ezenki/deploy-commander-installer-interface";
import { parseManagerRequest, parseS3ConnectOptions, type ManagerRequest, type S3ConnectOptions } from "./contracts";

export interface ResourceRegistration {
  key: string;
  kind: string;
  name: string;
  external: boolean;
  labels: Readonly<Record<string, string>>;
  actions: readonly string[];
}

export const registrations: readonly ResourceRegistration[] = [
  { key: "cloudflare-r2-s3", kind: "s3", name: "Cloudflare R2 S3", external: true, labels: { cdn: "supported" }, actions: ["connect"] },
];

export type RegistrationState =
  | { kind: "registered"; resource: OwnedResource }
  | { kind: "missing" }
  | { kind: "legacy"; resource: OwnedResource }
  | { kind: "conflict"; resources: readonly OwnedResource[] };

export interface ResolvedConnectRequest {
  resourceId: string;
  resourceName: string;
  managerId: string;
  callingManagerId: string;
  registration: ResourceRegistration;
  options: S3ConnectOptions;
}

const LEGACY_MARKER = { provider: "cloudflare-r2", role: "provisioner", contract_version: 1 } as const;
const PAGE_SIZE = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function registrationMetadata(definition: ResourceRegistration): Record<string, unknown> {
  return { registrationKey: definition.key, actions: [...definition.actions] };
}

function matchesRegistration(value: unknown, definition: ResourceRegistration): boolean {
  if (!isRecord(value) || value.registrationKey !== definition.key || !Array.isArray(value.actions)) return false;
  const actions = value.actions;
  return actions.length === definition.actions.length && definition.actions.every((action) => actions.includes(action));
}

function isLegacyProvisioner(resource: OwnedResource, definition: ResourceRegistration): boolean {
  const metadata = resource.config.metadata;
  return resource.resource.type === definition.kind && resource.resource.name === definition.name &&
    resource.resource.external === definition.external && isRecord(metadata) &&
    metadata.provider === LEGACY_MARKER.provider && metadata.role === LEGACY_MARKER.role &&
    metadata.contract_version === LEGACY_MARKER.contract_version;
}

async function listOwnedResources(wire: Wire, kind: string): Promise<OwnedResource[]> {
  const checked = RPC.SetupCheckedRPCCaller(wire);
  const core = createCoreActions(wire);
  const summaries = [];
  for (let offset = 0, total = Number.POSITIVE_INFINITY; offset < total;) {
    const page = await checked.getMyResources({ type: kind, limit: PAGE_SIZE, offset });
    if (page.offset !== offset || !Number.isSafeInteger(page.total) || page.total < 0 || (!page.items.length && offset < page.total)) {
      throw new TypeError("Commander returned an invalid owned resource page");
    }
    summaries.push(...page.items);
    total = page.total;
    offset += page.items.length;
  }
  return Promise.all(summaries.map((summary) => core.getMyResource(summary.id)));
}

export async function inspectRegistration(wire: Wire, definition: ResourceRegistration): Promise<RegistrationState> {
  const resources = await listOwnedResources(wire, definition.kind);
  const matching = resources.filter((resource) => matchesRegistration(resource.config.metadata, definition));
  if (matching.length > 1) return { kind: "conflict", resources: matching };
  if (matching.length === 1) {
    const resource = matching[0];
    if (resource.resource.name !== definition.name || resource.resource.external !== definition.external) {
      return { kind: "conflict", resources: matching };
    }
    return { kind: "registered", resource };
  }

  const legacy = resources.filter((resource) => isLegacyProvisioner(resource, definition));
  if (legacy.length > 1) return { kind: "conflict", resources: legacy };
  return legacy.length === 1 ? { kind: "legacy", resource: legacy[0] } : { kind: "missing" };
}

export async function registerResource(
  wire: Wire,
  definition: ResourceRegistration,
  mode: "create" | "adopt",
): Promise<OwnedResource> {
  const caller = RPC.SetupRPCCaller(wire);
  const current = await caller.getManager();
  const state = await inspectRegistration(wire, definition);
  if (state.kind === "conflict") throw new Error("More than one resource matches this registration");
  if (state.kind === "registered") return state.resource;

  let resourceId: string;
  if (mode === "adopt") {
    if (state.kind !== "legacy") throw new Error("There is no verified legacy resource to adopt");
    const legacy = state.resource;
    const legacyMetadata = isRecord(legacy.config.metadata) ? legacy.config.metadata : {};
    const metadata = { ...legacyMetadata, ...registrationMetadata(definition) };
    await caller.updateResource(legacy.resource.id, { config: { metadata } });
    resourceId = legacy.resource.id;
  } else {
    if (state.kind === "legacy") throw new Error("Confirm adoption of the existing Cloudflare resource");
    const created = await caller.createResource(
      { metadata: registrationMetadata(definition), name: definition.name },
      definition.external,
      definition.name,
      definition.kind,
      { ...definition.labels },
    );
    resourceId = created.resource.id;
  }

  const core = createCoreActions(wire);
  let owned = await core.getMyResource(resourceId);
  if (owned.resource.manager !== current || owned.resource.id !== resourceId ||
    owned.config.manager !== current || owned.config.id !== resourceId ||
    owned.resource.type !== definition.kind || owned.resource.name !== definition.name ||
    owned.resource.external !== definition.external || !matchesRegistration(owned.config.metadata, definition)) {
    throw new Error("Commander could not verify the registered resource");
  }

  const rpc = RPC.SetupRPCCaller(wire);
  for (const [key, value] of Object.entries(definition.labels)) {
    if (owned.resource.labels?.[key] !== value) await rpc.setResourceLabel(resourceId, key, value);
  }
  owned = await core.getMyResource(resourceId);
  if (Object.entries(definition.labels).some(([key, value]) => owned.resource.labels?.[key] !== value)) {
    throw new Error("Commander did not confirm the resource labels");
  }
  return owned;
}

export async function resolveRequest(
  wire: Wire,
  value: unknown,
  definitions: readonly ResourceRegistration[] = registrations,
): Promise<ResolvedConnectRequest> {
  const request: ManagerRequest = parseManagerRequest(value);
  if (definitions.length === 0) throw new Error("No resource registrations are configured");
  const caller = RPC.SetupRPCCaller(wire);
  const [managerId, callingManagerId] = await Promise.all([caller.getManager(), caller.getCallingManager()]);
  if (!callingManagerId || callingManagerId === managerId) throw new Error("A different calling manager is required");

  const core = createCoreActions(wire);
  const owned = await core.getMyResource(request.resource);
  if (owned.resource.id !== request.resource || owned.config.id !== request.resource ||
    owned.resource.manager !== managerId || owned.config.manager !== managerId) {
    throw new Error("Requested resource is not owned by this manager");
  }
  const registration = definitions.find((entry) => entry.kind === owned.resource.type && entry.name === owned.resource.name &&
    entry.external === owned.resource.external && matchesRegistration(owned.config.metadata, entry));
  if (!registration) throw new Error("Requested resource registration is unsupported");
  if (!registration.actions.includes(request.action)) throw new Error("Requested action is unsupported");
  if (registration.kind !== "s3" || request.action !== "connect") throw new Error("Requested action is unsupported");

  return {
    resourceId: request.resource,
    resourceName: owned.resource.name,
    managerId,
    callingManagerId,
    registration,
    options: parseS3ConnectOptions(request.metadata),
  };
}
