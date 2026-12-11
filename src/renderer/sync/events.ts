import { useEffect, useRef } from "react";
import type { SyncDomain, SyncEventDto } from "@shared/ipc/sync";

type SyncSubscriber = (event: SyncEventDto) => void;

const subscribers = new Set<SyncSubscriber>();
let bridgeInitialized = false;

function ensureSyncBridge(): void {
  if (bridgeInitialized || typeof window === "undefined") {
    return;
  }
  bridgeInitialized = true;

  const dispatchAll = (event: SyncEventDto) => {
    for (const cb of subscribers) {
      cb(event);
    }
  };

  window.api?.onSyncEvent?.((event) => {
    dispatchAll(event);
  });

  window.addEventListener("stockbill:sync-event", (evt: Event) => {
    const detail = (evt as CustomEvent<SyncEventDto>).detail;
    if (detail) {
      dispatchAll(detail);
    }
  });
}

export function subscribeSyncEvents(cb: SyncSubscriber): () => void {
  ensureSyncBridge();
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}

/**
 * Silently refreshes a page or widget whenever another user or terminal
 * commits a mutation affecting any of `domains`.
 */
export function useSyncRefresh(
  domains: readonly SyncDomain[],
  onRefresh: () => void | Promise<void>,
): void {
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;

  const domainsKey = domains.join(",");

  useEffect(() => {
    const domainSet = new Set(domainsKey.split(",") as SyncDomain[]);
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const unsubscribe = subscribeSyncEvents((event) => {
      const relevant =
        event.domains.includes("all") ||
        event.domains.some((d) => domainSet.has(d));
      if (!relevant) {
        return;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        void refreshRef.current();
      }, 120);
    });

    return () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      unsubscribe();
    };
  }, [domainsKey]);
}
