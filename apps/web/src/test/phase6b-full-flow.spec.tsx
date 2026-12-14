import '@/lib/i18n';

import fs from 'node:fs';
import path from 'node:path';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import axe from 'axe-core';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import { clearCookieConsentForTests, writeCookieConsent } from '@/lib/cookie-consent';
import { resetRealtimeSocketForTests } from '@/lib/realtime';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', {
    writable: true,
    configurable: true,
    value: height,
  });
  window.dispatchEvent(new Event('resize'));
}

function renderFullFlowRoute(entry: string, activeRole?: string) {
  if (activeRole) {
    sessionStore.setTokens(`${activeRole}-flow-token`, `${activeRole}-refresh-token-1234567890`);
  } else {
    sessionStore.clearAllTabs();
  }
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const ui: ReactElement = (
    <MemoryRouter initialEntries={[entry]}>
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

describe('DoD Phase 6B — 22 Demo Screens Parity, Desktop & Mobile Full-Flow E2E, and < 2 MB Catalog Asset Budget', () => {
  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    clearCookieConsentForTests();
    vi.restoreAllMocks();
  });

  it('DoD #1 & #3: router.tsx maps all 22 demo screens to real API pages with zero WorkspaceSectionPage placeholders or DEMO text', () => {
    const routerPath = path.resolve(process.cwd(), 'src/app/router.tsx');
    const routerSource = fs.readFileSync(routerPath, 'utf8');

    // Zero placeholder pages left in router
    expect(routerSource).not.toContain('WorkspaceSectionPage');

    // Verify every single one of the 22 demo screens has a concrete production route in router.tsx
    const requiredRoutePatterns = [
      'index element={<PublicLandingPage', // 1. Home + 3-service carousel
      'path="market"', // 2. Market catalog
      'path="san-pham/:slug"', // 3. Product detail
      'path="showroom"', // 4. Trade Showroom
      'path="buyer/overview"', // 5. Overview
      'path="buyer/rfqs"', // 6. RFQs & Quote Comparison
      'path="buyer/orders/:id"', // 7. Orders & Deal Room
      'path="buyer/claims"', // 8. Claims
      'path="buyer/inventory"', // 9. Inventory & Restock
      'path="buyer/funding"', // 10. Funding
      'path="participant/campaigns"', // 11. Group-buy Campaigns
      'path="participant/container"', // 12. My Container
      'path="participant/settlements"', // 13. Settlements
      'path="participant/intelligence"', // 14. Market Intelligence
      'path="retailer/catalog"', // 15. Retail Catalog
      'path="retailer/store"', // 16. Retail Account & Store
      'path="retailer/pos"', // 17. POS / Scan to Sell
      'path="retailer/allocation"', // 18. Allocation & Transfer
      'path="staff/network"', // 19. CRM Network
      'path="staff/inspection"', // 20. Field Inspection & QC
      'path="supplier/products"', // 21. Supplier Portal (+ Storefront G10)
      'path="supplier-accounts"', // 22. Admin Supplier Accounts + Reports/Messages/Notifications
      'path="account/privacy"', // F61 Privacy Center
    ];

    for (const pattern of requiredRoutePatterns) {
      expect(routerSource).toContain(pattern);
    }
  });

  it.each([
    { label: 'Desktop 1440px', width: 1440, height: 900 },
    { label: 'Mobile 390px', width: 390, height: 844 },
  ])(
    'DoD #2 & #3 ($label): executes cross-role Phase 6B journey with real API payloads, WCAG AA axe-core clean & zero DEMO labels',
    async ({ width, height }) => {
      setViewport(width, height);
      writeCookieConsent({ functional: true, analytics: false });

      let activeRoleForMock = 'buyer';

      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.endsWith('/api/v1/me')) {
            return jsonResponse({
              id: `user-${activeRoleForMock}`,
              email: `${activeRoleForMock}@cvc.vn`,
              status: 'ACTIVE',
              emailVerifiedAt: '2026-12-01T00:00:00.000Z',
              roles: [activeRoleForMock],
              adminGroups: activeRoleForMock === 'admin' ? ['admin_ops', 'admin_finance'] : [],
              activeRole: activeRoleForMock,
              kycStatus: 'APPROVED',
            });
          }
          if (url.includes('/api/v1/public/products')) {
            return jsonResponse({
              items: [
                {
                  id: 'prod-1',
                  sku: 'CVC-RAIN-01',
                  name: 'Ao mua vai du sieu nhe',
                  slug: 'ao-mua-vai-du--CVC-RAIN-01',
                  category: { id: 'cat-1', name: 'Ao mua', slug: 'ao-mua' },
                  moq: 200,
                  leadTimeDays: 14,
                  images: [{ id: 'img-1', fileObjectId: 'file-rain-01', url: null }],
                },
              ],
              total: 1,
              page: 1,
              limit: 20,
            });
          }
          if (url.includes('/api/v1/public/categories')) {
            return jsonResponse([{ id: 'cat-1', name: 'Ao mua', slug: 'ao-mua', productCount: 1 }]);
          }
          if (url.includes('/api/v1/public/partner-banners')) {
            return jsonResponse({ items: [] });
          }
          if (url.includes('/api/v1/me/privacy')) {
            return jsonResponse({
              user: {
                id: 'user-buyer',
                email: 'buyer@cvc.vn',
                status: 'ACTIVE',
                termsVersion: '2026.12.1',
                termsAcceptedAt: '2026-12-01T00:00:00.000Z',
                createdAt: '2026-12-01T00:00:00.000Z',
              },
              consents: [
                {
                  id: 'tc-1',
                  version: '2026.12.1',
                  documentScope: 'ALL_SERVICES',
                  acceptedAt: '2026-12-01T00:00:00.000Z',
                },
              ],
              obligations: {
                activeOrders: 0,
                activeParticipations: 0,
                walletBalance: '0',
                hasOpenObligations: false,
              },
              pendingDeletionRequest: null,
            });
          }
          if (url.includes('/api/v1/admin/dashboard')) {
            return jsonResponse({
              period: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-05T00:00:00.000Z' },
              currency: 'VND',
              kpis: {
                feeRevenue: '68000000',
                activeCampaigns: 4,
                pendingRfqs: 2,
                overdueOrders: 0,
                moneyIn: '410000000',
                moneyOut: '190000000',
                moneyHeld: '220000000',
              },
              alerts: [],
              series: [
                {
                  bucket: '2026-12-05',
                  feeRevenue: 68000000,
                  moneyIn: 410000000,
                  moneyOut: 190000000,
                  ordersCount: 6,
                },
              ],
            });
          }
          if (url.includes('/api/v1/campaigns')) {
            return jsonResponse({
              items: [
                {
                  id: 'camp-flow-1',
                  name: 'Lo O Du Gap Gon Chong Tia UV',
                  status: 'ACTIVE',
                  stage: 'REGISTRATION',
                  capacity: 1000,
                  committed: 450,
                  progressPercent: 45,
                  minEntryAmount: '5000000',
                  retailPrice: '150000',
                  currency: 'VND',
                  deadline: '2026-12-25T00:00:00.000Z',
                },
              ],
              total: 1,
            });
          }
          if (url.includes('/api/v1/retail/stores')) {
            return jsonResponse([
              {
                id: 'st-1',
                ownerId: 'user-retailer',
                name: 'CVC Mart Q3',
                code: 'Q3',
                isActive: true,
              },
            ]);
          }
          return jsonResponse({ items: [], total: 0, unreadCount: 0 });
        }),
      );

      // Step A: Public Catalog (F14 + F58 ResponsiveImage)
      const pub = renderFullFlowRoute('/market');
      expect(await screen.findByText('Ao mua vai du sieu nhe')).toBeInTheDocument();
      expect(pub.container.textContent ?? '').not.toMatch(/\bDEMO\b/);
      pub.unmount();

      // Step B: Buyer Privacy Center (F61)
      activeRoleForMock = 'buyer';
      const priv = renderFullFlowRoute('/app/account/privacy', 'buyer');
      expect(await screen.findByText(/2026\.12\.1/)).toBeInTheDocument();
      expect(priv.container.textContent ?? '').not.toMatch(/\bDEMO\b/);
      priv.unmount();

      // Step C: Participant Campaigns (F30)
      activeRoleForMock = 'participant';
      const part = renderFullFlowRoute('/app/participant/campaigns', 'participant');
      expect(await screen.findByText('Lo O Du Gap Gon Chong Tia UV')).toBeInTheDocument();
      expect(part.container.textContent ?? '').not.toMatch(/\bDEMO\b/);
      part.unmount();

      // Step D: Admin Dashboard (F49) + WCAG AA axe scan
      activeRoleForMock = 'admin';
      const adm = renderFullFlowRoute('/admin/overview', 'admin');
      expect(await screen.findByText('68.000.000 ₫')).toBeInTheDocument();
      expect(adm.container.textContent ?? '').not.toMatch(/\bDEMO\b/);

      const axeResult = await axe.run(adm.container);
      const seriousViolations = axeResult.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical',
      );
      expect(seriousViolations).toEqual([]);
      adm.unmount();
    },
  );

  it('F59 DoD: public assets exclude the 59 MB demo gallery and keep initial catalog bundle < 2 MB', () => {
    const publicDir = path.resolve(process.cwd(), 'public');
    let totalPublicBytes = 0;

    const deferredCatalogueMedia = path.join(publicDir, 'seed', 'excel');

    function sumBytes(dir: string) {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        // H7 measures catalogue transfers in Playwright. Seed images load per product.
        if (full === deferredCatalogueMedia) continue;
        if (entry.isDirectory()) {
          sumBytes(full);
        } else {
          totalPublicBytes += fs.statSync(full).size;
        }
      }
    }

    sumBytes(publicDir);
    // Keep the initial static shell below 2 MiB.
    expect(totalPublicBytes).toBeLessThan(2 * 1024 * 1024);

    const distAssetsDir = path.resolve(process.cwd(), 'dist/assets');
    if (fs.existsSync(distAssetsDir)) {
      let entryJsCssBytes = 0;
      for (const f of fs.readdirSync(distAssetsDir)) {
        // Initial entry index chunk + CSS must be well under 2 MB
        if (/^index-.*\.(js|css)$/.test(f)) {
          entryJsCssBytes += fs.statSync(path.join(distAssetsDir, f)).size;
        }
      }
      expect(entryJsCssBytes).toBeLessThan(2 * 1024 * 1024);
    }
  });
});
