import '@/lib/i18n';

import fs from 'node:fs';
import path from 'node:path';

import { CURRENT_TERMS_VERSION } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactElement } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppRouter } from '@/app/router';
import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';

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

async function assertNoSeriousAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: {
      'color-contrast': { enabled: false },
    },
  });
  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious',
  );
  expect(seriousOrCritical).toEqual([]);
}

describe('Phase 6A.2 Public Pages & DoD Phase 6A (F13 – F18)', () => {
  afterEach(() => {
    sessionStore.clearAllTabs();
    vi.restoreAllMocks();
  });

  it('F13: Home carousel supports ArrowRight/ArrowLeft keyboard controls and pauses on user interaction', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/v1/public/partner-banners')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: 'b-1',
                  partnerType: 'SHIPPING',
                  name: 'CVC Express Logistics',
                  logo: null,
                  linkUrl: 'https://example.com',
                  position: 'CATALOG_TOP',
                  sortIndex: 0,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ items: [], page: 1, limit: 4, total: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    renderApp('/');

    const carousel = await screen.findByRole(
      'region',
      { name: /Chọn dịch vụ CVC/i },
      { timeout: 5000 },
    );
    carousel.focus();

    fireEvent.keyDown(carousel, { key: 'ArrowRight' });
    expect(await screen.findByRole('button', { name: /Tiếp tục chuyển ảnh/i })).toBeInTheDocument();
    expect(
      screen.getByAltText(/Chương trình Mua hộ theo số lượng hàng nguyên/i),
    ).toBeInTheDocument();

    fireEvent.keyDown(carousel, { key: 'ArrowLeft' });
    expect(screen.getByAltText(/Tìm nguồn hàng theo yêu cầu cùng CVC/i)).toBeInTheDocument();
    expect(await screen.findByText('CVC Express Logistics')).toBeInTheDocument();
  });

  it('F14 & F18: Catalog searches "ao mua" with shareable URLs, renders Supplier Storefront tab, hides price/supplier, and sets Product JSON-LD on /san-pham/:slug', async () => {
    const user = userEvent.setup();
    const requestedUrls: string[] = [];

    const sampleRaincoat = {
      id: 'prod-rain-1',
      sku: 'CVC-RAINC-01',
      name: 'Áo mưa bộ vải dù siêu nhẹ',
      spec: 'Vải dù chống thấm PU 2 lớp, đường ép nhiệt kín.',
      moq: 500,
      leadTimeDays: 18,
      category: { id: 'cat-1', name: 'Áo mưa & Bảo hộ', slug: 'ao-mua-bao-ho' },
      images: [],
      specs: [{ key: 'Chất liệu', value: 'Polyester phủ PU' }],
      publishedAt: '2026-12-01T00:00:00.000Z',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes('/api/v1/public/categories')) {
          return new Response(
            JSON.stringify([
              {
                id: 'cat-1',
                name: 'Áo mưa & Bảo hộ',
                slug: 'ao-mua-bao-ho',
                sortIndex: 0,
                productCount: 1,
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/public/partner-banners')) {
          return new Response(JSON.stringify({ items: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/v1/public/products/CVC-RAINC-01')) {
          return new Response(JSON.stringify(sampleRaincoat), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/v1/public/products')) {
          const matches =
            !url.includes('q=') || url.includes('q=ao+mua') || url.includes('q=ao%20mua');
          return new Response(
            JSON.stringify({
              items: matches ? [sampleRaincoat] : [],
              page: 1,
              limit: 12,
              total: matches ? 1 : 0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const { container } = renderApp('/market');

    expect(await screen.findByText('Áo mưa bộ vải dù siêu nhẹ')).toBeInTheDocument();
    await assertNoSeriousAxeViolations(container);

    const searchBox = screen.getByRole('searchbox', { name: /Tìm kiếm sản phẩm/i });
    await user.clear(searchBox);
    await user.type(searchBox, 'ao mua');
    await user.click(screen.getByRole('button', { name: /Lọc kết quả/i }));

    await waitFor(() => {
      expect(screen.getByTestId('router-url').textContent).toContain('/market?q=ao+mua');
    });
    expect(requestedUrls.some((u) => u.includes('q=ao+mua') || u.includes('q=ao%20mua'))).toBe(
      true,
    );
    expect(await screen.findByText('Áo mưa bộ vải dù siêu nhẹ')).toBeInTheDocument();

    // Switch to customer-requested "Gian hàng nhà cung cấp" tab (G9)
    const storesTab = screen.getByRole('tab', { name: /Gian hàng nhà cung cấp/i });
    await user.click(storesTab);
    expect(screen.getByTestId('router-url').textContent).toContain('tab=stores');
    expect(
      await screen.findByRole('heading', {
        name: /Không gian Gian hàng Nhà cung cấp đã thẩm định/i,
      }),
    ).toBeInTheDocument();

    // Return to products tab and open friendly /san-pham/:slug detail page
    await user.click(screen.getByRole('tab', { name: /Sản phẩm CVC đã làm/i }));
    const productLink = await screen.findByRole('link', { name: 'Áo mưa bộ vải dù siêu nhẹ' });
    expect(productLink.getAttribute('href')).toBe(
      '/san-pham/ao-mua-bo-vai-du-sieu-nhe--CVC-RAINC-01',
    );
    await user.click(productLink);

    expect(await screen.findByText('Polyester phủ PU')).toBeInTheDocument();
    expect(screen.getAllByText(/Gửi yêu cầu tìm hàng/i).length).toBeGreaterThan(0);

    // Verify F18 SEO head tags & Product JSON-LD
    await waitFor(() => {
      expect(document.title).toContain('Áo mưa bộ vải dù siêu nhẹ (CVC-RAINC-01)');
    });
    const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    expect(canonical?.href).toContain('/san-pham/ao-mua-bo-vai-du-sieu-nhe--CVC-RAINC-01');
    const jsonLdEl = document.head.querySelector(
      'script[type="application/ld+json"][data-cvc-seo="true"]',
    );
    expect(jsonLdEl?.textContent).toContain('"@type":"Product"');
    expect(jsonLdEl?.textContent).toContain('"sku":"CVC-RAINC-01"');
    expect(jsonLdEl?.textContent).not.toContain('priceRef');
    expect(jsonLdEl?.textContent).not.toContain('supplier');
  });

  it('F15: Services guide renders 8 sourcing stages, 7 campaign steps, risk disclosure, and passes axe-core', async () => {
    const { container } = renderApp('/services');

    expect(
      await screen.findByRole('heading', { name: /Ba dịch vụ kết nối thương mại trên CVC/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Trao đổi & chốt hàng/i)).toBeInTheDocument();
    expect(screen.getByText(/Nhận hàng, đối soát & hoàn tất/i)).toBeInTheDocument();
    expect(screen.getByText(/Đăng ký số lượng hàng nguyên/i)).toBeInTheDocument();
    expect(screen.getByText(/Phân phối ra điểm bán & đối soát theo kỳ/i)).toBeInTheDocument();
    expect(screen.getAllByText(/không cam kết lợi nhuận/i).length).toBeGreaterThan(0);

    await assertNoSeriousAxeViolations(container);
  });

  it('F17: Contact form blocks honeypot spam, creates SupportTicket for valid inquiries, filters FAQ, and Showroom books available slots', async () => {
    const user = userEvent.setup();
    const contactPayloads: unknown[] = [];
    const showroomPayloads: unknown[] = [];

    const futureStart = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const futureEnd = new Date(Date.now() + 2 * 86_400_000 + 3600_000).toISOString();
    const fullStart = new Date(Date.now() + 2 * 86_400_000 + 7200_000).toISOString();
    const fullEnd = new Date(Date.now() + 2 * 86_400_000 + 10800_000).toISOString();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/api/v1/public/contact') && init?.method === 'POST') {
          contactPayloads.push(JSON.parse(String(init.body)));
          return new Response(
            JSON.stringify({
              id: 'tk-1',
              ticketNo: 'SP-20261204-AB12CD',
              status: 'OPEN',
              createdAt: new Date().toISOString(),
              message: 'Created',
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/api/v1/public/showroom/slots')) {
          return new Response(
            JSON.stringify({
              date: '2026-12-06',
              timezone: 'Asia/Ho_Chi_Minh',
              storeId: null,
              slotMinutes: 60,
              capacityPerSlot: 6,
              openHour: 9,
              closeHour: 17,
              slots: [
                {
                  start: futureStart,
                  end: futureEnd,
                  capacity: 6,
                  booked: 2,
                  remaining: 4,
                  available: true,
                },
                {
                  start: fullStart,
                  end: fullEnd,
                  capacity: 6,
                  booked: 6,
                  remaining: 0,
                  available: false,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/v1/public/showroom/visits') && init?.method === 'POST') {
          showroomPayloads.push(JSON.parse(String(init.body)));
          return new Response(
            JSON.stringify({
              id: 'vis-1',
              status: 'SCHEDULED',
              scheduledAt: futureStart,
              slotStart: futureStart,
              partySize: 2,
              purpose: 'Xem mẫu thực tế',
              note: null,
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const contactView = renderApp('/contact');
    expect(
      await screen.findByRole('heading', { name: /Chúng tôi sẵn sàng hỗ trợ bạn/i }),
    ).toBeInTheDocument();
    await assertNoSeriousAxeViolations(contactView.container);

    // Searchable FAQ (accent-insensitive "45 ngay")
    const faqInput = screen.getByRole('searchbox', { name: /Tìm nhanh câu hỏi/i });
    await user.type(faqInput, '45 ngay');
    expect(
      screen.getByText(/Điều kiện hoàn hàng 45 ngày của dịch vụ Mua hộ hoạt động như thế nào/i),
    ).toBeInTheDocument();

    // Bot fills hidden honeypot -> blocked without calling API
    await user.type(screen.getByLabelText(/Họ và tên người liên hệ/i), 'Bot');
    await user.type(screen.getByLabelText(/Địa chỉ email nhận phản hồi/i), 'bot@example.com');
    await user.type(screen.getByLabelText(/Tiêu đề yêu cầu/i), 'Spam subject');
    await user.type(
      screen.getByLabelText(/Nội dung chi tiết/i),
      'Automated spam message body over ten chars.',
    );
    const honeypot = contactView.container.querySelector<HTMLInputElement>(
      '#contact-company-website',
    )!;
    fireEvent.change(honeypot, { target: { value: 'https://bot.invalid' } });
    await user.click(screen.getByRole('button', { name: /Gửi yêu cầu & Nhận mã Ticket/i }));
    expect(contactPayloads).toHaveLength(0);

    // Clear honeypot -> valid ticket created
    fireEvent.change(honeypot, { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: /Gửi yêu cầu & Nhận mã Ticket/i }));
    expect(await screen.findByText(/SP-20261204-AB12CD/)).toBeInTheDocument();
    expect(contactPayloads).toHaveLength(1);
    contactView.unmount();

    // Trade Showroom slot selection & booking
    const showroomView = renderApp('/showroom');
    expect(await screen.findByRole('heading', { name: /CVC Trade Showroom/i })).toBeInTheDocument();
    await assertNoSeriousAxeViolations(showroomView.container);

    const fullBtn = await screen.findByRole('button', { name: /Đã đầy/i });
    expect(fullBtn).toBeDisabled();

    const availableBtn = screen.getByRole('button', { name: /Còn 4\/6 chỗ/i });
    await user.click(availableBtn);

    await user.type(screen.getByLabelText(/Họ và tên khách tham quan/i), 'Lê Quang Minh');
    await user.type(screen.getByLabelText(/Số điện thoại liên hệ/i), '+84912345678');
    await user.clear(screen.getByLabelText(/Số người tham dự/i));
    await user.type(screen.getByLabelText(/Số người tham dự/i), '2');
    await user.type(
      screen.getByLabelText(/Mục đích buổi làm việc/i),
      'Xem mẫu gia dụng và trao đổi mở điểm bán giùm',
    );
    await user.click(screen.getByRole('button', { name: /Xác nhận đặt lịch tham quan/i }));

    expect(await screen.findByText(/Đã ghi nhận lịch hẹn tham quan Showroom/i)).toBeInTheDocument();
    expect(showroomPayloads).toHaveLength(1);
  });

  it('DoD Phase 6A & F16 & F18: Anonymous visitor browses Home → Catalog → Legal → Registers with versioned consent → Logs in → Reaches KYC, plus static robots.txt & sitemap.xml exist', async () => {
    const user = userEvent.setup();
    let capturedRegisterBody: Record<string, unknown> | null = null;

    // Static SEO files check (F18)
    const robotsTxt = fs.readFileSync(path.resolve(process.cwd(), 'public/robots.txt'), 'utf8');
    const sitemapXml = fs.readFileSync(path.resolve(process.cwd(), 'public/sitemap.xml'), 'utf8');
    expect(robotsTxt).toContain('Allow: /san-pham/');
    expect(robotsTxt).toContain('Disallow: /_styleguide');
    expect(sitemapXml).toContain('https://cvc.vn/legal/purchasing-risk');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/v1/public/categories')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/v1/public/partner-banners')) {
          return new Response(JSON.stringify({ items: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/v1/public/products')) {
          return new Response(JSON.stringify({ items: [], page: 1, limit: 12, total: 0 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/v1/auth/register') && init?.method === 'POST') {
          capturedRegisterBody = JSON.parse(String(init.body)) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              message: 'Đăng ký thành công.',
              termsVersion: CURRENT_TERMS_VERSION,
              termsAcceptedAt: new Date().toISOString(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/v1/auth/login') && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              accessToken: 'jwt-access-buyer-p6a',
              refreshToken: 'refresh-token-buyer-p6a-1234567890',
              user: {
                id: 'u-p6a',
                email: 'visitor@cvc.vn',
                status: 'ACTIVE',
                emailVerifiedAt: new Date().toISOString(),
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/v1/me')) {
          return new Response(
            JSON.stringify({
              id: 'u-p6a',
              email: 'visitor@cvc.vn',
              status: 'ACTIVE',
              emailVerifiedAt: new Date().toISOString(),
              termsVersion: CURRENT_TERMS_VERSION,
              roles: ['buyer'],
              activeRole: 'buyer',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/v1/me/kyc/sla')) {
          return new Response(JSON.stringify({ slaHours: 24, provider: 'manual' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/v1/me/kyc')) {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (
          url.includes('/api/v1/orders') ||
          url.includes('/api/v1/sourcing-requests') ||
          url.includes('/api/v1/notifications')
        ) {
          return new Response(
            JSON.stringify({ items: [], page: 1, limit: 20, total: 0, unreadCount: 0 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    // Simulate mobile 360px viewport width and walk the full Phase 6A DoD journey
    window.innerWidth = 360;
    const { container } = renderApp('/');

    // 1) Home
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();

    // 2) Navigate to Catalog (/market)
    await user.click(screen.getAllByRole('link', { name: /Khám phá nguồn hàng/i })[0]!);
    expect(
      await screen.findByRole('heading', { name: /Khám phá nguồn hàng CVC/i }),
    ).toBeInTheDocument();

    // 3) Navigate to Legal (/legal) via footer/header
    await user.click(screen.getAllByRole('link', { name: /^Pháp lý$/i })[0]!);
    expect(
      await screen.findByRole('heading', { name: /Hệ thống văn bản pháp lý CVC/i }),
    ).toBeInTheDocument();
    await assertNoSeriousAxeViolations(container);

    // 4) Click CTA to Registration (/register) & submit versioned consent
    await user.click(
      screen.getByRole('link', { name: /Đi tới trang Đăng ký & Đồng ý điều khoản/i }),
    );
    expect(
      await screen.findByRole('heading', { name: /Đăng ký tài khoản CVC/i }, { timeout: 5000 }),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/i), 'visitor@cvc.vn');
    await user.type(
      screen.getByLabelText(/Mật khẩu/i, { selector: 'input' }),
      'StrongPassword123!',
    );
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: /Đăng ký tài khoản/i }));

    await waitFor(() => {
      expect(capturedRegisterBody).toEqual({
        email: 'visitor@cvc.vn',
        password: 'StrongPassword123!',
        acceptTerms: true,
        termsVersion: CURRENT_TERMS_VERSION,
      });
    });

    // 5) Proceed to Login (/login) -> Dashboard -> KYC (/app/account/kyc)
    await user.click(await screen.findByRole('link', { name: /Đăng nhập/i }));
    expect(await screen.findByRole('heading', { name: /Đăng nhập/i })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/i), 'visitor@cvc.vn');
    await user.type(
      screen.getByLabelText(/Mật khẩu/i, { selector: 'input' }),
      'StrongPassword123!',
    );
    await user.click(screen.getByRole('button', { name: /^Đăng nhập$/i }));

    // H1.2 — customers stay on the storefront after signing in (Alibaba/Shopee
    // style) and open their account overview deliberately from the header menu.
    await waitFor(() => expect(screen.getByTestId('router-url').textContent).toBe('/'), {
      timeout: 5000,
    });
    await user.click(await screen.findByTestId('public-account-trigger'));
    await user.click(screen.getByRole('menuitem', { name: /Tổng quan tài khoản/i }));

    expect(
      await screen.findByRole('heading', { name: /Tổng quan Khách tìm nguồn/i }, { timeout: 5000 }),
    ).toBeInTheDocument();
    // …and one tap brings them back to browsing products.
    expect(screen.getByTestId('back-to-storefront')).toHaveAttribute('href', '/');
    const kycLink = screen.getAllByRole('link', { name: /Xác minh danh tính \(KYC\)/i })[0]!;
    await user.click(kycLink);

    expect(
      await screen.findByRole(
        'heading',
        { name: /Xác minh danh tính thủ công \(eKYC\)/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
  });
});
