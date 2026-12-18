import type { Sender, SenderRequest, OriginResponse } from "./extensions";

export interface CloudflareEnvelope<T> { success: boolean; result: T; result_info?: Record<string, any>; errors?: Array<{ message?: string }> }
export interface CloudflareHttp { request<T>(request: SenderRequest): Promise<CloudflareEnvelope<T>>; pageList<T>(path: (page: number) => string, pageSize?: number): Promise<T[]> }
const MAX_PAGES = 100;
function record(value: unknown): value is Record<string, any> { return typeof value === "object" && value !== null && !Array.isArray(value); }
export function parseCloudflareEnvelope<T>(response: OriginResponse): CloudflareEnvelope<T> {
  if (response.status < 200 || response.status >= 300) throw Object.assign(new Error(`Cloudflare API request failed (${response.status})`), { status: response.status, code: response.status >= 500 ? "cloudflare_server_error" : "cloudflare_rejected" });
  let payload: unknown;
  try { payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(response.bytes)); } catch { throw new Error("Cloudflare API returned an invalid response"); }
  if (!record(payload) || typeof payload.success !== "boolean" || !Object.hasOwn(payload, "result")) throw new Error("Cloudflare API returned an invalid response");
  if (!payload.success) throw Object.assign(new Error("Cloudflare API rejected the request"), { status: response.status, code: "cloudflare_rejected" });
  return payload as CloudflareEnvelope<T>;
}
export function createCloudflareHttp(sender: Sender, accessToken: () => Promise<string>): CloudflareHttp {
  return {
    async request<T>(request: SenderRequest) {
      const token = await accessToken();
      if (!token) throw new Error("Cloudflare authorization is unavailable");
      return parseCloudflareEnvelope<T>(await sender.request({ ...request, headers: { Accept: ["application/json"], Authorization: [`Bearer ${token}`], ...(request.body === undefined ? {} : { "Content-Type": ["application/json"] }), ...(request.headers ?? {}) } }));
    },
    async pageList<T>(path: (page: number) => string, pageSize = 50) {
      const items: T[] = [];
      let totalPages: number | null = null, paginationMode: "total_pages" | "count" | "single" | null = null, paginationMetadata: string | null = null;
      const pageSignatures = new Set<string>();
      if (!Number.isSafeInteger(pageSize) || pageSize < 1) throw new TypeError("Invalid page size");
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const response = await this.request<unknown>({ method: "GET", path: path(page) });
        if (!Array.isArray(response.result)) throw new Error("Cloudflare API returned an invalid list");
        const signature = JSON.stringify(response.result);
        if (pageSignatures.has(signature)) throw new Error("Cloudflare repeated a pagination page");
        pageSignatures.add(signature);
        items.push(...response.result as T[]);
        const info = response.result_info ?? {};
        let mode: "total_pages" | "count" | "single", reportedPages: number, metadata: string;
        if (Object.hasOwn(info, "total_pages")) {
          if (!Number.isSafeInteger(info.total_pages) || info.total_pages < 1) throw new Error("Cloudflare returned invalid pagination");
          mode = "total_pages"; reportedPages = info.total_pages; metadata = `total_pages:${info.total_pages}`;
        } else if (Object.hasOwn(info, "total_count") || Object.hasOwn(info, "per_page")) {
          if (!Number.isSafeInteger(info.total_count) || !Number.isSafeInteger(info.per_page) || info.total_count < 0 || info.per_page < 1) throw new Error("Cloudflare returned invalid pagination");
          mode = "count"; reportedPages = Math.max(1, Math.ceil(info.total_count / info.per_page)); metadata = `count:${info.total_count}:${info.per_page}`;
        } else {
          if (response.result.length >= pageSize) throw new Error("Cloudflare omitted pagination metadata for a full page");
          mode = "single"; reportedPages = 1; metadata = "single";
        }
        if (paginationMode !== null && (mode !== paginationMode || reportedPages !== totalPages || metadata !== paginationMetadata)) throw new Error("Cloudflare returned inconsistent pagination");
        paginationMode = mode; totalPages = reportedPages; paginationMetadata = metadata;
        if (totalPages !== null && page >= totalPages) return items;
        if (!response.result.length) throw new Error("Cloudflare returned an incomplete page");
      }
      throw new Error("Cloudflare API pagination exceeded the supported limit");
    },
  };
}
