import type { ConnectionSummary } from "@ezenki/deploy-commander-manager-sdk-core";
import type { CloudflareApiConnectOptions } from "./contracts.js";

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
