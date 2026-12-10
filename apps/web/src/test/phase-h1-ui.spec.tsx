import '@/lib/i18n';

import fs from 'node:fs';
import path from 'node:path';

import { Role } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router';
import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { resolvePostLoginPath, sanitizeReturnTo } from '@/features/auth/post-login';
import { sessionStore } from '@/features/auth/session-store';
import { RECENT_PRODUCTS_KEY } from '@/features/public/product-memory';
import { buildRfqPrefillPath, readRfqPrefillExtras } from '@/features/public/rfq-prefill';

// Phase H1 — client UI revision of 10/12/2026 (docs/plans-todo.md H1.1 – H1.4).

function LocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="router-url" className="sr-only">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

function renderApp(initialEntry = '/') {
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

const lunchBox = {
  id: 'prod-box-1',
  sku: 'CVC-BOX-700',
  name: 'Hộp cơm bã mía chữ nhật có nắp',
  spec: 'Bã mía tự hủy • Chịu nhiệt 100°C',
  moq: 1000,
  leadTimeDays: 20,
  category: { id: 'cat-pack', name: 'Bao bì, in ấn & đóng gói', slug: 'bao-bi' },
  images: [
    { id: 'i1', s3Key: 'demo/box-1.jpg', alt: 'Ảnh 1', sortIndex: 0 },
    { id: 'i2', s3Key: 'demo/box-2.jpg', alt: 'Ảnh 2', sortIndex: 1 },
    { id: 'i3', s3Key: 'demo/box-3.jpg', alt: 'Ảnh 3', sortIndex: 2 },
  ],
  specs: [
    { key: 'Chất liệu', value: 'Bã mía nguyên chất' },
    { key: 'Chịu nhiệt', value: '100°C' },
  ],
  description: 'Hộp cơm dùng một lần, an toàn thực phẩm.',
  options: [{ label: 'Dung tích', values: ['500 ml', '700 ml', '850 ml', '1000 ml'] }],
  packagingInfo: '50 hộp / túi, 1000 hộp / thùng',
  deliveryInfo: null,
  certificationInfo: 'FDA, LFGB',
  videoUrl: 'javascript:alert(1)',
  publishedAt: '2026-12-01T00:00:00.000Z',
};

const lamp = {
  ...lunchBox,
  id: 'prod-lamp-1',
  sku: 'CVC-LAMP-200',
  name: 'Đèn pha LED 200W ngoài trời',
  category: { id: 'cat-light', name: 'Đèn thành phẩm', slug: 'den-thanh-pham' },
  options: [],
  images: [{ id: 'l1', s3Key: 'demo/lamp.jpg', alt: 'Đèn', sortIndex: 0 }],
};

const categories = [
  {
    id: 'cat-light',
    name: 'Đèn thành phẩm',
    slug: 'den-thanh-pham',
    sortIndex: 0,
    productCount: 28,
  },
  {
    id: 'cat-pack',
    name: 'Bao bì, in ấn & đóng gói',
    slug: 'bao-bi',
    sortIndex: 1,
    productCount: 6,
  },
];

const store = {
  id: 'st-1',
  slug: 'ningbo-homeware',
  name: 'Ningbo Homeware',
  tagline: 'Gia dụng xuất khẩu',
  logoS3Key: null,
  bannerS3Key: null,
  province: 'Chiết Giang',
  country: 'CN',
  establishedYear: 2012,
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

function stubCatalogFetch(requested: string[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.includes('/api/v1/public/categories')) return json(categories);
      if (url.includes('/api/v1/public/partner-banners')) return json({ items: [] });
      if (url.includes('/api/v1/public/stores')) {
        return json({ items: [store], total: 1, page: 1, limit: 9 });
      }
      if (url.includes('/api/v1/public/products/CVC-BOX-700')) return json(lunchBox);
      if (url.includes('/api/v1/public/products')) {
        const items = url.includes('category=den-thanh-pham') ? [lamp] : [lunchBox, lamp];
        return json({ items, page: 1, limit: 12, total: items.length });
      }
      return json({}, 401);
    }),
  );
}

