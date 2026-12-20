import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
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
import { writeCookieConsent } from '@/lib/cookie-consent';
import { setActiveLocale } from '@/lib/i18n';
import { resetRealtimeSocketForTests } from '@/lib/realtime';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderAt(initialEntry: string) {
  sessionStore.setTokens('test-jwt-token', 'test-refresh-token-1234567890');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <QueryClientProvider client={qc}>
        <AuthProvider>
          <ToastProvider>
            <AppRouter />
          </ToastProvider>
        </AuthProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const suppliers = [
  {
    id: 'sup-a',
    legalNameZh: '中山市古镇光耀照明科技有限公司',
    displayNameVi: 'Quang Diệu Lighting',
    unifiedSocialCreditCode: '91442000MA5100001A',
    province: '广东省',
    city: '中山市',
    industrialCluster: '古镇灯饰照明产业带',
    source1688Url: 'https://guangyao.1688.com',
    websiteUrl: null,
    supplierContactName: '陈经理',
    supplierContactPhone: '13800000001',
    supplierContactWechat: 'wx_guangyao',
    legalVerificationStatus: 'VERIFIED',
    quoteCount: 2,
    latestQuote: {
      id: 'q-a-2',
      quotedAt: '2026-11-20T02:00:00.000Z',
      quantity: 1000,
      unit: '套',
      unitPriceCny: '35.5',
      tieredPrices: [],
      moq: 500,
      incoterms: 'EXW',
      taxIncluded: true,
      leadTimeDays: 16,
      warrantyTerms: '质保5年',
      specMatchStatus: 'EXACT_MATCH',
      specDiffNotes: null,
      quoteAttachmentFileIds: [],
      sourceNote: '1688',
    },
    quotes: [],
  },
  {
    id: 'sup-b',
    legalNameZh: '中山市古镇星辉照明电器有限公司',
    displayNameVi: 'Tinh Huy Lighting',
    unifiedSocialCreditCode: '91442000MA5288881X',
    province: '广东省',
    city: '中山市',
    industrialCluster: '古镇灯饰照明产业带',
    source1688Url: 'https://xinghui.1688.com',
    websiteUrl: null,
    supplierContactName: '李经理',
    supplierContactPhone: '13800000002',
    supplierContactWechat: 'wx_xinghui',
    legalVerificationStatus: 'VERIFIED',
    quoteCount: 1,
    latestQuote: {
      id: 'q-b-1',
      quotedAt: '2026-11-01T02:00:00.000Z',
      quantity: 800,
      unit: '套',
      unitPriceCny: '36.8',
      tieredPrices: [],
      moq: 300,
      incoterms: 'FOB',
      taxIncluded: false,
      leadTimeDays: 15,
      warrantyTerms: null,
      specMatchStatus: 'MINOR_DIFF',
      specDiffNotes: null,
      quoteAttachmentFileIds: [],
      sourceNote: '1688',
    },
    quotes: [],
  },
  {
    id: 'sup-c',
    legalNameZh: '中山市古镇宏达光电制造厂',
    displayNameVi: 'Hoành Đạt Optoelectronics',
    unifiedSocialCreditCode: '91442000MA5399992Y',
    province: '广东省',
    city: '中山市',
    industrialCluster: '古镇灯饰照明产业带',
    source1688Url: null,
    websiteUrl: null,
    supplierContactName: '王经理',
    supplierContactPhone: '13800000003',
    supplierContactWechat: 'wx_hongda',
    legalVerificationStatus: 'PENDING',
    firstSourceChannel: 'FAIR_WECHAT',
    identityReviewRequired: true,
    quoteCount: 1,
    latestQuote: {
      id: 'q-c-1',
      quotedAt: '2026-12-01T02:00:00.000Z',
      quantity: 1200,
      unit: '套',
      unitPriceCny: '34.9',
      tieredPrices: [],
      moq: 300,
      incoterms: 'EXW',
      taxIncluded: true,
      leadTimeDays: 18,
      warrantyTerms: '质保5年',
      specMatchStatus: 'EXACT_MATCH',
      specDiffNotes: null,
      quoteAttachmentFileIds: [],
      sourceNote: '1688',
    },
    quotes: [],
  },
];

const detail = {
  viewer: { userId: 'vn-officer-1', canDispatchToCn: true },
  product: {
    id: 'wh-prod-led',
    categoryId: 'cat-lighting',
    nameVi: 'Đèn pha LED ngoài trời 200W IP66',
    nameZh: '200W户外防水LED投光灯 IP66',
    category: {
      id: 'cat-lighting',
      name: 'Chiếu sáng & Thiết bị điện',
      slug: 'chieu-sang',
      nameZh: '照明与电气',
      nameEn: 'Lighting',
      cnTeamCode: 'CN01',
    },
    defaultUnit: '套',
    specifications: [
      { key: 'power', labelVi: 'Công suất', labelZh: '功率', valueVi: '200W', valueZh: '200W' },
      {
        key: 'ip',
        labelVi: 'Chống nước',
        labelZh: '防护等级',
        valueVi: 'IP66',
        valueZh: 'IP66',
      },
    ],
    imageFileIds: ['file-sample-1', 'file-sample-2', 'file-sample-3'],
    searchKeywords: 'Đèn pha LED 投光灯',
    createdAt: '2026-10-15T02:00:00.000Z',
    updatedAt: '2026-12-01T02:00:00.000Z',
  },
  summary: {
    supplierCount: 3,
    quoteCount: 4,
    unitPriceRangeCny: { min: '34.9', max: '38' },
    latestQuotedAt: '2026-12-01T02:00:00.000Z',
  },
  suppliers,
  priceHistory: [
    {
      quoteId: 'q-a-1',
      validUntil: '2027-01-31',
      supplierId: 'sup-a',
      supplierNameZh: '中山市古镇光耀照明科技有限公司',
      supplierNameVi: 'Quang Diệu Lighting',
      quotedAt: '2026-10-15T02:00:00.000Z',
      quantity: 500,
      unit: '套',
      unitPriceCny: '38',
      leadTimeDays: 14,
      incoterms: 'EXW',
      taxIncluded: true,
      tieredPrices: [],
      sourceNote: '1688',
    },
    {
      quoteId: 'q-b-1',
      supplierId: 'sup-b',
      supplierNameZh: '中山市古镇星辉照明电器有限公司',
      supplierNameVi: 'Tinh Huy Lighting',
      quotedAt: '2026-11-01T02:00:00.000Z',
      quantity: 800,
      unit: '套',
      unitPriceCny: '36.8',
      leadTimeDays: 15,
      incoterms: 'FOB',
      taxIncluded: false,
      tieredPrices: [],
      sourceNote: '1688',
    },
    {
      quoteId: 'q-a-2',
      supplierId: 'sup-a',
      supplierNameZh: '中山市古镇光耀照明科技有限公司',
      supplierNameVi: 'Quang Diệu Lighting',
      quotedAt: '2026-11-20T02:00:00.000Z',
      quantity: 1000,
      unit: '套',
      unitPriceCny: '35.5',
      leadTimeDays: 16,
      incoterms: 'EXW',
      taxIncluded: true,
      tieredPrices: [],
      sourceNote: '1688',
    },
    {
      quoteId: 'q-c-1',
      supplierId: 'sup-c',
      supplierNameZh: '中山市古镇宏达光电制造厂',
      supplierNameVi: 'Hoành Đạt Optoelectronics',
      quotedAt: '2026-12-01T02:00:00.000Z',
      quantity: 1200,
      unit: '套',
      unitPriceCny: '34.9',
      leadTimeDays: 18,
      incoterms: 'EXW',
      taxIncluded: true,
      tieredPrices: [],
      sourceNote: '1688',
    },
  ],
};

describe('Phase H5.4 — Sourcing Warehouse & 1-click time-based re-quote', () => {
  beforeEach(() => {
    window.localStorage.clear();
    writeCookieConsent({ functional: false, analytics: false });
    setActiveLocale('vi');
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    setActiveLocale('vi');
    vi.restoreAllMocks();
  });

  it('DoD: shows 3 historical suppliers + price timeline, then re-quotes 3 suppliers at a new quantity in one click without re-entering specs', async () => {
    const user = userEvent.setup();
    const notes: object[] = [];
    let visible = true;
    let linked: unknown = null;
    const captured: {
      payload: {
        productId: string;
        quantity: number;
        supplierIds: string[];
        dispatchToCn: boolean;
      } | null;
    } = { payload: null };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (url.endsWith('/api/v1/me')) {
          return jsonResponse({
            id: 'vn-officer-1',
            email: 'vn.intake@cvc.dev',
            status: 'ACTIVE',
            emailVerifiedAt: '2026-12-01T00:00:00.000Z',
            roles: ['sales', 'vn_intake'],
            activeRole: 'sales',
          });
        }
        if (url.includes('/api/v1/notifications')) {
          return jsonResponse({ items: [], unreadCount: 0, total: 0 });
        }
        if (url.includes('/suppliers/supplier-1/cooperation'))
          return jsonResponse({
            active: 0,
            total: 1,
            completed: 1,
            cancelled: 0,
            items: [
              {
                orderNo: 'ORD-15',
                status: 'COMPLETED',
                createdAt: '2026-12-01T00:00:00Z',
                guestJoinedAt: '2026-12-02T00:00:00Z',
              },
            ],
          });
        if (url.includes('/suppliers/supplier-1/contacts')) {
          if (method === 'POST')
            notes.push({
              ...JSON.parse(String(init?.body)),
              staff: 'CN01',
              id: 'log',
              createdAt: '2026-12-14T10:00:00Z',
            });
          return jsonResponse({ items: notes, hasNext: false });
        }
        if (url.endsWith('/suppliers/supplier-1/link-account') && method === 'POST') {
          linked = JSON.parse(String(init?.body));
          return jsonResponse({ account: 'linked' });
        }
        if (url.includes('/api/v1/staff/sourcing-warehouse/suppliers/supplier-1?')) {
          return jsonResponse({
            ...suppliers[0],
            rights: { contacts: visible, costs: visible, exportExcel: false },
            account: linked ? 'linked' : 'external',
            canLink: !linked,
            candidate: linked
              ? null
              : { name: 'Quang Diệu', companyId: 'registered', creditCode: '91442000MA5100001A' },
            hasLicense: true,
            hasCard: false,
            page: 1,
            limit: 10,
            quoteCount: 1,
            quotes: [
              {
                ...suppliers[0]?.latestQuote,
                id: 'q-a-1',
                quantity: 500,
                warehouseProduct: { id: 'wh-prod-led', nameVi: 'Đèn LED' },
              },
            ],
          });
        }
        if (url.includes('/api/v1/staff/sourcing-warehouse/suppliers?')) {
          const filters = new URL(url, 'http://localhost').searchParams;
          const matched = filters.get('spec') === '200W' && filters.get('maxPrice') === '15.1234';
          return jsonResponse({
            page: 1,
            limit: 20,
            total: matched ? 1 : 0,
            items: matched
              ? [
                  {
                    id: 'supplier-1',
                    legalNameZh: '工厂一',
                    firstSourceChannel: '1688',
                    account: 'external',
                    legalVerificationStatus: 'PENDING',
                    quoteCount: 2,
                    latestQuote: {
                      unitPriceCny: '15.1234',
                      unit: 'kg',
                      quotedAt: '2026-12-01T10:00:00Z',
                      moq: 10,
                      warehouseProduct: { id: 'wh-prod-led', nameVi: 'Đèn LED' },
                    },
                  },
                ]
              : [],
          });
        }
        if (url.includes('/api/v1/staff/sourcing-warehouse?') && method === 'GET') {
          return jsonResponse({
            items: [
              {
                id: 'wh-prod-led',
                categoryId: 'cat-lighting',
                nameVi: 'Đèn pha LED ngoài trời 200W IP66',
                nameZh: '200W户外防水LED投光灯 IP66',
                defaultUnit: '套',
                category: detail.product.category,
                imageCount: 3,
                supplierCount: 3,
                quoteCount: 4,
                latestQuote: {
                  id: 'q-c-1',
                  quotedAt: '2026-12-01T02:00:00.000Z',
                  quantity: 1200,
                  unit: '套',
                  unitPriceCny: '34.9',
                  leadTimeDays: 18,
                  supplierId: 'sup-c',
                  supplierNameZh: '中山市古镇宏达光电制造厂',
                  supplierNameVi: 'Hoành Đạt Optoelectronics',
                },
                createdAt: '2026-10-15T02:00:00.000Z',
                updatedAt: '2026-12-01T02:00:00.000Z',
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
          });
        }
        if (url.endsWith('/api/v1/staff/sourcing-warehouse/re-quote') && method === 'POST') {
          captured.payload = JSON.parse(String(init?.body ?? '{}')) as typeof captured.payload;
          return jsonResponse({
            productId: 'wh-prod-led',
            productNameZh: '200W户外防水LED投光灯 IP66',
            productNameVi: 'Đèn pha LED ngoài trời 200W IP66',
            quantity: 1500,
            unit: '套',
            imageFileIds: detail.product.imageFileIds,
            specificationCount: 2,
            dispatchedTaskId: null,
            dispatchedTeamCode: null,
            generatedAt: '2026-12-13T05:00:00.000Z',
            targets: suppliers.map((supplier) => ({
              supplierId: supplier.id,
              supplierNameZh: supplier.legalNameZh,
              supplierNameVi: supplier.displayNameVi,
              contactWechat: supplier.supplierContactWechat,
              source1688Url: supplier.source1688Url,
              lastQuote: supplier.latestQuote,
              messageZh: `${supplier.legalNameZh}您好，请按原参数再次报价。\n• 产品名称：200W户外防水LED投光灯 IP66\n• 本次采购数量：1,500 套\n• 产品规格（沿用上次参数）：功率：200W；防护等级：IP66\n请回复今日最新单价（CNY）及当前生产交期（天）。`,
              messageVi:
                'Xin chào, vui lòng báo lại giá CNY mới hôm nay và thời gian giao hàng hiện tại.',
            })),
          });
        }
        if (url.endsWith('/api/v1/staff/sourcing-warehouse/wh-prod-led') && method === 'GET') {
          return jsonResponse(detail);
        }
        return jsonResponse({});
      }),
    );

    const { container, unmount } = renderAt('/app/staff/sourcing-warehouse');

    // List view shows the product with historical supplier & quote counts.
    expect(
      await screen.findByRole('heading', { name: 'Kho dữ liệu Nguồn hàng & Báo giá' }),
    ).toBeInTheDocument();
    expect(await screen.findByText('200W户外防水LED投光灯 IP66')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Danh bạ nhà cung cấp và nhà máy' }));
    expect(await screen.findByText('Không tìm thấy nhà cung cấp')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Thông số'), '200W');
    await user.type(screen.getByLabelText('Giá đến (CNY)'), '15.1234');
    await user.click(screen.getByRole('button', { name: 'Tìm trong kho' }));
    expect(await screen.findByText('工厂一')).toBeInTheDocument();
    expect(screen.getByText('Chưa liên kết', { selector: ':not(option)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Đèn LED' })).toHaveAttribute(
      'href',
      '/app/staff/sourcing-warehouse/wh-prod-led',
    );
    await user.click(screen.getByRole('button', { name: 'Xem hồ sơ' }));
    expect(await screen.findByText('wx_guangyao')).toBeInTheDocument();
    expect(await screen.findByText('ORD-15 · Đã hoàn tất')).toBeInTheDocument();
    expect(screen.getByText(/Khách mời tham gia/)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Xác nhận liên kết' });
    expect(confirm).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Tôi đã đối chiếu/ }));
    await user.click(confirm);
    await waitFor(() =>
      expect(linked).toEqual({ companyId: 'registered', creditCode: '91442000MA5100001A' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Xác nhận liên kết' })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole('button', { name: 'Ghi liên hệ' }));
    expect(notes).toHaveLength(0);
    await user.type(screen.getByLabelText(/Nội dung trao đổi với NCC/), 'Gửi mẫu');
    await user.click(screen.getByRole('button', { name: 'Ghi liên hệ' }));
    expect(await screen.findByText('Gửi mẫu', { selector: 'p' })).toBeInTheDocument();
    expect(notes).toMatchObject([{ channel: 'WECHAT', summary: 'Gửi mẫu' }]);
    expect(screen.getByRole('button', { name: 'Danh thiếp' })).toBeDisabled();
    expect(screen.getByRole('link', { name: 'Hỏi lại giá' })).toHaveAttribute(
      'href',
      '/app/staff/sourcing-warehouse/wh-prod-led?quote=q-a-1',
    );
    await user.keyboard('{Escape}');
    visible = false;
    await user.click(screen.getByRole('button', { name: 'Xem hồ sơ' }));
    await screen.findByText('ORD-15 · Đã hoàn tất');
    expect(screen.queryByText('wx_guangyao')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Danh thiếp' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ghi liên hệ' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Hỏi lại giá' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    expect(await screen.findByText('Không tìm thấy nhà cung cấp')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Kho sản phẩm' }));
    await screen.findByText('200W户外防水LED投光灯 IP66');
    // Open detail: all 3 suppliers + 4 independent price points are shown.
    await user.click(screen.getByRole('button', { name: 'Xem lịch sử giá' }));
    expect(
      await screen.findByRole('heading', {
        name: 'Lịch sử biến động giá theo thời điểm & số lượng',
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText('中山市古镇光耀照明科技有限公司').length).toBeGreaterThan(0);
    expect(screen.getAllByText('中山市古镇星辉照明电器有限公司').length).toBeGreaterThan(0);
    expect(screen.getAllByText('中山市古镇宏达光电制造厂').length).toBeGreaterThan(0);
    expect(screen.getByText('功率')).toBeInTheDocument();
    expect(screen.getByText('Cần đối chiếu pháp nhân')).toBeInTheDocument();
    expect(screen.getByText(/Nguồn 6 · Hội chợ/)).toBeInTheDocument();
    expect(screen.getByText(/2027-01-31/)).toBeInTheDocument();
    expect(screen.getByText('防护等级')).toBeInTheDocument();

    // Change only today's quantity; specs/images are reused automatically.
    const quantityInput = screen.getByLabelText(/Số lượng cần hỏi giá hôm nay/);
    await user.clear(quantityInput);
    await user.type(quantityInput, '1500');

    await user.click(screen.getByRole('button', { name: /Hỏi lại giá nhanh theo thời điểm/ }));

    await waitFor(() =>
      expect(captured.payload).toMatchObject({
        productId: 'wh-prod-led',
        quantity: 1500,
        dispatchToCn: false,
        supplierIds: ['sup-a', 'sup-b', 'sup-c'],
      }),
    );

    // Generated Chinese messages are ready to copy/send on WeChat or 1688.
    expect(await screen.findByTestId('requote-result')).toBeInTheDocument();
    expect((await screen.findAllByText(/本次采购数量：1,500 套/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/功率：200W/).length).toBeGreaterThan(0);

    await user.click(screen.getByRole('checkbox', { name: /Đẩy thẳng thành tác vụ/ }));
    const rfq = screen.getByPlaceholderText('CVC-RFQ-...');
    expect(rfq).toBeRequired();
    fireEvent.change(rfq, { target: { value: 'CVC-RFQ-2026-0101' } });
    await user.click(screen.getByRole('button', { name: /Hỏi lại giá nhanh theo thời điểm/ }));
    await waitFor(() =>
      expect(captured.payload).toMatchObject({
        requestId: 'CVC-RFQ-2026-0101',
        dispatchToCn: true,
        quantity: 1500,
        supplierIds: ['sup-a', 'sup-b', 'sup-c'],
      }),
    );

    const axeResults = await axe.run(container);
    expect(axeResults.violations).toEqual([]);
    unmount();
    renderAt('/app/staff/sourcing-warehouse/wh-prod-led?quote=q-a-1');
    await user.click(
      await screen.findByRole('button', { name: /Hỏi lại giá nhanh theo thời điểm/ }),
    );
    await waitFor(() =>
      expect(captured.payload).toMatchObject({ quantity: 500, supplierIds: ['sup-a'] }),
    );
  }, 30000);
});
