import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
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
import { vi as viLocale } from '@/lib/i18n/locales/vi';
import { resetRealtimeSocketForTests } from '@/lib/realtime';

function renderSupplierApp(initialEntry: string) {
  sessionStore.setTokens('supplier-test-jwt', 'supplier-refresh-token-1234567890');
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const ui: ReactElement = (
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <ToastProvider>
            <AppRouter />
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>
  );
  return render(ui);
}

const SUPPLIER_ME = {
  id: 'sup-user-1',
  email: 'factory@supplier.cn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['supplier'],
  activeRole: 'supplier',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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

describe('Phase 6B.4 Supplier Portal & G10 Storefront DoDs (F43 – F46 + G10)', () => {
  beforeEach(() => {
    resetRealtimeSocketForTests();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    vi.restoreAllMocks();
  });

  it('F43: Supplier Products lists own products only and enforces D12 admin approval before public visibility', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(SUPPLIER_ME);
        if (url.endsWith('/api/v1/public/categories')) {
          return jsonResponse([
            { id: 'cat-1', name: 'Gia dụng', slug: 'gia-dung', productCount: 2 },
          ]);
        }
        if (url.includes('/api/v1/supplier/products')) {
          return jsonResponse({
            items: [
              {
                id: 'own-prd-1',
                sku: 'SUP-304-A',
                name: 'Bình giữ nhiệt Inox 304 OEM',
                spec: '500ml chuẩn LFGB',
                moq: 500,
                leadTimeDays: 18,
                status: 'PUBLISHED',
                visible: true,
                storeVisible: true,
                approved: true,
                approvedAt: '2026-12-01T00:00:00.000Z',
                publishedAt: '2026-12-01T00:00:00.000Z',
                category: { id: 'cat-1', name: 'Gia dụng', slug: 'gia-dung' },
                specs: [{ key: 'Chất liệu', value: 'SUS 304', sortIndex: 0 }],
                images: [],
                supplierSku: 'GZ-304',
                costPrice: 38.5,
                currency: 'CNY',
              },
              {
                id: 'own-prd-2',
                sku: 'SUP-316-B',
                name: 'Hộp cơm giữ nhiệt Inox 316 mới đăng',
                spec: '2 ngăn',
                moq: 1000,
                leadTimeDays: 25,
                status: 'DRAFT',
                visible: false,
                storeVisible: true,
                approved: false,
                approvedAt: null,
                publishedAt: null,
                category: { id: 'cat-1', name: 'Gia dụng', slug: 'gia-dung' },
                specs: [],
                images: [],
                supplierSku: 'GZ-316',
                costPrice: 52,
                currency: 'CNY',
              },
            ],
            total: 2,
            page: 1,
            limit: 50,
          });
        }
        return jsonResponse({});
      }),
    );

    const { container } = renderSupplierApp('/app/supplier/products');

    expect(await screen.findByText('Bình giữ nhiệt Inox 304 OEM')).toBeInTheDocument();
    expect(screen.getByText('Hộp cơm giữ nhiệt Inox 316 mới đăng')).toBeInTheDocument();
    expect(screen.getByText(viLocale.supplier.products.approvedBadge)).toBeInTheDocument();
    expect(screen.getByText(viLocale.supplier.products.pendingApprovalBadge)).toBeInTheDocument();

    // Unapproved product's public publish button must be disabled (D12)
    expect(
      screen.getByRole('button', { name: viLocale.supplier.products.toggleHideAction }),
    ).toBeEnabled();
    expect(
      screen.getByRole('button', { name: viLocale.supplier.products.togglePublishAction }),
    ).toBeDisabled();

    await assertNoSeriousAxeViolations(container);
  });

  it('G10: Storefront editor displays rejection reason, blocks direct contact info live, hides internal costPrice in public preview, and resubmits for review', async () => {
    const user = userEvent.setup();
    let storeStatus: 'REJECTED' | 'PENDING_REVIEW' = 'REJECTED';
    let submitCalled = false;

    const buildStorePayload = () => ({
      id: 'st-1',
      supplierId: 'sup-1',
      slug: 'guangzhou-homeware-oem',
      name: 'Guangzhou Homeware OEM',
      tagline: 'OEM Inox 304 chuẩn xuất khẩu',
      description:
        'Nhà máy gia công bình giữ nhiệt Inox 304 đạt chuẩn LFGB với công suất 300.000 sản phẩm mỗi tháng.',
      logoFileId: null,
      logoS3Key: null,
      bannerFileId: null,
      bannerS3Key: null,
      province: 'Guangdong',
      country: 'CN',
      establishedYear: 2014,
      factoryScale: '220 công nhân · 8.000 m2',
      moqSummary: 'Từ 500 chiếc / mẫu',
      leadTimeSummary: '15–20 ngày sản xuất',
      status: storeStatus,
      submittedAt: '2026-12-03T00:00:00.000Z',
      approvedAt: null,
      rejectedAt: storeStatus === 'REJECTED' ? '2026-12-04T02:00:00.000Z' : null,
      rejectionReason:
        storeStatus === 'REJECTED' ? 'Ảnh bìa trước đó còn gắn mã QR WeChat liên hệ riêng' : null,
      verifiedBadge: false,
      viewCount: 128,
      rfqCount: 6,
      updatedAt: '2026-12-04T02:00:00.000Z',
      media: [],
      products: [
        {
          id: 'own-prd-1',
          sku: 'SUP-304-A',
          name: 'Bình giữ nhiệt Inox 304 OEM',
          spec: '500ml',
          moq: 500,
          leadTimeDays: 18,
          status: 'PUBLISHED',
          visible: true,
          storeVisible: true,
          approved: true,
          approvedAt: '2026-12-01T00:00:00.000Z',
          publishedAt: '2026-12-01T00:00:00.000Z',
          category: { id: 'cat-1', name: 'Gia dụng', slug: 'gia-dung' },
          specs: [],
          images: [],
          supplierSku: 'GZ-304',
          costPrice: 9876.54,
          currency: 'CNY',
        },
      ],
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(SUPPLIER_ME);
        if (url.endsWith('/api/v1/supplier/store/submit') && init?.method === 'POST') {
          submitCalled = true;
          storeStatus = 'PENDING_REVIEW';
          return jsonResponse(buildStorePayload());
        }
        if (url.endsWith('/api/v1/supplier/store')) {
          return jsonResponse(buildStorePayload());
        }
        return jsonResponse({});
      }),
    );

    const { container } = renderSupplierApp('/app/supplier/storefront');

    // G10 DoD: Rejection reason is visible when rejected
    expect(
      await screen.findByText(/Ảnh bìa trước đó còn gắn mã QR WeChat liên hệ riêng/i),
    ).toBeInTheDocument();

    await assertNoSeriousAxeViolations(container);

    // G3/G10: Typing direct contact info triggers immediate inline blocker & disables submit
    const taglineInput = screen.getByLabelText(/Khẩu hiệu năng lực ngắn/i);
    await user.clear(taglineInput);
    await user.type(taglineInput, 'Add WeChat gz_factory_888 for direct price');

    expect(
      await screen.findByText(viLocale.supplier.storefront.contactDetectedInline),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: viLocale.supplier.storefront.resubmitReviewAction }),
    ).toBeDisabled();

    // Fix tagline -> switch to Public Preview tab -> verify costPrice (9876.54 / 9,876.54) is NOT exposed
    await user.clear(taglineInput);
    await user.type(taglineInput, 'Chuyên gia công bình Inox 304 chuẩn xuất khẩu');

    await user.click(screen.getByRole('tab', { name: viLocale.supplier.storefront.tabPreview }));
    const previewPanel = await screen.findByRole('tabpanel');
    expect(within(previewPanel).getByText('Guangzhou Homeware OEM')).toBeInTheDocument();
    expect(within(previewPanel).getByText('Bình giữ nhiệt Inox 304 OEM')).toBeInTheDocument();
    expect(previewPanel.textContent).not.toContain('9876');
    expect(previewPanel.textContent).not.toContain('9.876');
    expect(previewPanel.textContent).not.toContain('9,876');

    // Switch back to Edit tab & resubmit storefront
    await user.click(screen.getByRole('tab', { name: viLocale.supplier.storefront.tabEdit }));
    const resubmitBtn = await screen.findByRole('button', {
      name: viLocale.supplier.storefront.resubmitReviewAction,
    });
    expect(resubmitBtn).toBeEnabled();
    await user.click(resubmitBtn);

    await waitFor(() => expect(submitCalled).toBe(true));
    expect(await screen.findByText(viLocale.supplier.storefront.statusPending)).toBeInTheDocument();
  });

  it('F44: Supplier Requests disables quoting on EXPIRED RFQs while allowing quote submission on OPEN RFQs', async () => {
    const user = userEvent.setup();
    const futureIso = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const pastIso = new Date(Date.now() - 2 * 86_400_000).toISOString();
    let quotedOpenRfq = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(SUPPLIER_ME);

        if (url.endsWith('/api/v1/supplier/requests/rfq-open/quotes') && init?.method === 'POST') {
          quotedOpenRfq = true;
          return jsonResponse({
            id: 'qt-1',
            requestId: 'rfq-open',
            unitPrice: 36.5,
            currency: 'CNY',
            moq: 500,
            leadTimeDays: 15,
            validUntil: futureIso,
            deliveryTerms: 'FOB Guangzhou',
            note: null,
            status: 'SUBMITTED',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
        }

        if (url.includes('/api/v1/supplier/requests')) {
          const includeAll = url.includes('status=ALL');
          const openItem = {
            id: 'rfq-open',
            requestNo: 'RFQ-2026-001',
            title: 'Cần đặt 2.000 bình giữ nhiệt khắc laser',
            content: 'Inox 304 nắp gỗ',
            quantity: 2000,
            market: 'VN',
            category: { id: 'cat-1', name: 'Gia dụng' },
            targetPrice: 40,
            currency: 'CNY',
            expiresAt: futureIso,
            status: 'OPEN',
            invited: true,
            myQuote: null,
            attachments: [],
            createdAt: '2026-12-01T00:00:00.000Z',
          };
          const expiredItem = {
            id: 'rfq-expired',
            requestNo: 'RFQ-2026-000',
            title: 'Đơn hộp thủy tinh đã hết hạn nhận báo giá',
            content: null,
            quantity: 1000,
            market: 'VN',
            category: { id: 'cat-1', name: 'Gia dụng' },
            targetPrice: 20,
            currency: 'CNY',
            expiresAt: pastIso,
            status: 'EXPIRED',
            invited: false,
            myQuote: null,
            attachments: [],
            createdAt: '2026-11-15T00:00:00.000Z',
          };
          return jsonResponse({
            items: includeAll ? [openItem, expiredItem] : [openItem],
            total: includeAll ? 2 : 1,
            page: 1,
            limit: 30,
          });
        }
        return jsonResponse({});
      }),
    );

    renderSupplierApp('/app/supplier/requests');

    // Switch to ALL filter to inspect expired RFQ row
    await user.click(
      await screen.findByRole('button', { name: viLocale.supplier.requests.filterAll }),
    );

    expect(
      await screen.findByText('Đơn hộp thủy tinh đã hết hạn nhận báo giá'),
    ).toBeInTheDocument();

    const quoteButtons = screen.getAllByRole('button', {
      name: viLocale.supplier.requests.openQuoteModal,
    });
    expect(quoteButtons[0]).toBeEnabled(); // OPEN RFQ
    expect(quoteButtons[1]).toBeDisabled(); // F44 DoD: EXPIRED RFQ cannot be quoted!

    // Submit quote on the OPEN RFQ
    await user.click(quoteButtons[0]!);
    const dialog = await screen.findByRole('dialog');
    const priceInput = within(dialog).getByLabelText(/Đơn giá chào bán/i);
    await user.type(priceInput, '36.5');

    await user.click(
      within(dialog).getByRole('button', { name: viLocale.supplier.requests.submitQuoteAction }),
    );
    await waitFor(() => expect(quotedOpenRfq).toBe(true));
  });

  it('F45: Supplier Order Detail renders step-specific actions strictly at valid order stages (SAMPLING vs PRODUCTION)', async () => {
    const user = userEvent.setup();
    let readyCalled = false;

    const makeOrder = (id: string, status: string) => ({
      id,
      orderNo: id === 'ord-sampling' ? 'ORD-2026-SMP' : 'ORD-2026-PRD',
      status,
      displayStage: status,
      stepper: [
        { key: 'SAMPLING', label: 'Mẫu', state: status === 'SAMPLING' ? 'current' : 'done' },
        {
          key: 'PRODUCTION',
          label: 'Sản xuất',
          state: status === 'PRODUCTION' ? 'current' : 'upcoming',
        },
      ],
      currency: 'CNY',
      totalAmount: 75000,
      depositRate: 0.3,
      depositAmount: 22500,
      finalAmount: 52500,
      dealRoomId: null,
      items: [],
      samples: [],
      shipments: [],
      payments: [],
      events: [],
      createdAt: '2026-12-01T00:00:00.000Z',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(SUPPLIER_ME);
        if (url.endsWith('/api/v1/orders/ord-sampling')) {
          return jsonResponse(makeOrder('ord-sampling', 'SAMPLING'));
        }
        if (url.endsWith('/api/v1/orders/ord-prod/ready') && init?.method === 'POST') {
          readyCalled = true;
          return jsonResponse({ id: 'ord-prod', status: 'QC' });
        }
        if (url.endsWith('/api/v1/orders/ord-prod')) {
          return jsonResponse(makeOrder('ord-prod', readyCalled ? 'QC' : 'PRODUCTION'));
        }
        if (url.includes('/production-reports') || url.includes('/api/v1/contracts')) {
          return jsonResponse({ items: [] });
        }
        if (url.endsWith('/api/v1/shipments/presets')) {
          return jsonResponse({ carriers: [], shippingStops: [] });
        }
        return jsonResponse({});
      }),
    );

    // 1) Order in SAMPLING -> Production tab must NOT show "Mark Ready for QC" button
    const view1 = renderSupplierApp('/app/supplier/orders/ord-sampling');
    await screen.findByText('ORD-2026-SMP');
    await user.click(screen.getByRole('tab', { name: viLocale.supplier.orders.tabProduction }));
    expect(
      screen.queryByRole('button', { name: viLocale.supplier.orders.markReadyAction }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(viLocale.supplier.orders.stepLockedHint)).toBeInTheDocument();
    view1.unmount();

    // 2) Order in PRODUCTION -> Production tab DOES render "Mark Ready for QC" button and calls POST /ready
    renderSupplierApp('/app/supplier/orders/ord-prod');
    await screen.findByText('ORD-2026-PRD');
    await user.click(screen.getByRole('tab', { name: viLocale.supplier.orders.tabProduction }));

    const readyBtn = await screen.findByRole('button', {
      name: viLocale.supplier.orders.markReadyAction,
    });
    await user.click(readyBtn);
    await waitFor(() => expect(readyCalled).toBe(true));
  });

  it('F46: Updating Supplier receiving bank account resets verification badge from VERIFIED to PENDING re-verification', async () => {
    const user = userEvent.setup();
    let verificationStatus: 'VERIFIED' | 'PENDING' = 'VERIFIED';
    let last4 = '9988';

    const buildProfile = () => ({
      id: 'sup-1',
      name: 'Guangzhou Homeware Co., Ltd.',
      province: 'Guangdong',
      country: 'CN',
      address: '88 Pazhou Ave',
      contactName: 'Lin Wei',
      contactPhone: '+8613800138000',
      taxId: '91440101MA59XXXXXX',
      businessRegNo: '440101000123456',
      representativeName: 'Lin Wei',
      status: 'ACTIVE',
      bankAccount: {
        id: 'ba-sup-1',
        bankName: 'ICBC Guangzhou',
        holderName: 'GUANGZHOU HOMEWARE CO LTD',
        accountNoLast4: last4,
        accountNoMasked: `****${last4}`,
        currency: 'CNY',
        verificationStatus,
        verifiedAt: verificationStatus === 'VERIFIED' ? '2026-12-01T00:00:00.000Z' : null,
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(SUPPLIER_ME);
        if (url.endsWith('/api/v1/supplier/bank-account') && init?.method === 'PUT') {
          verificationStatus = 'PENDING';
          last4 = '7711';
          return jsonResponse(buildProfile());
        }
        if (url.endsWith('/api/v1/supplier/profile')) {
          return jsonResponse(buildProfile());
        }
        if (url.includes('/api/v1/me/payouts')) {
          return jsonResponse({ items: [] });
        }
        return jsonResponse({});
      }),
    );

    renderSupplierApp('/app/supplier/profile');

    expect(await screen.findByText(viLocale.supplier.profile.statusVerified)).toBeInTheDocument();

    const accountNoInput = screen.getByLabelText(/Số tài khoản nhận tiền mới/i);
    await user.type(accountNoInput, '6222021200007711');

    await user.click(
      screen.getByRole('button', { name: viLocale.supplier.profile.saveBankAction }),
    );

    // F46 DoD: Verification status immediately resets to PENDING re-verification!
    expect(await screen.findByText(viLocale.supplier.profile.statusPending)).toBeInTheDocument();
    expect(screen.getByText('****7711')).toBeInTheDocument();
  });
});
