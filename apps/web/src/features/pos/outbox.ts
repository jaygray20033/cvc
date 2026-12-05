import { ApiClientError, apiRequest } from '@/lib/api-client';

// F10 — Minimal Offline POS Outbox Queue.
// - Persists unsent POS sales in IndexedDB (NEVER in localStorage per CLAUDE.md).
// - Deduplicates on `(storeId, externalId)` at enqueue time AND replays via
//   `POST /api/v1/retail/sales/pos-sync` with a deterministic `Idempotency-Key`
//   so reconnects or retries never double-record a sale.

export interface PosSaleLine {
  productId?: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
}

export interface QueuedPosSale {
  key: string; // `${storeId}::${externalId}`
  storeId: string;
  externalId: string;
  soldAt: string;
  note?: string;
  lines: PosSaleLine[];
  status: 'PENDING' | 'SYNCING' | 'FAILED';
  attempts: number;
  lastError?: string;
  createdAt: string;
}

export interface EnqueuePosSaleInput {
  storeId: string;
  externalId?: string;
  soldAt?: string;
  note?: string;
  lines: PosSaleLine[];
}

export interface PosOutboxStorage {
  getAll(): Promise<QueuedPosSale[]>;
  get(key: string): Promise<QueuedPosSale | undefined>;
  put(item: QueuedPosSale): Promise<void>;
  delete(key: string): Promise<void>;
  clear(): Promise<void>;
}

const DB_NAME = 'cvc_pos_offline_db';
const DB_VERSION = 1;
const STORE_NAME = 'pos_outbox';

class MemoryOutboxStorage implements PosOutboxStorage {
  private readonly map = new Map<string, QueuedPosSale>();

  async getAll(): Promise<QueuedPosSale[]> {
    return [...this.map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async get(key: string): Promise<QueuedPosSale | undefined> {
    const found = this.map.get(key);
    return found ? structuredClone(found) : undefined;
  }

  async put(item: QueuedPosSale): Promise<void> {
    this.map.set(item.key, structuredClone(item));
  }

  async delete(key: string): Promise<void> {
    this.map.delete(key);
  }

  async clear(): Promise<void> {
    this.map.clear();
  }
}

class IndexedDbOutboxStorage implements PosOutboxStorage {
  private openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
    });
  }

  async getAll(): Promise<QueuedPosSale[]> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as QueuedPosSale[]).sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        );
        db.close();
        resolve(rows);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('IndexedDB getAll failed'));
      };
    });
  }

  async get(key: string): Promise<QueuedPosSale | undefined> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as QueuedPosSale | undefined) ?? undefined);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('IndexedDB get failed'));
      };
    });
  }

  async put(item: QueuedPosSale): Promise<void> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('IndexedDB put failed'));
      };
    });
  }

  async delete(key: string): Promise<void> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('IndexedDB delete failed'));
      };
    });
  }

  async clear(): Promise<void> {
    const db = await this.openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('IndexedDB clear failed'));
      };
    });
  }
}

export function createDefaultOutboxStorage(): PosOutboxStorage {
  if (typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined') {
    return new IndexedDbOutboxStorage();
  }
  return new MemoryOutboxStorage();
}

export interface PosSyncBatchResponse {
  recorded?: number;
  skippedDuplicates?: number;
  created?: number;
  skipped?: number;
  failed?: number;
  results?: Array<{
    externalId: string;
    status: 'CREATED' | 'SKIPPED' | 'FAILED';
    saleId?: string;
    saleNo?: string | null;
    code?: string;
    message?: string;
  }>;
  errors?: Array<{ externalId?: string; message?: string }>;
}

export type PosSyncTransport = (
  storeId: string,
  transactions: Array<{
    externalId: string;
    soldAt: string;
    note?: string;
    lines: PosSaleLine[];
  }>,
  idempotencyKey: string,
) => Promise<PosSyncBatchResponse>;

const defaultPosTransport: PosSyncTransport = (storeId, transactions, idempotencyKey) =>
  apiRequest<PosSyncBatchResponse>('/api/v1/retail/sales/pos-sync', {
    method: 'POST',
    idempotent: idempotencyKey,
    body: { storeId, transactions },
  });

