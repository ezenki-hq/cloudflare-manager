import { createCoreActions, type OwnedResource } from "@ezenki/deploy-commander-manager-sdk-core";
import { RPC, type Wire } from "@ezenki/deploy-commander-installer-interface";
import { parseManagerRequest, parseS3ConnectOptions, type ManagerRequest, type S3ConnectOptions } from "./contracts";
import { parseCloudflareApiConnectOptions, type CloudflareApiConnectOptions } from "./cloudflare-api-contracts";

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
  { key: "cloudflare-api", kind: "cloudflare-api", name: "Cloudflare API", external: true, labels: {}, actions: ["connect"] },
];

export type RegistrationState =
  | { kind: "registered"; resource: OwnedResource }
  | { kind: "missing" }
  | { kind: "legacy"; resource: OwnedResource }
  | { kind: "unresolved"; resource?: OwnedResource }
  | { kind: "conflict"; resources: readonly OwnedResource[] };

export class RegistrationUnresolvedError extends Error {
  constructor() {
    super("The resource registration outcome is unresolved. Check registration before taking another action.");
    this.name = "RegistrationUnresolvedError";
  }
}

export interface ResolvedConnectRequest {
  resourceId: string;
  resourceName: string;
  managerId: string;
  callingManagerId: string;
  registration: ResourceRegistration;
  options: S3ConnectOptions;
}

export interface ResolvedApiConnectRequest extends Omit<ResolvedConnectRequest, "options"> {
  options: CloudflareApiConnectOptions;
}

export interface ResolvedActionRequest {
  resourceId: string;
  resourceName: string;
  managerId: string;
  callingManagerId: string;
  registration: ResourceRegistration;
  action: string;
  options: unknown;
}

export type ResourceActionHandler = (metadata: Record<string, unknown>) => unknown;

export const resourceActionHandlers: Readonly<Record<string, ResourceActionHandler>> = {
  "s3:connect": parseS3ConnectOptions,
  "cloudflare-api:connect": parseCloudflareApiConnectOptions,
};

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

function labelsMatch(resource: OwnedResource, definition: ResourceRegistration): boolean {
  return Object.entries(definition.labels).every(([key, value]) => resource.resource.labels?.[key] === value);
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
    if (!labelsMatch(resource, definition)) return { kind: "unresolved", resource };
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
  if (state.kind === "unresolved") throw new RegistrationUnresolvedError();
  if (state.kind === "registered") return state.resource;

  let mutationAttempted = false;
  try {
    let resourceId: string;
    if (mode === "adopt") {
      if (state.kind !== "legacy") throw new Error("There is no verified legacy resource to adopt");
      const legacy = state.resource;
      const legacyMetadata = isRecord(legacy.config.metadata) ? legacy.config.metadata : {};
      const metadata = { ...legacyMetadata, ...registrationMetadata(definition) };
      mutationAttempted = true;
      await caller.updateResource(legacy.resource.id, { config: { metadata } });
      resourceId = legacy.resource.id;
    } else {
      if (state.kind === "legacy") throw new Error("Confirm adoption of the existing Cloudflare resource");
      mutationAttempted = true;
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
      if (owned.resource.labels?.[key] !== value) {
        mutationAttempted = true;
        await rpc.setResourceLabel(resourceId, key, value);
      }
    }
    owned = await core.getMyResource(resourceId);
    if (!labelsMatch(owned, definition)) throw new Error("Commander did not confirm the resource labels");
    return owned;
  } catch (error) {
    if (!mutationAttempted) throw error;
    try {
      const reconciled = await inspectRegistration(wire, definition);
      if (reconciled.kind === "registered" && reconciled.resource.resource.manager === current &&
        reconciled.resource.resource.id === reconciled.resource.config.id &&
        reconciled.resource.config.manager === current) return reconciled.resource;
    } catch {
      // Keep the registration locked when the authoritative read also failed.
    }
    throw new RegistrationUnresolvedError();
  }
}

export async function resolveActionRequest(
  wire: Wire,
  value: unknown,
  definitions: readonly ResourceRegistration[] = registrations,
  handlers: Readonly<Record<string, ResourceActionHandler>> = resourceActionHandlers,
): Promise<ResolvedActionRequest> {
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
    entry.external === owned.resource.external && matchesRegistration(owned.config.metadata, entry) && labelsMatch(owned, entry));
  if (!registration) throw new Error("Requested resource registration is unsupported");
  if (!registration.actions.includes(request.action)) throw new Error("Requested action is unsupported");
  const handler = handlers[`${registration.kind}:${request.action}`];
  if (!handler) throw new Error("Requested action is unsupported");

  return {
    resourceId: request.resource,
    resourceName: owned.resource.name,
    managerId,
    callingManagerId,
    registration,
    action: request.action,
    options: handler(request.metadata),
  };
}

export async function resolveRequest(
  wire: Wire,
  value: unknown,
  definitions: readonly ResourceRegistration[] = registrations,
): Promise<ResolvedConnectRequest> {
  const resolved = await resolveActionRequest(wire, value, definitions);
  if (resolved.registration.kind !== "s3" || resolved.action !== "connect") {
    throw new Error("Requested action is unsupported");
  }
  return {
    resourceId: resolved.resourceId,
    resourceName: resolved.resourceName,
    managerId: resolved.managerId,
    callingManagerId: resolved.callingManagerId,
    registration: resolved.registration,
    options: resolved.options as S3ConnectOptions,
  };
}

export async function resolveApiRequest(wire: Wire, value: unknown): Promise<ResolvedApiConnectRequest> {
  const resolved = await resolveActionRequest(wire, value);
  if (resolved.registration.kind !== "cloudflare-api" || resolved.action !== "connect") throw new Error("Requested action is unsupported");
  return { ...resolved, options: resolved.options as CloudflareApiConnectOptions };
}
