import { describe, expect, it, vi } from 'vitest';

import {
  MemoryOutboxStorage,
  PosOutboxManager,
  type PosSyncTransport,
} from '@/features/pos/outbox';
import { ApiClientError } from '@/lib/api-client';

describe('POS Offline Outbox Queue & Deduplication (F10)', () => {
  it('queues sales offline without touching localStorage, blocks duplicate externalId, and syncs idempotently when back online', async () => {
    const storage = new MemoryOutboxStorage();
    const transportCalls: Array<{
      storeId: string;
      externalIds: string[];
      idempotencyKey: string;
    }> = [];

    let online = false;
    const transport: PosSyncTransport = vi.fn<PosSyncTransport>(
      async (storeId, transactions, idempotencyKey) => {
        transportCalls.push({
          storeId,
          externalIds: transactions.map((t) => t.externalId),
          idempotencyKey,
        });
        if (!online) {
          throw new ApiClientError({
            status: 0,
            code: 'NETWORK_ERROR',
            message: 'Offline',
          });
        }
        return { recorded: transactions.length, skippedDuplicates: 0 };
      },
    );

    const outbox = new PosOutboxManager(storage, transport);

    // 1) Enqueue two distinct sales while offline
    const s1 = await outbox.enqueue({
      storeId: 'store-q1',
      externalId: 'POS-20261204-001',
      lines: [{ sku: 'SKU-01', quantity: 2, unitPrice: 150000 }],
    });
    expect(s1.deduplicated).toBe(false);

    const s2 = await outbox.enqueue({
      storeId: 'store-q1',
      externalId: 'POS-20261204-002',
      lines: [{ sku: 'SKU-02', quantity: 1, unitPrice: 290000 }],
    });
    expect(s2.deduplicated).toBe(false);

    // 2) Duplicate tap with same externalId is blocked immediately
    const dup = await outbox.enqueue({
      storeId: 'store-q1',
      externalId: 'POS-20261204-001',
      lines: [{ sku: 'SKU-01', quantity: 2, unitPrice: 150000 }],
    });
    expect(dup.deduplicated).toBe(true);
    expect(await outbox.list('store-q1')).toHaveLength(2);

    // Confirm zero business records in localStorage (CLAUDE.md rule)
    expect(window.localStorage.length).toBe(0);

    // 3) Flush while still offline keeps items PENDING for automatic retry
    const offlineFlush = await outbox.flush();
    expect(offlineFlush).toEqual({ synced: 0, failed: 2 });
    const afterOffline = await outbox.list('store-q1');
    expect(afterOffline.every((item) => item.status === 'PENDING')).toBe(true);
    const firstIdemKey = transportCalls[0]?.idempotencyKey;
    expect(firstIdemKey).toMatch(/^pos-sync-/);

    // 4) Network comes back -> flush sends the exact same deterministic Idempotency-Key and clears outbox!
    online = true;
    const onlineFlush = await outbox.flush();
    expect(onlineFlush).toEqual({ synced: 2, failed: 0 });
    expect(transportCalls[1]?.idempotencyKey).toBe(firstIdemKey);
    expect(transportCalls[1]?.externalIds).toEqual(['POS-20261204-001', 'POS-20261204-002']);
    expect(await outbox.list('store-q1')).toHaveLength(0);
  });
});
