import type { AckStatus, BridgeBatch, BridgeManifest } from "./types";
import { newRequestId } from "./manifest";

export interface BridgeClientOptions {
  baseUrl: string;
  token: string;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Injectable for tests; defaults to real timers. */
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  timeoutMs?: number;
}

export class BridgeApiException extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "BridgeApiException";
  }
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * HTTPS client for the Sapien POS bridge. Server-side only: the bearer token
 * must come from server secrets/config and is never logged.
 * Retries 429/5xx with exponential backoff honouring Retry-After.
 */
export class BridgeClient {
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  private readonly timeoutMs: number;

  constructor(private readonly opts: BridgeClientOptions) {
    if (!opts.baseUrl || !opts.token) {
      throw new BridgeApiException("bridge baseUrl and token are required", 0, "CONFIG");
    }
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? realSleep;
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
  }

  async getManifest(): Promise<BridgeManifest> {
    const body = await this.request<{ data: BridgeManifest }>("GET", "/manifest");
    return body.data;
  }

  async fetchBatch(
    table: string,
    cursor: string | null,
    limit: number,
    requestId?: string,
  ): Promise<BridgeBatch> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) params.set("cursor", cursor);
    if (requestId) params.set("request_id", requestId);
    const body = await this.request<{ data: BridgeBatch }>(
      "GET",
      `/exports/${encodeURIComponent(table)}?${params}`,
    );
    return body.data;
  }

  async ackBatch(batchId: string, status: AckStatus, detail?: string): Promise<void> {
    await this.request("POST", `/batches/${encodeURIComponent(batchId)}/ack`, {
      ack_status: status,
      ...(detail ? { detail: detail.slice(0, 2000) } : {}),
    });
  }

  async getBatch(batchId: string) {
    const body = await this.request<{ data: { status: string; ack_status: string | null } }>(
      "GET",
      `/batches/${encodeURIComponent(batchId)}`,
    );
    return body.data;
  }

  private async request<T = unknown>(
    method: string,
    path: string,
    jsonBody?: unknown,
  ): Promise<T> {
    const url = `${this.opts.baseUrl.replace(/\/$/, "")}${path}`;
    let attempt = 0;
    for (;;) {
      attempt += 1;
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.opts.token}`,
            Accept: "application/json",
            ...(jsonBody !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: jsonBody !== undefined ? JSON.stringify(jsonBody) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        if (attempt >= this.maxAttempts) throw err;
        await this.sleep(this.backoff(attempt));
        continue;
      }

      if (res.ok) {
        return (await res.json()) as T;
      }

      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt >= this.maxAttempts) {
        let code: string | undefined;
        let message = `bridge ${method} ${path} failed: HTTP ${res.status}`;
        try {
          const errBody = (await res.json()) as { code?: string; message?: string };
          code = errBody?.code;
          if (errBody?.message) message = errBody.message;
        } catch {
          /* non-JSON error body */
        }
        throw new BridgeApiException(message, res.status, code);
      }

      const retryAfter = Number(res.headers.get("Retry-After"));
      await this.sleep(
        Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : this.backoff(attempt),
      );
    }
  }

  private backoff(attempt: number): number {
    return Math.min(1000 * 2 ** (attempt - 1), 30_000);
  }
}

export { newRequestId };
