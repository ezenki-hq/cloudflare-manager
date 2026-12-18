import type { ApiOAuthSettings, OAuthSettings } from "./oauth";

export type ManagerConfig = {
  oauth: { kind: "configured"; settings: OAuthSettings } | { kind: "missing"; message: string };
  apiOAuth: { kind: "configured"; settings: ApiOAuthSettings } | { kind: "missing"; message: string };
  oauthManagerId?: string;
  senderManagerId?: string;
};

export interface ManagerEnvironment {
  VITE_CLOUDFLARE_OAUTH_CLIENT_ID?: string;
  VITE_CLOUDFLARE_OAUTH_RETURN_URL?: string;
  VITE_CLOUDFLARE_OAUTH_READ_ONLY_SCOPES?: string;
  VITE_CLOUDFLARE_OAUTH_READ_WRITE_SCOPES?: string;
  VITE_CLOUDFLARE_OAUTH_API_SCOPES?: string;
  VITE_COMMANDER_OAUTH_MANAGER_ID?: string;
  VITE_COMMANDER_SENDER_MANAGER_ID?: string;
}

export const API_REQUIRED_OAUTH_SCOPES = ["account_api_tokens:create", "account_api_tokens:write"] as const;

function scopes(value: string | undefined): readonly string[] | null {
  if (typeof value !== "string") return null;
  const values = value.trim().split(/\s+/).filter(Boolean);
  if (!values.length || new Set(values).size !== values.length) return null;
  return values;
}

function httpsUrl(value: string | undefined): value is string {
  if (typeof value !== "string" || !value.trim() || value !== value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}

function optionalId(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function readManagerConfig(env: ManagerEnvironment): ManagerConfig {
  const clientId = env.VITE_CLOUDFLARE_OAUTH_CLIENT_ID?.trim() ?? "";
  const returnUrl = env.VITE_CLOUDFLARE_OAUTH_RETURN_URL;
  const readOnly = scopes(env.VITE_CLOUDFLARE_OAUTH_READ_ONLY_SCOPES);
  const readWrite = scopes(env.VITE_CLOUDFLARE_OAUTH_READ_WRITE_SCOPES);
  const apiScopes = scopes(env.VITE_CLOUDFLARE_OAUTH_API_SCOPES);
  const config: ManagerConfig = {
    oauth: !clientId || !httpsUrl(returnUrl) || !readOnly || !readWrite
      ? { kind: "missing", message: "Configure the Cloudflare OAuth client ID, HTTPS return URL, and both verified scope profiles to authorize R2 connections." }
      : { kind: "configured", settings: { clientId, returnUrl, scopes: { "read-only": readOnly, "read-write": readWrite } } },
    apiOAuth: !clientId || !httpsUrl(returnUrl) || !apiScopes || API_REQUIRED_OAUTH_SCOPES.some((scope) => !apiScopes.includes(scope))
      ? { kind: "missing", message: "Configure the Cloudflare OAuth client ID, HTTPS return URL, and verified API scope profile with account_api_tokens:create and account_api_tokens:write." }
      : { kind: "configured", settings: { clientId, returnUrl, scopes: apiScopes } },
  };
  const oauthManagerId = optionalId(env.VITE_COMMANDER_OAUTH_MANAGER_ID);
  const senderManagerId = optionalId(env.VITE_COMMANDER_SENDER_MANAGER_ID);
  if (oauthManagerId) config.oauthManagerId = oauthManagerId;
  if (senderManagerId) config.senderManagerId = senderManagerId;
  return config;
}
