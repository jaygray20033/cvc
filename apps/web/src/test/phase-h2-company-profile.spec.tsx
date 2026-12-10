import '@/lib/i18n';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router';
import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';
import { resetRealtimeSocketForTests } from '@/lib/realtime';

// Phase H2 — supplier directory, public company profile, dynamic profile editor, admin diff.

function LocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="router-url" className="sr-only">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

function renderApp(initialEntry: string, tokens = false) {
  if (tokens) sessionStore.setTokens('test-jwt', 'test-refresh-token-1234567890');
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function noSeriousAxe(container: HTMLElement) {
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  expect(
    results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);
}

const directoryStore = {
  id: 'st-1',
  slug: 'ningbo-homeware',
  name: 'Ningbo Homeware',
  tagline: 'Gia dụng xuất khẩu',
  introText: 'Nhà máy gia dụng inox 304 với 15 năm kinh nghiệm xuất khẩu.',
  logoS3Key: null,
  bannerS3Key: null,
  coverS3Key: 'stores/ningbo/factory.jpg',
  coverFileObjectId: null,
  capabilities: ['SAMPLE_MAKING', 'PRIVATE_LABEL'],
  previewProducts: [
    { sku: 'CVC-B1', name: 'Bình giữ nhiệt', imageS3Key: 'p/b1.jpg', imageFileObjectId: null },
    { sku: 'CVC-B2', name: 'Hộp cơm', imageS3Key: null, imageFileObjectId: null },
  ],
  province: 'Chiết Giang',
  country: 'CN',
  establishedYear: 2010,
  factoryScale: '200 công nhân',
  moqSummary: '500',
  leadTimeSummary: '20 ngày',
  industrySummary: 'Gia dụng',
  verifiedBadge: true,
  isSponsored: false,
  sponsoredLabel: null,
  productCount: 12,
  publishedAt: '2026-12-01T00:00:00.000Z',
};

const storeDetail = {
  ...directoryStore,
  description: 'Nhà máy gia dụng inox 304 với 15 năm kinh nghiệm xuất khẩu sang EU.',
  certificatesSummary: 'LFGB · FDA',
  categories: [{ id: 'c1', name: 'Gia dụng', slug: 'gia-dung', count: 12 }],
  media: [],
  videoUrl: 'https://video.example.com/factory',
  tour360Url: null,
  profileGroups: [
    {
      key: 'capacity',
      title: 'Năng lực sản xuất',
      fields: [{ key: 'monthlyOutput', label: 'Công suất', value: '120.000 sản phẩm/tháng' }],
      attachments: [],
    },
    {
      key: null,
      title: 'Phòng thí nghiệm nội bộ',
      fields: [{ key: null, label: 'Thiết bị kiểm tra', value: 'Máy đo độ bền kéo' }],
      attachments: [{ fileObjectId: 'f1', s3Key: 'stores/lab.pdf', mime: 'application/pdf' }],
    },
  ],
};

describe('Phase H2 — danh bạ nhà cung cấp & hồ sơ công ty động', () => {
  beforeEach(() => {
    resetRealtimeSocketForTests();
    sessionStore.clearAllTabs();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('H2.2: directory cards show capabilities, showcase products, factory photo and filter by capability', async () => {
    const user = userEvent.setup();
    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requested.push(url);
        if (url.includes('/api/v1/public/categories')) return json([]);
        if (url.includes('/api/v1/public/partner-banners')) return json({ items: [] });
        if (url.includes('/api/v1/public/stores')) {
          return json({ items: [directoryStore], total: 1, page: 1, limit: 12 });
        }
        return json({}, 401);
      }),
    );

    const { container } = renderApp('/gian-hang');

    const card = await screen.findByTestId('supplier-directory-card');
    expect(within(card).getByText('Ningbo Homeware')).toBeInTheDocument();
    expect(within(card).getByText('Chiết Giang · Gia dụng')).toBeInTheDocument();
    const chips = within(card).getByTestId('supplier-capability-chips');
    expect(within(chips).getByText('Làm mẫu')).toBeInTheDocument();
    expect(within(chips).getByText('In logo / nhãn riêng')).toBeInTheDocument();
    expect(within(card).getByText('Bình giữ nhiệt')).toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'Xem hồ sơ' })).toHaveAttribute(
      'href',
      '/gian-hang/ningbo-homeware',
    );
    const requestLink = within(card).getByRole('link', { name: 'Gửi yêu cầu qua CVC' });
    expect(requestLink.getAttribute('href')).toContain('store=ningbo-homeware');
    // No contact data on the card.
    expect(card.textContent).not.toMatch(/@|\+86|wechat|zalo/i);

    await user.selectOptions(screen.getByLabelText('Năng lực'), 'PRIVATE_LABEL');
    await waitFor(() =>
      expect(screen.getByTestId('router-url').textContent).toContain('capability=PRIVATE_LABEL'),
    );
    await waitFor(() =>
      expect(requested.some((u) => u.includes('capability=PRIVATE_LABEL'))).toBe(true),
    );

    await noSeriousAxe(container);
  });

  it('H2.2: public profile renders standard + custom sections, attachments, links and the CVC contact box', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/public/stores/ningbo-homeware/products')) {
          return json({ items: [], total: 0, page: 1, limit: 12 });
        }
        if (url.includes('/api/v1/public/stores/ningbo-homeware')) return json(storeDetail);
        return json({}, 401);
      }),
    );

    const { container } = renderApp('/gian-hang/ningbo-homeware');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Ningbo Homeware' }),
    ).toBeInTheDocument();
    const groups = screen.getAllByTestId('profile-group');
    expect(groups).toHaveLength(2);
    // Standard section title is translated from its key; custom one keeps supplier text.
    expect(within(groups[0]!).getByText('Năng lực sản xuất')).toBeInTheDocument();
    expect(within(groups[0]!).getByText('120.000 sản phẩm/tháng')).toBeInTheDocument();
    expect(within(groups[1]!).getByText('Phòng thí nghiệm nội bộ')).toBeInTheDocument();
    expect(within(groups[1]!).getByText('Máy đo độ bền kéo')).toBeInTheDocument();
    expect(within(groups[1]!).getByRole('link', { name: /Tệp đính kèm 1/ })).toBeInTheDocument();
    expect(
      within(screen.getByTestId('profile-capabilities')).getByText('Làm mẫu'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Xem video/ })).toHaveAttribute(
      'href',
      'https://video.example.com/factory',
    );
    expect(screen.queryByRole('link', { name: /Tham quan 360/ })).not.toBeInTheDocument();
    expect(
      within(screen.getByTestId('company-contact-box')).getByText('Trao đổi qua CVC'),
    ).toBeInTheDocument();
    expect(screen.getByText('Chưa có đánh giá.')).toBeInTheDocument();

    await noSeriousAxe(container);
  });

  it('H2.3: supplier adds a custom field and a new section, gets validation, then saves the profile payload', async () => {
    const user = userEvent.setup();
    let savedBody: Record<string, unknown> | null = null;

    const storePayload = {
      id: 'store-1',
      supplierId: 'sup-1',
      slug: 'guangzhou-homeware',
      name: 'Guangzhou Homeware OEM',
      tagline: null,
      description: 'Nhà máy gia công đồ gia dụng inox chất lượng cao.',
      logoFileId: null,
      logoS3Key: null,
      bannerFileId: null,
      bannerS3Key: null,
      province: 'Guangdong',
      country: 'CN',
      establishedYear: 2014,
      factoryScale: null,
      moqSummary: null,
      leadTimeSummary: null,
      status: 'DRAFT',
      submittedAt: null,
      approvedAt: null,
      rejectedAt: null,
      rejectionReason: null,
      verifiedBadge: false,
      viewCount: 0,
      rfqCount: 0,
      updatedAt: '2026-12-10T00:00:00.000Z',
      media: [],
      products: [],
      capabilities: ['OEM'],
      profileGroups: [
        {
          key: 'factory',
          title: 'Nhà xưởng và máy móc',
          fields: [{ key: 'factoryArea', label: 'Diện tích nhà xưởng', value: '8.000 m2' }],
          attachmentFileIds: [],
        },
      ],
      videoUrl: null,
      tour360Url: null,
      profileAttachments: {},
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) {
          return json({
            id: 'sup-user-1',
            email: 'factory@supplier.cn',
            status: 'ACTIVE',
            emailVerifiedAt: '2026-12-01T00:00:00.000Z',
            roles: ['supplier'],
            activeRole: 'supplier',
          });
        }
        if (url.endsWith('/api/v1/supplier/store') && init?.method === 'PUT') {
          savedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return json(storePayload);
        }
        if (url.endsWith('/api/v1/supplier/store')) return json(storePayload);
        return json({ items: [], total: 0, unreadCount: 0 });
      }),
    );

    renderApp('/app/supplier/storefront', true);

    await user.click(await screen.findByRole('tab', { name: 'Hồ sơ công ty' }));
    const editor = await screen.findByTestId('company-profile-editor');

    // 7 standard sections are always present; saved value is pre-filled.
    const groups = within(editor).getAllByTestId('profile-editor-group');
    expect(groups).toHaveLength(7);
    expect(within(groups[1]!).getByDisplayValue('8.000 m2')).toBeInTheDocument();

    // "+ Thêm thông tin" inside "Nhà xưởng và máy móc" — fill value without a name → blocked.
    await user.click(within(groups[1]!).getByTestId('profile-add-field'));
    const values = within(groups[1]!).getAllByTestId('profile-field-value');
    await user.type(values[values.length - 1]!, 'Robot hàn tự động');
    await user.click(within(editor).getByTestId('profile-save'));
    expect(await within(editor).findByText('Đặt tên cho thông tin đã nhập.')).toBeInTheDocument();
    expect(savedBody).toBeNull();

    await user.type(within(groups[1]!).getByTestId('profile-field-label'), 'Thiết bị nổi bật');

    // "+ Thêm mục mới" at the bottom.
    await user.click(within(editor).getByTestId('profile-add-section'));
    const allGroups = within(editor).getAllByTestId('profile-editor-group');
    const custom = allGroups[allGroups.length - 1]!;
    await user.type(within(custom).getByLabelText('Tên mục'), 'Phòng thí nghiệm');
    await user.type(within(custom).getByTestId('profile-field-label'), 'Thiết bị kiểm tra');
    await user.type(within(custom).getByTestId('profile-field-value'), 'Máy đo độ bền kéo');

    // Capability chips.
    await user.click(within(editor).getByRole('checkbox', { name: 'Làm mẫu' }));

    // Live preview hides empty items and shows what was typed.
    const preview = within(editor).getByTestId('company-profile-preview');
    expect(within(preview).getByText('Robot hàn tự động')).toBeInTheDocument();
    expect(within(preview).getByText('Phòng thí nghiệm')).toBeInTheDocument();
    expect(within(preview).queryByText('Số dây chuyền')).not.toBeInTheDocument();

    await user.click(within(editor).getByTestId('profile-save'));
    await waitFor(() => expect(savedBody).not.toBeNull());

    const body = savedBody as unknown as {
      capabilities: string[];
      profileGroups: Array<{
        key?: string;
        title: string;
        fields: Array<{ key?: string; label: string; value: string }>;
      }>;
    };
    expect(body.capabilities).toEqual(['OEM', 'SAMPLE_MAKING']);
    const factory = body.profileGroups.find((g) => g.key === 'factory')!;
    expect(factory.fields).toContainEqual({
      label: 'Thiết bị nổi bật',
      value: 'Robot hàn tự động',
    });
    const lab = body.profileGroups.find((g) => !g.key)!;
    expect(lab.title).toBe('Phòng thí nghiệm');
    expect(lab.fields).toEqual([{ label: 'Thiết bị kiểm tra', value: 'Máy đo độ bền kéo' }]);
  });
});
