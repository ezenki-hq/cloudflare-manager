# Use HTTP Sender from a Deploy Commander manager

Use this guide when building a manager that needs to call a public HTTP or HTTPS API. HTTP Sender executes requests on the server, so browser CORS rules do not apply. An administrator must approve each destination hostname for the calling manager before it can send requests.

## Set up your calling manager

Run your manager interface inside a Deploy Commander instance where an operator has installed HTTP Sender. Add these dependencies to your manager if it does not already use them. The example uses the browser APIs `atob`, `Uint8Array`, and `TextDecoder`.

```sh
npm install @ezenki/deploy-commander-manager-sdk-core@^1.1.0 @ezenki/deploy-commander-installer-interface@^0.9.0
```

Pass the calling manager's existing `Wire` to `createExtensionActions`. For a new interface, create the wire on mount with `createWire(handleIncomingCall)` from the installer interface package and call `wire.end()` on unmount. The SDK uses that wire to submit calls through Commander. Pass your own incoming call handler, or use `async () => ({ ok: false, error: { message: "Unsupported interface call" } })` if your interface accepts no incoming RPC calls.

## Discover and call the extension

Discover senders with `getExtensions({ kind: "sender" })`. If none are listed, present a setup message asking an operator to make HTTP Sender available. If multiple senders are listed, let the user or manager configuration choose one. Use the chosen extension's `manager_id` as the first argument to `callExtension` and send the operation as the second argument. Commander authenticates the calling manager from its wire. Leave caller IDs out of the operation metadata, and route all extension calls through the SDK.

The SDK returns `{ status, content_type, body_base64 }`. Decode `body_base64` as UTF-8 JSON to read the sender's `{ ok: true, result }` or `{ ok: false, error: { code, message } }` envelope. When `sendRequest` completes, `result.body` is a second base64 string containing the origin response bytes.

This example demonstrates discovery, registration, and sending. Replace `api.example.com` and the path with the public API you plan to call. In your manager, expose registration as a setup action and use `listDomains` to show its current status. Once approved, call `sendRequest` directly. Handle `domain_not_approved` even if your UI previously displayed an approval, since the operator can revoke it between calls.

```ts
import type { JSONValue, Wire } from "@ezenki/deploy-commander-installer-interface";
import { createExtensionActions } from "@ezenki/deploy-commander-manager-sdk-core";

type DomainStatus = "pending" | "approved" | "denied";

type OriginResponse = {
  status: number;
  headers: Record<string, string[]>;
  body: string;
  encoding: "base64";
};

type SenderEnvelope<T> =
  | { ok: true; result: T }
  | { ok: false; error: { code: string; message: string } };

const decodeBase64 = (value: string) =>
  Uint8Array.from(atob(value), (byte) => byte.charCodeAt(0));

export async function fetchExample(wire: Wire, senderManagerId?: string) {
  const extensions = createExtensionActions(wire);
  if (!senderManagerId) {
    const page = await extensions.getExtensions({ kind: "sender", limit: 2 });
    if (page.items.length === 0) throw new Error("HTTP Sender is not available.");
    if (page.total !== 1) throw new Error("Select an HTTP Sender manager.");
    senderManagerId = page.items[0].manager_id;
  }

  const sender = await extensions.getExtension(senderManagerId);
  if (sender.kind !== "sender") throw new Error("Selected manager is not an HTTP Sender.");

  async function callSender<T>(metadata: JSONValue): Promise<T> {
    const response = await extensions.callExtension(sender.manager_id, metadata);
    if (response.content_type.split(";")[0].trim().toLowerCase() !== "application/json") {
      throw new Error(`Unexpected sender response (HTTP ${response.status}).`);
    }

    const payload = JSON.parse(
      new TextDecoder().decode(decodeBase64(response.body_base64)),
    ) as SenderEnvelope<T>;

    if (payload.ok === false) {
      throw Object.assign(new Error(payload.error.message), {
        code: payload.error.code,
        status: response.status,
      });
    }
    if (payload.ok !== true || response.status !== 200) {
      throw new Error(`Unexpected sender response (HTTP ${response.status}).`);
    }
    return payload.result;
  }

  const registration = await callSender<{ status: DomainStatus }>({
    operation: "registerDomain",
    domain: "api.example.com",
  });
  if (registration.status !== "approved") {
    return { approval: registration.status };
  }

  const response = await callSender<OriginResponse>({
    operation: "sendRequest",
    request: {
      url: "https://api.example.com/v1/items?limit=10",
      method: "GET",
      headers: { Accept: ["application/json"] },
    },
  });

  return {
    approval: "approved" as const,
    status: response.status,
    headers: response.headers,
    bytes: decodeBase64(response.body),
  };
}
```

If the response contains text, decode the returned bytes using the charset appropriate for the origin's content type. Keep the bytes for binary responses. The sender preserves the origin's content encoding, so a compressed response may require decompression before parsing.

## Operations and approvals

Send one operation per SDK call. Each payload includes a top-level `operation` string.

| Operation | Example metadata | Success result |
| --- | --- | --- |
| `registerDomain` | `{"operation":"registerDomain","domain":"api.example.com"}` | A registration record. New records start `pending`. Repeated registration returns the current record and preserves its status. |
| `listDomains` | `{"operation":"listDomains","limit":50,"offset":0}` | An array of the caller's registrations ordered by domain. Both paging fields are optional integers. Limits outside 1–100 default to 50, and negative offsets are treated as zero. |
| `removeDomain` | `{"operation":"removeDomain","domain":"api.example.com"}` | `{"removed":true}` when the delete succeeds, including when that caller had no registration for the hostname. |
| `sendRequest` | `{"operation":"sendRequest","request":{"url":"https://api.example.com/items","method":"GET"}}` | `{ status, headers, body, encoding: "base64" }`. Status is the origin HTTP status and headers are arrays of values. |

