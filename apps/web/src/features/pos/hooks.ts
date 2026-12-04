import { useCallback, useEffect, useState } from 'react';

import {
  type EnqueuePosSaleInput,
  posOutbox,
  type PosOutboxManager,
  type QueuedPosSale,
} from './outbox';

export function useNetworkStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return online;
}

export function usePosOutbox(manager: PosOutboxManager = posOutbox, storeId?: string) {
  const isOnline = useNetworkStatus();
  const [items, setItems] = useState<QueuedPosSale[]>([]);
  const [syncing, setSyncing] = useState(false);

  const refresh = useCallback(async () => {
    const rows = await manager.list(storeId);
    setItems(rows);
  }, [manager, storeId]);

  useEffect(() => {
    void refresh();
    return manager.subscribe(() => {
      void refresh();
    });
  }, [manager, refresh]);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await manager.flush();
      await refresh();
      return res;
    } finally {
      setSyncing(false);
    }
  }, [manager, refresh]);

  // Automatically flush queued POS sales whenever connectivity returns.
  useEffect(() => {
    if (isOnline && items.some((i) => i.status === 'PENDING')) {
      void syncNow();
    }
  }, [isOnline, items, syncNow]);

  const recordOrQueueSale = useCallback(
    async (input: EnqueuePosSaleInput) => {
      const enqueued = await manager.enqueue(input);
      if (typeof navigator === 'undefined' || navigator.onLine) {
        const synced = await syncNow();
        return { ...enqueued, syncedNow: synced.synced > 0 };
      }
      return { ...enqueued, syncedNow: false };
    },
    [manager, syncNow],
  );

  return {
    isOnline,
    items,
    pendingCount: items.length,
    syncing,
    syncNow,
    recordOrQueueSale,
  };
}
