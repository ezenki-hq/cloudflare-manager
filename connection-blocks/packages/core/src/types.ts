import type { ConnectionSelectionState, ConnectionSummary } from "@ezenki/deploy-commander-manager-sdk-core";
import type { CloudflareApiConnectOptions } from "./contracts.js";
import type { ApiRequestDraft } from "./draft.js";

export interface CloudflareApiConnectionBlockData { readonly connectionIds: readonly string[] }
export interface CloudflareApiConnectionBlockOptions {
  request?: CloudflareApiConnectOptions;
  resourceId?: string;
  autoSelectSingleConnection?: boolean;
  data: CloudflareApiConnectionBlockData;
  onDataChange(next: CloudflareApiConnectionBlockData): void;
}
export interface CloudflareApiConnectionBlockProps extends CloudflareApiConnectionBlockOptions {
  wire: import("@ezenki/deploy-commander-installer-interface").Wire;
  title?: string;
  description?: string;
}
export type SafeConnectionSummary = Pick<ConnectionSummary, "id" | "resource" | "manager" | "external" | "created_at" | "updated_at" | "labels">;
export interface CloudflareApiBlockState extends ConnectionSelectionState {
  userSupplied: boolean;
  draft: ApiRequestDraft;
  requestSummary?: CloudflareApiConnectOptions;
  validationErrors: readonly string[];
  pending: boolean;
  canCreate: boolean;
}
export interface CloudflareApiBlockController {
  configure(options: CloudflareApiConnectionBlockOptions): void;
  setDraft(draft: ApiRequestDraft): void;
  chooseResource(resourceId: string): void;
  select(connectionId: string): void;
  remove(connectionId: string): void;
  create(): Promise<void>;
  retry(): Promise<void>;
  dispose(): void;
}
