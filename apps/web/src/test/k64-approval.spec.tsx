import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';

import { type Approval,useOfferApproval } from '@/features/staff/pages/OfferApproval';
import type { Candidate } from '@/features/staff/pages/PublishOptionsForm';

function Panel({ blocked }: { blocked: Approval['blocked'] }) {
  const q = {
    id: 'a',
    approval: { token: 'first', approved: blocked ? null : { quoteId: 'a' }, blocked },
  } as Candidate;
  const flow = useOfferApproval('/staff', [q], async () => undefined);
  return (
    <form>
      <output data-testid="count">{flow.selected.length}</output>
      <button type="button" onClick={() => flow.change(q, 'pricing')}>
        Edit
      </button>
      {flow.panel(q, () => undefined, 0)}
    </form>
  );
}
it.each(['files', 'common', 'issue'] as const)(
  'applies the %s block to the relevant confirmations',
  (blocked) => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Panel blocked={blocked} />
      </QueryClientProvider>,
    );
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(4);
    expect(boxes[3]).toBeDisabled();
    if (blocked === 'files') expect(boxes[0]).toBeEnabled();
    else boxes.forEach((b) => expect(b).toBeDisabled());
    expect(screen.getByTestId('count')).toHaveTextContent('0');
  },
);
it('editing the price removes the offer from selection and resets just the price confirmation', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Panel blocked={null} />
    </QueryClientProvider>,
  );
  expect(screen.getByTestId('count')).toHaveTextContent('1');
  fireEvent.click(screen.getByText('Edit'));
  expect(screen.getByTestId('count')).toHaveTextContent('0');
  expect(screen.getAllByRole('checkbox').map((b) => (b as HTMLInputElement).checked)).toEqual([
    true,
    true,
    false,
    true,
  ]);
});
