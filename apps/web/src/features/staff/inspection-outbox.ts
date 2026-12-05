// F48 — Weak-network / offline retry queue for Field Inspector stock counts.
// Persists in IndexedDB with an in-memory fallback (never in localStorage per CLAUDE.md).

export interface QueuedInspectionCount {
  visitId: string;
  storeName: string;
  counts: Array<{ lotId: string; countedQuantity: number; note?: string }>;
  queuedAt: string;
}

const DB_NAME = 'cvc_inspector_outbox_v1';
const STORE_NAME = 'pending_counts';
const memoryFallback = new Map<string, QueuedInspectionCount>();

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'visitId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function enqueuePendingInspection(entry: QueuedInspectionCount): Promise<void> {
  memoryFallback.set(entry.visitId, entry);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function removePendingInspection(visitId: string): Promise<void> {
  memoryFallback.delete(visitId);
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(visitId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function listPendingInspections(): Promise<QueuedInspectionCount[]> {
  const db = await openDb();
  if (!db) return [...memoryFallback.values()];
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const rows = (req.result as QueuedInspectionCount[]) ?? [];
      for (const r of rows) memoryFallback.set(r.visitId, r);
      resolve([...memoryFallback.values()]);
    };
    req.onerror = () => resolve([...memoryFallback.values()]);
  });
}

export function clearInspectionOutboxForTests(): void {
  memoryFallback.clear();
}
