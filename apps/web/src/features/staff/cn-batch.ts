import type { CnDraftInput, OptionDraftState } from './cn-sourcing-api';

export function cnDraft(options: OptionDraftState[], focused: string): CnDraftInput {
  return {
    active: options.find((o) => o.uid === focused)?.uid ?? options[0].uid,
    cards: options.map(({ existingSupplier, contactName, contactPhone, ...card }) => ({
      ...card,
      supplierId: existingSupplier?.id,
      supplierContactName: contactName,
      supplierContactPhone: contactPhone,
    })),
  };
}

// linkedOption indexes the outgoing array, not the full editor. If the original
// factory stays behind, the first selected model represents it in this batch.
export function batchParent(selected: OptionDraftState[], opt: OptionDraftState) {
  if (!opt.linkedUid) return undefined;
  const parent = selected.findIndex(
    (c) => c.uid === opt.linkedUid || c.linkedUid === opt.linkedUid,
  );
  return parent >= 0 && selected[parent].uid !== opt.uid ? parent : undefined;
}
