import { describe, expect, it } from "vitest";
import { readManagerConfig } from "./config";

const valid = {
  VITE_CLOUDFLARE_OAUTH_CLIENT_ID: "public-client-id",
  VITE_CLOUDFLARE_OAUTH_RETURN_URL: "https://manager.example.com/auth/callback",
  VITE_CLOUDFLARE_OAUTH_READ_ONLY_SCOPES: "scope-r2-read scope-token-list",
  VITE_CLOUDFLARE_OAUTH_READ_WRITE_SCOPES: "scope-r2-write scope-token-list",
};

describe("public manager configuration", () => {
  it("parses the configured OAuth profiles and preferred extension IDs", () => {
    expect(readManagerConfig({
      ...valid,
      VITE_COMMANDER_OAUTH_MANAGER_ID: "oauth-manager",
      VITE_COMMANDER_SENDER_MANAGER_ID: "sender-manager",
    })).toEqual({
      oauth: {
        kind: "configured",
        settings: {
          clientId: "public-client-id",
          returnUrl: valid.VITE_CLOUDFLARE_OAUTH_RETURN_URL,
          scopes: {
            "read-only": ["scope-r2-read", "scope-token-list"],
            "read-write": ["scope-r2-write", "scope-token-list"],
          },
        },
      },
      apiOAuth: { kind: "missing", message: "Configure the Cloudflare OAuth client ID, HTTPS return URL, and verified API scope profile with account_api_tokens:create and account_api_tokens:write." },
      oauthManagerId: "oauth-manager",
      senderManagerId: "sender-manager",
    });
  });

  it("keeps the API OAuth profile independent from the S3 profiles", () => {
    const missingApi = readManagerConfig(valid);
    expect(missingApi.oauth.kind).toBe("configured");
    expect(missingApi.apiOAuth?.kind).toBe("missing");
    const withApi = readManagerConfig({ ...valid, VITE_CLOUDFLARE_OAUTH_API_SCOPES: "account.read account_api_tokens:create account_api_tokens:write" });
    expect(withApi.oauth.kind).toBe("configured");
    expect(withApi.apiOAuth).toEqual({ kind: "configured", settings: { clientId: "public-client-id", returnUrl: valid.VITE_CLOUDFLARE_OAUTH_RETURN_URL, scopes: ["account.read", "account_api_tokens:create", "account_api_tokens:write"] } });
    const missingS3 = readManagerConfig({ VITE_CLOUDFLARE_OAUTH_CLIENT_ID: "public-client-id", VITE_CLOUDFLARE_OAUTH_RETURN_URL: valid.VITE_CLOUDFLARE_OAUTH_RETURN_URL, VITE_CLOUDFLARE_OAUTH_API_SCOPES: "account_api_tokens:create account_api_tokens:write" });
    expect(missingS3.oauth.kind).toBe("missing");
    expect(missingS3.apiOAuth?.kind).toBe("configured");
    expect(readManagerConfig({ ...valid, VITE_CLOUDFLARE_OAUTH_API_SCOPES: "account_api_tokens:create" }).apiOAuth.kind).toBe("missing");
  });

  it.each(["", "read read"]) ("disables only API OAuth for invalid API scope lists: %s", (value) => {
    const result = readManagerConfig({ ...valid, VITE_CLOUDFLARE_OAUTH_API_SCOPES: value });
    expect(result.oauth.kind).toBe("configured");
    expect(result.apiOAuth?.kind).toBe("missing");
  });

  it.each([
    [{ ...valid, VITE_CLOUDFLARE_OAUTH_CLIENT_ID: " " }],
    [{ ...valid, VITE_CLOUDFLARE_OAUTH_RETURN_URL: "http://manager.example.com/callback" }],
    [{ ...valid, VITE_CLOUDFLARE_OAUTH_READ_ONLY_SCOPES: "" }],
    [{ ...valid, VITE_CLOUDFLARE_OAUTH_READ_WRITE_SCOPES: "scope-r2-write scope-r2-write" }],
  ])("reports missing or invalid OAuth deployment values", (env) => {
    expect(readManagerConfig(env).oauth.kind).toBe("missing");
  });
});