describe('Phase H1 — giao diện mới, điều hướng sau đăng nhập, truy cập từ Trung Quốc', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    sessionStore.clearAllTabs();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('H1.1: index.html and global styles never reference GFW-blocked Google font hosts', () => {
    const webRoot = path.resolve(__dirname, '../..');
    const indexHtml = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
    const linkTags = indexHtml.match(/<link[^>]+>/g) ?? [];
    expect(linkTags.join('\n')).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    expect(indexHtml).toContain('/fonts/roboto-vietnamese.woff2');

    const fontsCss = fs.readFileSync(path.join(webRoot, 'src/styles/fonts.css'), 'utf8');
    const urls = [...fontsCss.matchAll(/url\('([^']+)'\)/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url.startsWith('/fonts/')).toBe(true);
      expect(fs.existsSync(path.join(webRoot, 'public', url))).toBe(true);
    }
  });

  it('H1.2: post-login destination keeps customers on the storefront and blocks open redirects', () => {
    expect(resolvePostLoginPath({ role: Role.Buyer })).toBe('/');
    expect(resolvePostLoginPath({ role: Role.Participant })).toBe('/');
    expect(resolvePostLoginPath({ role: Role.Retailer })).toBe('/');
    expect(resolvePostLoginPath({ role: Role.Buyer, next: '/san-pham/hop-com--CVC-BOX-700' })).toBe(
      '/san-pham/hop-com--CVC-BOX-700',
    );
    expect(resolvePostLoginPath({ role: Role.Admin })).toMatch(/^\/admin/);
    expect(resolvePostLoginPath({ role: Role.Supplier })).toMatch(/^\/app\/supplier/);
    // Open-redirect and loop protection.
    expect(sanitizeReturnTo('//evil.example')).toBeNull();
    expect(sanitizeReturnTo('/\\evil.example')).toBeNull();
    expect(sanitizeReturnTo('https://evil.example')).toBeNull();
    expect(sanitizeReturnTo('/login?next=/x')).toBeNull();
    expect(resolvePostLoginPath({ role: Role.Buyer, next: '//evil.example' })).toBe('/');
  });

  it('H1.4: RFQ prefill link round-trips quantity, note and selected options', () => {
    const href = buildRfqPrefillPath({
      title: 'Hộp cơm bã mía',
      sku: 'CVC-BOX-700',
      quantity: 320,
      note: 'Xin gửi mẫu',
      options: ['Dung tích: 700 ml'],
    });
    const [pathname, query] = href.split('?');
    expect(pathname).toBe('/app/buyer/rfqs/new');
    const sp = new URLSearchParams(query);
    expect(sp.get('quantity')).toBe('320');
    expect(readRfqPrefillExtras(sp)).toEqual({
      note: 'Xin gửi mẫu',
      options: ['Dung tích: 700 ml'],
    });
  });

  it('H1.3: home shows the 3-service banner, 2-tab wide search, category rail, highlights and a 6-column grid; filters live in the URL', async () => {
    const user = userEvent.setup();
    const requested: string[] = [];
    stubCatalogFetch(requested);

    const { container } = renderApp('/');

    expect(await screen.findByTestId('service-banner-carousel')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Nguồn hàng' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: 'Nhà cung cấp' })).toBeInTheDocument();
    expect(screen.getByTestId('discovery-search-input')).toHaveAttribute(
      'placeholder',
      'Tìm sản phẩm CVC đã làm',
    );

    // Full-width grid: 2 cols on phones → 6 on wide desktop.
    expect(await screen.findAllByTestId('sourcing-product-tile')).toHaveLength(2);
    const grid = screen.getByTestId('sourcing-product-grid');
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.className).toContain('xl:grid-cols-6');
    // Public tiles never show money.
    expect(grid.textContent).not.toMatch(/₫|¥|CNY|VND|giá vốn/i);

    // First-time visitor sees featured products next to the rail.
    expect(await screen.findByRole('region', { name: 'Sản phẩm nổi bật' })).toBeInTheDocument();

    // Picking a category keeps the visitor on the home page and updates the URL.
    const rail = screen.getByTestId('category-rail-list');
    await user.click(within(rail).getByRole('button', { name: /Đèn thành phẩm/ }));
    await waitFor(() =>
      expect(screen.getByTestId('router-url').textContent).toBe('/?category=den-thanh-pham'),
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId('sourcing-product-grid')).getAllByTestId('sourcing-product-tile'),
      ).toHaveLength(1),
    );
    expect(requested.some((u) => u.includes('category=den-thanh-pham'))).toBe(true);

    // Supplier tab switches the search scope and shows the directory.
    await user.click(screen.getByRole('tab', { name: 'Nhà cung cấp' }));
    await waitFor(() =>
      expect(screen.getByTestId('router-url').textContent).toBe('/?tab=suppliers'),
    );
    expect(screen.getByTestId('discovery-search-input')).toHaveAttribute(
      'placeholder',
      'Tìm tên công ty, ngành hàng hoặc sản phẩm',
    );
    expect(await screen.findByText('Ningbo Homeware')).toBeInTheDocument();

    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(
      results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
    ).toEqual([]);
  });

  it('H1.4: product page has the Alibaba gallery, options, specs, safe video link and a request box that carries everything into the RFQ form', async () => {
    const user = userEvent.setup();
    stubCatalogFetch();

    renderApp('/san-pham/hop-com-ba-mia-chu-nhat-co-nap--CVC-BOX-700');

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Hộp cơm bã mía chữ nhật có nắp' }),
    ).toBeInTheDocument();

    // Gallery: counter, arrows, keyboard-driven lightbox.
    expect(screen.getByTestId('product-gallery-counter')).toHaveTextContent('1 / 3');
    const gallery = screen.getByTestId('product-gallery');
    await user.click(within(gallery).getAllByRole('button', { name: 'Ảnh tiếp theo' })[0]!);
    expect(screen.getByTestId('product-gallery-counter')).toHaveTextContent('2 / 3');
    await user.click(within(gallery).getAllByRole('button', { name: 'Phóng to ảnh sản phẩm' })[0]!);
    const lightbox = await screen.findByTestId('product-lightbox');
    expect(within(lightbox).getByText('2 / 3')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(within(lightbox).getByText('3 / 3')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('product-lightbox')).not.toBeInTheDocument());

    // Specs table, packaging block, unsafe video URL dropped.
    expect(
      within(screen.getByTestId('product-specs')).getByText('Bã mía nguyên chất'),
    ).toBeInTheDocument();
    expect(screen.getByText('50 hộp / túi, 1000 hộp / thùng')).toBeInTheDocument();
    expect(screen.queryByText(/Xem video sản phẩm/)).not.toBeInTheDocument();

    // Viewing the product records it for "Đã xem gần đây".
    const recent = JSON.parse(window.localStorage.getItem(RECENT_PRODUCTS_KEY) ?? '[]') as Array<{
      sku: string;
    }>;
    expect(recent[0]?.sku).toBe('CVC-BOX-700');

    // Option chips + request box.
    await user.click(screen.getByRole('radio', { name: '700 ml' }));
    expect(screen.getByRole('radio', { name: '700 ml' })).toHaveAttribute('aria-checked', 'true');

    const box = screen.getByTestId('product-request-box');
    await user.click(within(box).getByTestId('product-request-submit'));
    expect(await within(box).findByText(/Vui lòng nhập số lượng/)).toBeInTheDocument();

    await user.type(within(box).getByTestId('product-request-quantity'), '320');
    await user.type(within(box).getByTestId('product-request-notes'), 'Xin gửi mẫu');
    await user.click(within(box).getByTestId('product-request-submit'));

    // Anonymous visitor → login with the full RFQ deep link preserved in ?next=.
    await waitFor(() =>
      expect(screen.getByTestId('router-url').textContent).toContain('/login?next='),
    );
    const next = new URLSearchParams(
      (screen.getByTestId('router-url').textContent ?? '').split('?')[1],
    ).get('next');
    expect(next).toBeTruthy();
    const rfq = new URL(next!, 'http://localhost');
    expect(rfq.pathname).toBe('/app/buyer/rfqs/new');
    expect(rfq.searchParams.get('quantity')).toBe('320');
    expect(rfq.searchParams.get('note')).toBe('Xin gửi mẫu');
    expect(rfq.searchParams.getAll('option')).toEqual(['Dung tích: 700 ml']);
    expect(rfq.searchParams.get('sku')).toBe('CVC-BOX-700');
  });

  it('H1.4: mobile bottom bar exists and the page never renders purchase price fields', async () => {
    stubCatalogFetch();
    renderApp('/san-pham/hop-com--CVC-BOX-700');
    expect(await screen.findByTestId('product-mobile-bar')).toBeInTheDocument();
    const layout = screen.getByTestId('product-detail-layout');
    expect(layout.textContent).not.toMatch(/priceRef|costPrice|Giá vốn|NDT/i);
  });
});
