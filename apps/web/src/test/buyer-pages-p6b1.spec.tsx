import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Stub socket.io-client so tests never open real TCP sockets while verifying room subscription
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

function LocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="router-url" className="sr-only">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

function renderBuyerApp(initialEntry: string) {
  sessionStore.setTokens('buyer-test-jwt', 'buyer-test-refresh-token-1234567890');
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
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

const BUYER_ME = {
  id: 'buyer-1',
  email: 'buyer@cvc.vn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['buyer'],
  activeRole: 'buyer',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function handleBuyerAuthUrl(url: string): Response | null {
  if (url.endsWith('/api/v1/me')) {
    return jsonResponse(BUYER_ME);
  }
  if (url.endsWith('/api/v1/me/kyc')) {
    return jsonResponse([{ status: 'APPROVED' }]);
  }
  if (url.endsWith('/api/v1/me/bank-accounts')) {
    return jsonResponse([{ id: 'ba-1' }]);
  }
  return null;
}

async function assertNoSeriousAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: { 'color-contrast': { enabled: false } },
  });
  const serious = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(serious).toEqual([]);
}

describe('Phase 6B.1 Buyer Screens & DoDs (F19 – F29)', () => {
  beforeEach(() => {
    resetRfqDraftForTests();
    resetRealtimeSocketForTests();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    vi.restoreAllMocks();
  });

  it('F19: Buyer Overview renders exact API metrics, direct action links, and passes axe-core', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const authRes = handleBuyerAuthUrl(url);
        if (authRes) return authRes;
        if (url.includes('/api/v1/orders')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'ord-1',
                  orderNo: 'ORD-000101',
                  status: 'DEPOSIT',
                  stageIndex: 4,
                  displayStage: {
                    index: 4,
                    key: 'deposit',
                    label: 'Đặt cọc',
                    statuses: ['DEPOSIT'],
                  },
                  stepper: [
                    { index: 1, key: 'negotiating', label: 'Thương lượng', state: 'done' },
                    { index: 2, key: 'sampling', label: 'Lấy mẫu', state: 'done' },
                    { index: 3, key: 'contract', label: 'Hợp đồng', state: 'done' },
                    { index: 4, key: 'deposit', label: 'Đặt cọc', state: 'current' },
                    {
                      index: 5,
                      key: 'production_qc',
                      label: 'Chờ hàng hoàn tất',
                      state: 'pending',
                    },
                    {
                      index: 6,
                      key: 'final_payment',
                      label: 'Thanh toán còn lại',
                      state: 'pending',
                    },
                    { index: 7, key: 'shipping', label: 'Vận chuyển', state: 'pending' },
                    {
                      index: 8,
                      key: 'received_completed',
                      label: 'Nhận hàng & hoàn tất',
                      state: 'pending',
                    },
                  ],
                  totalAmount: '50000000',
                  depositAmount: '15000000',
                  currency: 'VND',
                  buyerName: 'Buyer A',
                  supplierName: 'Factory 1',
                  sampleCount: 1,
                  createdAt: '2026-12-01T00:00:00.000Z',
                  updatedAt: '2026-12-04T00:00:00.000Z',
                },
              ],
              page: 1,
              limit: 20,
              total: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/sourcing-requests')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'rfq-99',
                  requestNo: 'RFQ-2026-099',
                  title: 'Túi vải canvas xuất khẩu',
                  content: null,
                  quantity: 2000,
                  market: 'VN',
                  categoryId: null,
                  targetPrice: '35000',
                  currency: 'VND',
                  status: 'QUOTED',
                  expiresAt: null,
                  createdAt: '2026-12-02T00:00:00.000Z',
                  updatedAt: '2026-12-03T00:00:00.000Z',
                },
              ],
              page: 1,
              limit: 20,
              total: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/notifications')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'ntf-1',
                  title: 'Báo giá mới cho RFQ-2026-099',
                  body: 'Nhà cung cấp vừa gửi báo giá mới.',
                  readAt: null,
                  createdAt: '2026-12-04T01:00:00.000Z',
                },
              ],
              unreadCount: 3,
              total: 3,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return jsonResponse({});
      }),
    );

    const { container } = renderBuyerApp('/app/buyer/overview');

    expect(
      await screen.findByRole('heading', { name: /Tổng quan Khách tìm nguồn/i }, { timeout: 5000 }),
    ).toBeInTheDocument();

    expect(
      await screen.findByText(/So sánh & chọn báo giá cho yêu cầu RFQ-2026-099/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Chuyển khoản đặt cọc VietQR cho đơn ORD-000101/i)).toBeInTheDocument();

    await assertNoSeriousAxeViolations(container);
  });

  it('F20 & F21: Create RFQ submits & redirects to detail; Quote Comparison disables expired quotes and requires confirmation before selecting', async () => {
    const user = userEvent.setup();
    let selectQuoteCalledWith: Record<string, unknown> | null = null;

    const futureIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const pastIso = new Date(Date.now() - 2 * 86_400_000).toISOString();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const authRes = handleBuyerAuthUrl(url);
        if (authRes) return authRes;
        if (url.includes('/api/v1/public/categories')) {
          return jsonResponse([]);
        }
        if (url.endsWith('/api/v1/sourcing-requests') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 'rfq-created-1',
              requestNo: 'RFQ-2026-777',
              title: 'Áo khoác gió 2 lớp',
              content: 'Chống nước nhẹ',
              quantity: 1000,
              market: 'Việt Nam',
              categoryId: null,
              targetPrice: '120000',
              currency: 'VND',
              status: 'QUOTED',
              expiresAt: futureIso,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-created-1')) {
          return new Response(
            JSON.stringify({
              id: 'rfq-created-1',
              requestNo: 'RFQ-2026-777',
              title: 'Áo khoác gió 2 lớp',
              content: 'Chống nước nhẹ',
              quantity: 1000,
              market: 'Việt Nam',
              categoryId: null,
              targetPrice: '120000',
              currency: 'VND',
              status: 'QUOTED',
              expiresAt: futureIso,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-created-1/proposals')) {
          return jsonResponse([]);
        }
        if (url.endsWith('/api/v1/sourcing-requests/rfq-created-1/quotes')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'qt-expired',
                  supplierLabel: 'Phương án #1 (Quá hạn)',
                  unitPrice: '115000',
                  currency: 'VND',
                  moq: 500,
                  leadTimeDays: 14,
                  validUntil: pastIso,
                  expired: true,
                  deliveryTerms: 'FOB HCM',
                  note: null,
                  status: 'PENDING',
                  createdAt: pastIso,
                },
                {
                  id: 'qt-valid',
                  supplierLabel: 'Phương án #2 (Còn hiệu lực)',
                  unitPrice: '118000',
                  currency: 'VND',
                  moq: 500,
                  leadTimeDays: 12,
                  validUntil: futureIso,
                  expired: false,
                  deliveryTerms: 'Giao tận kho Quận 7',
                  note: 'Bao gồm túi zip',
                  status: 'PENDING',
                  createdAt: new Date().toISOString(),
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (
          url.endsWith('/api/v1/sourcing-requests/rfq-created-1/select-quote') &&
          init?.method === 'POST'
        ) {
          selectQuoteCalledWith = JSON.parse(String(init.body)) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              order: { id: 'ord-new-1', orderNo: 'ORD-000777' },
              dealRoomId: 'room-777',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/orders/ord-new-1')) {
          return new Response(
            JSON.stringify({
              id: 'ord-new-1',
              orderNo: 'ORD-000777',
              status: 'NEGOTIATING',
              stageIndex: 1,
              displayStage: {
                index: 1,
                key: 'negotiating',
                label: 'Thương lượng',
                statuses: ['NEGOTIATING'],
              },
              stepper: [],
              allowedTransitions: ['CANCELLED'],
              viewerRole: 'buyer',
              totalAmount: '118000000',
              depositAmount: '35400000',
              currency: 'VND',
              note: null,
              buyer: { id: 'buyer-1', name: 'Buyer' },
              supplier: { id: 'sup-1', name: 'Supplier' },
              dealRoomId: null,
              lockedTerms: null,
              stageLogs: [],
              events: [],
              samples: [],
              shipments: [],
              claims: [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return jsonResponse({});
      }),
    );

    const { container } = renderBuyerApp('/app/buyer/rfqs/new');
    expect(
      await screen.findByRole('heading', { name: /Gửi yêu cầu tìm nguồn mới/i }, { timeout: 5000 }),
    ).toBeInTheDocument();
    await assertNoSeriousAxeViolations(container);

    await user.type(screen.getByLabelText(/Tên sản phẩm cần tìm nguồn/i), 'Áo khoác gió 2 lớp');
    await user.click(screen.getByRole('button', { name: /Tôi không biết/i }));
    await user.type(screen.getByLabelText(/Họ và tên người liên hệ/i), 'Nguyễn Văn A');
    const qtyInput = screen.getByLabelText(/Số lượng dự kiến đặt/i);
    await user.clear(qtyInput);
    await user.type(qtyInput, '1000');
    await user.click(screen.getByRole('button', { name: /Gửi yêu cầu chính thức/i }));

    // F20 DoD: redirected to RFQ detail page
    expect(
      await screen.findByRole('heading', { name: /Chi tiết yêu cầu RFQ-2026-777/i }),
    ).toBeInTheDocument();

    // F21 DoD: expired quote select button is disabled, valid quote requires confirmation dialog
    const selectButtons = await screen.findAllByRole('button', { name: /Chọn báo giá này/i });
    expect(selectButtons).toHaveLength(2);
    expect(selectButtons[0]).toBeDisabled();
    expect(selectButtons[1]).not.toBeDisabled();

    await user.click(selectButtons[1]!);
    expect(selectQuoteCalledWith).toBeNull(); // Must NOT submit before confirmation!
    expect(
      await screen.findByRole('dialog', { name: /Xác nhận chọn báo giá và mở Deal Room/i }),
    ).toBeInTheDocument();

    const dialogButtons = screen.getAllByRole('button', { name: /Chọn báo giá này/i });
    await user.click(dialogButtons[dialogButtons.length - 1]!);

    await waitFor(() => {
      expect(selectQuoteCalledWith).toEqual({ quoteId: 'qt-valid' });
      expect(screen.getByTestId('router-url').textContent).toBe('/app/buyer/orders/ord-new-1');
    });
  });

  it('F22 – F27: Order Detail enforces allowedTransitions on Stepper, preserves unsent chat on network error, locks approved samples, blocks payment submit without proof image, and warns on stale shipments + confirms receipt', async () => {
    const user = userEvent.setup();
    const staleDate = new Date(Date.now() - 6 * 86_400_000).toISOString();
    let confirmReceiptCalled = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const authRes = handleBuyerAuthUrl(url);
        if (authRes) return authRes;
        if (url.endsWith('/api/v1/orders/ord-full-1')) {
          return new Response(
            JSON.stringify({
              id: 'ord-full-1',
              orderNo: 'ORD-FULL-01',
              status: 'SHIPPING',
              stageIndex: 7,
              displayStage: {
                index: 7,
                key: 'shipping',
                label: 'Vận chuyển',
                statuses: ['SHIPPING'],
              },
              stepper: [],
              // Only RECEIVED is allowed for buyer in SHIPPING (not CANCELLED, not COMPLETED!)
              allowedTransitions: ['RECEIVED'],
              viewerRole: 'buyer',
              totalAmount: '80000000',
              depositAmount: '24000000',
              currency: 'VND',
              note: null,
              buyer: { id: 'buyer-1', name: 'Buyer' },
              supplier: { id: 'sup-1', name: 'Factory' },
              dealRoomId: 'room-full-1',
              lockedTerms: { id: 'lt-1', version: 2, lockedAt: staleDate },
              stageLogs: [],
              events: [],
              samples: [
                {
                  id: 'smp-approved-1',
                  orderId: 'ord-full-1',
                  status: 'APPROVED',
                  round: 1,
                  note: 'Mẫu chuẩn',
                  feeAmount: null,
                  feeCurrency: null,
                  fileObjectId: null,
                  carrier: 'SF Express',
                  trackingNo: 'SF123456',
                  trackingUrl: 'https://www.sf-express.com',
                  shippedAt: staleDate,
                  receivedAt: staleDate,
                  approvedAt: staleDate,
                  stops: [],
                  createdAt: staleDate,
                  updatedAt: staleDate,
                },
              ],
              shipments: [
                {
                  id: 'shp-1',
                  orderId: 'ord-full-1',
                  carrier: 'Viettel Post',
                  trackingNo: 'VTP998877',
                  trackingUrl: 'https://viettelpost.com.vn/tra-cuu-hanh-trinh-don/',
                  status: 'IN_TRANSIT',
                  shippedAt: staleDate,
                  expectedAt: null,
                  deliveredAt: null,
                  proofFileObjectId: null,
                  stops: [
                    {
                      id: 'st-1',
                      type: 'DEPARTED_ORIGIN',
                      description: 'Hàng đã rời nhà máy',
                      location: 'Quảng Châu',
                      occurredAt: staleDate,
                      enteredBy: { id: 's-1', name: 'Sales CVC' },
                    },
                  ],
                  createdAt: staleDate,
                  updatedAt: staleDate,
                },
              ],
              claims: [],
              createdAt: staleDate,
              updatedAt: staleDate,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/deal-rooms/room-full-1/members')) {
          return jsonResponse({
            items: [{ id: 'm-1', userId: 'buyer-1', role: 'buyer', displayName: 'Buyer' }],
          });
        }
        if (
          url.includes('/api/v1/deal-rooms/room-full-1/messages') &&
          (!init?.method || init.method === 'GET')
        ) {
          return jsonResponse({ viewerId: 'buyer-1', messages: [], nextCursor: null });
        }
        if (url.includes('/api/v1/deal-rooms/room-full-1/messages') && init?.method === 'POST') {
          // Simulate network error when sending message
          return jsonResponse({ code: 'NETWORK_ERR', message: 'Offline' }, 503);
        }
        if (url.includes('/api/v1/deal-rooms/room-full-1/offers')) {
          return jsonResponse({ items: [] });
        }
        if (url.includes('/api/v1/deal-rooms/room-full-1/terms')) {
          return jsonResponse({
            locked: true,
            lockedTerms: {
              id: 'lt-1',
              version: 2,
              terms: { Material: 'Cotton 100%' },
              currency: 'VND',
              lockedAt: staleDate,
            },
          });
        }
        if (url.includes('/api/v1/orders/ord-full-1/samples')) {
          return jsonResponse({
            items: [
              {
                id: 'smp-approved-1',
                orderId: 'ord-full-1',
                status: 'APPROVED',
                round: 1,
                note: 'Mẫu chuẩn',
                feeAmount: null,
                feeCurrency: null,
                fileObjectId: null,
                carrier: 'SF Express',
                trackingNo: 'SF123456',
                trackingUrl: 'https://www.sf-express.com',
                shippedAt: staleDate,
                receivedAt: staleDate,
                approvedAt: staleDate,
                stops: [],
                createdAt: staleDate,
                updatedAt: staleDate,
              },
            ],
          });
        }
        if (url.includes('/api/v1/orders/ord-full-1/customer-info')) {
          return jsonResponse({
            locked: true,
            snapshot: {
              orgType: 'COMPANY',
              legalName: 'Công ty TNHH Minh An',
              taxId: '0312345678',
              businessRegNo: null,
              cccdMasked: '********1234',
              address: 'Quận 7, TP.HCM',
              representativeName: 'Nguyễn Minh An',
            },
          });
        }
        if (url.includes('/api/v1/contracts')) {
          const mockContract = {
            id: 'ctr-1',
            type: 'SOURCING',
            ownerType: 'sourcing_order',
            ownerId: 'ord-full-1',
            provider: 'manual',
            status: 'PENDING_SIGNATURE',
            title: 'Hợp đồng mua bán hàng hóa ORD-FULL-01',
            renderedContent: 'ĐIỀU 1: ĐỐI TƯỢNG HỢP ĐỒNG...',
            parties: [
              {
                id: 'p-1',
                userId: 'buyer-1',
                role: 'buyer',
                displayName: 'Công ty TNHH Minh An',
                partyType: 'organization',
                signOrder: 1,
                signStatus: 'PENDING',
              },
            ],
            createdAt: staleDate,
            updatedAt: staleDate,
          };
          if (url.endsWith('/api/v1/contracts/ctr-1')) {
            return jsonResponse(mockContract);
          }
          return jsonResponse({ items: [mockContract] });
        }
        if (url.includes('/api/v1/orders/ord-full-1/payments')) {
          return jsonResponse({
            items: [
              {
                id: 'pay-1',
                paymentNo: 'PAY-0001',
                kind: 'DEPOSIT',
                amount: '24000000',
                currency: 'VND',
                referenceCode: 'CVC-ORD-FULL01-C1',
                status: 'AWAITING_PROOF',
                dueAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
                receivingAccount: {
                  id: 'ra-1',
                  bankName: 'Vietcombank',
                  accountNo: '0071009998888',
                  holderName: 'CONG TY TNHH CVC',
                },
                proofs: [],
                createdAt: staleDate,
                updatedAt: staleDate,
              },
            ],
          });
        }
        if (url.includes('/api/v1/payments/pay-1/qr')) {
          return jsonResponse({
            vietQr: {
              payload:
                '00020101021238570010A00000072701270006970436011300710099988880208QRIBFTTA53037045408240000005802VN62210817CVC-ORD-FULL01-C16304ABCD',
            },
          });
        }
        if (url.endsWith('/api/v1/payments/pay-1')) {
          return jsonResponse({
            id: 'pay-1',
            paymentNo: 'PAY-0001',
            kind: 'DEPOSIT',
            amount: '24000000',
            currency: 'VND',
            referenceCode: 'CVC-ORD-FULL01-C1',
            status: 'AWAITING_PROOF',
            dueAt: new Date(Date.now() + 12 * 3600_000).toISOString(),
            receivingAccount: {
              id: 'ra-1',
              bankName: 'Vietcombank',
              accountNo: '0071009998888',
              holderName: 'CONG TY TNHH CVC',
            },
            proofs: [],
            createdAt: staleDate,
            updatedAt: staleDate,
          });
        }
        if (url.includes('/api/v1/orders/ord-full-1/shipments')) {
          return jsonResponse({
            staleThresholdDays: 3,
            items: [
              {
                id: 'shp-1',
                orderId: 'ord-full-1',
                carrier: 'Viettel Post',
                trackingNo: 'VTP998877',
                trackingUrl: 'https://viettelpost.com.vn/tra-cuu-hanh-trinh-don/',
                status: 'IN_TRANSIT',
                shippedAt: staleDate,
                expectedAt: null,
                deliveredAt: null,
                proofFileObjectId: null,
                stops: [
                  {
                    id: 'st-1',
                    type: 'DEPARTED_ORIGIN',
                    description: 'Hàng đã rời nhà máy',
                    location: 'Quảng Châu',
                    occurredAt: staleDate,
                    enteredBy: { id: 's-1', name: 'Sales CVC' },
                  },
                ],
                createdAt: staleDate,
                updatedAt: staleDate,
              },
            ],
          });
        }
        if (url.endsWith('/api/v1/orders/ord-full-1/confirm-receipt') && init?.method === 'POST') {
          confirmReceiptCalled = true;
          return jsonResponse({ id: 'ord-full-1', status: 'RECEIVED' });
        }
        return jsonResponse({});
      }),
    );

    renderBuyerApp('/app/buyer/orders/ord-full-1');

    expect(
      await screen.findByRole('heading', { name: 'ORD-FULL-01' }, { timeout: 5000 }),
    ).toBeInTheDocument();

    // F23 DoD: ONLY `RECEIVED` transition button is shown; `CANCELLED` & `COMPLETED` are absent!
    expect(screen.getByRole('button', { name: /Chuyển sang đã nhận hàng/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Hủy đơn hàng/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Hoàn tất đơn hàng/i })).not.toBeInTheDocument();

    // F22 DoD: Unsent message draft is preserved when send fails (503/offline)!
    const chatInput = await screen.findByPlaceholderText(/Nhập nội dung trao đổi/i);
    await user.type(chatInput, 'Tin nhắn quan trọng đang soạn không được mất');
    await user.click(screen.getByRole('button', { name: /^Gửi tin$/i }));
    await waitFor(() => {
      expect((chatInput as HTMLInputElement).value).toBe(
        'Tin nhắn quan trọng đang soạn không được mất',
      );
    });

    // F24 DoD: Approved sample has ZERO revise button!
    await user.click(screen.getByRole('tab', { name: /^Mẫu thử$/i }));
    expect(await screen.findByText(/Mẫu thử này đã được duyệt chính thức/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Yêu cầu sửa lại mẫu/i })).not.toBeInTheDocument();

    // F25: Manual contract signing instructions & upload PDF control shown
    await user.click(screen.getByRole('tab', { name: /^Hợp đồng$/i }));
    expect(await screen.findByText(/Hướng dẫn ký hợp đồng chế độ thủ công/i)).toBeInTheDocument();
    expect(screen.getByText(/Tải lên bản PDF hợp đồng đã ký/i)).toBeInTheDocument();

    // F26 DoD: Official receiving account + VietQR rendered; submit proof button disabled without image!
    await user.click(screen.getByRole('tab', { name: /Thanh toán VietQR/i }));
    expect(await screen.findByText('0071009998888')).toBeInTheDocument();
    expect(screen.getByText('CVC-ORD-FULL01-C1')).toBeInTheDocument();
    expect(await screen.findByAltText('VietQR CVC-ORD-FULL01-C1')).toBeInTheDocument();
    const submitProofBtn = screen.getByRole('button', { name: /Gửi ảnh minh chứng chờ duyệt/i });
    expect(submitProofBtn).toBeDisabled();

    // F27 DoD: Stale shipment warning + external carrier link + receipt confirmation dialog!
    await user.click(screen.getByRole('tab', { name: /Vận chuyển & Nhận hàng/i }));
    expect(
      await screen.findByText(/Hành trình vận chuyển chưa có mốc cập nhật mới trong nhiều ngày/i),
    ).toBeInTheDocument();
    const carrierLink = screen.getByRole('link', { name: /Mở trang tra cứu của hãng/i });
    expect(carrierLink.getAttribute('href')).toContain('viettelpost.com.vn');

    await user.click(screen.getByRole('button', { name: /^Xác nhận đã nhận hàng$/i }));
    expect(confirmReceiptCalled).toBe(false);
    expect(
      await screen.findByRole('dialog', { name: /Xác nhận bạn đã nhận hàng thực tế/i }),
    ).toBeInTheDocument();

    const confirmBtns = screen.getAllByRole('button', { name: /Xác nhận đã nhận hàng/i });
    await user.click(confirmBtns[confirmBtns.length - 1]!);
    await waitFor(() => {
      expect(confirmReceiptCalled).toBe(true);
    });
  });

  it('F28 & F29: Claims render next-step guidance per status, and Funding ALWAYS displays the non-credit-institution disclaimer + passes axe-core', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const authRes = handleBuyerAuthUrl(url);
        if (authRes) return authRes;
        if (url.startsWith('http') || url.startsWith('/api/v1/claims')) {
          if (url.includes('/api/v1/claims')) {
            const singleClaim = {
              id: 'clm-1',
              claimNo: 'CLM-2026-001',
              orderId: 'ord-1',
              order: {
                id: 'ord-1',
                orderNo: 'ORD-000101',
                status: 'RECEIVED',
                currency: 'VND',
                totalAmount: '50000000',
              },
              type: 'MISSING',
              status: 'PROPOSED',
              reason: 'Thiếu 20 chiếc trong thùng #3',
              orderedQuantity: 500,
              missingQuantity: 20,
              amount: '2000000',
              currency: 'VND',
              proposals: [
                {
                  id: 'prp-1',
                  kind: 'PARTIAL_REFUND',
                  amount: '2000000',
                  currency: 'VND',
                  note: 'Hoàn tiền phần thiếu',
                  createdAt: '2026-12-04T00:00:00.000Z',
                },
              ],
              createdAt: '2026-12-04T00:00:00.000Z',
              updatedAt: '2026-12-04T00:00:00.000Z',
            };
            if (url.endsWith('/clm-1')) {
              return jsonResponse(singleClaim);
            }
            return jsonResponse({ items: [singleClaim], total: 1, page: 1, limit: 10 });
          }
        }
        if (url.includes('/api/v1/funding/applications')) {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 20 });
        }
        return jsonResponse({});
      }),
    );

    const claimsView = renderBuyerApp('/app/buyer/claims');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Quản lý Khiếu nại đơn hàng/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Đã có đề xuất phương án xử lý/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Chọn hoàn tiền \(REFUND\)/i })).toBeInTheDocument();
    await assertNoSeriousAxeViolations(claimsView.container);
    claimsView.unmount();

    const fundingView = renderBuyerApp('/app/buyer/funding');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Hỗ trợ tiếp cận vốn thương mại/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/CVC không phải tổ chức cấp tín dụng/i).length).toBeGreaterThan(0);
    await assertNoSeriousAxeViolations(fundingView.container);
  });
});
