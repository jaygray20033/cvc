import { expect, it } from 'vitest';

import { batchParent, cnDraft } from '@/features/staff/cn-batch';
import type { OptionDraftState } from '@/features/staff/cn-sourcing-api';
it('reindexes linked offers in the confirmed subset, even when the parent remains in drafts', () => {
  const a = { uid: 'opt-1' } as OptionDraftState;
  const b = { ...a, uid: 'opt-2', linkedUid: a.uid };
  const c = { ...b, uid: 'opt-3' };
  expect(batchParent([a, c], c)).toBe(0);
  expect(batchParent([b, c], b)).toBeUndefined();
  expect(batchParent([b, c], c)).toBe(0);
  expect(batchParent([c], c)).toBeUndefined();
});
it('stores only the remaining cards with their contacts and a valid active uid', () => {
  const card = {
    uid: 'opt-5',
    contactPhone: '138',
    contactName: 'CN',
    unitPriceCny: '4.50',
    existingSupplier: { id: 'factory' },
  } as OptionDraftState;
  expect(cnDraft([card], 'opt-1')).toEqual({
    active: card.uid,
    cards: [
      {
        uid: card.uid,
        supplierContactPhone: '138',
        supplierContactName: 'CN',
        unitPriceCny: '4.50',
        supplierId: 'factory',
      },
    ],
  });
});
