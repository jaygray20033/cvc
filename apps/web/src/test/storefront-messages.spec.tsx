import '@/lib/i18n';

import { Role } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PublicLayout } from '@/components/layout/PublicLayout';
import { inboxApi } from '@/features/shared/inbox-api';
import { vi as labels } from '@/lib/i18n/locales/vi';

const auth = vi.hoisted(() => ({
  activeRole: 'buyer' as string | null,
  isAuthenticated: true,
  me: { id: 'buyer-1', email: 'buyer@example.test' },
}));
vi.mock('@/features/auth/AuthContext', () => ({ useAuth: () => auth }));
const counts = {
  unreadCount: 2,
  dealCount: 1,
  supportCount: 1,
  orderId: 'order-1',
  ticketId: 'ticket-1',
};
function open() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <PublicLayout />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
describe('J4.1 storefront header', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    auth.isAuthenticated = true;
    auth.activeRole = Role.Buyer;
  });
  it('separates the message count, bell and account menu and links to the right destinations', async () => {
    const user = userEvent.setup();
    vi.spyOn(inboxApi, 'unreadSummary').mockResolvedValue(counts);
    vi.spyOn(inboxApi, 'listNotifications').mockResolvedValue({
      items: [],
      unreadCount: 7,
      total: 7,
      page: 1,
      limit: 1,
    });
    const read = vi.spyOn(inboxApi, 'markRepliesRead');
    open();
    const button = await screen.findByRole('button', { name: 'Tin nhắn (2 chưa đọc)' });
    expect(
      await screen.findByRole('link', { name: 'Thông báo của tôi (7 chưa đọc)' }),
    ).toHaveAttribute('href', '/app/buyer/notifications');
    expect(screen.getByTestId('public-account-trigger')).not.toHaveTextContent('7');
    await user.click(button);
    const links = within(screen.getByRole('region', { name: labels.nav.inboxTitle }));
    expect(links.getByRole('link', { name: /Deal Room/ })).toHaveAttribute(
      'href',
      '/app/buyer/orders/order-1?tab=deal',
    );
    expect(links.getByRole('link', { name: /Hộp thư hỗ trợ/ })).toHaveAttribute(
      'href',
      '/app/buyer/messages?ticketId=ticket-1',
    );
    await user.keyboard('{Escape}');
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(read).not.toHaveBeenCalled();
  });
  it('does not request personal counts on a signed-out visit', () => {
    auth.isAuthenticated = false;
    auth.activeRole = null;
    const query = vi.spyOn(inboxApi, 'unreadSummary');
    open();
    expect(screen.queryByTestId('storefront-messages')).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
  it('caps the visible badge without losing the accessible count and omits buyer paths for retailers', async () => {
    auth.activeRole = Role.Retailer;
    vi.spyOn(inboxApi, 'listNotifications').mockResolvedValue({
      items: [],
      unreadCount: 0,
      total: 0,
      page: 1,
      limit: 1,
    });
    vi.spyOn(inboxApi, 'unreadSummary').mockResolvedValue({
      ...counts,
      unreadCount: 108,
      supportCount: 108,
      dealCount: 0,
      orderId: null,
    });
    open();
    const button = await screen.findByRole('button', { name: 'Tin nhắn (108 chưa đọc)' });
    expect(button).toHaveTextContent('99+');
    await userEvent.setup().click(button);
    const region = within(screen.getByRole('region', { name: labels.nav.inboxTitle }));
    expect(region.getAllByRole('link')).toHaveLength(1);
    expect(region.getByRole('link')).toHaveAttribute(
      'href',
      '/app/retailer/messages?ticketId=ticket-1',
    );
  });
  it('offers a retry on failure and hides the count once empty', async () => {
    vi.spyOn(inboxApi, 'listNotifications').mockResolvedValue({
      items: [],
      unreadCount: 0,
      total: 0,
      page: 1,
      limit: 1,
    });
    const query = vi.spyOn(inboxApi, 'unreadSummary').mockRejectedValue(new Error('offline'));
    open();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('storefront-messages'));
    await screen.findByText(labels.nav.inboxFailed);
    query.mockResolvedValue({
      unreadCount: 0,
      dealCount: 0,
      supportCount: 0,
      orderId: null,
      ticketId: null,
    });
    await user.click(screen.getByText(labels.dealRoom.retry));
    await screen.findByText(labels.nav.inboxCaughtUp);
    expect(screen.queryByTestId('storefront-messages-count')).toBeNull();
  });
});
