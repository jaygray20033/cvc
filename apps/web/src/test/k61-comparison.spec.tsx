import '@/lib/i18n';

import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import type { Candidate } from '@/features/staff/pages/PublishOptionsForm';
import { OfferCounts, offerState } from '@/features/staff/pages/VnOfferComparison';

it('counts suppliers once within each status and distinguishes sent versions from new revisions', () => {
  const items = [
    { id: 'a', supplierKey: 'one' },
    { id: 'b', supplierKey: 'one' },
    { id: 'c', handoffRevision: { version: 2 } },
    { id: 'd', sentToBuyer: true, handoffRevision: { version: 3 } },
    { id: 'e', sentToBuyer: true, handoffRevision: { version: 3, pending: { reason: 'check' } } },
  ] as Candidate[];
  expect(items.map(offerState)).toEqual(['checking', 'checking', 'updated', 'sent', 'waiting']);
  render(<OfferCounts items={items} />);
  expect(screen.getByRole('status')).toHaveTextContent('Đã nhận 5 phương án từ 4 NCC');
  for (const status of ['Chờ kiểm tra', 'Đang bổ sung', 'Đã gửi khách', 'Đã cập nhật'])
    expect(screen.getByText(status + ' · 1')).toBeVisible();
});
