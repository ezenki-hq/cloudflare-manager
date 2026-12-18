import { describe, expect, it, vi } from "vitest";
import type { Wire } from "@ezenki/deploy-commander-installer-interface";
import { createApiOAuth, createOAuth, type OAuthSettings } from "./oauth";

const settings: OAuthSettings = {
  clientId: "public-client",
  returnUrl: "https://manager.example.com/oauth/complete",
  scopes: { "read-only": ["account.read", "r2.read"], "read-write": ["account.read", "r2.write"] },
};

function wireFor(results: unknown[]) {
  const calls: Array<{ request: string; payload: any }> = [];
  const wire = {
    sendRPC: vi.fn(async ({ request, payload }: any) => {
      calls.push({ request, payload });
      return { ok: true, result: { status: 200, content_type: "application/json", body_base64: btoa(JSON.stringify({ ok: true, result: results.shift() })) } };
    }),
  } as unknown as Wire;
  return { wire, calls };
}

describe("Cloudflare OAuth", () => {
  it("starts PKCE authorization with profile-specific token names", async () => {
    const { wire, calls } = wireFor([{ authorization_id: "attempt", expires_at: "2026-12-13T20:00:00Z", authorization_url: "https://oauth-manager.example/start", callback_url: "https://oauth-manager.example/return" }]);
    const oauth = createOAuth(wire, "oauth", settings, "read-only");
    await expect(oauth.begin()).resolves.toMatchObject({ authorizationId: "attempt" });
    expect(JSON.stringify(calls)).toContain("account.read");
    expect(JSON.stringify(calls)).not.toContain("client_secret");
  });

  it("does not accept an old authorized grant for a new attempt", async () => {
    const { wire } = wireFor([{ token_name: "profile-token", status: "authorized", authorization_id: "old", granted_scopes: settings.scopes["read-only"] }]);
    const oauth = createOAuth(wire, "oauth", settings, "read-only");
    await expect(oauth.status("new")).resolves.toMatchObject({ kind: "pending" });
  });

  it("checks token scopes before returning an access token", async () => {
    const { wire } = wireFor([{ access_token: "sensitive", token_type: "Bearer", granted_scopes: ["account.read"] }]);
    const oauth = createOAuth(wire, "oauth", settings, "read-only");
    await expect(oauth.accessToken()).rejects.toMatchObject({ code: "insufficient_scope" });
  });

  it("rejects malformed authorization responses", async () => {
    const { wire } = wireFor([{ authorization_id: "a", expires_at: "bad", authorization_url: "javascript:alert(1)", callback_url: "https://oauth.example/callback" }]);
    await expect(createOAuth(wire, "oauth", settings, "read-write").begin()).rejects.toThrow();
  });

  it("uses a distinct Cloudflare API token profile and verifies its granted scopes", async () => {
    const { wire, calls } = wireFor([{ authorization_id: "attempt", expires_at: "2026-12-18T23:00:00Z", authorization_url: "https://oauth-manager.example/start", callback_url: "https://oauth-manager.example/return" }]);
    const api = createApiOAuth(wire, "oauth", { clientId: settings.clientId, returnUrl: settings.returnUrl, scopes: ["account.read", "account_api_tokens:create"] });
    await api.begin();
    const body = JSON.stringify(calls);
    expect(body).toContain("cloudflare-api-");
    expect(body).toContain("account_api_tokens:create");
    expect(body).not.toContain("cloudflare-r2-");
  });

  it("rejects an API access token when an API scope was not granted", async () => {
    const { wire } = wireFor([{ access_token: "sensitive", granted_scopes: ["account.read"] }]);
    const api = createApiOAuth(wire, "oauth", { clientId: settings.clientId, returnUrl: settings.returnUrl, scopes: ["account_api_tokens:create"] });
    await expect(api.accessToken()).rejects.toMatchObject({ code: "insufficient_scope" });
  });
});
