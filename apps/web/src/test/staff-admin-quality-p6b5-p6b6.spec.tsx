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
import { ResponsiveImage, ToastProvider, VirtualList } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';
import {
  clearInspectionOutboxForTests,
  listPendingInspections,
} from '@/features/staff/inspection-outbox';
import { clearCookieConsentForTests, writeCookieConsent } from '@/lib/cookie-consent';
import { useUnsavedChangesWarning } from '@/lib/form-guards';
import { vi as viLocale } from '@/lib/i18n/locales/vi';
import { resetRealtimeSocketForTests } from '@/lib/realtime';
import {
  captureClientException,
  getCapturedTelemetryErrors,
  initTelemetryAndAnalyticsLifecycle,
  isAnalyticsLoaded,
  registerTelemetryTransport,
  resetTelemetryForTests,
  trackAnalyticsEvent,
} from '@/lib/telemetry';

function LocationProbe() {
  const loc = useLocation();
  return (
    <div data-testid="router-url" className="sr-only">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

function renderRoleApp(initialEntry: string, tokenPrefix = 'admin') {
  sessionStore.setTokens(`${tokenPrefix}-jwt`, `${tokenPrefix}-refresh-1234567890`);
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ADMIN_ME = {
  id: 'admin-1',
  email: 'admin@cvc.vn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['admin'],
  adminGroups: ['admin_ops', 'admin_finance', 'admin_support'],
  activeRole: 'admin',
  kycStatus: 'APPROVED',
};

const SALES_ME = {
  id: 'sales-1',
  email: 'sales1@cvc.vn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['sales'],
  activeRole: 'sales',
  kycStatus: 'APPROVED',
};

const INSPECTOR_ME = {
  id: 'insp-1',
  email: 'inspector1@cvc.vn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['inspector'],
  activeRole: 'inspector',
  kycStatus: 'APPROVED',
};

function DirtyFormFixture({ dirty }: { dirty: boolean }) {
  useUnsavedChangesWarning(dirty);
  return <div>Dirty={String(dirty)}</div>;
}

describe('Phase 6B.5 & 6B.6 — Staff, Admin & Frontend Quality (F47 – F61, G11)', () => {
  beforeEach(() => {
    clearCookieConsentForTests();
    resetTelemetryForTests();
    clearInspectionOutboxForTests();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    clearCookieConsentForTests();
    resetTelemetryForTests();
    vi.restoreAllMocks();
  });

  it('F47: Sales pipeline scopes to assigned items (assignedOnly=true), posts internal note & invites supplier', async () => {
    const requestedUrls: string[] = [];
    let noteSaved = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        requestedUrls.push(`${method} ${url}`);

        if (url.endsWith('/api/v1/me')) return jsonResponse(SALES_ME);
        if (url.includes('/api/v1/notifications'))
          return jsonResponse({ items: [], unreadCount: 0 });
        if (url.includes('/api/v1/admin/sourcing-requests/staff')) {
          return jsonResponse({
            items: [
              { id: 'sales-1', email: 'sales1@cvc.vn', displayName: 'Sales 1', roles: ['sales'] },
            ],
          });
        }
        if (url.includes('/api/v1/admin/suppliers')) {
          return jsonResponse({
            items: [
              {
                id: 'sup-cn-1',
                name: 'Shenzhen Textiles',
                province: 'Guangdong',
                country: 'CN',
                status: 'ACTIVE',
              },
            ],
            total: 1,
          });
        }
        if (url.includes('/api/v1/admin/sourcing-requests/rfq-1/notes') && method === 'POST') {
          noteSaved = true;
          return jsonResponse({ id: 'note-1' }, 201);
        }
        if (url.includes('/api/v1/admin/sourcing-requests/rfq-1')) {
          return jsonResponse({
            id: 'rfq-1',
            requestNo: 'RFQ-2026-001',
            title: 'Ao khoac gio 2 lop',
            content: 'Chong tham nuoc',
            quantity: 1000,
            market: 'VN',
            category: { id: 'c1', name: 'May mac' },
            workflow: 'CONCIERGE',
            dealRoomId: 'room-1',
            targetPrice: '85000',
            currency: 'VND',
            expiresAt: '2026-12-30T00:00:00.000Z',
            status: 'OPEN',
            quoteCount: 1,
            buyer: { id: 'b1', email: 'buyer@cvc.vn' },
            assignedTo: { id: 'sales-1', email: 'sales1@cvc.vn' },
            slaDueAt: '2026-12-10T00:00:00.000Z',
            internalNotes: noteSaved
              ? [
                  {
                    id: 'n1',
                    body: 'Called factory in Guangzhou',
                    authorId: 'sales-1',
                    createdAt: '2026-12-05T00:00:00.000Z',
                  },
                ]
              : [],
            quotes: [],
            invitations: [],
            createdAt: '2026-12-04T00:00:00.000Z',
            updatedAt: '2026-12-04T00:00:00.000Z',
          });
        }
        if (url.includes('/api/v1/admin/sourcing-requests')) {
          return jsonResponse({
            items: [
              ...['CONVERTED', 'CANCELLED', 'OPEN', 'QUOTED'].map((status, i) => ({
                id: 'extra-' + i,
                requestNo: 'extra-' + i,
                title: 'sample',
                buyer: { email: 'buyer@example.invalid' },
                assignedTo: i === 2 ? null : { id: 'sales-1', email: 'sales1@cvc.vn' },
                status,
                quoteCount: 0,
                dealRoomId: i === 0 ? 'existing' : null,
                intakeStatus: i === 3 ? 'CN_QUOTED' : 'NEW',
              })),
              {
                id: 'rfq-1',
                requestNo: 'RFQ-2026-001',
                title: 'Ao khoac gio 2 lop',
                content: null,
                quantity: 1000,
                market: 'VN',
                category: { id: 'c1', name: 'May mac' },
                workflow: 'CONCIERGE',
                dealRoomId: 'room-1',
                targetPrice: '85000',
                currency: 'VND',
                expiresAt: '2026-12-30T00:00:00.000Z',
                status: 'OPEN',
                quoteCount: 1,
                buyer: { id: 'b1', email: 'buyer@cvc.vn' },
                assignedTo: { id: 'sales-1', email: 'sales1@cvc.vn' },
                slaDueAt: '2026-12-10T00:00:00.000Z',
                internalNotes: [],
                createdAt: '2026-12-04T00:00:00.000Z',
                updatedAt: '2026-12-04T00:00:00.000Z',
              },
            ],
            total: 1,
          });
        }
        return jsonResponse({ items: [], total: 0 });
      }),
    );

    // Pre-set cookie consent so banner does not add extra buttons
    writeCookieConsent({ functional: true, analytics: false });
    const user = userEvent.setup();
    renderRoleApp('/app/staff/pipeline', 'sales');

    expect(await screen.findByText('RFQ-2026-001', {}, { timeout: 15000 })).toBeInTheDocument();
    expect(requestedUrls.some((u) => u.includes('assignedOnly=true'))).toBe(true);

    await user.click(screen.getByRole('switch', { name: viLocale.staff.sales.assignedOnlyToggle }));
    expect(screen.getByTestId('router-url')).toHaveTextContent(
      '/app/staff/pipeline?assignedOnly=false',
    );
    // Open RFQ drawer & submit internal note
    expect(screen.getByRole('link', { name: viLocale.staff.sales.enterRoom })).toHaveAttribute(
      'href',
      '/app/staff/vn-intake/extra-0',
    );
    expect(screen.getByRole('link', { name: viLocale.staff.sales.prepareOptions })).toHaveAttribute(
      'href',
      '/app/staff/vn-intake/extra-3',
    );
    expect(screen.getByRole('button', { name: viLocale.vnIntake.claimAction })).toBeInTheDocument();
    expect(screen.getByText('extra-1').closest('tr')?.querySelector('a')).toBeNull();
    await user.click(screen.getAllByRole('button', { name: viLocale.staff.sales.rfqHistory })[4]);

    const noteTextarea = await screen.findByLabelText(viLocale.staff.sales.internalNoteLabel);
    expect(
      screen.queryByRole('button', { name: viLocale.staff.sales.assignAction }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: viLocale.vnIntake.openSheetAction })).toHaveAttribute(
      'href',
      '/app/staff/vn-intake/rfq-1',
    );
    expect(requestedUrls.some((url) => url.includes('/admin/sourcing-requests/staff'))).toBe(false);
    await user.type(noteTextarea, 'Called factory in Guangzhou');
    await user.click(screen.getByRole('button', { name: viLocale.staff.sales.addNoteAction }));

    await waitFor(() => {
      expect(noteSaved).toBe(true);
    });
  });

  it('F48: Field Inspector queues physical stock counts offline and retries cleanly when back online', async () => {
    let networkOnline = false;
    let syncedCountsPayload: unknown = null;

    const visitDetail = {
      id: 'vis-101',
      storeId: 'store-1',
      store: { id: 'store-1', name: 'CVC Store Quan 1', code: 'STR-Q1' },
      status: 'PENDING',
      note: 'Monthly audit',
      inspectedAt: '2026-12-05T01:00:00.000Z',
      inspector: { id: 'insp-1', email: 'inspector1@cvc.vn' },
      totals: {
        system: 50,
        counted: 0,
        difference: 0,
        absoluteDifference: 0,
        warningItems: 0,
        requiresInvestigation: false,
      },
      counts: [],
      photos: [],
      storeLots: [
        {
          lotId: 'lot-abc',
          lotNo: 'LOT-2026-A',
          expiryAt: null,
          storeId: 'store-1',
          product: { id: 'p1', sku: 'SKU-JACKET-01', name: 'Ao khoac gio' },
          campaign: null,
        },
      ],
      createdAt: '2026-12-05T01:00:00.000Z',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url.endsWith('/api/v1/me')) return jsonResponse(INSPECTOR_ME);
        if (url.includes('/api/v1/notifications'))
          return jsonResponse({ items: [], unreadCount: 0 });
        if (url.includes('/api/v1/retail/stores/directory')) {
          return jsonResponse([
            {
              id: 'store-1',
              name: 'CVC Store Quan 1',
              code: 'STR-Q1',
              province: 'HCM',
              district: 'Q1',
              address: '12 Le Loi',
              isActive: true,
            },
          ]);
        }
        if (url.includes('/api/v1/inspector/visits/vis-101/counts') && method === 'POST') {
          if (!networkOnline) {
            throw new TypeError('Failed to fetch');
          }
          syncedCountsPayload = JSON.parse(String(init?.body ?? '{}'));
          return jsonResponse({ ...visitDetail, status: 'COUNTED' });
        }
        if (url.includes('/api/v1/inspector/visits/vis-101')) {
          return jsonResponse(visitDetail);
        }
        if (url.includes('/api/v1/inspector/visits')) {
          return jsonResponse({ items: [visitDetail], total: 1 });
        }
        return jsonResponse({ items: [] });
      }),
    );

    writeCookieConsent({ functional: true, analytics: false });
    const user = userEvent.setup();
    renderRoleApp('/app/staff/inspection', 'inspector');

    // Select visit row to inspect
    expect(await screen.findByText(/CVC Store Quan 1/i)).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: viLocale.retailer.store.openActionDrawer }),
    );

    // Wait for lot count input and submit while offline
    const countInput = await screen.findByLabelText(/SKU-JACKET-01/i);
    await user.clear(countInput);
    await user.type(countInput, '48');

    await user.click(
      screen.getByRole('button', { name: viLocale.staff.inspector.submitCountsAction }),
    );

    // Should queue into IndexedDB/memory outbox and show retry button
    await waitFor(async () => {
      const pending = await listPendingInspections();
      expect(pending.length).toBe(1);
    });

    const retryBtn = await screen.findByRole('button', { name: /1/ });
    networkOnline = true;
    await user.click(retryBtn);

    await waitFor(async () => {
      expect(syncedCountsPayload).toMatchObject({
        counts: [{ lotId: 'lot-abc', countedQuantity: 48 }],
      });
      const remaining = await listPendingInspections();
      expect(remaining.length).toBe(0);
    });
  });

  it('F49, F52 & F53: Admin Dashboard links alerts to queues, Campaign preview updates live + 2-step confirm, and Finance Ledger has ZERO edit/delete buttons', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/api/v1/me')) return jsonResponse(ADMIN_ME);
        if (url.includes('/api/v1/notifications'))
          return jsonResponse({ items: [], unreadCount: 0 });
        if (url.includes('/api/v1/admin/dashboard')) {
          return jsonResponse({
            period: { from: '2026-12-01T00:00:00.000Z', to: '2026-12-05T00:00:00.000Z' },
            currency: 'VND',
            kpis: {
              feeRevenue: '45000000',
              activeCampaigns: 3,
              pendingRfqs: 5,
              overdueOrders: 1,
              moneyIn: '250000000',
              moneyOut: '120000000',
              moneyHeld: '130000000',
            },
            alerts: [
              {
                key: 'overdueProofs',
                severity: 'critical',
                count: 2,
                targetPath: '/admin/finance?tab=payments',
              },
            ],
            series: [
              {
                bucket: '2026-12-04',
                feeRevenue: 20000000,
                moneyIn: 100000000,
                moneyOut: 50000000,
                ordersCount: 4,
              },
            ],
          });
        }
        if (url.includes('/api/v1/admin/payments')) {
          return jsonResponse({
            items: [
              {
                id: 'pay-900',
                paymentNo: 'PAY-2026-900',
                referenceCode: 'CVC-ORD-900',
                purposeType: 'ORDER',
                purposeId: 'ord-900',
                amount: '55000000',
                currency: 'VND',
                status: 'CONFIRMED',
                requiresSecondApproval: true,
                firstApprovedById: 'fin-admin-1',
                firstApprovedAt: '2026-12-05T01:00:00.000Z',
                secondApprovedById: 'fin-admin-2',
                secondApprovedAt: '2026-12-05T01:15:00.000Z',
                reviewSla: { slaHours: 4, isOverdue: false },
                createdAt: '2026-12-05T00:30:00.000Z',
              },
            ],
            total: 1,
          });
        }
        if (url.includes('/api/v1/admin/reconciliation/alerts')) {
          return jsonResponse({ suspectedFakeProofs: [], openDiscrepancies: [] });
        }
        if (url.includes('/api/v1/admin/ledger/conservation')) {
          return jsonResponse({
            withdrawalsBlocked: false,
            latest: {
              id: 'cons-1',
              status: 'OK',
              ledgerBalanced: true,
              walletMismatches: 0,
              checkedAt: '2026-12-05T02:00:00.000Z',
            },
          });
        }
        if (url.includes('/api/v1/admin/ledger/transactions')) {
          return jsonResponse({
            items: [
              {
                id: 'tx-001',
                txNo: 'TX-2026-0001',
                type: 'DEPOSIT_CONFIRMED',
                currency: 'VND',
                refType: 'Payment',
                refId: 'pay-900',
                createdAt: '2026-12-05T01:15:00.000Z',
                entries: [
                  { id: 'e1', accountCode: 'BANK_CLEARING', side: 'DEBIT', amount: '55000000' },
                  { id: 'e2', accountCode: 'ESCROW_LIABILITY', side: 'CREDIT', amount: '55000000' },
                ],
              },
            ],
            total: 1,
          });
        }
        if (url.includes('/api/v1/admin/campaigns')) {
          return jsonResponse({
            items: [
              {
                id: 'camp-1',
                name: 'Lo Binh Giu Nhiet Inox',
                status: 'ACTIVE',
                stage: 'REGISTRATION',
                capacity: 500,
                committed: 320,
                costPrice: '100000',
                retailPrice: '200000',
                currency: 'VND',
                deadline: '2026-12-20T00:00:00.000Z',
                createdAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            total: 1,
          });
        }
        if (url.includes('/api/v1/admin/products')) {
          return jsonResponse({ items: [], total: 0 });
        }
        return jsonResponse({ items: [], total: 0 });
      }),
    );

    writeCookieConsent({ functional: true, analytics: false });
    const user = userEvent.setup();
    const { unmount } = renderRoleApp('/admin/overview');

    // F49: Figures match API & clicking alert navigates directly to `/admin/finance?tab=payments`
    expect(await screen.findByText('45.000.000 ₫')).toBeInTheDocument();
    const openQueueLink = screen.getByRole('link', {
      name: viLocale.admin.dashboard.goToQueueAction,
    });
    await user.click(openQueueLink);

    await waitFor(() => {
      expect(screen.getByTestId('router-url')).toHaveTextContent('/admin/finance?tab=payments');
    });

    // F53 DoD: Payment queue displays both approvers + timestamps
    const stamp = await screen.findByTestId('payment-approver-stamp');
    expect(stamp.textContent).toContain('fin-admin-1');
    expect(stamp.textContent).toContain('fin-admin-2');

    // Switch to Read-Only Ledger tab
    await user.click(screen.getByRole('tab', { name: viLocale.admin.finance.tabLedger }));
    const ledgerSection = await screen.findByTestId('admin-ledger-readonly-section');
    expect(within(ledgerSection).getByText(/TX-2026-0001/)).toBeInTheDocument();

    // Strictly ZERO edit or delete buttons in ledger section (F53 DoD)
    const ledgerButtons = within(ledgerSection).queryAllByRole('button');
    for (const btn of ledgerButtons) {
      expect(btn.textContent ?? '').not.toMatch(/edit|delete|sửa|xóa/i);
    }

    unmount();

    // F52 DoD: Live economics preview changes immediately on parameter edit + 2-step ConfirmDialog
    renderRoleApp('/admin/campaigns');
    const previewBox = await screen.findByTestId('campaign-economics-preview');
    const beforeSnapshot = previewBox.textContent;

    const costInput = screen.getByLabelText('Cost Price (VND)');
    await user.clear(costInput);
    await user.type(costInput, '120000');

    expect(screen.getByTestId('campaign-economics-preview').textContent).not.toBe(beforeSnapshot);

    // Close Lot triggers two-step ConfirmDialog
    const closeBtn = await screen.findByRole('button', { name: 'Close Lot' });
    await user.click(closeBtn);
    expect(await screen.findByText(viLocale.admin.campaigns.closeConfirmTitle)).toBeInTheDocument();
  });

  it('F50, F51/G11, F54 & F55: KYC eye-match logs doc access, Storefront G11 review, Claims side-by-side SLA & Setting History', async () => {
    let kycDocLogged = false;
    let storeApproved = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/api/v1/me')) return jsonResponse(ADMIN_ME);
        if (url.includes('/api/v1/notifications'))
          return jsonResponse({ items: [], unreadCount: 0 });

        // F50 KYC
        if (url.includes('/api/v1/admin/kyc/documents/doc-front-1/download')) {
          kycDocLogged = true;
          return jsonResponse({ url: 'https://cdn.cvc.local/kyc-front.jpg', expiresIn: 300 });
        }
        if (url.includes('/api/v1/admin/kyc/kyc-sub-1')) {
          return jsonResponse({
            id: 'kyc-sub-1',
            status: 'PENDING',
            duplicateFlag: true,
            cccdNumber: '********1234',
            reviewNote: null,
            reviewedById: null,
            reviewedAt: null,
            reviewChecklist: null,
            createdAt: '2026-12-05T00:00:00.000Z',
            user: {
              id: 'u-kyc',
              email: 'member@cvc.vn',
              profile: { displayName: 'Nguyen Van A' },
              bankAccounts: [
                {
                  id: 'ba1',
                  bankName: 'VCB',
                  holderName: 'NGUYEN VAN A',
                  accountNoLast4: '8899',
                  verificationStatus: 'VERIFIED',
                },
              ],
            },
            documents: [
              {
                id: 'doc-front-1',
                type: 'CCCD_FRONT',
                mime: 'image/jpeg',
                sizeBytes: 120000,
                uploadStatus: 'CONFIRMED',
              },
            ],
            events: [],
          });
        }
        if (url.includes('/api/v1/admin/kyc')) {
          return jsonResponse([
            {
              id: 'kyc-sub-1',
              status: 'PENDING',
              duplicateFlag: true,
              reviewNote: null,
              reviewedById: null,
              reviewedAt: null,
              createdAt: '2026-12-05T00:00:00.000Z',
              user: { id: 'u-kyc', email: 'member@cvc.vn' },
              documents: [
                {
                  id: 'doc-front-1',
                  type: 'CCCD_FRONT',
                  mime: 'image/jpeg',
                  sizeBytes: 120000,
                  uploadStatus: 'CONFIRMED',
                },
              ],
            },
          ]);
        }

        // G11 Storefront review
        if (url.includes('/api/v1/admin/supplier-stores/st-1/review') && method === 'POST') {
          storeApproved = true;
          return jsonResponse({ id: 'st-1', status: 'APPROVED' });
        }
        if (url.includes('/api/v1/files/') && url.includes('/download'))
          return jsonResponse({ url: '/signed-media/test', mime: 'image/png', expiresIn: 300 });
        if (url.includes('/api/v1/admin/supplier-stores/st-1')) {
          return jsonResponse({
            id: 'st-1',
            supplierId: 'sup-1',
            slug: 'guangzhou-bag',
            name: 'Guangzhou Bag OEM',
            tagline: 'Export grade backpacks',
            description: 'ISO 9001 certified',
            province: 'Guangdong',
            country: 'CN',
            status: 'PENDING_REVIEW',
            verifiedBadge: false,
            submittedAt: '2026-12-05T00:00:00.000Z',
            rejectionReason: null,
            establishedYear: 2016,
            factoryScale: '200 workers',
            moqSummary: '300 pcs',
            leadTimeSummary: '15 days',
            logoFileId: 'logo',
            bannerFileId: 'banner',
            draftData: { logoFileId: 'draft-logo' },
            media: [
              {
                id: 'factory',
                type: 'GALLERY',
                fileObjectId: 'factory-photo',
                approvalStatus: 'PENDING',
              },
            ],
          });
        }
        if (url.includes('/api/v1/admin/supplier-stores')) {
          return jsonResponse({
            items: [
              {
                id: 'st-1',
                supplierId: 'sup-1',
                supplierName: 'Guangzhou Bag Co',
                slug: 'guangzhou-bag',
                name: 'Guangzhou Bag OEM',
                tagline: 'Export grade backpacks',
                province: 'Guangdong',
                country: 'CN',
                status: 'PENDING_REVIEW',
                verifiedBadge: false,
                submittedAt: '2026-12-05T00:00:00.000Z',
                rejectionReason: null,
                reviewSla: { slaHours: 24, slaDueAt: '2026-12-06T00:00:00.000Z', isOverdue: false },
              },
            ],
            total: 1,
          });
        }

        // F54 Claims + SLA
        if (url.includes('/api/v1/claims/clm-1')) {
          return jsonResponse({
            id: 'clm-1',
            claimNo: 'CLM-2026-01',
            type: 'DEFECT',
            status: 'OPEN',
            reason: 'Broken zipper on 15 units',
            amount: '3000000',
            currency: 'VND',
            order: {
              id: 'o1',
              orderNo: 'ORD-2026-77',
              status: 'RECEIVED',
              totalAmount: '60000000',
              currency: 'VND',
            },
            lockedTerms: {
              id: 'lt-1',
              terms: { defectTolerancePct: 1, warrantyDays: 30 },
              lockedAt: '2026-11-20T00:00:00.000Z',
            },
            contract: { id: 'ctr-1', status: 'SIGNED', fileHash: 'sha256:abcdef123456' },
            proposals: [],
            createdAt: '2026-12-05T00:00:00.000Z',
          });
        }
        if (url.includes('/api/v1/admin/claims')) {
          return jsonResponse({
            items: [
              {
                id: 'clm-1',
                claimNo: 'CLM-2026-01',
                type: 'DEFECT',
                status: 'OPEN',
                reason: 'Broken zipper on 15 units',
                amount: '3000000',
                currency: 'VND',
                order: {
                  id: 'o1',
                  orderNo: 'ORD-2026-77',
                  status: 'RECEIVED',
                  totalAmount: '60000000',
                  currency: 'VND',
                },
                createdAt: '2026-12-05T00:00:00.000Z',
              },
            ],
            total: 1,
          });
        }

        // F55 System Settings + History
        if (url.includes('/api/v1/admin/system-settings/payment.dualApprovalThreshold/history')) {
          return jsonResponse([
            {
              id: 'hist-1',
              actorId: 'admin-1',
              actorRole: 'admin',
              before: 30000000,
              after: 50000000,
              createdAt: '2026-12-04T10:00:00.000Z',
            },
          ]);
        }
        if (url.includes('/api/v1/admin/system-settings')) {
          return jsonResponse([
            {
              key: 'payment.dualApprovalThreshold',
              value: 50000000,
              version: 2,
              description: 'Dual approval threshold in VND',
              overridden: true,
            },
          ]);
        }
        return jsonResponse({ items: [], total: 0 });
      }),
    );

    writeCookieConsent({ functional: true, analytics: false });
    const user = userEvent.setup();

    // 1) F50 KYC document zoom logs access
    const kycView = renderRoleApp('/admin/users?tab=kyc');
    expect(await screen.findByText('member@cvc.vn')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: viLocale.retailer.store.openActionDrawer }),
    );
    const zoomBtn = await screen.findByRole('button', {
      name: new RegExp(viLocale.admin.users.viewDocAction.slice(0, 12), 'i'),
    });
    await user.click(zoomBtn);
    await waitFor(() => {
      expect(kycDocLogged).toBe(true);
    });
    kycView.unmount();

    // 2) G11 Storefront review
    const storeView = renderRoleApp('/admin/catalog?tab=stores');
    expect(await screen.findByText('Guangzhou Bag OEM')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: viLocale.retailer.store.openActionDrawer }),
    );
    expect(await screen.findByAltText(/Logo · Bản đề xuất/)).toBeInTheDocument();
    expect(screen.getByAltText(/Logo · Bản hiện tại/)).toBeInTheDocument();
    expect(screen.getByAltText(/Ảnh bìa/)).toBeInTheDocument();
    expect(screen.getByAltText(/Ảnh nhà xưởng 1 · Đang chờ duyệt/)).toBeInTheDocument();
    await user.click(await screen.findByLabelText(/1\. No direct contact/i));
    await user.click(screen.getByLabelText(/2\. Original factory photos/i));
    await user.click(screen.getByLabelText(/3\. Authentic factory scale/i));
    await user.click(screen.getByLabelText(/4\. Valid quality certificates/i));
    await user.click(
      screen.getByRole('button', { name: viLocale.admin.catalog.reviewStoreApprove }),
    );
    await waitFor(() => {
      expect(storeApproved).toBe(true);
    });
    storeView.unmount();

    // 3) F54 Operations SLA badge + side-by-side contract
    const opsView = renderRoleApp('/admin/operations?tab=claims');
    expect(await screen.findByTestId('ops-sla-badge')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: viLocale.admin.dashboard.goToQueueAction }),
    );
    const sideBySide = await screen.findByTestId('claim-contract-side-by-side');
    expect(within(sideBySide).getByText(/sha256:abcdef123456/)).toBeInTheDocument();
    expect(within(sideBySide).getByText(/defectTolerancePct/)).toBeInTheDocument();
    opsView.unmount();

    // 4) F55 System Settings History modal
    const settingsView = renderRoleApp('/admin/settings?tab=params');
    expect(await screen.findByText('payment.dualApprovalThreshold')).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: viLocale.admin.settings.viewHistoryAction }),
    );
    const historyList = await screen.findByTestId('setting-history-list');
    expect(within(historyList).getByText(/30000000/)).toBeInTheDocument();
    expect(within(historyList).getByText(/50000000/)).toBeInTheDocument();

    const axeRes = await axe.run(settingsView.container);
    const serious = axeRes.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical',
    );
    expect(serious).toEqual([]);
  });

  it('F57 – F61: Unsaved-changes guard, ResponsiveImage AVIF/WebP srcset, VirtualList windowing, Telemetry requestId & strict Cookie Consent gate', async () => {
    // F57: beforeunload listener fires preventDefault when form is dirty
    const { unmount: unmountDirty } = render(<DirtyFormFixture dirty={true} />);
    const unloadEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadEvent);
    expect(unloadEvent.defaultPrevented).toBe(true);
    unmountDirty();

    // F58 & F59: ResponsiveImage renders <picture> with image/avif + image/webp srcset & loading="lazy"
    const { container: imgContainer, unmount: unmountImg } = render(
      <ResponsiveImage fileObjectId="file-prod-88" alt="Test Jacket" />,
    );
    const sources = imgContainer.querySelectorAll('picture > source');
    expect(sources.length).toBe(2);
    expect(sources[0]?.getAttribute('type')).toBe('image/avif');
    expect(sources[0]?.getAttribute('srcset')).toContain('sm.avif 400w');
    expect(sources[1]?.getAttribute('type')).toBe('image/webp');
    const imgEl = imgContainer.querySelector('img');
    expect(imgEl?.getAttribute('loading')).toBe('lazy');
    unmountImg();

    // F58: VirtualList renders only windowed slice out of 500 rows
    const manyItems = Array.from({ length: 500 }, (_, i) => ({
      id: `row-${i}`,
      label: `Row #${i}`,
    }));
    const { container: vContainer, unmount: unmountV } = render(
      <VirtualList
        items={manyItems}
        itemHeight={40}
        height={200}
        overscan={2}
        ariaLabel="Long virtual list"
        getKey={(r) => r.id}
        renderItem={(r) => <span>{r.label}</span>}
      />,
    );
    const renderedRows = vContainer.querySelectorAll('[data-virtual-index]');
    expect(renderedRows.length).toBeLessThan(20);
    fireEvent.scroll(vContainer.firstElementChild!, { target: { scrollTop: 4000 } });
    expect(vContainer.textContent).toContain('Row #100');
    unmountV();

    // F60: Error telemetry captures requestId and scrubs PII
    let sentTelemetry: unknown = null;
    registerTelemetryTransport(async (payload) => {
      sentTelemetry = payload;
    });
    captureClientException(new Error('Failed for user@cvc.vn CCCD 079099001122'), {
      requestId: 'req-sentry-777',
      code: 'ORDER_LOCK_TIMEOUT',
      context: { accessToken: 'secret-jwt', orderId: 'ord-77' },
    });
    expect(getCapturedTelemetryErrors()[0]).toMatchObject({
      requestId: 'req-sentry-777',
      code: 'ORDER_LOCK_TIMEOUT',
    });
    expect(getCapturedTelemetryErrors()[0]?.message).not.toContain('079099001122');
    expect(sentTelemetry).toBeTruthy();

    // F61 DoD: Analytics MUST NOT load before user grants analytics cookie consent!
    clearCookieConsentForTests();
    resetTelemetryForTests();
    initTelemetryAndAnalyticsLifecycle();

    expect(isAnalyticsLoaded()).toBe(false);
    expect(trackAnalyticsEvent('catalog.view')).toBe(false);

    // Rejecting optional cookies keeps analytics strictly unloaded
    writeCookieConsent({ functional: false, analytics: false });
    expect(isAnalyticsLoaded()).toBe(false);
    expect(trackAnalyticsEvent('catalog.view')).toBe(false);

    // Explicitly granting analytics consent enables analytics
    writeCookieConsent({ functional: true, analytics: true });
    expect(isAnalyticsLoaded()).toBe(true);
    expect(trackAnalyticsEvent('catalog.view', { category: 'rainwear' })).toBe(true);
  });
});
