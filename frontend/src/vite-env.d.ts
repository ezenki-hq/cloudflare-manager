/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CLOUDFLARE_OAUTH_CLIENT_ID?: string;
  readonly VITE_CLOUDFLARE_OAUTH_RETURN_URL?: string;
  readonly VITE_CLOUDFLARE_OAUTH_READ_ONLY_SCOPES?: string;
  readonly VITE_CLOUDFLARE_OAUTH_READ_WRITE_SCOPES?: string;
  readonly VITE_CLOUDFLARE_OAUTH_API_SCOPES?: string;
  readonly VITE_COMMANDER_OAUTH_MANAGER_ID?: string;
  readonly VITE_COMMANDER_SENDER_MANAGER_ID?: string;
}

declare module "*.py?raw" {
  const source: string;
  export default source;
}
