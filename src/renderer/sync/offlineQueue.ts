import type { IpcChannels } from "@shared/ipc";
import { ApiCallError } from "../api";

export const OFFLINE_QUEUE_STORAGE_KEY = "stockbill_offline_bill_queue_v1";
export const OFFLINE_QUEUE_EVENT = "stockbill:offline-queue-updated";

export type SaveSalePayload = IpcChannels["sales:save"]["in"];

export interface QueuedSaleEntry {
  id: string;
  queuedAt: string;
  payload: SaveSalePayload;
  subtotal: number;
  total: number;
  itemCount: number;
  attempts: number;
  lastError: string | null;
}

const NETWORK_ERROR_PATTERNS = [
  "sync offline",
  "cannot reach host",
  "host unreachable",
  "timed out",
  "econnrefused",
  "enotfound",
  "etimedout",
  "ehostunreach",
  "econnreset",
  "failed to fetch",
  "networkerror",
  "network error",
  "socket hang up",
];

export function isNetworkDisconnectError(err: unknown): boolean {
  const message =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  const lower = message.toLowerCase();
  if (NETWORK_ERROR_PATTERNS.some((p) => lower.includes(p))) {
    return true;
  }
  if (err instanceof ApiCallError && err.code === "INTERNAL") {
    return (
      lower.includes("fetch") ||
      lower.includes("connect") ||
      lower.includes("timeout") ||
      lower.includes("offline")
    );
  }
  return false;
}

export function isQueueEligibleSale(payload: SaveSalePayload): boolean {
  if (payload.paymentMethod === "CREDIT") return false;
  if ((payload.creditAmount ?? 0) > 0) return false;
  return true;
}

function notifyQueueUpdated(queue: QueuedSaleEntry[]): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_EVENT, { detail: queue.length }));
}

export function loadOfflineBillQueue(): QueuedSaleEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(OFFLINE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedSaleEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineBillQueue(queue: QueuedSaleEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(OFFLINE_QUEUE_STORAGE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage quota errors in restricted contexts
  }
  notifyQueueUpdated(queue);
}

export function enqueueOfflineBill(
  entry: Omit<QueuedSaleEntry, "id" | "queuedAt" | "attempts" | "lastError">,
): QueuedSaleEntry {
  const queue = loadOfflineBillQueue();
  const created: QueuedSaleEntry = {
    ...entry,
    id: `oq-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    queuedAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
  };
  const next = [...queue, created];
  saveOfflineBillQueue(next);
  return created;
}

export function removeOfflineBill(id: string): QueuedSaleEntry[] {
  const next = loadOfflineBillQueue().filter((item) => item.id !== id);
  saveOfflineBillQueue(next);
  return next;
}

export async function flushOfflineBillQueue(
  sender: (payload: SaveSalePayload) => Promise<unknown>,
): Promise<{
  flushed: number;
  failed: number;
  remaining: QueuedSaleEntry[];
  stoppedOffline: boolean;
}> {
  const initial = loadOfflineBillQueue();
  if (initial.length === 0) {
    return { flushed: 0, failed: 0, remaining: [], stoppedOffline: false };
  }

  let flushed = 0;
  let failed = 0;
  let stoppedOffline = false;
  const remaining: QueuedSaleEntry[] = [];

  for (let i = 0; i < initial.length; i++) {
    const item = initial[i]!;
    if (stoppedOffline) {
      remaining.push(item);
      continue;
    }

    try {
      await sender(item.payload);
      flushed += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to sync bill.";
      remaining.push({
        ...item,
        attempts: item.attempts + 1,
        lastError: msg,
      });
      failed += 1;
      if (isNetworkDisconnectError(err)) {
        stoppedOffline = true;
      }
    }
  }

  saveOfflineBillQueue(remaining);
  return { flushed, failed, remaining, stoppedOffline };
}
