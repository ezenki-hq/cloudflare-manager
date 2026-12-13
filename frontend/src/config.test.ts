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
      oauthManagerId: "oauth-manager",
      senderManagerId: "sender-manager",
    });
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
