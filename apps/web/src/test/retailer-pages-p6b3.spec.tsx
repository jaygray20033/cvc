import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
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
import { vi as viLocale } from '@/lib/i18n/locales/vi';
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

function renderRetailerApp(initialEntry: string) {
  sessionStore.setTokens('retailer-test-jwt', 'retailer-refresh-token-1234567890');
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

const RETAILER_ME = {
  id: 'ret-user-1',
  email: 'retailer@cvc.vn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['retailer'],
  activeRole: 'retailer',
};

const STORE_Q1 = {
  id: 'store-q1',
  ownerId: 'ret-user-1',
  name: 'Cửa hàng Quận 1',
  code: 'STR-Q1',
  province: 'TP. Hồ Chí Minh',
  district: 'Quận 1',
  address: '123 Nguyễn Huệ',
  phone: '0901234567',
  isActive: true,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function handleRetailerCommon(url: string): Response | null {
  if (url.endsWith('/api/v1/me')) {
    return jsonResponse(RETAILER_ME);
  }
  if (url.endsWith('/api/v1/retail/stores')) {
    return jsonResponse({ items: [STORE_Q1] });
  }
  if (url.endsWith('/api/v1/retail/stores/directory')) {
    return jsonResponse({
      items: [
        STORE_Q1,
        {
          id: 'store-q3',
          ownerId: 'ret-user-2',
          name: 'Cửa hàng Quận 3',
          code: 'STR-Q3',
          province: 'TP. Hồ Chí Minh',
          district: 'Quận 3',
        },
      ],
    });
  }
  if (url.endsWith('/api/v1/public/categories')) {
    return jsonResponse([{ id: 'cat-1', name: 'Gia dụng', slug: 'gia-dung', productCount: 5 }]);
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

describe('Phase 6B.3 Retailer Screens & DoDs (F38 – F42)', () => {
  beforeEach(() => {
    resetRealtimeSocketForTests();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    vi.restoreAllMocks();
  });

  it('F38: Catalog & Listing Detail display per-lot retailerEarning matching API, mask locked economics, and register with Idempotency-Key', async () => {
    const user = userEvent.setup();
    let capturedRegHeaders: Record<string, string> | undefined;
    let capturedRegBody: Record<string, unknown> | undefined;

    const listingUnlocked = {
      id: 'lst-1',
      title: 'Bình giữ nhiệt Inox 304 Lô Đông',
      product: {
        id: 'prd-1',
        sku: 'CVC-SKU-01',
        name: 'Bình giữ nhiệt Inox 304',
        spec: '500ml giữ nóng 12h',
        category: { id: 'cat-1', name: 'Gia dụng', slug: 'gia-dung' },
      },
      store: { id: 'store-hub', name: 'Kho trung tâm CVC', code: 'HUB-HCM' },
      campaign: { id: 'cmp-1', name: 'Lô Bình Inox T12', stage: 'SELLING' },
      salePrice: 250000,
      currency: 'VND',
      quantityRemaining: 120,
      isActive: true,
      economicsLocked: false,
      retailerEarning: 42500,
      economics: {
        retailerEarningPerUnit: 42500,
        retailerEarningTotal: 5100000,
        expectedProfitPerUnit: 85000,
        cvcSharePerUnit: 17000,
        participantSharePerUnit: 25500,
        retailerShareRate: 0.5,
        participantShareRate: 0.3,
        cvcFeeRate: 0.2,
      },
      cooperationTerms: {
        kycRequired: false,
        minQuantity: 10,
        maxQuantity: 80,
        maxQuantityAvailable: 80,
        depositRequired: true,
        depositRate: 0.2,
        depositAmountPerUnit: 50000,
        returnAfterDays: 45,
        returnBonusRate: 0.03,
        note: 'Niêm yết đúng giá kệ',
      },
      canRegister: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const listingLocked = {
      ...listingUnlocked,
      id: 'lst-locked',
      title: 'Đèn bàn học chống cận LED',
      product: {
        id: 'prd-2',
        sku: 'CVC-SKU-02',
        name: 'Đèn bàn học LED',
        spec: null,
        category: { id: 'cat-1', name: 'Gia dụng', slug: 'gia-dung' },
      },
      salePrice: 320000,
      economicsLocked: true,
      retailerEarning: null,
      economics: null,
      canRegister: false,
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const common = handleRetailerCommon(url);
        if (common) return common;

        if (url.includes('/api/v1/retail/listings/lst-1')) {
          return jsonResponse(listingUnlocked);
        }
        if (url.includes('/api/v1/retail/listings')) {
          return jsonResponse({
            items: [listingUnlocked, listingLocked],
            total: 2,
            page: 1,
            limit: 12,
          });
        }
        if (url.endsWith('/api/v1/retail/registrations') && init?.method === 'POST') {
          capturedRegHeaders = init.headers as Record<string, string>;
          capturedRegBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return jsonResponse({
            id: 'reg-101',
            registrationNo: 'RR-2026-101',
            listingId: 'lst-1',
            userId: 'ret-user-1',
            storeId: 'store-q1',
            quantity: 10,
            status: 'REGISTERED',
            salePrice: 250000,
            retailerShareAmount: 42500,
            currency: 'VND',
            depositRequired: true,
            depositRate: 0.2,
            depositAmount: 500000,
            rejectionReason: null,
            cancelReason: null,
            note: null,
            signedAt: null,
            depositPaidAt: null,
            activatedAt: null,
            listing: listingUnlocked,
            store: STORE_Q1,
            createdAt: '2026-12-04T00:00:00.000Z',
          });
        }
        if (url.includes('/api/v1/retail/registrations')) {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 50 });
        }
        if (url.includes('/api/v1/inventory')) {
          return jsonResponse({
            items: [],
            total: 0,
            page: 1,
            limit: 50,
            lowStockThreshold: 5,
            summary: { balances: 0, totalUnits: 0, lowStockCount: 0 },
          });
        }
        if (
          url.includes('/api/v1/retail/sales') ||
          url.includes('/api/v1/retail/settlements') ||
          url.includes('/api/v1/allocations')
        ) {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 50 });
        }

        return jsonResponse({});
      }),
    );

    const { container } = renderRetailerApp('/app/retailer/catalog');

    // F38 DoD: unlocked listing renders exact per-campaign earning 42.500 ₫ & shelf price 250.000 ₫
    expect(await screen.findByText('Bình giữ nhiệt Inox 304 Lô Đông')).toBeInTheDocument();
    expect(screen.getByText('250.000 ₫')).toBeInTheDocument();
    expect(screen.getByText('42.500 ₫')).toBeInTheDocument();
    // Locked listing masks earning until KYC
    expect(screen.getByText('Xác minh KYC để xem')).toBeInTheDocument();

    await assertNoSeriousAxeViolations(container);

    // Navigate to detail and submit registration
    const detailButtons = screen.getAllByRole('button', { name: /Xem chi tiết & Đăng ký/i });
    await user.click(detailButtons[0]!);

    expect(await screen.findByText('Lô Bình Inox T12')).toBeInTheDocument();
    expect(screen.getByText('425.000 ₫')).toBeInTheDocument(); // 10 units * 42,500 earning

    await user.click(screen.getByRole('button', { name: /Gửi đăng ký nhận bán/i }));

    await waitFor(() => {
      expect(capturedRegBody).toMatchObject({
        listingId: 'lst-1',
        storeId: 'store-q1',
        quantity: 10,
      });
    });
    expect(capturedRegHeaders?.['Idempotency-Key']).toMatch(/^retail-reg-/);
  });

  it('F39: Retailer Store Account computes received, net sold, on-hand, net revenue, amount due, and earning strictly matching Sale/Settlement/Inventory', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const common = handleRetailerCommon(url);
        if (common) return common;

        if (url.includes('/api/v1/inventory')) {
          return jsonResponse({
            items: [
              {
                storeId: 'store-q1',
                store: STORE_Q1,
                lotId: 'lot-1',
                lotNo: 'LOT-01',
                expiryAt: null,
                campaign: { id: 'cmp-1', name: 'Lô Bình Inox T12' },
                product: { id: 'prd-1', sku: 'CVC-SKU-01', name: 'Bình Inox 304' },
                quantity: 65,
                movementTotal: 65,
                reconciled: true,
                lowStock: false,
              },
            ],
            total: 1,
            page: 1,
            limit: 50,
            lowStockThreshold: 5,
            summary: { balances: 1, totalUnits: 65, lowStockCount: 0 },
          });
        }
        if (url.includes('/api/v1/retail/sales')) {
          return jsonResponse({
            items: [
              {
                id: 'sale-1',
                saleNo: 'SL-001',
                storeId: 'store-q1',
                campaignId: 'cmp-1',
                soldAt: '2026-12-03T10:00:00.000Z',
                totalAmount: 5000000,
                currency: 'VND',
                source: 'SCAN',
                status: 'COMPLETED',
                kind: 'SALE',
                clientRef: 'POS-1',
                note: null,
                lines: [{ productId: 'prd-1', sku: 'CVC-SKU-01', quantity: 25, unitPrice: 200000 }],
              },
              {
                id: 'sale-rev-1',
                saleNo: 'SL-001-R',
                storeId: 'store-q1',
                campaignId: 'cmp-1',
                soldAt: '2026-12-03T12:00:00.000Z',
                totalAmount: 1000000,
                currency: 'VND',
                source: 'MANUAL',
                status: 'COMPLETED',
                kind: 'REVERSAL',
                clientRef: null,
                note: 'Khách đổi trả',
                lines: [{ productId: 'prd-1', sku: 'CVC-SKU-01', quantity: 5, unitPrice: 200000 }],
              },
            ],
            total: 2,
          });
        }
        if (url.includes('/api/v1/allocations')) {
          return jsonResponse({
            items: [
              {
                id: 'alloc-1',
                campaignId: 'cmp-1',
                campaign: { id: 'cmp-1', name: 'Lô Bình Inox T12' },
                storeId: 'store-q1',
                store: STORE_Q1,
                kind: 'RESALE',
                status: 'RECEIVED',
                allocatedAt: '2026-12-01T00:00:00.000Z',
                receivedAt: '2026-12-02T00:00:00.000Z',
                note: null,
                lines: [
                  {
                    productId: 'prd-1',
                    sku: 'CVC-SKU-01',
                    productName: 'Bình Inox 304',
                    quantity: 85,
                  },
                ],
                totalQuantity: 85,
              },
            ],
            total: 1,
          });
        }
        if (url.includes('/api/v1/retail/settlements')) {
          return jsonResponse({
            items: [
              {
                id: 'stl-1',
                settlementNo: 'STL-2026-01',
                ownerType: 'RETAIL_STORE',
                ownerId: 'ret-user-1',
                storeId: 'store-q1',
                store: STORE_Q1,
                periodStart: '2026-12-01T00:00:00.000Z',
                periodEnd: '2026-12-07T00:00:00.000Z',
                periodType: 'WEEKLY',
                saleCount: 2,
                salesRevenue: 4000000,
                retailerEarning: 850000,
                returnAmount: 0,
                amountDue: 3150000,
                debtAmount: 3150000,
                currency: 'VND',
                status: 'CONFIRMED_BY_RETAILER',
                confirmedAt: '2026-12-04T00:00:00.000Z',
                approvedAt: null,
                paidAt: null,
                disputedAt: null,
                disputeReason: null,
                disputeEvidence: [],
                paymentTransactionRef: null,
                note: null,
                createdAt: '2026-12-04T00:00:00.000Z',
              },
            ],
            total: 1,
          });
        }
        if (url.includes('/api/v1/retail/registrations')) {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 50 });
        }

        return jsonResponse({});
      }),
    );

    const { container } = renderRetailerApp('/app/retailer/store?store=store-q1');

    expect(await screen.findByText('4.000.000 ₫')).toBeInTheDocument();
    expect(screen.getByText('3.150.000 ₫')).toBeInTheDocument();
    expect(screen.getByText('850.000 ₫')).toBeInTheDocument();
    expect(screen.getByText('85')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.getByText('65')).toBeInTheDocument();

    await assertNoSeriousAxeViolations(container);
  });

  it('F40: POS QR Scan falls back gracefully on camera denial, decrements stock after scan sale, and blocks duplicate CSV import (409)', async () => {
    const user = userEvent.setup();
    let currentStock = 10;
    let scanCalled = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const common = handleRetailerCommon(url);
        if (common) return common;

        if (url.includes('/api/v1/inventory')) {
          return jsonResponse({
            items: [
              {
                storeId: 'store-q1',
                store: STORE_Q1,
                lotId: 'lot-1',
                lotNo: 'LOT-01',
                expiryAt: null,
                campaign: null,
                product: { id: 'prd-1', sku: 'CVC-SKU-01', name: 'Bình Inox 304' },
                quantity: currentStock,
                movementTotal: currentStock,
                reconciled: true,
                lowStock: false,
              },
            ],
            total: 1,
            page: 1,
            limit: 50,
            lowStockThreshold: 5,
            summary: { balances: 1, totalUnits: currentStock, lowStockCount: 0 },
          });
        }

        if (url.endsWith('/api/v1/retail/sales/scan') && init?.method === 'POST') {
          scanCalled = true;
          currentStock -= 1;
          return jsonResponse({
            id: 'sale-scan-1',
            saleNo: 'SL-SCAN-01',
            storeId: 'store-q1',
            campaignId: null,
            soldAt: '2026-12-04T10:00:00.000Z',
            totalAmount: 250000,
            currency: 'VND',
            source: 'SCAN',
            status: 'COMPLETED',
            kind: 'SALE',
            clientRef: null,
            note: null,
            lines: [{ productId: 'prd-1', sku: 'CVC-SKU-01', quantity: 1, unitPrice: 250000 }],
          });
        }

        if (url.endsWith('/api/v1/retail/sales/import') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body)) as { dryRun?: boolean };
          if (body.dryRun) {
            return jsonResponse({
              dryRun: true,
              fileName: 'pos-sales.csv',
              totalRows: 1,
              validRows: 1,
              failedRows: 0,
              errors: [],
              preview: [{ row: 2, sku: 'CVC-SKU-01', quantity: 1, unitPrice: 250000 }],
            });
          }
          return jsonResponse(
            {
              code: 'SALE_IMPORT_DUPLICATE',
              message: 'Duplicate file hash',
            },
            409,
          );
        }

        if (url.includes('/api/v1/retail/sales')) {
          return jsonResponse({ items: [], total: 0 });
        }

        return jsonResponse({});
      }),
    );

    renderRetailerApp('/app/retailer/pos?store=store-q1');

    // Camera fallback notice when getUserMedia is unavailable in test environment
    const camBtn = await screen.findByRole('button', { name: /Bật camera quét mã/i });
    await user.click(camBtn);
    expect(
      await screen.findByText(/Trình duyệt chưa cấp quyền camera hoặc thiết bị không hỗ trợ/i),
    ).toBeInTheDocument();

    // Scan SKU -> stock badge before = 10 ĐV -> record sale -> stock badge updates to 9 ĐV
    const scanInput = screen.getByLabelText(/Mã QR \/ SKU quét được hoặc nhập tay/i);
    await user.type(scanInput, 'CVC-SKU-01');
    expect(await screen.findByText(/Tồn khả dụng tại quầy: 10 ĐV/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Ghi bán ngay/i }));
    await waitFor(() => expect(scanCalled).toBe(true));

    // Re-type SKU to verify refetched stock decreased from 10 to 9!
    await user.type(scanInput, 'CVC-SKU-01');
    expect(await screen.findByText(/Tồn khả dụng tại quầy: 9 ĐV/i)).toBeInTheDocument();

    // Switch to Import CSV tab -> dryRun preview -> commit blocked by 409 SALE_IMPORT_DUPLICATE
    await user.click(screen.getByRole('tab', { name: /Import CSV/i }));
    const csvArea = await screen.findByLabelText(/Nội dung CSV/i);
    await user.type(csvArea, 'sku,quantity,unitPrice\nCVC-SKU-01,1,250000');

    await user.click(screen.getByRole('button', { name: /Xem trước & Kiểm tra lỗi/i }));
    const commitBtn = await screen.findByRole('button', {
      name: /Xác nhận ghi sổ các dòng hợp lệ/i,
    });
    await user.click(commitBtn);

    expect(await screen.findByText(/Tệp CSV này đã được import trước đó/i)).toBeInTheDocument();
  });

  it('F41: Receiving a transfer with short quantity warns and submits DISCREPANCY alert with mandatory reason', async () => {
    const user = userEvent.setup();
    let transferStatus = 'IN_TRANSIT';
    let capturedReceivePayload: Record<string, unknown> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const common = handleRetailerCommon(url);
        if (common) return common;

        if (url.endsWith('/api/v1/transfers/trf-1/receive') && init?.method === 'POST') {
          capturedReceivePayload = JSON.parse(String(init.body)) as Record<string, unknown>;
          transferStatus = 'DISCREPANCY';
          return jsonResponse({ id: 'trf-1', status: 'DISCREPANCY' });
        }

        if (url.includes('/api/v1/transfers')) {
          return jsonResponse({
            items: [
              {
                id: 'trf-1',
                fromStore: { id: 'store-q3', name: 'Cửa hàng Quận 3', code: 'STR-Q3' },
                toStore: STORE_Q1,
                campaignId: 'cmp-1',
                campaign: { id: 'cmp-1', name: 'Lô Bình Inox T12' },
                productId: 'prd-1',
                product: { id: 'prd-1', sku: 'CVC-SKU-01', name: 'Bình Inox 304' },
                lotId: 'lot-1',
                lot: { id: 'lot-1', lotNo: 'LOT-01' },
                quantity: 20,
                receivedQuantity: transferStatus === 'DISCREPANCY' ? 17 : null,
                discrepancyQuantity: transferStatus === 'DISCREPANCY' ? 3 : null,
                discrepancyReason:
                  transferStatus === 'DISCREPANCY' ? 'Thùng rách thiếu 3 hộp' : null,
                status: transferStatus,
                sentAt: '2026-12-04T08:00:00.000Z',
                receivedAt: transferStatus === 'DISCREPANCY' ? '2026-12-04T11:00:00.000Z' : null,
                note: null,
                receipts: [],
              },
            ],
            total: 1,
          });
        }

        if (
          url.includes('/api/v1/allocations') ||
          url.includes('/api/v1/inventory/restock-requests')
        ) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.includes('/api/v1/inventory')) {
          return jsonResponse({
            items: [],
            total: 0,
            page: 1,
            limit: 50,
            lowStockThreshold: 5,
            summary: { balances: 0, totalUnits: 0, lowStockCount: 0 },
          });
        }

        return jsonResponse({});
      }),
    );

    renderRetailerApp('/app/retailer/allocation?store=store-q1');

    const transfersTab = await screen.findByRole('tab', {
      name: viLocale.retailer.allocation.tabTransfers,
    });
    await user.click(transfersTab);

    const receiveBtn = await screen.findByRole('button', {
      name: viLocale.retailer.allocation.openReceiveModal,
    });
    await user.click(receiveBtn);

    const dialog = await screen.findByRole('dialog');
    const qtyInput = within(dialog).getByLabelText(/Số lượng thực nhận tại cửa hàng/i);
    fireEvent.change(qtyInput, { target: { value: '17' } });

    // Warning banner + disabled submit until reason is filled
    expect(await within(dialog).findByText(/Phát hiện nhận thiếu 3 ĐV/i)).toBeInTheDocument();

    const confirmReceiveBtn = within(dialog).getByRole('button', {
      name: viLocale.retailer.allocation.confirmTransferReceiveAction,
    });
    expect(confirmReceiveBtn).toBeDisabled();

    const reasonBox = within(dialog).getByLabelText(/Nguyên nhân chênh lệch \/ hư thiếu/i);
    fireEvent.change(reasonBox, { target: { value: 'Thùng rách thiếu 3 hộp' } });
    expect(confirmReceiveBtn).toBeEnabled();

    await user.click(confirmReceiveBtn);

    await waitFor(() => {
      expect(capturedReceivePayload).toMatchObject({
        receivedQuantity: 17,
        discrepancyReason: 'Thùng rách thiếu 3 hộp',
      });
    });
    expect(await screen.findByText('DISCREPANCY')).toBeInTheDocument();
  });

  it('F42: Disputing a period settlement attaches uploaded evidenceFileIds and transitions status to DISPUTED; Reports display slow-moving stock', async () => {
    const user = userEvent.setup();
    let settlementStatus = 'PENDING';
    let returnBody: unknown;
    let capturedDisputeBody: Record<string, unknown> | undefined;

    // Force uploadToPresignedUrl to use fetch() in jsdom
    vi.stubGlobal('XMLHttpRequest', undefined);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const common = handleRetailerCommon(url);
        if (common) return common;

        if (url.endsWith('/api/v1/files/presign') && init?.method === 'POST') {
          return jsonResponse({
            fileId: 'file-ev-99',
            bucket: 'cvc-private',
            isPublic: false,
            uploadUrl: 'https://s3.mock/upload-ev-99',
            expiresIn: 300,
          });
        }
        if (url === 'https://s3.mock/upload-ev-99' && init?.method === 'PUT') {
          return new Response(null, { status: 200 });
        }
        if (url.endsWith('/api/v1/files/file-ev-99/confirm') && init?.method === 'POST') {
          return jsonResponse({
            id: 'file-ev-99',
            status: 'READY',
            virusScanStatus: 'CLEAN',
          });
        }

        if (url.endsWith('/api/v1/retail/settlements/stl-9/dispute') && init?.method === 'POST') {
          capturedDisputeBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          settlementStatus = 'DISPUTED';
          return jsonResponse({ id: 'stl-9', status: 'DISPUTED' });
        }

        if (url.includes('/api/v1/retail/settlements')) {
          return jsonResponse({
            items: [
              {
                id: 'stl-9',
                settlementNo: 'STL-2026-09',
                ownerType: 'RETAIL_STORE',
                ownerId: 'ret-user-1',
                storeId: 'store-q1',
                store: STORE_Q1,
                periodStart: '2026-12-01T00:00:00.000Z',
                periodEnd: '2026-12-07T00:00:00.000Z',
                periodType: 'WEEKLY',
                saleCount: 5,
                salesRevenue: 5000000,
                retailerEarning: 850000,
                returnAmount: 0,
                amountDue: 4150000,
                debtAmount: 4150000,
                currency: 'VND',
                status: settlementStatus,
                confirmedAt: null,
                approvedAt: null,
                paidAt: null,
                disputedAt: settlementStatus === 'DISPUTED' ? '2026-12-04T12:00:00.000Z' : null,
                disputeReason:
                  settlementStatus === 'DISPUTED' ? 'Lệch 2 phiếu hoàn hàng lỗi tại quầy' : null,
                disputeEvidence: settlementStatus === 'DISPUTED' ? ['file-ev-99'] : [],
                paymentTransactionRef: null,
                note: null,
                createdAt: '2026-12-04T00:00:00.000Z',
              },
            ],
            total: 1,
          });
        }

        if (url.includes('/api/v1/retail/sales?'))
          return jsonResponse({
            items: [
              {
                id: 'other',
                saleNo: 'OTHER-STORE',
                store: { id: 'store-q2' },
                status: 'COMPLETED',
                kind: 'SALE',
                lines: [],
              },
              {
                id: 'sale1',
                saleNo: 'SALE-01',
                store: { id: 'store-q1', name: 'Q1', code: 'Q1' },
                soldAt: '2026-11-01T01:00:00.000Z',
                status: 'COMPLETED',
                kind: 'SALE',
                totalAmount: 240000,
                currency: 'VND',
                lines: [{ productId: 'prd-1', sku: 'SKU-01', quantity: 2, unitPrice: 120000 }],
              },
            ],
            total: 1,
          });
        if (url.includes('/api/v1/retail/returns')) {
          if (init?.method === 'POST') {
            returnBody = JSON.parse(String(init.body));
            return jsonResponse({ id: 'ret1' });
          }
          return jsonResponse({ items: [], total: 0 });
        }

        if (url.includes('/api/v1/reports/retailer')) {
          return jsonResponse({
            report: 'retailer',
            title: 'Báo cáo điểm bán giùm',
            period: { from: '2026-11-01T00:00:00.000Z', to: '2026-12-04T00:00:00.000Z' },
            generatedAt: '2026-12-04T12:00:00.000Z',
            currency: 'VND',
            summary: [
              { key: 'salesRevenue', label: 'Doanh thu bán ròng', value: '5000000' },
              { key: 'slowMovingSkus', label: 'Mặt hàng chậm bán', value: 1 },
            ],
            sections: [
              {
                key: 'slowMoving',
                title: 'Hàng tồn chậm bán trong kỳ',
                columns: [
                  { key: 'sku', label: 'SKU' },
                  { key: 'onHandUnits', label: 'Tồn quầy' },
                ],
                rows: [{ sku: 'CVC-SLOW-99', onHandUnits: 48 }],
              },
            ],
          });
        }
        if (url.includes('/api/v1/reports/exports')) {
          return jsonResponse({ items: [] });
        }

        return jsonResponse({});
      }),
    );

    const view = renderRetailerApp('/app/retailer/settlements?store=store-q1');

    const disputeBtn = await screen.findByRole('button', {
      name: viLocale.retailer.settlements.disputeAction,
    });
    await user.click(disputeBtn);

    const dialog = await screen.findByRole('dialog');
    const reasonInput = within(dialog).getByLabelText(/Nội dung chênh lệch & lý do khiếu nại/i);
    fireEvent.change(reasonInput, {
      target: { value: 'Lệch 2 phiếu hoàn hàng lỗi tại quầy' },
    });

    const fileInput = dialog.querySelector('input[type="file"]') as HTMLInputElement;
    const evidenceFile = new File(['png-bytes'], 'bien-ban-quay.png', { type: 'image/png' });
    await user.upload(fileInput, evidenceFile);

    expect(await within(dialog).findAllByText('bien-ban-quay.png')).not.toHaveLength(0);

    await user.click(
      within(dialog).getByRole('button', {
        name: viLocale.retailer.settlements.submitDisputeAction,
      }),
    );

    await waitFor(() => {
      expect(capturedDisputeBody).toEqual({
        reason: 'Lệch 2 phiếu hoàn hàng lỗi tại quầy',
        evidenceFileIds: ['file-ev-99'],
      });
    });
    expect(await screen.findByText('DISPUTED')).toBeInTheDocument();

    view.unmount();

    const returnsView = renderRetailerApp('/app/retailer/settlements?store=store-q1');
    const labels = viLocale.retailer.settlements;
    await user.click(await screen.findByText(labels.tabReturns));
    await screen.findByRole('option', { name: /SALE-01/ });
    expect(screen.queryByRole('option', { name: /OTHER-STORE/ })).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/Hóa đơn bán gốc/), 'sale1');
    await user.selectOptions(screen.getByLabelText(/Mã SKU hàng lỗi/), 'prd-1');
    const price = screen.getByLabelText(
      new RegExp(labels.returnUnitPriceLabel.replace(/[()]/g, '.')),
    );
    expect(price).toHaveAttribute('readonly');
    expect((price as HTMLInputElement).value.replace(/\D/g, '')).toBe('120000');
    fireEvent.change(returnsView.container.querySelector('textarea')!, {
      target: { value: 'Hàng móp vỏ' },
    });
    await user.upload(returnsView.container.querySelector('input[type=file]')!, evidenceFile);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: labels.submitReturnAction })).toBeEnabled(),
    );
    await user.click(screen.getByRole('button', { name: labels.submitReturnAction }));
    await waitFor(() =>
      expect(returnBody).toMatchObject({
        storeId: 'store-q1',
        saleId: 'sale1',
        lines: [{ productId: 'prd-1', quantity: 1 }],
      }),
    );
    expect(JSON.stringify(returnBody)).not.toContain('unitPrice');
    returnsView.unmount();

    // Verify F42 slow-moving report rendering
    renderRetailerApp('/app/retailer/reports');
    expect(await screen.findByText('Hàng tồn chậm bán trong kỳ')).toBeInTheDocument();
    expect(screen.getByText('CVC-SLOW-99')).toBeInTheDocument();
  });
});
