import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type BetterSqlite3 from "better-sqlite3";
import type { ChannelName } from "@shared/ipc";
import type { ApiResult } from "@shared/ipc/common";
import type { ConnectedTerminalDto, SyncDomain, SyncEventDto } from "@shared/ipc/sync";
import * as settingsRepo from "../db/repositories/settings";
import * as usersRepo from "../db/repositories/users";
import { nowDbDateTime } from "../domain/dates";
import { verifyPairingKey } from "../domain/sync";
import { dispatchRegisteredChannel, isLocalOnlyChannel } from "../ipc/handle";
import type { Session } from "../session";

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

interface TerminalSessionEntry {
  token: string;
  session: Session;
  terminalId: string;
  terminalName: string;
  ip: string;
  lastActiveMs: number;
}

interface SseSubscriber {
  res: ServerResponse;
  terminalId: string;
  terminalName: string;
  username: string | null;
  role: "owner" | "cashier" | null;
  connectedAt: string;
  lastSeenAt: string;
  ip: string;
}

export interface SyncHostServerOptions {
  db: BetterSqlite3.Database;
  port: number;
  host?: string;
  getPairingKey: () => string;
  onSyncEvent?: (event: SyncEventDto) => void;
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Payload too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf-8").trim();
      if (!raw) {
        resolve(undefined);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

function sanitizeHeader(value: string | string[] | undefined, fallback: string): string {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = (raw ?? "").trim();
  return trimmed ? trimmed.slice(0, 64) : fallback;
}

function getClientIp(req: IncomingMessage): string {
  return req.socket.remoteAddress?.replace(/^::ffff:/, "") || "unknown";
}

export class SyncHostServer {
  private db: BetterSqlite3.Database;
  private readonly port: number;
  private readonly host: string;
  private readonly getPairingKey: () => string;
  private readonly onSyncEvent?: (event: SyncEventDto) => void;

  private server: Server | null = null;
  private revision = 1;
  private actualPort = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly sessions = new Map<string, TerminalSessionEntry>();
  private readonly subscribers = new Set<SseSubscriber>();
  private readonly recentTerminals = new Map<string, ConnectedTerminalDto>();

  constructor(options: SyncHostServerOptions) {
    this.db = options.db;
    this.port = options.port;
    this.host = options.host ?? "0.0.0.0";
    this.getPairingKey = options.getPairingKey;
    this.onSyncEvent = options.onSyncEvent;
  }

  setDatabase(db: BetterSqlite3.Database): void {
    this.db = db;
  }

  getPort(): number {
    return this.actualPort || this.port;
  }

  getRevision(): number {
    return this.revision;
  }

  getConnectedTerminals(): ConnectedTerminalDto[] {
    const activeByKey = new Map<string, ConnectedTerminalDto>();
    for (const sub of this.subscribers) {
      activeByKey.set(sub.terminalId, {
        terminalId: sub.terminalId,
        terminalName: sub.terminalName,
        username: sub.username,
        role: sub.role,
        connectedAt: sub.connectedAt,
        lastSeenAt: sub.lastSeenAt,
        ip: sub.ip,
      });
    }
    const now = Date.now();
    for (const [token, entry] of this.sessions.entries()) {
      if (now - entry.lastActiveMs > SESSION_TTL_MS) {
        this.sessions.delete(token);
        continue;
      }
      const existing = activeByKey.get(entry.terminalId);
      if (existing) {
        existing.username = entry.session.username;
        existing.role = entry.session.role ?? "owner";
      } else {
        activeByKey.set(entry.terminalId, {
          terminalId: entry.terminalId,
          terminalName: entry.terminalName,
          username: entry.session.username,
          role: entry.session.role ?? "owner",
          connectedAt: this.recentTerminals.get(entry.terminalId)?.connectedAt ?? nowDbDateTime(),
          lastSeenAt: this.recentTerminals.get(entry.terminalId)?.lastSeenAt ?? nowDbDateTime(),
          ip: entry.ip,
        });
      }
    }
    return [...activeByKey.values()];
  }

  broadcastMutation(params: {
    channel: string;
    domains: SyncDomain[];
    actor: string | null;
    terminalName: string;
  }): SyncEventDto {
    this.revision += 1;
    const event: SyncEventDto = {
      revision: this.revision,
      domains: params.domains,
      channel: params.channel,
      actor: params.actor,
      terminalName: params.terminalName,
      at: new Date().toISOString(),
    };
    const frame = `event: sync\ndata: ${JSON.stringify(event)}\n\n`;
    for (const sub of this.subscribers) {
      try {
        sub.res.write(frame);
      } catch {
        this.subscribers.delete(sub);
      }
    }
    this.onSyncEvent?.(event);
    return event;
  }

  start(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleRequest(req, res);
      });
      this.server = server;

      server.once("error", (err) => {
        this.server = null;
        reject(err);
      });

      server.listen(this.port, this.host, () => {
        const addr = server.address();
        this.actualPort = typeof addr === "object" && addr ? addr.port : this.port;
        this.heartbeatTimer = setInterval(() => {
          for (const sub of this.subscribers) {
            try {
              sub.res.write(": ping\n\n");
            } catch {
              this.subscribers.delete(sub);
            }
          }
        }, 25_000);
        this.heartbeatTimer.unref?.();
        resolve(this.actualPort);
      });
    });
  }

  stop(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const sub of this.subscribers) {
      try {
        sub.res.end();
      } catch {
        // Ignore close errors
      }
    }
    this.subscribers.clear();
    this.sessions.clear();
    this.recentTerminals.clear();

    const server = this.server;
    this.server = null;
    if (!server) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      server.close(() => resolve());
      (server as Server & { closeAllConnections?: () => void }).closeAllConnections?.();
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reqUrl = new URL(req.url ?? "/", "http://localhost");
    const pathname = reqUrl.pathname;

    const pairingHeader = sanitizeHeader(req.headers["x-stockbill-key"], "");
    if (!verifyPairingKey(pairingHeader, this.getPairingKey())) {
      sendJson(res, 401, {
        ok: false,
        error: {
          code: "UNAUTHENTICATED",
          message: "Invalid pairing key. Check Host pairing key in Settings.",
        },
      } satisfies ApiResult<never>);
      return;
    }

    const terminalId = sanitizeHeader(req.headers["x-stockbill-terminal-id"], getClientIp(req));
    const terminalName = sanitizeHeader(req.headers["x-stockbill-terminal"], "Counter Terminal");
    const clientIp = getClientIp(req);

    if (req.method === "POST" && pathname === "/api/pair-check") {
      const shopName = settingsRepo.get(this.db, "shop_name") ?? "";
      const hasUser = usersRepo.count(this.db) > 0;
      sendJson(res, 200, {
        ok: true,
        data: {
          reachable: true,
          shopName,
          hasUser,
          revision: this.revision,
        },
      });
      return;
    }

    if (req.method === "GET" && pathname === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      const now = nowDbDateTime();
      const subscriber: SseSubscriber = {
        res,
        terminalId,
        terminalName,
        username: null,
        role: null,
        connectedAt: now,
        lastSeenAt: now,
        ip: clientIp,
      };
      this.subscribers.add(subscriber);
      res.write(`event: ready\ndata: ${JSON.stringify({ revision: this.revision })}\n\n`);
      req.on("close", () => {
        this.subscribers.delete(subscriber);
      });
      return;
    }

    if (req.method === "POST" && pathname.startsWith("/api/rpc/")) {
      const channel = decodeURIComponent(pathname.slice("/api/rpc/".length)) as ChannelName;
      if (!channel || isLocalOnlyChannel(channel)) {
        sendJson(res, 400, {
          ok: false,
          error: { code: "RULE", message: `Channel '${channel}' cannot be invoked remotely.` },
        } satisfies ApiResult<never>);
        return;
      }

      let rawBody: unknown;
      try {
        rawBody = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: {
            code: "VALIDATION",
            message: err instanceof Error ? err.message : "Invalid request payload.",
          },
        } satisfies ApiResult<never>);
        return;
      }

      const tokenHeader = sanitizeHeader(req.headers["x-stockbill-token"], "");
      const existingEntry = tokenHeader ? this.sessions.get(tokenHeader) : undefined;
      let activeSession = existingEntry?.session ?? null;

      let issuedToken: string | null = null;
      let clearedToken = false;

      const result = await dispatchRegisteredChannel(channel, rawBody, {
        db: this.db,
        session: activeSession,
        terminalName,
        setSession: (nextSession) => {
          activeSession = nextSession;
          const nextToken = randomUUID();
          issuedToken = nextToken;
          if (tokenHeader) {
            this.sessions.delete(tokenHeader);
          }
          this.sessions.set(nextToken, {
            token: nextToken,
            session: nextSession,
            terminalId,
            terminalName,
            ip: clientIp,
            lastActiveMs: Date.now(),
          });
        },
        clearSession: () => {
          activeSession = null;
          clearedToken = true;
          if (tokenHeader) {
            this.sessions.delete(tokenHeader);
          }
        },
      });

      const seenNow = nowDbDateTime();
      if (existingEntry && !clearedToken && !issuedToken) {
        existingEntry.lastActiveMs = Date.now();
        existingEntry.terminalName = terminalName;
      }
      this.recentTerminals.set(terminalId, {
        terminalId,
        terminalName,
        username: activeSession?.username ?? null,
        role: activeSession ? activeSession.role ?? "owner" : null,
        connectedAt: this.recentTerminals.get(terminalId)?.connectedAt ?? seenNow,
        lastSeenAt: seenNow,
        ip: clientIp,
      });

      for (const sub of this.subscribers) {
        if (sub.terminalId === terminalId) {
          sub.terminalName = terminalName;
          sub.username = activeSession?.username ?? null;
          sub.role = activeSession ? activeSession.role ?? "owner" : null;
          sub.lastSeenAt = seenNow;
        }
      }

      if (issuedToken) {
        res.setHeader("X-StockBill-Token", issuedToken);
      } else if (clearedToken) {
        res.setHeader("X-StockBill-Token", "");
      }

      sendJson(res, 200, {
        ...result,
        ...(issuedToken ? { sessionToken: issuedToken } : {}),
        ...(clearedToken ? { clearedSession: true } : {}),
      });
      return;
    }

    sendJson(res, 404, {
      ok: false,
      error: { code: "NOT_FOUND", message: "Unknown sync endpoint." },
    } satisfies ApiResult<never>);
  }
}
