import { createExtensionActions, type ExtensionItem } from "@ezenki/deploy-commander-manager-sdk-core";
import type { JSONValue, Wire } from "@ezenki/deploy-commander-installer-interface";

export interface SenderRequest {
  method: string;
  path: string;
  headers?: Record<string, string[]>;
  body?: JSONValue;
}

export interface OriginResponse {
  status: number;
  headers: Record<string, string[]>;
  bytes: Uint8Array;
}

export interface Sender {
  approval(): Promise<"missing" | "pending" | "approved" | "denied">;
  register(): Promise<"pending" | "approved" | "denied">;
  request(request: SenderRequest): Promise<OriginResponse>;
}

function decodeBase64(value: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new TypeError("Extension returned invalid base64 data");
  }
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function decodeJson<T>(response: { status: number; content_type: string; body_base64: string }): T {
  if (response.content_type.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new Error(`Extension returned an unexpected response (${response.status})`);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decodeBase64(response.body_base64))) as T;
  } catch {
    throw new Error("Extension returned an invalid JSON response");
  }
}

async function callJson<T>(wire: Wire, managerId: string, metadata: JSONValue): Promise<T> {
  const actions = createExtensionActions(wire);
  const response = await actions.callExtension(managerId, metadata);
  const envelope = decodeJson<{ ok: true; result: T } | { ok: false; error: { code: string; message: string } }>(response);
  if (envelope?.ok === false) {
    throw Object.assign(new Error(envelope.error?.message || "Extension request failed"), {
      code: envelope.error?.code,
      status: response.status,
    });
  }
  if (envelope?.ok !== true || response.status !== 200 || !Object.hasOwn(envelope, "result")) {
    throw new Error(`Extension returned an unexpected response (${response.status})`);
  }
  return envelope.result;
}

export async function discoverExtensions(wire: Wire, kind: "oauth" | "sender"): Promise<readonly ExtensionItem[]> {
  const actions = createExtensionActions(wire);
  const items: ExtensionItem[] = [];
  for (let offset = 0, total = Number.POSITIVE_INFINITY; offset < total;) {
    const page = await actions.getExtensions({ kind, limit: 25, offset });
    if (page.offset !== offset || !Number.isSafeInteger(page.total) || page.total < 0 || (!page.items.length && offset < page.total)) {
      throw new TypeError("Commander returned an invalid extension page");
    }
    if (page.items.some((item) => item.kind !== kind || !item.manager_id)) throw new TypeError("Commander returned an extension with the wrong kind");
    items.push(...page.items);
    total = page.total;
    offset += page.items.length;
  }
  return items;
}

export async function resolveExtension(wire: Wire, kind: "oauth" | "sender", managerId: string): Promise<ExtensionItem> {
  if (!managerId.trim() || managerId !== managerId.trim()) throw new TypeError("Extension manager ID is invalid");
  const extension = await createExtensionActions(wire).getExtension(managerId);
  if (extension.manager_id !== managerId || extension.kind !== kind) throw new Error(`Selected manager is not an ${kind} extension`);
  return extension;
}

export function createSender(wire: Wire, managerId: string): Sender {
  const call = <T>(metadata: JSONValue) => callJson<T>(wire, managerId, metadata);
  async function domainStatus(): Promise<"missing" | "pending" | "approved" | "denied"> {
    const rows = await call<Array<{ domain: string; status: string }>>({ operation: "listDomains", limit: 100, offset: 0 });
    const match = rows.find((item) => item.domain.toLowerCase() === "api.cloudflare.com");
    if (!match) return "missing";
    if (!["pending", "approved", "denied"].includes(match.status)) throw new Error("HTTP Sender returned an invalid approval status");
    return match.status as "pending" | "approved" | "denied";
  }
  return {
    approval: domainStatus,
    async register() {
      const result = await call<{ status: string }>({ operation: "registerDomain", domain: "api.cloudflare.com" });
      if (!["pending", "approved", "denied"].includes(result.status)) throw new Error("HTTP Sender returned an invalid approval status");
      return result.status as "pending" | "approved" | "denied";
    },
    async request(request) {
      if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(request.method) || !request.path.startsWith("/") || request.path.startsWith("//") || request.path.includes("\\")) {
        throw new TypeError("Cloudflare API request path or method is invalid");
      }
      const url = new URL(`https://api.cloudflare.com/client/v4${request.path}`);
      if (url.origin !== "https://api.cloudflare.com" || !url.pathname.startsWith("/client/v4/")) throw new TypeError("Cloudflare API request path is invalid");
      const result = await call<{ status: number; headers: Record<string, string[]>; body: string; encoding: "base64" }>({
        operation: "sendRequest",
        request: {
          url: url.href,
          method: request.method,
          headers: { ...(request.headers ?? {}) },
          ...(request.body === undefined ? {} : { body: { encoding: "text", data: JSON.stringify(request.body) } }),
        },
      });
      if (!Number.isInteger(result.status) || result.status < 100 || result.status > 599 || result.encoding !== "base64" || typeof result.body !== "string") {
        throw new Error("HTTP Sender returned an invalid Cloudflare response");
      }
      return { status: result.status, headers: result.headers, bytes: decodeBase64(result.body) };
    },
  };
}