function hashBatchKey(storeId: string, externalIds: string[]): string {
  const joined = `${storeId}:${[...externalIds].sort().join('|')}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < joined.length; i += 1) {
    const ch = joined.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `pos-sync-${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export class PosOutboxManager {
  private readonly listeners = new Set<() => void>();
  private syncingPromise: Promise<{ synced: number; failed: number }> | null = null;

  constructor(
    private readonly storage: PosOutboxStorage = createDefaultOutboxStorage(),
    private readonly transport: PosSyncTransport = defaultPosTransport,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  async list(storeId?: string): Promise<QueuedPosSale[]> {
    const all = await this.storage.getAll();
    return storeId ? all.filter((item) => item.storeId === storeId) : all;
  }

  async enqueue(
    input: EnqueuePosSaleInput,
  ): Promise<{ item: QueuedPosSale; deduplicated: boolean }> {
    const externalId =
      input.externalId?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `pos-${crypto.randomUUID()}`
        : `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    const key = `${input.storeId}::${externalId}`;
    const existing = await this.storage.get(key);
    if (existing) {
      return { item: existing, deduplicated: true };
    }

    const now = new Date().toISOString();
    const record: QueuedPosSale = {
      key,
      storeId: input.storeId,
      externalId,
      soldAt: input.soldAt ?? now,
      note: input.note,
      lines: input.lines,
      status: 'PENDING',
      attempts: 0,
      createdAt: now,
    };
    await this.storage.put(record);
    this.emit();
    return { item: record, deduplicated: false };
  }

  async remove(key: string): Promise<void> {
    await this.storage.delete(key);
    this.emit();
  }

  async clear(): Promise<void> {
    await this.storage.clear();
    this.emit();
  }

  /**
   * Flush all PENDING / retryable FAILED items grouped by storeId.
   * Uses a single-flight lock so concurrent `online` events never send twice.
   */
  async flush(): Promise<{ synced: number; failed: number }> {
    if (this.syncingPromise) return this.syncingPromise;

    this.syncingPromise = (async () => {
      const all = await this.storage.getAll();
      const candidates = all.filter((item) => item.status !== 'SYNCING');
      if (candidates.length === 0) return { synced: 0, failed: 0 };

      const byStore = new Map<string, QueuedPosSale[]>();
      for (const item of candidates) {
        const list = byStore.get(item.storeId) ?? [];
        list.push(item);
        byStore.set(item.storeId, list);
      }

      let synced = 0;
      let failed = 0;

      for (const [storeId, batch] of byStore.entries()) {
        for (const row of batch) {
          await this.storage.put({ ...row, status: 'SYNCING' });
        }
        this.emit();

        const idempotencyKey = hashBatchKey(
          storeId,
          batch.map((b) => b.externalId),
        );

        try {
          const res = await this.transport(
            storeId,
            batch.map((b) => ({
              externalId: b.externalId,
              soldAt: b.soldAt,
              note: b.note,
              lines: b.lines,
            })),
            idempotencyKey,
          );

          const rejectedByExtId = new Map<string, string>();
          for (const err of res.errors ?? []) {
            if (err.externalId) {
              rejectedByExtId.set(err.externalId, err.message ?? 'Rejected by server');
            }
          }
          for (const item of res.results ?? []) {
            if (item.status === 'FAILED' && item.externalId) {
              rejectedByExtId.set(
                item.externalId,
                item.message ?? item.code ?? 'Rejected by server',
              );
            }
          }

          for (const row of batch) {
            const errMsg = rejectedByExtId.get(row.externalId);
            if (errMsg) {
              failed += 1;
              await this.storage.put({
                ...row,
                status: 'FAILED',
                attempts: row.attempts + 1,
                lastError: errMsg,
              });
            } else {
              synced += 1;
              await this.storage.delete(row.key);
            }
          }
        } catch (err) {
          const isNetwork =
            err instanceof ApiClientError ? err.status === 0 || err.status >= 500 : true;
          const message = err instanceof Error ? err.message : 'Sync failed';
          for (const row of batch) {
            failed += 1;
            await this.storage.put({
              ...row,
              status: isNetwork ? 'PENDING' : 'FAILED',
              attempts: row.attempts + 1,
              lastError: message,
            });
          }
        }
        this.emit();
      }

      return { synced, failed };
    })().finally(() => {
      this.syncingPromise = null;
    });

    return this.syncingPromise;
  }
}

export const posOutbox = new PosOutboxManager();
export { MemoryOutboxStorage };
