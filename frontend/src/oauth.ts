import { createExtensionActions } from "@ezenki/deploy-commander-manager-sdk-core";
import type { JSONValue, Wire } from "@ezenki/deploy-commander-installer-interface";
import type { S3Access } from "./contracts";

export interface OAuthSettings {
  clientId: string;
  returnUrl: string;
  scopes: Record<S3Access, readonly string[]>;
}

export interface ApiOAuthSettings {
  clientId: string;
  returnUrl: string;
  scopes: readonly string[];
}

export interface OAuthAttempt {
  authorizationId: string;
  expiresAt: string;
  launchUrl: string;
  callbackUrl: string;
}

export type OAuthStatus =
  | { kind: "missing" }
  | { kind: "pending" }
  | { kind: "expired" }
  | { kind: "insufficient_scope" }
  | { kind: "authorized"; authorizationId: string };

export interface OAuthAuthorization {
  begin(): Promise<OAuthAttempt>;
  status(attemptId?: string): Promise<OAuthStatus>;
  accessToken(): Promise<string>;
  cancel(attemptId: string): Promise<void>;
}

interface ExtensionEnvelope<T> {
  ok: true;
  result: T;
}

function validUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function tokenName(settings: OAuthSettings, access: S3Access): string {
  return `cloudflare-r2-${btoa(`${settings.clientId}:${access}`).replace(/=+$/g, "")}`;
}

function scopesCover(granted: unknown, expected: readonly string[]): boolean {
  return Array.isArray(granted) && expected.every((scope) => granted.includes(scope));
}

export function createOAuth(wire: Wire, managerId: string, settings: OAuthSettings, access: S3Access): OAuthAuthorization {
  return createProfileOAuth(wire, managerId, settings, tokenName(settings, access), settings.scopes[access]);
}

export function createApiOAuth(wire: Wire, managerId: string, settings: ApiOAuthSettings): OAuthAuthorization {
  const name = `cloudflare-api-${btoa(settings.clientId).replace(/=+$/g, "")}`;
  return createProfileOAuth(wire, managerId, settings, name, settings.scopes);
}

function createProfileOAuth(
  wire: Wire,
  managerId: string,
  settings: Pick<OAuthSettings, "clientId" | "returnUrl">,
  name: string,
  expectedScopes: readonly string[],
): OAuthAuthorization {
  const extensions = createExtensionActions(wire);

  async function call<T>(metadata: JSONValue): Promise<T> {
    const response = await extensions.callExtension(managerId, metadata);
    if (response.status !== 200 || response.content_type.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new Error(`OAuth extension returned an unexpected response (${response.status})`);
    }
    try {
      const payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(response.body_base64), (character) => character.charCodeAt(0)))) as ExtensionEnvelope<T>;
      if (payload?.ok !== true || !Object.hasOwn(payload, "result")) throw new Error("invalid response");
      return payload.result;
    } catch {
      throw new Error("OAuth extension returned an invalid response");
    }
  }

  return {
    async begin() {
      if (!settings.clientId.trim() || !validUrl(settings.returnUrl) || expectedScopes.length === 0) {
        throw new Error("Cloudflare OAuth settings are incomplete");
      }
      const result = await call<Record<string, unknown>>({
        operation: "get_authorization_url",
        token_name: name,
        client_id: settings.clientId,
        client_authentication_method: "none",
        authorization_url: "https://dash.cloudflare.com/oauth2/auth",
        token_url: "https://dash.cloudflare.com/oauth2/token",
        scopes: [...expectedScopes],
        return_url: settings.returnUrl,
        automatic_refresh: false,
      });
      if (typeof result.authorization_id !== "string" || !result.authorization_id ||
        typeof result.expires_at !== "string" || !Number.isFinite(Date.parse(result.expires_at)) ||
        !validUrl(result.authorization_url) || !validUrl(result.callback_url)) {
        throw new Error("OAuth extension returned invalid authorization details");
      }
      return {
        authorizationId: result.authorization_id,
        expiresAt: result.expires_at,
        launchUrl: result.authorization_url,
        callbackUrl: result.callback_url,
      };
    },
    async status(attemptId) {
      const result = await call<Record<string, unknown>>({ operation: "get_token_status", token_name: name });
      if (result.status === "expired" || result.status === "reauthorization_required") return { kind: "expired" };
      if (result.status !== "authorized") return { kind: "missing" };
      if (attemptId && result.authorization_id !== attemptId) return { kind: "pending" };
      if (!scopesCover(result.granted_scopes, expectedScopes)) return { kind: "insufficient_scope" };
      if (typeof result.authorization_id !== "string" || !result.authorization_id) return { kind: "missing" };
      return { kind: "authorized", authorizationId: result.authorization_id };
    },
    async accessToken() {
      const result = await call<Record<string, unknown>>({ operation: "get_token", token_name: name });
      if (typeof result.access_token !== "string" || !result.access_token || !scopesCover(result.granted_scopes, expectedScopes)) {
        throw Object.assign(new Error("Cloudflare authorization does not grant the required permissions"), { code: "insufficient_scope" });
      }
      return result.access_token;
    },
    async cancel(attemptId) {
      if (!attemptId.trim()) throw new TypeError("Authorization attempt ID is required");
      await call({ operation: "cancel_authorization", authorization_id: attemptId });
    },
  };
}
