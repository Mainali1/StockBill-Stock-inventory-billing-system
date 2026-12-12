import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiCallError } from "../api";
import {
  OFFLINE_QUEUE_STORAGE_KEY,
  enqueueOfflineBill,
  flushOfflineBillQueue,
  isNetworkDisconnectError,
  isQueueEligibleSale,
  loadOfflineBillQueue,
  removeOfflineBill,
} from "./offlineQueue";

describe("SYNC-5: Desk clerk offline bill queue", () => {
  beforeEach(() => {
    window.localStorage.removeItem(OFFLINE_QUEUE_STORAGE_KEY);
  });

  it("SYNC-5: classifies host disconnect errors vs business rule errors and allows cash/QR only", () => {
    expect(
      isNetworkDisconnectError(
        new ApiCallError("RULE", "Sync offline — cannot reach Host server (http://192.168.1.10:38450)."),
      ),
    ).toBe(true);
    expect(isNetworkDisconnectError(new ApiCallError("RULE", "Only 2 of Rice in stock."))).toBe(false);
    expect(isNetworkDisconnectError(new Error("connect ECONNREFUSED 192.168.1.10:38450"))).toBe(true);

    expect(
      isQueueEligibleSale({
        soldAt: "2026-12-10 10:00",
        lines: [{ productId: 1, quantity: 1, unitPrice: 10000 }],
        paymentMethod: "CASH",
      }),
    ).toBe(true);
    expect(
      isQueueEligibleSale({
        soldAt: "2026-12-10 10:00",
        lines: [{ productId: 1, quantity: 1, unitPrice: 10000 }],
        paymentMethod: "CREDIT",
        customerId: 1,
      }),
    ).toBe(false);
    expect(
      isQueueEligibleSale({
        soldAt: "2026-12-10 10:00",
        lines: [{ productId: 1, quantity: 1, unitPrice: 10000 }],
        paymentMethod: "SPLIT",
        cashAmount: 5000,
        creditAmount: 5000,
        customerId: 1,
      }),
    ).toBe(false);
  });

  it("SYNC-5: queues bills FIFO, flushes them when host reconnects, and stops early if host drops again", async () => {
    enqueueOfflineBill({
      payload: {
        soldAt: "2026-12-10 10:00",
        lines: [{ productId: 1, quantity: 1, unitPrice: 10000 }],
        paymentMethod: "CASH",
      },
      subtotal: 10000,
      total: 10000,
      itemCount: 1,
    });
    const second = enqueueOfflineBill({
      payload: {
        soldAt: "2026-12-10 10:05",
        lines: [{ productId: 2, quantity: 2, unitPrice: 5000 }],
        paymentMethod: "QR",
      },
      subtotal: 10000,
      total: 10000,
      itemCount: 1,
    });
    expect(loadOfflineBillQueue()).toHaveLength(2);

    // First succeeds, second encounters offline error -> leaves second queued
    const sender = vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new ApiCallError("RULE", "Sync offline — cannot reach Host server."));

    const partial = await flushOfflineBillQueue(sender);
    expect(partial.flushed).toBe(1);
    expect(partial.failed).toBe(1);
    expect(partial.stoppedOffline).toBe(true);
    expect(loadOfflineBillQueue()).toHaveLength(1);
    expect(loadOfflineBillQueue()[0]?.id).toBe(second.id);
    expect(loadOfflineBillQueue()[0]?.attempts).toBe(1);

    // Reconnect flush succeeds
    const done = await flushOfflineBillQueue(vi.fn().mockResolvedValue({ ok: true }));
    expect(done.flushed).toBe(1);
    expect(loadOfflineBillQueue()).toHaveLength(0);

    // Discard helper
    const b3 = enqueueOfflineBill({
      payload: {
        soldAt: "2026-12-10 10:10",
        lines: [{ productId: 1, quantity: 1, unitPrice: 10000 }],
        paymentMethod: "CASH",
      },
      subtotal: 10000,
      total: 10000,
      itemCount: 1,
    });
    expect(removeOfflineBill(b3.id)).toHaveLength(0);
  });
});
