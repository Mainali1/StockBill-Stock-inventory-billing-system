import { randomUUID } from "node:crypto";
import { request as httpRequest, type ClientRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { ChannelName } from "@shared/ipc";
import type { ApiResult } from "@shared/ipc/common";
import type {
  SyncConnectionState,
  SyncEventDto,
  TestSyncConnectionResult,
} from "@shared/ipc/sync";
import { DomainError } from "../domain/errors";

export interface SyncTerminalClientOptions {
  hostUrl: string;
  pairingKey: string;
  terminalName: string;
  terminalId?: string;
  onSyncEvent?: (event: SyncEventDto) => void;
  onStateChange?: (state: SyncConnectionState, error: string | null) => void;
}

interface HttpJsonResponse {
  statusCode: number;
  body: string;
}

function sendJsonPost(
  urlString: string,
  headers: Record<string, string>,
  payload: unknown,
  timeoutMs = 15_000,
): Promise<HttpJsonResponse> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const fn = parsed.protocol === "https:" ? httpsRequest : httpRequest;
    const json = payload === undefined ? "" : JSON.stringify(payload);
    const req = fn(
      parsed,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(json),
          ...headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 500,
            body: Buffer.concat(chunks).toString("utf-8"),
          });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("Request timed out waiting for Host server."));
    });
    req.on("error", reject);
    if (json) {
      req.write(json);
    }
    req.end();
  });
}