A registration has `manager_id`, `domain`, `status`, `created_at`, and `updated_at`. Records are unique by authenticated caller and canonical hostname. Register a hostname such as `api.example.com` without a scheme, port, path, or wildcard. Matching is exact after case and IDNA normalization. Approval for `example.com` does not cover `api.example.com`. A hostname approval applies across HTTP and HTTPS, destination ports, and URL paths.

An administrator approves or denies pending requests using the installed interface. **Revoke** moves an approved registration to `denied`. **Reconsider** returns a denied registration to `pending`. Approval is read before every send, so a status change or removal applies to subsequent calls. The caller can manage its own registrations through the extension. Approval changes require the operator interface. The sender cannot call its own extension.

`request.url` and `request.method` are required. You can omit `request.headers` and `request.body`. For text bodies, use `body: { encoding: "text", data: "..." }` with UTF-8 text. For binary bodies, use standard base64.

```json
{
  "operation": "sendRequest",
  "request": {
    "url": "https://api.example.com:8443/v1/items?cursor=next",
    "method": "POST",
    "headers": { "Content-Type": ["application/octet-stream"] },
    "body": { "encoding": "base64", "data": "AAH/" }
  }
}
```

## Handle failures

Commander RPC failures reject the SDK promise. A sender failure returns an HTTP status in the SDK response with `ok: false` in the decoded body. A completed origin response uses sender HTTP 200 with `ok: true`, including when the origin returns 3xx, 4xx, or 5xx. For example, when the origin returns 404, the SDK response has `status: 200`, and its decoded JSON can look like this.

```json
{
  "ok": true,
  "result": {
    "status": 404,
    "headers": { "Content-Type": ["text/plain; charset=utf-8"] },
    "body": "Tm90IGZvdW5k",
    "encoding": "base64"
  }
}
```

A sender error such as a missing approval returns `status: 403` in the SDK response. Its decoded JSON has this form.

```json
{
  "ok": false,
  "error": {
    "code": "domain_not_approved",
    "message": "request domain is not approved"
  }
}
```

| Sender HTTP status | Error codes | Meaning |
| --- | --- | --- |
| 400 | `invalid_domain`, `invalid_destination`, `invalid_request`, `invalid_operation`, `unknown_operation` | Check the operation name, hostname, URL, headers, and request encoding or size. Disallowed destinations can also return `invalid_request`. |
| 401 or 403 | `unauthorized`, `forbidden`, `domain_not_approved` | Authentication failed, the caller is the sender itself, or the hostname lacks current approval. |
| 409 | `replayed_request` | Commander request ID was already processed. |
| 413 | `request_too_large`, `response_too_large` | The signed request or serialized sender response exceeded its transport budget. |
| 502 | `network_error`, `response_too_large` | The origin request failed or the sender could not read the origin response within its configured limit. |
| 503 | `approval_unavailable`, `operation_unavailable`, `replay_store_unavailable` | Commander-backed policy or replay state was unavailable. |

The sender does not retry a request. A network failure can occur after the origin receives the request, so retry writes only when the origin provides suitable idempotency guarantees.

## Limits and network policy

Commander limits calls to 10 seconds and 1 MiB each way. The sender defaults to a nine-second outbound deadline, a 720 KiB decoded request body, and a 400 KiB response body. The sender's JSON response is capped at 700 KiB to leave room for Commander's outer base64 encoding. JSON, headers, and base64 overhead can reduce the payload that fits. The sender has no per-manager concurrency cap.

An operator may set lower limits on a particular sender. Treat these defaults as upper bounds for your integration.

Use an absolute HTTP or HTTPS URL with a DNS hostname and an optional port from 1 to 65535. Use methods such as GET, HEAD, POST, PUT, PATCH, DELETE, or OPTIONS. CONNECT is blocked. Headers must use arrays of values. Host overrides, proxy and forwarding headers, and connection or framing headers such as `Connection`, `Content-Length`, and `Transfer-Encoding` are rejected. The sender does not follow redirects or automatically decompress responses.

The sender validates TLS certificates. It blocks localhost, private and other nonpublic addresses, and cloud metadata endpoints. It validates every resolved address and dials only validated addresses. A hostname with a mix of public and blocked DNS answers is rejected. The sender does not store or log outbound request credentials, headers, or bodies, or response headers or bodies. Treat that data as sensitive in the calling manager too.

## Verify your calling manager

- Check how your manager handles zero discovered senders and multiple senders.
- Register a public test hostname and confirm the UI shows `pending`. After an operator approves it, send a request and confirm the origin status and decoded body reach your UI or workflow.
- Exercise an origin HTTP error and a sender error separately. Confirm your manager renders an origin 404 as a completed response and `domain_not_approved` as a sender failure.
- Ask the operator to revoke the approval and confirm your next send returns `domain_not_approved`. Use a second calling manager to confirm it must obtain its own approval for the same hostname.

See [Manager SDK usage](docs/integrations/MANAGER_SDK_USAGE.md) and [Commander extensions](docs/integrations/MANAGER_INTERFACE_GUIDE.md#commander-extensions) for additional platform context.
