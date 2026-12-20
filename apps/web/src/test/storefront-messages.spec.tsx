import '@/lib/i18n';

import { Role } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PublicLayout } from '@/components/layout/PublicLayout';
import { inboxApi, type StorefrontConversation } from '@/features/shared/inbox-api';
import { vi as labels } from '@/lib/i18n/locales/vi';
import * as realtime from '@/lib/realtime';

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
const deal: StorefrontConversation = {
  channel: 'deal',
  orderId: 'order-1',
  reference: 'CVC-001',
  title: 'Trà',
  sender: 'supplier',
  senderName: '明茶',
  preview: '茶 & coffee',
  createdAt: '2026-12-20T01:00:00Z',
  unreadCount: 1,
};
const support: StorefrontConversation = {
  channel: 'support',
  ticketId: 'ticket-1',
  reference: 'T-01',
  title: 'Hỏi về đơn hàng',
  sender: 'staff',
  senderName: null,
  preview: 'Phản hồi riêng',
  createdAt: '2026-12-19T01:00:00Z',
  unreadCount: 1,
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
    auth.me.id = 'buyer-1';
  });
  it('separates the message count, bell and account menu and links to the right destinations', async () => {
    const user = userEvent.setup();
    const conversations = vi
      .spyOn(inboxApi, 'conversations')
      .mockResolvedValue({ items: [deal, support], hasMore: false });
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
    expect(conversations).not.toHaveBeenCalled();
    await user.click(button);
    const links = within(screen.getByRole('region', { name: labels.nav.inboxTitle }));
    const room = await links.findByRole('link', { name: /Deal Room/ });
    expect(room).toHaveTextContent('CVC-001 · Trà');
    expect(room).toHaveTextContent('明茶 · 茶 & coffee');
    expect(room.querySelector('time')).toHaveAttribute('datetime', deal.createdAt);
    expect(room).not.toHaveTextContent('Phản hồi riêng');
    expect(room).toHaveAttribute('href', '/app/buyer/orders/order-1?tab=deal');
    const ticket = links.getByRole('link', { name: /Hỗ trợ riêng/ });
    expect(ticket).toHaveTextContent('Nhân viên CVC · Phản hồi riêng');
    expect(ticket).not.toHaveTextContent('明茶');
    expect(ticket).toHaveAttribute('href', '/app/buyer/messages?ticketId=ticket-1');
    await user.keyboard('{Escape}');
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(read).not.toHaveBeenCalled();
  });
  it('J4.3 closes the previous inbox and drops its previews on account change', async () => {
    const user = userEvent.setup();
    const client = new QueryClient();
    const view = () => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <PublicLayout />
        </MemoryRouter>
      </QueryClientProvider>
    );
    vi.spyOn(inboxApi, 'listNotifications').mockResolvedValue({
      items: [],
      unreadCount: 0,
      total: 0,
      page: 1,
      limit: 1,
    });
    const summary = vi.spyOn(inboxApi, 'unreadSummary').mockResolvedValue(counts);
    const list = vi
      .spyOn(inboxApi, 'conversations')
      .mockResolvedValue({ items: [support], hasMore: false });
    const { rerender } = render(view());
    await user.click(await screen.findByRole('button', { name: 'Tin nhắn (2 chưa đọc)' }));
    await screen.findByText(support.reference + ' · ' + support.title);
    auth.me.id = 'buyer-2';
    summary.mockResolvedValue({
      unreadCount: 0,
      dealCount: 0,
      supportCount: 0,
      orderId: null,
      ticketId: null,
    });
    list.mockResolvedValue({ items: [], hasMore: false });
    rerender(view());
    expect(screen.queryByRole('region', { name: labels.nav.inboxTitle })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Tin nhắn (0 chưa đọc)' }));
    await screen.findByText(labels.nav.inboxEmpty);
    expect(screen.queryByText(/Phản hồi riêng/)).toBeNull();
  });

  it('does not request personal counts on a signed-out visit', () => {
    auth.isAuthenticated = false;
    auth.activeRole = null;
    const query = vi.spyOn(inboxApi, 'unreadSummary');
    open();
    expect(screen.queryByTestId('storefront-messages')).toBeNull();
    expect(query).not.toHaveBeenCalled();
  });
  it('J4.3 refreshes the open list and count from the server on duplicate signals, reconnect and tab resume', async () => {
    const socket = vi
      .spyOn(realtime, 'useRealtimeSubscription')
      .mockReturnValue({ connected: true });
    vi.spyOn(inboxApi, 'listNotifications').mockResolvedValue({
      items: [],
      unreadCount: 0,
      total: 0,
      page: 1,
      limit: 1,
    });
    const summary = vi
      .spyOn(inboxApi, 'unreadSummary')
      .mockResolvedValue({ ...counts, unreadCount: 0 });
    const list = vi
      .spyOn(inboxApi, 'conversations')
      .mockResolvedValue({ items: [], hasMore: false });
    open();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Tin nhắn (0 chưa đọc)' }));
    await screen.findByText(labels.nav.inboxEmpty);
    const events = socket.mock.calls.at(-1)![0];
    summary.mockResolvedValue({ ...counts, unreadCount: 1 });
    list.mockResolvedValue({ items: [deal], hasMore: false });
    act(() => {
      events.onEvent?.('inbox.changed', { channel: 'deal' });
      events.onEvent?.('inbox.changed', { channel: 'deal' });
    });
    await screen.findByRole('button', { name: 'Tin nhắn (1 chưa đọc)' });
    await screen.findByText(deal.reference + ' · ' + deal.title);
    expect(list).toHaveBeenCalledTimes(2);
    summary.mockResolvedValue(counts);
    list.mockResolvedValue({ items: [support, deal], hasMore: false });
    act(() => events.onReady?.());
    await screen.findByRole('button', { name: 'Tin nhắn (2 chưa đọc)' });
    await screen.findByText(support.reference + ' · ' + support.title);
    summary.mockResolvedValue({ ...counts, unreadCount: 1 });
    act(() => window.dispatchEvent(new Event('online')));
    await screen.findByRole('button', { name: 'Tin nhắn (1 chưa đọc)' });
    summary.mockResolvedValue({ ...counts, unreadCount: 0 });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(screen.queryByTestId('storefront-messages-count')).toBeNull());
    expect(screen.getByText(labels.nav.inboxCaughtUp)).toBeVisible();
  });
  it('caps the visible badge without losing the accessible count and omits buyer paths for retailers', async () => {
    auth.activeRole = Role.Retailer;
    vi.spyOn(inboxApi, 'conversations').mockResolvedValue({
      items: [support, deal],
      hasMore: false,
    });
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
    expect(await region.findAllByRole('link')).toHaveLength(1);
    expect(region.getByRole('link')).toHaveAttribute(
      'href',
      '/app/retailer/messages?ticketId=ticket-1',
    );
  });
  it('offers a retry on failure and hides the count once empty', async () => {
    vi.spyOn(inboxApi, 'conversations').mockResolvedValue({ items: [], hasMore: false });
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
    await screen.findByText(labels.nav.inboxEmpty);
    expect(screen.queryByTestId('storefront-messages-count')).toBeNull();
  });
  it('J4.2 retries pagination without duplicating conversations or dropping read threads', async () => {
    const user = userEvent.setup();
    vi.spyOn(inboxApi, 'listNotifications').mockResolvedValue({
      items: [],
      unreadCount: 0,
      total: 0,
      page: 1,
      limit: 1,
    });
    vi.spyOn(inboxApi, 'unreadSummary').mockResolvedValue(counts);
    const query = vi
      .spyOn(inboxApi, 'conversations')
      .mockResolvedValueOnce({ items: [deal], hasMore: true })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        items: [
          deal,
          support,
          {
            ...deal,
            orderId: 'other',
            reference: 'CVC-002',
            sender: 'self',
            senderName: null,
            unreadCount: 0,
            preview: 'Đã nhận',
          },
        ],
        hasMore: false,
      });
    open();
    await user.click(screen.getByTestId('storefront-messages'));
    const region = within(screen.getByRole('region', { name: labels.nav.inboxTitle }));
    await user.click(await region.findByText(labels.nav.inboxMore));
    await region.findByText(labels.nav.inboxListFailed);
    expect(region.getAllByRole('link')).toHaveLength(1);
    await user.click(region.getByText(labels.dealRoom.retry));
    const readThread = await region.findByRole('link', { name: /CVC-002/ });
    expect(readThread).toHaveTextContent('Bạn · Đã nhận');
    expect(readThread).toHaveAttribute('href', '/app/buyer/orders/other?tab=deal');
    expect(region.getAllByRole('link')).toHaveLength(3);
    expect(query.mock.calls.map(([page]) => page)).toEqual([1, 2, 2]);
    expect(region.queryByText(labels.nav.inboxMore)).toBeNull();
  });
});