export async function testHostPairConnection(params: {
  hostUrl: string;
  pairingKey: string;
  terminalName: string;
}): Promise<TestSyncConnectionResult> {
  let baseUrl: URL;
  try {
    baseUrl = new URL(params.hostUrl);
  } catch {
    throw new DomainError("VALIDATION", "Invalid Host URL.", {
      hostUrl: "Invalid Host URL.",
    });
  }
  const target = new URL("/api/pair-check", baseUrl).toString();
  let res: HttpJsonResponse;
  try {
    res = await sendJsonPost(
      target,
      {
        "X-StockBill-Key": params.pairingKey,
        "X-StockBill-Terminal": params.terminalName || "Counter Terminal",
        "X-StockBill-Terminal-Id": "pair-check",
      },
      {},
      5_000,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Host unreachable.";
    throw new DomainError("RULE", `Cannot reach Host Shop Server at ${params.hostUrl}: ${msg}`);
  }

  let parsed: ApiResult<TestSyncConnectionResult>;
  try {
    parsed = JSON.parse(res.body) as ApiResult<TestSyncConnectionResult>;
  } catch {
    throw new DomainError("RULE", "Unexpected response from Host server.");
  }

  if (!parsed.ok) {
    throw new DomainError(parsed.error.code === "UNAUTHENTICATED" ? "RULE" : parsed.error.code, parsed.error.message);
  }
  return parsed.data;
}

export class SyncTerminalClient {
  private readonly hostUrl: string;
  private readonly pairingKey: string;
  private readonly terminalName: string;
  private readonly terminalId: string;
  private readonly onSyncEvent?: (event: SyncEventDto) => void;
  private readonly onStateChange?: (state: SyncConnectionState, error: string | null) => void;

  private sessionToken = "";
  private state: SyncConnectionState = "RECONNECTING";
  private lastError: string | null = null;
  private lastSyncAt: string | null = null;
  private revision = 0;
  private hostShopName: string | null = null;
  private stopped = false;
  private sseReq: ClientRequest | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectDelayMs = 1_000;

  constructor(options: SyncTerminalClientOptions) {
    this.hostUrl = options.hostUrl;
    this.pairingKey = options.pairingKey;
    this.terminalName = options.terminalName;
    this.terminalId = options.terminalId ?? randomUUID();
    this.onSyncEvent = options.onSyncEvent;
    this.onStateChange = options.onStateChange;
  }

  getState(): SyncConnectionState {
    return this.state;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  getLastSyncAt(): string | null {
    return this.lastSyncAt;
  }

  getRevision(): number {
    return this.revision;
  }

  getHostShopName(): string | null {
    return this.hostShopName;
  }

  clearSessionToken(): void {
    this.sessionToken = "";
  }

  start(): void {
    this.stopped = false;
    this.connectSse();
  }

  reconnectNow(): void {
    if (this.stopped) {
      return;
    }
    this.reconnectDelayMs = 1_000;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sseReq) {
      this.sseReq.destroy();
      this.sseReq = null;
    }
    this.connectSse();
  }

  stop(): void {
    this.stopped = true;
    this.sessionToken = "";
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sseReq) {
      this.sseReq.destroy();
      this.sseReq = null;
    }
  }

  async invokeRemote(channel: ChannelName, rawInput: unknown): Promise<ApiResult<unknown>> {
    const target = `${this.hostUrl}/api/rpc/${encodeURIComponent(channel)}`;
    try {
      const res = await sendJsonPost(
        target,
        {
          "X-StockBill-Key": this.pairingKey,
          "X-StockBill-Token": this.sessionToken,
          "X-StockBill-Terminal": this.terminalName,
          "X-StockBill-Terminal-Id": this.terminalId,
        },
        rawInput,
      );

      const parsed = JSON.parse(res.body) as ApiResult<unknown> & {
        sessionToken?: string;
        clearedSession?: boolean;
      };

      if (typeof parsed.sessionToken === "string" && parsed.sessionToken) {
        this.sessionToken = parsed.sessionToken;
      } else if (parsed.clearedSession || (channel === "auth:logout" && parsed.ok)) {
        this.sessionToken = "";
      }

      if (parsed.ok) {
        this.lastSyncAt = new Date().toISOString();
        this.setState("CONNECTED", null);
        if (channel === "auth:status" && parsed.data && typeof parsed.data === "object") {
          const maybeShop = (parsed.data as { shopName?: string | null }).shopName;
          if (typeof maybeShop === "string" && maybeShop) {
            this.hostShopName = maybeShop;
          }
        }
      } else if (res.statusCode === 401) {
        this.setState("OFFLINE", parsed.error.message);
      }

      return parsed.ok
        ? { ok: true, data: parsed.data }
        : { ok: false, error: parsed.error };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Cannot reach Host Shop Server.";
      this.setState("OFFLINE", msg);
      return {
        ok: false,
        error: {
          code: "RULE",
          message: `Sync offline — cannot reach Host server (${this.hostUrl}). Check Host is running on the same network.`,
        },
      };
    }
  }

  private setState(state: SyncConnectionState, error: string | null): void {
    if (this.state === state && this.lastError === error) {
      return;
    }
    this.state = state;
    this.lastError = error;
    this.onStateChange?.(state, error);
  }

  private connectSse(): void {
    if (this.stopped) {
      return;
    }
    this.setState(this.lastError ? "OFFLINE" : "RECONNECTING", this.lastError);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL("/api/events", this.hostUrl);
    } catch (err) {
      this.setState("OFFLINE", err instanceof Error ? err.message : "Invalid Host URL.");
      return;
    }

    const fn = parsedUrl.protocol === "https:" ? httpsRequest : httpRequest;
    const req = fn(
      parsedUrl,
      {
        method: "GET",
        headers: {
          Accept: "text/event-stream",
          "X-StockBill-Key": this.pairingKey,
          "X-StockBill-Terminal": this.terminalName,
          "X-StockBill-Terminal-Id": this.terminalId,
        },
      },
      (res) => {
        if ((res.statusCode ?? 500) >= 400) {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            let msg = `Host rejected sync stream (${res.statusCode}).`;
            try {
              const errBody = JSON.parse(Buffer.concat(chunks).toString("utf-8")) as ApiResult<never>;
              if (!errBody.ok) {
                msg = errBody.error.message;
              }
            } catch {
              // Ignore body parse error
            }
            this.setState("OFFLINE", msg);
            this.scheduleReconnect();
          });
          return;
        }

        this.reconnectDelayMs = 1_000;
        this.lastSyncAt = new Date().toISOString();
        this.setState("CONNECTED", null);

        let buffer = "";
        res.setEncoding("utf-8");
        res.on("data", (chunk: string) => {
          buffer += chunk.replace(/\r\n/g, "\n");
          let splitIdx = buffer.indexOf("\n\n");
          while (splitIdx !== -1) {
            const rawFrame = buffer.slice(0, splitIdx);
            buffer = buffer.slice(splitIdx + 2);
            this.handleSseFrame(rawFrame);
            splitIdx = buffer.indexOf("\n\n");
          }
        });

        res.on("end", () => {
          this.sseReq = null;
          if (!this.stopped) {
            this.setState("RECONNECTING", "Sync stream closed; reconnecting…");
            this.scheduleReconnect();
          }
        });
      },
    );

    this.sseReq = req;
    req.on("error", (err) => {
      this.sseReq = null;
      if (!this.stopped) {
        this.setState("OFFLINE", err.message);
        this.scheduleReconnect();
      }
    });
    req.end();
  }

  private handleSseFrame(frame: string): void {
    const lines = frame.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of lines) {
      if (!line || line.startsWith(":")) {
        continue;
      }
      if (line.startsWith("event:")) {
        eventName = line.slice("event:".length).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice("data:".length).trim());
      }
    }

    if (dataLines.length === 0) {
      return;
    }
    const rawData = dataLines.join("\n");
    try {
      const parsed = JSON.parse(rawData) as Record<string, unknown>;
      if (eventName === "ready" && typeof parsed.revision === "number") {
        const previousRev = this.revision;
        this.revision = parsed.revision;
        this.lastSyncAt = new Date().toISOString();
        if (previousRev > 0 && parsed.revision !== previousRev) {
          this.onSyncEvent?.({
            revision: parsed.revision,
            domains: ["all"],
            channel: "sync:reconnect",
            actor: null,
            terminalName: "Host PC",
            at: new Date().toISOString(),
          });
        }
      } else if (eventName === "sync") {
        const syncEvent = parsed as unknown as SyncEventDto;
        this.revision = syncEvent.revision;
        this.lastSyncAt = syncEvent.at;
        this.onSyncEvent?.(syncEvent);
      }
    } catch {
      // Ignore malformed SSE frame
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) {
      return;
    }
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(this.reconnectDelayMs * 2, 10_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectSse();
    }, delay);
    this.reconnectTimer.unref?.();
  }
}
