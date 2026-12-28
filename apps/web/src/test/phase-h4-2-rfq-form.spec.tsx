import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({
    connected: true,
    on: vi.fn(),
    off: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
  })),
}));

import { AppRouter } from '@/app/router';
import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';
import { resetRfqDraftForTests } from '@/features/buyer/pages/BuyerCreateRfqPage';
import { resetRealtimeSocketForTests } from '@/lib/realtime';

const BUYER_ME = {
  id: 'buyer-1',
  email: 'buyer@cvc.vn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['buyer'],
  activeRole: 'buyer',
};

const CATEGORIES = [
  {
    id: 'cat-den',
    name: 'Đèn thành phẩm',
    slug: 'den-thanh-pham',
    sortIndex: 1,
    productCount: 12,
  },
  {
    id: 'cat-bao-bi',
    name: 'Bao bì in ấn đóng gói',
    slug: 'bao-bi-in-an-dong-goi',
    sortIndex: 2,
    productCount: 7,
  },
];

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

function renderBuyerApp(initialEntry: string) {
  sessionStore.setTokens('buyer-test-jwt', 'buyer-test-refresh-token-1234567890');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui: ReactElement = (
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <ToastProvider>
            <LocationProbe />
            <AppRouter />
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  return render(ui);
}

function buildCreatedRfq(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rfq-h4-1',
    requestNo: 'RFQ-2026-901',
    title: 'Đèn pha LED 200W',
    productName: 'Đèn pha LED 200W',
    content: null,
    quantity: null,
    quantityUndetermined: true,
    quantityUnit: 'Cái',
    market: 'Việt Nam',
    categoryId: 'cat-den',
    targetPrice: null,
    currency: 'VND',
    targetCurrency: 'VND',
    status: 'OPEN',
    expiresAt: null,
    structuredSpecs: [],
    preferredReplyChannels: ['EMAIL'],
    attachments: [],
    quoteCount: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Phase H4.2 — 4-part sourcing-request form', () => {
  beforeEach(() => {
    resetRfqDraftForTests();
    resetRealtimeSocketForTests();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRfqDraftForTests();
    resetRealtimeSocketForTests();
    vi.restoreAllMocks();
  });

  it('suggests categories from the product name, applies the industry spec template, soft-locks quantity, reveals reply-channel contacts and submits the full H4 payload', async () => {
    const user = userEvent.setup();
    let createdBody: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(BUYER_ME);
        if (url.endsWith('/api/v1/me/kyc')) return jsonResponse([{ status: 'APPROVED' }]);
        if (url.endsWith('/api/v1/me/bank-accounts')) return jsonResponse([{ id: 'ba-1' }]);
        if (url.endsWith('/api/v1/me/profile')) return jsonResponse({});
        if (url.endsWith('/api/v1/me/addresses')) return jsonResponse([]);
        if (url.includes('/api/v1/public/categories')) return jsonResponse(CATEGORIES);
        if (url.endsWith('/api/v1/sourcing-requests') && init?.method === 'POST') {
          createdBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return jsonResponse(buildCreatedRfq(), 201);
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-h4-1')) {
          return jsonResponse(
            buildCreatedRfq({
              structuredSpecs: [{ key: 'power', label: 'Công suất', value: '200', unit: 'W' }],
              preferredReplyChannels: ['EMAIL', 'PHONE'],
            }),
          );
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-h4-1/proposals')) {
          return jsonResponse([]);
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-h4-1/quotes')) {
          return jsonResponse({ items: [] });
        }
        return jsonResponse({});
      }),
    );

    renderBuyerApp('/app/buyer/rfqs/new');

    expect(
      await screen.findByRole('heading', { name: /Gửi yêu cầu tìm nguồn mới/i }),
    ).toBeInTheDocument();

    // Part 1: live category suggestion from the typed product name.
    await user.type(screen.getByLabelText(/Tên sản phẩm cần tìm nguồn/i), 'Đèn pha LED 200W');

    const suggestion = await screen.findByRole('button', {
      name: /Đèn thành phẩm.*Đèn pha LED/i,
    });
    await user.click(suggestion);

    // Part 2: the light-industry template appears once a category is selected.
    const powerInput = await screen.findByLabelText(/Công suất/i);
    await user.type(powerInput, '200');
    await user.click(screen.getByRole('button', { name: /Thêm thông số khác/i }));
    await user.type(screen.getAllByPlaceholderText(/Tên thông số/i)[0]!, 'Tuổi thọ');
    await user.type(screen.getAllByPlaceholderText(/^Giá trị$/i).at(-1)!, '50000 giờ');

    // Part 4: contact name, individual entity (default).
    await user.type(screen.getByLabelText(/Họ và tên người liên hệ/i), 'Nguyễn Văn A');

    // Part 3: "not determined" soft-locks the quantity input.
    const quantityInput = screen.getByLabelText(/Số lượng dự kiến đặt/i);
    expect(quantityInput).not.toBeDisabled();
    await user.click(screen.getByLabelText(/Tôi chưa xác định số lượng/i));
    expect(quantityInput).toBeDisabled();

    // Part 4: ticking Phone reveals the matching contact field.
    expect(screen.queryByLabelText(/Số điện thoại nhận phản hồi/i)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText(/Gọi điện thoại/i));
    await user.type(screen.getByLabelText(/Số điện thoại nhận phản hồi/i), '0912345678');

    await user.click(screen.getByRole('button', { name: /Gửi yêu cầu chính thức/i }));

    await waitFor(() => expect(createdBody).not.toBeNull());
    const body = createdBody as unknown as Record<string, unknown>;
    expect(body.productName).toBe('Đèn pha LED 200W');
    expect(body.categoryId).toBe('cat-den');
    expect(body.categoryUnknownByCustomer).toBeUndefined();
    expect(body.quantityUndetermined).toBe(true);
    expect(body.quantity).toBeUndefined();
    expect(body.quantityUnit).toBe('Cái');
    expect(body.customerEntityType).toBe('INDIVIDUAL');
    expect(body.contactFullName).toBe('Nguyễn Văn A');
    expect(body.contactPhone).toBe('0912345678');
    expect(body.contactEmail).toBe('buyer@cvc.vn');
    expect(body.preferredReplyChannels).toEqual(expect.arrayContaining(['EMAIL', 'PHONE']));
    expect(body.structuredSpecs).toEqual(
      expect.arrayContaining([
        { key: 'power', label: 'Công suất', value: '200', unit: 'W' },
        expect.objectContaining({ label: 'Tuổi thọ', value: '50000 giờ' }),
      ]),
    );

    await waitFor(() =>
      expect(screen.getByTestId('router-url').textContent).toBe('/app/buyer/rfqs/rfq-h4-1'),
    );
  });

  it('supports the unsure-customer path (ask CVC to classify), preview, draft save/restore and an explicit quantity', async () => {
    const user = userEvent.setup();
    let createdBody: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(BUYER_ME);
        if (url.endsWith('/api/v1/me/kyc')) return jsonResponse([{ status: 'APPROVED' }]);
        if (url.endsWith('/api/v1/me/bank-accounts')) return jsonResponse([{ id: 'ba-1' }]);
        if (url.endsWith('/api/v1/me/profile')) return jsonResponse({});
        if (url.endsWith('/api/v1/me/addresses')) return jsonResponse([]);
        if (url.includes('/api/v1/public/categories')) return jsonResponse(CATEGORIES);
        if (url.endsWith('/api/v1/sourcing-requests') && init?.method === 'POST') {
          createdBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return jsonResponse(
            buildCreatedRfq({
              id: 'rfq-h4-2',
              requestNo: 'RFQ-2026-902',
              title: 'Máy lọc không khí tự chế',
              quantity: 500,
              quantityUndetermined: false,
              categoryId: null,
              preferredReplyChannels: ['EMAIL'],
            }),
            201,
          );
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-h4-2')) {
          return jsonResponse(buildCreatedRfq({ id: 'rfq-h4-2', requestNo: 'RFQ-2026-902' }));
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-h4-2/proposals')) {
          return jsonResponse([]);
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-h4-2/quotes')) {
          return jsonResponse({ items: [] });
        }
        return jsonResponse({});
      }),
    );

    renderBuyerApp('/app/buyer/rfqs/new');
    await screen.findByRole('heading', { name: /Gửi yêu cầu tìm nguồn mới/i });

    await user.type(
      screen.getByLabelText(/Tên sản phẩm cần tìm nguồn/i),
      'Máy lọc không khí tự chế',
    );
    await user.click(
      screen.getByRole('button', {
        name: /Tôi không biết.*Nhờ CVC hỗ trợ phân loại/i,
      }),
    );
    expect(screen.getByText(/Bạn đã nhờ CVC phân loại ngành hàng/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Họ và tên người liên hệ/i), 'Trần Thị B');
    const quantityInput = screen.getByLabelText(/Số lượng dự kiến đặt/i);
    await user.clear(quantityInput);
    await user.type(quantityInput, '500');

    // Preview before submit, then return to editing.
    await user.click(screen.getByRole('button', { name: /Xem trước nội dung gửi/i }));
    expect(screen.queryByLabelText(/Họ và tên người liên hệ/i)).not.toBeInTheDocument();
    expect(screen.getAllByText(/500 Cái/i).length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole('button', { name: /Quay lại chỉnh sửa/i }).at(-1)!);

    // Draft save keeps the typed values inside the current session.
    await user.click(screen.getAllByRole('button', { name: /Lưu bản nháp tạm thời/i })[0]!);
    expect(
      await screen.findByText(/lưu bản nháp trong phiên làm việc hiện tại/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Gửi yêu cầu chính thức/i }));

    await waitFor(() => expect(createdBody).not.toBeNull());
    const body = createdBody as unknown as Record<string, unknown>;
    expect(body.categoryId).toBeUndefined();
    expect(body.categoryUnknownByCustomer).toBe(true);
    expect(body.quantity).toBe(500);
    expect(body.quantityUndetermined).toBeUndefined();
    expect(body.contactFullName).toBe('Trần Thị B');
    expect(body.preferredReplyChannels).toEqual(['EMAIL']);
    expect(body.contactEmail).toBe('buyer@cvc.vn');

    await waitFor(() =>
      expect(screen.getByTestId('router-url').textContent).toBe('/app/buyer/rfqs/rfq-h4-2'),
    );
  });
});
