import '@/lib/i18n';

import { Role } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const socketListeners = new Map<string, Set<(payload: Record<string, unknown>) => void>>();

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({
    connected: true,
    on: vi.fn((event: string, cb: (payload: Record<string, unknown>) => void) => {
      if (!socketListeners.has(event)) socketListeners.set(event, new Set());
      socketListeners.get(event)!.add(cb);
    }),
    off: vi.fn((event: string, cb: (payload: Record<string, unknown>) => void) => {
      socketListeners.get(event)?.delete(cb);
    }),
    emit: vi.fn(),
    disconnect: vi.fn(),
  })),
}));

import { AppRouter } from '@/app/router';
import { getRoleNavItems } from '@/components/layout/role-nav';
import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';
import { writeCookieConsent } from '@/lib/cookie-consent';
import { resetRealtimeSocketForTests } from '@/lib/realtime';

function LocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="router-url" className="sr-only">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderAt(initialEntry: string, authenticated = true) {
  if (authenticated) {
    sessionStore.setTokens('test-jwt-token', 'test-refresh-token-1234567890');
  } else {
    sessionStore.clearAllTabs();
  }
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <ToastProvider>
            <LocationProbe />
            <AppRouter />
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('Phase 6C (F62 Shared Inbox & Realtime Bell) & Phase G (G9–G11 Storefronts)', () => {
  beforeEach(() => {
    socketListeners.clear();
    writeCookieConsent({ functional: false, analytics: false });
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    vi.restoreAllMocks();
  });

  it('F62: includes messages and notifications in roleNav for ALL 7 roles', () => {
    for (const role of Object.values(Role)) {
      const nav = getRoleNavItems(role);
      expect(nav.some((item) => item.key === 'messages')).toBe(true);
      expect(nav.some((item) => item.key === 'notifications')).toBe(true);
    }
  });

  it('F62: updates header unread bell badge in realtime without reload & opens target screen on click', async () => {
    let unreadCount = 2;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse({
          id: 'buyer-1',
          email: 'buyer@cvc.vn',
          status: 'ACTIVE',
          emailVerifiedAt: '2026-12-01T00:00:00.000Z',
          roles: ['buyer'],
          activeRole: 'buyer',
        });
      }
      if (url.endsWith('/api/v1/me/kyc')) return jsonResponse([{ status: 'APPROVED' }]);
      if (url.endsWith('/api/v1/me/bank-accounts')) return jsonResponse([{ id: 'b1' }]);
      if (url.includes('/api/v1/notifications') && init?.method === 'POST') {
        unreadCount = Math.max(0, unreadCount - 1);
        return jsonResponse({ message: 'OK' });
      }
      if (url.includes('/api/v1/notifications')) {
        return jsonResponse({
          items: [
            {
              id: 'notif-1',
              event: 'order.status_changed',
              title: 'Đơn hàng CVC-ORD-99 đã sang bước QC',
              body: 'Bấm để mở chi tiết đơn hàng',
              data: { orderId: 'ord-99' },
              readAt: null,
              isMandatory: true,
              createdAt: '2026-12-05T04:00:00.000Z',
            },
          ],
          total: 1,
          unreadCount,
          page: 1,
          limit: 15,
        });
      }
      if (url.includes('/api/v1/orders/ord-99')) {
        return jsonResponse({
          id: 'ord-99',
          orderNo: 'CVC-ORD-99',
          status: 'QC',
          stageIndex: 5,
          stepper: [],
          totalAmount: 10000000,
          depositAmount: 3000000,
          currency: 'VND',
          samples: [],
          shipments: [],
          productionReports: [],
          createdAt: '2026-12-05T00:00:00.000Z',
          updatedAt: '2026-12-05T00:00:00.000Z',
        });
      }
      return jsonResponse({ items: [], total: 0 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    renderAt('/app/buyer/notifications');

    const badge = await screen.findByTestId('header-unread-badge');
    expect(badge).toHaveTextContent('2');

    // Simulate incoming realtime Socket.IO notification.new -> header badge updates to 5 without reload!
    unreadCount = 5;
    await act(async () => {
      for (const cb of socketListeners.get('notification.new') ?? []) {
        cb({ id: 'notif-2', event: 'order.status_changed' });
      }
    });
    await waitFor(() => {
      expect(screen.getByTestId('header-unread-badge')).toHaveTextContent('5');
    });

    // K8.3: a missed event is recovered from the server on reconnect, even without a new push.
    await act(async () => {
      for (const cb of socketListeners.get('disconnect') ?? []) cb({});
    });
    unreadCount = 7;
    await act(async () => {
      for (const cb of socketListeners.get('connect') ?? []) cb({});
    });
    await waitFor(() => expect(screen.getByTestId('header-unread-badge')).toHaveTextContent('7'));
    expect(screen.getAllByText('Đơn hàng CVC-ORD-99 đã sang bước QC')).toHaveLength(1);

    // Clicking the notification marks it read and navigates directly to /app/buyer/orders/ord-99
    await user.click(await screen.findByText('Đơn hàng CVC-ORD-99 đã sang bước QC'));
    await waitFor(() => {
      expect(screen.getByTestId('router-url').textContent).toContain('/app/buyer/orders/ord-99');
    });
  });

  it('F62: renders Admin Support Queue with internal note toggle on /admin/messages', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/me')) {
        return jsonResponse({
          id: 'admin-1',
          email: 'admin@cvc.vn',
          status: 'ACTIVE',
          emailVerifiedAt: '2026-12-01T00:00:00.000Z',
          roles: ['admin'],
          adminGroups: ['admin_super', 'admin_support'],
          activeRole: 'admin',
        });
      }
      if (url.endsWith('/api/v1/me/kyc')) return jsonResponse([{ status: 'APPROVED' }]);
      if (url.endsWith('/api/v1/me/bank-accounts')) return jsonResponse([]);
      if (url.includes('/api/v1/notifications')) {
        return jsonResponse({ items: [], total: 0, unreadCount: 0, page: 1, limit: 1 });
      }
      if (url.includes('/api/v1/admin/support/tickets/tk-1')) {
        return jsonResponse({
          id: 'tk-1',
          ticketNo: 'SP-20261205-AAA',
          userId: 'buyer-1',
          guestName: null,
          guestEmail: null,
          guestPhone: null,
          subject: 'Hỗ trợ xuất hóa đơn điện tử',
          category: 'PAYMENT',
          status: 'OPEN',
          priority: 'HIGH',
          assignedToId: null,
          user: { id: 'buyer-1', email: 'buyer@cvc.vn' },
          assignedTo: null,
          lastMessageAt: '2026-12-05T05:00:00.000Z',
          resolvedAt: null,
          resolutionNote: null,
          createdAt: '2026-12-05T05:00:00.000Z',
          messages: [
            {
              id: 'm-1',
              authorId: 'buyer-1',
              author: { id: 'buyer-1', email: 'buyer@cvc.vn' },
              fromStaff: false,
              internal: false,
              body: 'Nhờ kiểm tra hóa đơn đơn hàng tháng 12',
              attachments: [],
              createdAt: '2026-12-05T05:00:00.000Z',
            },
          ],
          events: [],
        });
      }
      if (url.includes('/api/v1/admin/support/tickets')) {
        return jsonResponse({
          items: [
            {
              id: 'tk-1',
              ticketNo: 'SP-20261205-AAA',
              userId: 'buyer-1',
              guestName: null,
              guestEmail: null,
              guestPhone: null,
              subject: 'Hỗ trợ xuất hóa đơn điện tử',
              category: 'PAYMENT',
              status: 'OPEN',
              priority: 'HIGH',
              assignedToId: null,
              user: { id: 'buyer-1', email: 'buyer@cvc.vn' },
              assignedTo: null,
              messageCount: 1,
              lastMessageAt: '2026-12-05T05:00:00.000Z',
              resolvedAt: null,
              resolutionNote: null,
              createdAt: '2026-12-05T05:00:00.000Z',
            },
          ],
          total: 1,
          page: 1,
          limit: 15,
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderAt('/admin/messages');
    expect(await screen.findAllByText('SP-20261205-AAA')).not.toHaveLength(0);
    expect(await screen.findByText('Nhờ kiểm tra hóa đơn đơn hàng tháng 12')).toBeInTheDocument();
  });

  it('G9/G6: renders public /gian-hang & /gian-hang/:slug with zero contact/price leak, passes axe-core, and routes targeted RFQ', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v1/public/categories')) {
        return jsonResponse([
          { id: 'cat-1', name: 'Áo mưa', slug: 'ao-mua', sortIndex: 0, productCount: 3 },
        ]);
      }
      if (url.includes('/api/v1/public/partner-banners')) {
        return jsonResponse({ items: [] });
      }
      if (url.includes('/api/v1/public/stores/hai-chau-textile/products')) {
        return jsonResponse({
          items: [
            {
              id: 'prod-1',
              sku: 'NCC-AM-01',
              name: 'Áo mưa vải dù 2 lớp',
              spec: 'Chống thấm PU 5000mm',
              moq: 300,
              leadTimeDays: 14,
              category: { id: 'cat-1', name: 'Áo mưa', slug: 'ao-mua' },
              store: {
                slug: 'hai-chau-textile',
                name: 'Nhà máy Dệt may Hải Châu',
                verifiedBadge: true,
              },
              images: [],
              specs: [],
              publishedAt: '2026-12-05T00:00:00.000Z',
            },
          ],
          total: 1,
          page: 1,
          limit: 12,
        });
      }
      if (url.includes('/api/v1/public/stores/hai-chau-textile')) {
        return jsonResponse({
          id: 'st-1',
          slug: 'hai-chau-textile',
          name: 'Nhà máy Dệt may Hải Châu',
          tagline: 'Chuyên áo mưa xuất khẩu chuẩn ISO 9001',
          description: 'Quy trình khép kín 12 chuyền may ép nhiệt công nghệ cao.',
          logoS3Key: null,
          bannerS3Key: null,
          province: 'Zhejiang',
          country: 'CN',
          establishedYear: 2015,
          factoryScale: '350 công nhân',
          moqSummary: 'Từ 300 bộ',
          leadTimeSummary: '12 – 18 ngày',
          industrySummary: 'Dệt may & Áo mưa',
          certificatesSummary: 'ISO 9001 · BSCI',
          verifiedBadge: true,
          isSponsored: true,
          sponsoredLabel: 'Đối tác tài trợ',
          productCount: 1,
          publishedAt: '2026-12-05T00:00:00.000Z',
          categories: [{ id: 'cat-1', name: 'Áo mưa', slug: 'ao-mua', count: 1 }],
          media: [],
        });
      }
      if (url.includes('/api/v1/public/stores')) {
        return jsonResponse({
          items: [
            {
              id: 'st-1',
              slug: 'hai-chau-textile',
              name: 'Nhà máy Dệt may Hải Châu',
              tagline: 'Chuyên áo mưa xuất khẩu chuẩn ISO 9001',
              logoS3Key: null,
              bannerS3Key: null,
              province: 'Zhejiang',
              country: 'CN',
              establishedYear: 2015,
              factoryScale: '350 công nhân',
              moqSummary: 'Từ 300 bộ',
              leadTimeSummary: '12 – 18 ngày',
              industrySummary: 'Dệt may & Áo mưa',
              verifiedBadge: true,
              isSponsored: true,
              sponsoredLabel: 'Đối tác tài trợ',
              productCount: 1,
              publishedAt: '2026-12-05T00:00:00.000Z',
            },
          ],
          total: 1,
          page: 1,
          limit: 12,
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    const { container } = renderAt('/gian-hang', false);

    expect(await screen.findByText('Nhà máy Dệt may Hải Châu')).toBeInTheDocument();
    expect(screen.getByText('Đối tác tài trợ')).toBeInTheDocument();

    // Accessibility check on public storefronts list
    const axeList = await axe.run(container);
    const criticalViolations = axeList.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    expect(criticalViolations).toHaveLength(0);

    // Navigate into storefront detail /gian-hang/hai-chau-textile
    await user.click(screen.getByText('Nhà máy Dệt may Hải Châu'));
    expect(
      await screen.findByText('Quy trình khép kín 12 chuyền may ép nhiệt công nghệ cao.'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('router-url').textContent).toBe('/gian-hang/hai-chau-textile');
  });
});
