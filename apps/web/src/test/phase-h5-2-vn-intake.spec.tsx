import { resolveNotificationTargetPath } from '@/features/shared/inbox-api';
import { vi as viLocale } from '@/lib/i18n/locales/vi';
vi.mock('@/features/buyer/components/DealRoomWorkspace', () => ({
  DealRoomWorkspace: ({ roomId }: { roomId: string }) => <div>room-{roomId}</div>,
}));
vi.mock('@/features/deal-room/SupplierInvitation', () => ({ SupplierInvitation: () => null }));
import '@/lib/i18n';

import { CN_SOURCING_TEAMS, EMPTY_INTAKE_CHECKLIST, Role } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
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
import { getRoleNavItems } from '@/components/layout/role-nav';
import { ToastProvider } from '@/components/ui';
import { AuthProvider } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';
import { PublishedOptionsTable } from '@/features/buyer/components/PublishedOptionsTable';
import { writeCookieConsent } from '@/lib/cookie-consent';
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderAt(initialEntry: string) {
  sessionStore.setTokens('test-jwt-token', 'test-refresh-token-1234567890');
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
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

describe('Phase H5.2 — Vietnam Intake Portal (/app/staff/vn-intake), 48h SLA & 2-Column Workspace', () => {
  beforeEach(() => {
    writeCookieConsent({ functional: false, analytics: false });
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    vi.restoreAllMocks();
  });

  it('includes vn-intake in Sales and Admin navigation menus', () => {
    expect(getRoleNavItems(Role.Sales).some((item) => item.to === '/app/staff/vn-intake')).toBe(
      true,
    );
    expect(getRoleNavItems(Role.Admin).some((item) => item.to === '/app/staff/vn-intake')).toBe(
      true,
    );
  });

  it('J5.5 opens the comparison from the buyer alert and navigates to the selected order', async () => {
    const user = userEvent.setup();
    const path = resolveNotificationTargetPath(Role.Buyer, 'sourcing.proposals_published', {
      requestId: 'rfq-101',
    });
    expect(path).toBe('/app/buyer/rfqs/rfq-101');
    sessionStore.setTokens('test-jwt-token', 'test-refresh-token-1234567890');
    const select = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/select')) {
          select(url);
          return jsonResponse({ orderId: 'order-2', dealRoomId: 'room-2' });
        }
        return jsonResponse(
          ['01', '02'].map((id) => ({
            id,
            optionLabel: 'NCC ' + id,
            displayUnitPriceCny: '16',
            displayUnitPriceVnd: '56000',
            moq: 100,
            incoterms: 'FOB',
          })),
        );
      }),
    );
    render(
      <MemoryRouter initialEntries={[path!]}>
        <QueryClientProvider client={new QueryClient()}>
          <LocationProbe />
          <PublishedOptionsTable requestId="rfq-101" quantity={500} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    const table = within(await screen.findByRole('table'));
    expect(table.getByText('NCC 01')).toBeVisible();
    await user.click(table.getAllByRole('button', { name: viLocale.buyer.rfq.openOption })[1]);
    expect(select).not.toHaveBeenCalled();
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: viLocale.buyer.rfq.openOption,
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId('router-url')).toHaveTextContent('/app/buyer/orders/order-2'),
    );
    expect(select).toHaveBeenCalledWith(expect.stringContaining('/rfq-101/proposals/02/select'));
    expect(select).toHaveBeenCalledTimes(1);
  });

  it.each(['linked', 'missing', 'quoted', 'append', 'sla', 'journal', 'normal'])(
    'J1.2 intake route %s',
    checkIntakeRoute,
    40000,
  );
  async function checkIntakeRoute(scenario: string) {
    const user = userEvent.setup();
    const dueIso = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    const createdIso = new Date(Date.now() - 40 * 60 * 60 * 1000).toISOString();

    let promoted = false;
    let claimAttemptCount = 0;
    const published = vi.fn();
    const approvals = new Map<string, unknown>();
    const logged = vi.fn();
    let currentChecklist = { ...EMPTY_INTAKE_CHECKLIST };
    let currentTargetTeam: string | null = null;
    if (scenario === 'append')
      for (const quoteId of ['a', 'b'])
        approvals.set(quoteId, {
          quoteId,
          priceCny: '16',
          exchangeRate: '3500',
          notes: '',
          specs: [],
          mediaFileIds: [],
          terms: {
            moq: 100,
            leadTimeDays: 10,
            confirmed: true,
            incoterms: 'FOB',
            paymentTerms: 'Trả trước',
            warrantyTerms: '30 tháng',
            deliveryConditions: 'Giao tại cảng',
          },
        });
    let currentStatus =
      scenario === 'append'
        ? 'PROPOSALS_PUBLISHED'
        : scenario === 'quoted'
          ? 'CN_QUOTED'
          : 'IN_REVIEW';

    const buildDetailPayload = () => ({
      viewerContext: {
        userId: 'staff-vn-1',
        isLeadOrAdmin: true,
        isClaimedByMe: true,
        canClaim: false,
        canEdit: true,
        canReassign: true,
      },
      customerOriginal: {
        requestId: 'rfq-101',
        requestNo: 'CVC-RFQ-2026-0101',
        workflow: 'STANDARD',
        rfqStatus:
          scenario === 'quoted' || scenario === 'append'
            ? 'QUOTED'
            : ['normal', 'sla', 'journal'].includes(scenario)
              ? 'OPEN'
              : 'CONVERTED',
        dealRoomId: scenario === 'linked' ? 'existing' : null,
        createdAt: createdIso,
        productName: 'Solar LED Floodlight 100W IP66',
        title: 'Solar LED Floodlight 100W IP66',
        content: 'Die-cast aluminum outdoor housing',
        category: null,
        categoryUnknownByCustomer: true,
        categoryBreadcrumbSnapshot: null,
        specFilesProvided: true,
        structuredSpecs: [{ label: 'Power', value: '100W' }],
        additionalRequirements: 'Laser OEM logo on housing',
        referenceLinks: ['https://example.com/solar-100w'],
        attachments: [
          {
            id: 'att-1',
            internalOnly: true,
            fileObjectId: 'file-1',
            kind: 'SPEC_DOCUMENT',
            sortIndex: 0,
            fileName: 'drawing-100w.pdf',
            declaredMime: 'application/pdf',
            sizeBytes: 98000,
          },
        ],
        quantity: 500,
        quantityUndetermined: false,
        quantityUnit: 'sets',
        targetUnitPrice: '420000',
        targetCurrency: 'VND',
        market: 'Vietnam',
        expiresAt: null,
        customerEntityType: 'BUSINESS',
        companyName: 'Minh Phat Trading Co., Ltd',
        contactFullName: 'Pham Minh Phat',
        contactPhone: '0909888777',
        contactZalo: 'minhphat_vip',
        contactEmail: 'ceo@minhphat.vn',
        preferredReplyChannels: ['ZALO', 'PHONE'],
        customerOriginalPayload: { productName: 'Solar LED Floodlight 100W IP66' },
      },
      intakeSheet: {
        version: currentStatus === 'WAITING_CUSTOMER_INFO' ? dueIso : createdIso,
        id: 'sheet-101',
        requestId: 'rfq-101',
        status: currentStatus,
        claimedBy: {
          id: 'staff-vn-1',
          email: 'sales@cvc.dev',
          displayName: 'VN Intake Lead',
        },
        claimedAt: createdIso,
        sla: {
          slaDueAt: dueIso,
          slaPausedAt: null,
          slaPausedTotalMs: 0,
          isPaused: currentStatus === 'WAITING_CUSTOMER_INFO',
          remainingMs: 8 * 60 * 60 * 1000,
          isWarning: true,
          isBreached: false,
        },
        normalizedProductNameVi: 'Solar LED Floodlight 100W IP66 Aluminum',
        normalizedProductNameZh: null,
        confirmedCategoryId: currentTargetTeam ? 'cat-lighting' : null,
        confirmedCategory: currentTargetTeam
          ? {
              id: 'cat-lighting',
              name: 'Lighting & Electrical',
              nameZh: '照明与灯具',
              cnTeamCode: 'CN01',
            }
          : null,
        targetCnTeamCode: currentTargetTeam,
        normalizedSpecs: [
          { key: 'power', labelVi: 'Power', labelZh: '功率', valueVi: '100W', valueZh: '100W' },
        ],
        normalizedQuantity: 500,
        normalizedUnit: 'sets',
        internalNotesForCn: '5-layer export carton',
        checklistState: currentChecklist,
        checklistComplete: Object.values(currentChecklist).every(Boolean),
        dispatchedToCnAt: currentStatus === 'SENT_TO_CN' ? new Date().toISOString() : null,
        proposalsPublishedAt: null,
        contactLogs:
          scenario === 'journal'
            ? [
                {
                  id: 'log2',
                  staff: { displayName: 'Sales 2' },
                  speaker: 'STAFF',
                  contactedAt: dueIso,
                  summary: 'Internal note',
                  channel: 'PHONE',
                  files: [],
                },
                {
                  id: 'log1',
                  staff: { displayName: 'Sales 1' },
                  speaker: 'CUSTOMER',
                  contactedAt: createdIso,
                  replyAt: createdIso,
                  summary: 'Customer answer',
                  channel: 'ZALO',
                  files: [
                    {
                      id: 'link1',
                      fileObjectId: 'file1',
                      mime: 'application/pdf',
                      addedAt: promoted ? dueIso : null,
                      approvedForCn: false,
                    },
                  ],
                },
              ]
            : [],
        cnTasks: [
          {
            id: 'cn-1',
            teamCode: 'CN01',
            clarifications: [
              { id: 'q1', message: 'E27?', createdAt: createdIso, authorSide: 'CN' },
            ],
          },
        ],
      },
      warehouseSuggestions: [
        {
          productId: 'wh-p-1',
          nameVi: 'Solar LED Floodlight 100W Die-Cast',
          nameZh: '100W压铸铝太阳能投光灯',
          defaultUnit: 'sets',
          category: {
            id: 'cat-lighting',
            name: 'Lighting & Electrical',
            nameZh: '照明与灯具',
            cnTeamCode: 'CN01',
          },
          canonicalSpecs: {},
          recentQuotes: [
            {
              quoteId: 'wh-q-1',
              quotedAt: createdIso,
              unitPriceCny: '48.50',
              quantity: 500,
              unit: 'sets',
              moq: 200,
              incoterms: 'EXW',
              taxIncluded: true,
              leadTimeDays: 14,
              specMatchStatus: 'EXACT_MATCH',
              supplier: {
                id: 'wh-s-1',
                legalNameZh: '中山市古镇光耀照明科技有限公司',
                displayNameVi: 'Guzhen Guangyao Lighting Factory',
                province: 'Guangdong',
                city: 'Zhongshan',
                industrialCluster: 'Guzhen',
                legalVerificationStatus: 'VERIFIED',
              },
            },
          ],
        },
      ],
      bilingualHandoffPreview: {
        documentCode: 'HANDOFF-CVC-RFQ-2026-0101',
        requestId: 'rfq-101',
        requestNo: 'CVC-RFQ-2026-0101',
        targetCnTeam: { code: 'CN01', nameVi: 'Lighting & Electrical', nameZh: '照明与电气组' },
        productNameVi: 'Solar LED Floodlight 100W IP66 Aluminum',
        productNameZh: '100W压铸铝太阳能投光灯',
        category: { id: 'cat-lighting', nameVi: 'Lighting & Electrical', nameZh: '照明与灯具' },
        quantity: 500,
        quantityUndetermined: false,
        unit: 'sets',
        specifications: [
          { key: 'power', labelVi: 'Power', labelZh: '功率', valueVi: '100W', valueZh: '100W' },
        ],
        technicalNotesForCn: '5-layer export carton',
        referenceLinks: ['https://example.com/solar-100w'],
        attachments: [],
        slaDueAt: dueIso,
        dispatchedToCnAt: new Date().toISOString(),
        customerPiiStripped: true,
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (url.endsWith('/api/v1/me')) {
          return jsonResponse({
            id: 'staff-vn-1',
            email: 'sales@cvc.dev',
            status: 'ACTIVE',
            emailVerifiedAt: createdIso,
            roles: ['sales'],
            activeRole: 'sales',
          });
        }
        if (url.includes('/api/v1/notifications')) {
          return jsonResponse({ items: [], unreadCount: 0, total: 0 });
        }
        if (url.endsWith('/api/v1/staff/vn-intake/staff')) {
          return jsonResponse({
            items: [
              {
                id: 'staff-vn-1',
                email: 'sales@cvc.dev',
                displayName: 'VN Intake Lead',
                sourcingRole: 'VN_INTAKE_LEAD',
                activeSheetCount: 2,
              },
            ],
          });
        }
        if (url.endsWith('/api/v1/staff/vn-intake/categories')) {
          return jsonResponse({
            categories: [
              {
                id: 'cat-lighting',
                parentId: null,
                name: 'Lighting & Electrical',
                slug: 'lighting',
                nameZh: '照明与灯具',
                nameEn: 'Lighting',
                cnTeamCode: 'CN01',
              },
              {
                id: 'cat-unassigned',
                parentId: null,
                name: 'New category',
                slug: 'new',
                nameZh: null,
                nameEn: null,
                cnTeamCode: null,
              },
            ],
            cnTeams: CN_SOURCING_TEAMS,
          });
        }
        if (url.includes('/api/v1/staff/vn-intake/rfq-101/claim') && method === 'POST') {
          claimAttemptCount += 1;
          if (claimAttemptCount === 1) {
            return jsonResponse(
              {
                code: 'INTAKE_ALREADY_CLAIMED',
                message: 'Ticket already claimed by colleague Tran Thi B (409 Conflict).',
              },
              409,
            );
          }
          return jsonResponse(buildDetailPayload());
        }
        if (url.endsWith('/contact-logs/log1/files/link1/add') && method === 'POST') {
          promoted = true;
          return jsonResponse(buildDetailPayload(), 201);
        }
        if (url.endsWith('/download'))
          return jsonResponse({
            url: '/api/v1/staff/rfq-content/test',
            mime: 'application/pdf',
            expiresIn: 300,
          });
        if (url.endsWith('/contact-logs') && method === 'POST') {
          const data = JSON.parse(String(init?.body)) as Record<string, unknown>;
          logged(data);
          currentStatus = data.resumeInReview ? 'IN_REVIEW' : 'WAITING_CUSTOMER_INFO';
          return jsonResponse(buildDetailPayload(), 201);
        }
        if (url.includes('/api/v1/staff/vn-intake/rfq-101/dispatch-cn') && method === 'POST') {
          currentStatus = 'SENT_TO_CN';
          const detail = buildDetailPayload();
          return jsonResponse({
            detail,
            dispatchedTask: { id: 'cn-task-1', teamCode: 'CN01', acceptedAt: null },
            bilingualHandoffSheet: detail.bilingualHandoffPreview,
          });
        }
        if (url.includes('/api/v1/staff/vn-intake/rfq-101') && method === 'PATCH') {
          const parsed = init?.body
            ? (JSON.parse(String(init.body)) as Record<string, unknown>)
            : {};
          if (parsed.checklistState) {
            currentChecklist = parsed.checklistState as typeof currentChecklist;
          }
          if (typeof parsed.targetCnTeamCode === 'string') {
            currentTargetTeam = parsed.targetCnTeamCode;
          }
          return jsonResponse(buildDetailPayload());
        }
        if (url.endsWith('/proposal-approvals') && method === 'POST') {
          const { option, checks } = JSON.parse(String(init?.body));
          expect(checks).toEqual({ company: true, product: true, pricing: true, security: true });
          approvals.set(option.quoteId, option);
          return jsonResponse({ version: 1 }, 201);
        }
        if (url.endsWith('/file-reviews')) return jsonResponse([]);
        if (url.includes('/proposal-candidates'))
          return jsonResponse(
            ['a', 'b'].map((id) => ({
              id,
              sentToBuyer: scenario === 'append' && id === 'a',
              updatedAfterPublication: scenario === 'append' && id === 'a',
              approval: {
                approved: approvals.get(id) ?? null,
                blocked: null,
                token: id + String(approvals.has(id)),
              },
              unitPriceCny: '11.9281',
              quantity: 500,
              unit: 'sets',
              moq: 100,
              incoterms: 'FOB',
              warehouseSupplier: { legalNameZh: 'Factory ' + id },
              sourceChannel: '1688',
              sourceNote: 'internal-only',
              comparison: {
                company: {
                  name: 'Công ty Ánh Sáng',
                  companyAddress: 'Địa chỉ nội bộ',
                  factoryScale: '300 người',
                  establishedYear: 2012,
                  certificationsSummary: 'ISO 9001',
                },
                productNameVi: 'Đèn LED',
                categoryVi: 'Chiếu sáng',
                specs: [{ key: 'power', label: 'Power', requested: '100W', offered: '110W' }],
                internal: {
                  originalName: 'Factory ' + id,
                  originalProduct: '原名',
                  supplierContactWechat: 'private-wechat',
                },
                preview: {
                  name: 'Công ty Ánh Sáng',
                  companyAddress: null,
                  factoryScale: '300 người',
                  establishedYear: 2012,
                  certificationsSummary: 'ISO 9001',
                  productNameVi: 'Đèn LED',
                  categoryVi: 'Chiếu sáng',
                  specs: ['110W'],
                },
              },

              batch: {
                id,
                revision: id === 'a' ? 2 : 3,
                position: 0,
                handoffNotes: 'internal-batch-' + id,
              },
              anonymizedSupplierSummary: {
                province: '广东',
                factoryScale: '200 人',
                legalVerified: true,
              },
            })),
          );
        if (url.endsWith('/proposal-preview') && method === 'POST') {
          const { options } = JSON.parse(String(init?.body)) as {
            options: import('@/features/staff/pages/PublishOptionsForm').Draft[];
          };
          return jsonResponse({
            previewVersion: 'test-preview',
            options: [
              ...(scenario === 'append'
                ? [
                    {
                      id: 'old',
                      optionCode: '01',
                      optionLabel: 'Đợt trước',
                      status: 'PUBLISHED',
                      displayUnitPriceVnd: '52000',
                      anonymizedSupplierSummary: {},
                    },
                  ]
                : []),
              ...options.map((o) => ({
                id: o.quoteId,
                optionCode: o.quoteId === 'a' ? '01' : '02',
                optionLabel: o.quoteId,
                ...o.terms,
                displayUnitPriceVnd: '56000',
                displayUnitPriceCny: o.priceCny,
                anonymizedSupplierSummary: { province: '广东' },
              })),
            ],
          });
        }
        if (url.endsWith('/proposals') && method === 'POST') {
          published(JSON.parse(String(init?.body)));
          return jsonResponse({ count: 2 }, 201);
        }
        if (url.includes('/api/v1/staff/vn-intake/rfq-101')) {
          return jsonResponse(buildDetailPayload());
        }
        if (url.includes('/api/v1/staff/vn-intake')) {
          return jsonResponse({
            viewerContext: {
              userId: 'staff-vn-1',
              platformRole: 'sales',
              sourcingRole: 'VN_INTAKE_LEAD',
              isLeadOrAdmin: true,
            },
            kpis: {
              unclaimedNewCount: 1,
              inReviewCount: 3,
              waitingCustomerCount: 1,
              warningUnder12hCount: 2,
              breachedOver48hCount: 0,
              cnQuotedReadyCount: 4,
            },
            items: [
              {
                id: 'sheet-101',
                requestId: 'rfq-101',
                requestNo: 'CVC-RFQ-2026-0101',
                status: 'NEW',
                productDisplayVi: 'Solar LED Floodlight 100W IP66',
                productDisplayZh: null,
                customerProductOriginal: 'Solar LED Floodlight 100W IP66',
                categoryUnknownByCustomer: true,
                confirmedCategory: null,
                targetCnTeamCode: null,
                quantity: 500,
                quantityUndetermined: false,
                unit: 'sets',
                customerDisplayName: 'Minh Phat Trading Co., Ltd',
                customerEntityType: 'BUSINESS',
                preferredReplyChannels: ['ZALO'],
                claimedBy: null,
                claimedAt: null,
                checklistCheckedCount: 0,
                checklistComplete: false,
                sla: {
                  slaDueAt: dueIso,
                  isPaused: false,
                  remainingMs: 8 * 60 * 60 * 1000,
                  isWarning: true,
                  isBreached: false,
                },
                createdAt: createdIso,
                dispatchedToCnAt: null,
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
          });
        }
        if (url.includes('/staff/sourcing-thread/'))
          return jsonResponse({ side: 'VN', canSend: true, files: [], messages: [] });
        return jsonResponse({});
      }),
    );

    if (scenario !== 'normal') {
      const path = resolveNotificationTargetPath(Role.Sales, 'sourcing.cn_results_submitted', {
        requestId: 'rfq-101',
      });
      expect(path).toBe('/app/staff/vn-intake/rfq-101?offers=1');
      renderAt(path!);
      if (scenario === 'journal') {
        const t = viLocale.vnIntake;
        await user.click(await screen.findByRole('button', { name: /Nhật ký.*2/ }));
        const dialog = within(await screen.findByRole('dialog'));
        expect(dialog.getAllByRole('listitem')[0]).toHaveTextContent('Customer answer');
        expect(dialog.getAllByRole('listitem')[1]).toHaveTextContent('Internal note');
        await user.click(dialog.getByRole('button', { name: t.addToSheet }));
        await dialog.findByText(t.alreadyAdded);
        expect(dialog.queryByRole('button', { name: t.addToSheet })).toBeNull();
        await user.keyboard('{Escape}');
        expect(await screen.findByText(t.pendingReview)).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: /Xem lời khách/ }));
        expect(await screen.findByRole('dialog')).toHaveTextContent('Customer answer');
        return;
      }
      if (scenario === 'sla') {
        const t = viLocale.vnIntake;
        const question = await screen.findByLabelText(t.questionLabel);
        const channels = screen.getByLabelText(t.contactChannelLabel);
        expect(
          within(channels)
            .getAllByRole('option')
            .map((opt) => opt.textContent),
        ).toEqual([t.channelZALO, t.channelPHONE]);
        const pause = screen.getByRole('button', { name: t.logAndPauseSlaAction });
        expect(pause).toBeDisabled();
        fireEvent.change(question, { target: { value: 'Công suất?' } });
        expect(pause).toBeDisabled();
        await user.click(screen.getByLabelText(t.confirmOutside));
        await user.click(pause);
        const resume = await screen.findByRole('button', { name: t.logAndResumeSlaAction });
        expect(resume).toBeDisabled();
        expect(logged).toHaveBeenCalledWith(
          expect.objectContaining({
            expectedVersion: createdIso,
            markWaitingCustomerInfo: true,
            manualContactConfirmed: true,
            channel: 'ZALO',
          }),
        );
        fireEvent.change(screen.getByLabelText(t.contactSummaryLabel), { target: { value: '5W' } });
        fireEvent.change(screen.getByLabelText(t.replyTime), {
          target: { value: '2026-12-25T09:30' },
        });
        await user.click(resume);
        await screen.findByRole('button', { name: t.logAndPauseSlaAction });
        expect(logged).toHaveBeenLastCalledWith(
          expect.objectContaining({
            expectedVersion: dueIso,
            replyAt: new Date('2026-12-25T09:30').toISOString(),
            resumeInReview: true,
          }),
        );
        return;
      }
      if (scenario === 'append') {
        const review = await screen.findByRole('button', {
          name: viLocale.buyer.rfq.reviewOptions,
        });
        const updated = await screen.findByText('Có cập nhật mới');
        expect(updated).toBeVisible();
        expect(updated.parentElement).toHaveTextContent('Đã gửi khách');
        await user.click(review);
        expect(await screen.findByRole('table')).toHaveTextContent('Đợt trước');
        await user.click(screen.getByRole('button', { name: 'Gửi thêm 1 phương án' }));
        await waitFor(() =>
          expect(published).toHaveBeenCalledWith({
            reviewed: true,
            previewVersion: 'test-preview',
            options: [expect.objectContaining({ quoteId: 'b' })],
          }),
        );
        return;
      }
      if (scenario === 'quoted') {
        await waitFor(() => expect(document.getElementById('rfq-options')).toBeInTheDocument());
        const pane = within(document.getElementById('rfq-options')!);
        const labels = viLocale.buyer.rfq;
        const choices = await pane.findAllByRole('checkbox');
        expect(choices[0]).toBeDisabled();
        await user.click(pane.getAllByRole('button', { name: viLocale.vnCompare.open })[1]);
        expect(pane.getByText('internal-batch-a')).not.toBeVisible();
        expect(pane.getByText('internal-batch-b')).toBeVisible();
        await user.click(pane.getByRole('button', { name: viLocale.vnCompare.open }));
        expect(pane.getByText('internal-batch-a')).toBeVisible();
        expect(pane.getByText('internal-batch-b')).not.toBeVisible();
        const opened = pane.getByText('internal-batch-a').closest('fieldset')!;
        expect(opened.querySelector('aside')).toHaveTextContent('private-wechat');
        const right = Array.from(opened.querySelectorAll('[data-side="preview"]'))
          .map((el) => el.textContent)
          .join(' ');
        for (const value of [
          'Công ty Ánh Sáng',
          'ISO 9001',
          '300 người',
          '2012',
          'Chiếu sáng',
          'Đèn LED',
          '110W',
        ])
          expect(right).toContain(value);
        expect(right).not.toMatch(/private-wechat|Factory|1688|internal-|Địa chỉ nội bộ|原名/);
        const prices = pane.getAllByLabelText(/Đơn giá gửi khách/);
        expect(prices).toHaveLength(2);
        for (const price of prices) {
          expect(price).toHaveValue('');
          fireEvent.change(price, { target: { value: '16' } });
        }
        for (const rate of pane.getAllByLabelText(/VND \/ CNY/))
          fireEvent.change(rate, { target: { value: '3500' } });
        for (const id of ['a', 'b']) {
          for (const [field, value] of Object.entries({
            leadTimeDays: '18',
            deliveryConditions: 'Giao tại cảng',
            paymentTerms: 'Trả trước',
            warrantyTerms: '30 tháng',
          }))
            fireEvent.change(pane.getByTestId(id + '-' + field), { target: { value } });
        }
        for (const index of [0, 1]) {
          if (index) await user.click(pane.getByRole('button', { name: viLocale.vnCompare.open }));
          const button = pane.getByRole('button', { name: viLocale.approval.save });
          expect(button).toBeDisabled();
          for (const check of within(button.closest('fieldset')!).getAllByRole('checkbox'))
            fireEvent.click(check);
          await user.click(button);
          await waitFor(() => expect(choices[index]).toBeChecked());
        }
        expect(published).not.toHaveBeenCalled();
        await user.click(choices[0]);
        expect(choices[0]).not.toBeChecked();
        expect(choices[1]).toBeChecked();
        await user.click(choices[0]);
        const review = () => user.click(pane.getByRole('button', { name: labels.reviewOptions }));
        await review();
        const preview = await pane.findByRole('table');
        expect(preview).toHaveTextContent('56.000');
        expect(preview).toHaveTextContent('30 tháng');
        expect(preview).toHaveTextContent('Trả trước');
        expect(preview).toHaveTextContent('广东');
        expect(preview).not.toHaveTextContent(
          /internal-batch|internal-only|Factory|11[.,]9281|1688/,
        );
        expect(within(preview).queryByRole('button')).toBeNull();
        await user.click(pane.getByRole('button', { name: viLocale.common.edit }));
        expect(prices[0]).toHaveValue('16');
        await review();
        expect(published).not.toHaveBeenCalled();
        await user.click(await pane.findByRole('button', { name: labels.publishOptions }));
        await waitFor(() =>
          expect(published).toHaveBeenCalledWith(
            expect.objectContaining({
              reviewed: true,
              previewVersion: 'test-preview',
              options: ['a', 'b'].map((quoteId) =>
                expect.objectContaining({
                  quoteId,
                  priceCny: '16',
                  exchangeRate: '3500',
                  mediaFileIds: [],
                }),
              ),
            }),
          ),
        );
        expect(published).toHaveBeenCalledTimes(1);
        return;
      }
      expect(
        await screen.findByText(
          scenario === 'linked' ? 'room-existing' : viLocale.staff.sales.roomMissing,
        ),
      ).toBeInTheDocument();
      return;
    }
    const { container } = renderAt('/app/staff/overview');
    await waitFor(() =>
      expect(screen.getByTestId('router-url')).toHaveTextContent('/app/staff/vn-intake'),
    );

    // 1. Queue renders with ticket CVC-RFQ-2026-0101
    expect(await screen.findByText('CVC-RFQ-2026-0101')).toBeInTheDocument();

    // 2. First claim receives 409 Conflict -> clear alert banner appears
    const claimBtn = screen.getByRole('button', { name: /Nhận xử lý phiếu|Claim Ticket/i });
    await user.click(claimBtn);
    expect(
      await screen.findAllByText(/Ticket already claimed by colleague Tran Thi B/i),
    ).not.toHaveLength(0);

    // 3. Open the 2-column processing workspace
    const openBtn = screen.getByRole('button', { name: /Mở xử lý phiếu|Open Workspace/i });
    await user.click(openBtn);

    // Left column shows immutable customer original PII (visible to VN staff)
    expect(await screen.findByText('0909888777')).toBeInTheDocument();
    expect(screen.getByText('Minh Phat Trading Co., Ltd')).toBeInTheDocument();

    expect(screen.queryByText(/¥48\.50/)).not.toBeInTheDocument();
    expect(screen.getAllByRole('tab')).toHaveLength(3);
    const titleInput = screen.getByRole('textbox', {
      name: /Tên sản phẩm chuẩn hóa|Normalized product/i,
    });
    const product = within(titleInput.closest('section')!);
    const editButton = () => product.getByRole('button', { name: viLocale.vnIntake.editGroup });
    expect(titleInput).toBeDisabled();
    await user.click(editButton());
    expect(titleInput).toBeEnabled();
    expect(screen.getByLabelText(viLocale.vnIntake.normUnitLabel)).toBeDisabled();
    fireEvent.change(titleInput, { target: { value: 'Discard draft' } });
    await user.click(product.getByRole('button', { name: viLocale.common.cancel }));
    expect(titleInput).toHaveValue('Solar LED Floodlight 100W IP66 Aluminum');
    await user.click(editButton());
    fireEvent.change(titleInput, { target: { value: 'LED K21' } });
    await user.click(screen.getByRole('tab', { name: /Trao đổi nội bộ.*0/ }));
    expect(screen.getByText('E27?')).toBeVisible();
    await user.click(screen.getByRole('tab', { name: viLocale.vnIntake.optionsTab }));
    expect(screen.getByText(viLocale.vnIntake.noOptions)).toBeVisible();
    await user.click(screen.getByRole('tab', { name: viLocale.vnIntake.requestTab }));
    expect(titleInput).toHaveValue('LED K21');

    // Dispatch button MUST be disabled before 5/5 checklist items & CN team are selected
    const dispatchBtn = screen.getByRole('button', {
      name: /Xuất phiếu song ngữ & Gửi sang Đội Trung Quốc|Export Bilingual Sheet/i,
    });
    expect(dispatchBtn).toBeDisabled();

    // Select confirmed category -> auto-maps target CN team to CN01
    const categorySelect = screen.getByLabelText(/Ngành hàng xác nhận|Confirmed category/i);
    await user.selectOptions(categorySelect, 'cat-lighting');
    const cnTeamSelect = screen.getByLabelText(
      /Đội tìm nguồn Trung Quốc nhận phiếu|Target China sourcing team/i,
    ) as HTMLSelectElement;
    expect(cnTeamSelect.value).toBe('CN01');
    await user.selectOptions(categorySelect, 'cat-unassigned');
    expect(cnTeamSelect.value).toBe('');
    await user.selectOptions(categorySelect, 'cat-lighting');
    expect(cnTeamSelect.value).toBe('CN01');

    const confirm = vi
      .spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    await user.selectOptions(cnTeamSelect, 'CN02');
    expect(cnTeamSelect.value).toBe('CN01');
    await user.selectOptions(cnTeamSelect, 'CN02');
    expect(cnTeamSelect.value).toBe('CN02');
    confirm.mockRestore();
    await user.selectOptions(categorySelect, 'cat-unassigned');
    await user.selectOptions(categorySelect, 'cat-lighting');
    await user.click(product.getByRole('button', { name: viLocale.vnIntake.saveGroup }));
    await waitFor(() => expect(editButton()).toBeEnabled());
    expect(titleInput).toBeDisabled();
    // Check only 3/5 items -> dispatch button still disabled
    const checkboxes = screen.getAllByRole('checkbox', { name: /^[1-5]\. Đã/ });
    expect(checkboxes.length).toBe(5);
    await user.click(checkboxes[0]);
    await user.click(checkboxes[1]);
    await user.click(checkboxes[2]);
    for (const item of checkboxes.slice(0, 3)) expect(item).toBeChecked();
    await user.click(checkboxes[2]);
    expect(checkboxes[2]).not.toBeChecked();
    expect(checkboxes[1]).toBeChecked();
    await user.click(checkboxes[2]);
    expect(dispatchBtn).toBeDisabled();

    // The privacy confirmation is mandatory even when all files stay internal.
    await user.click(checkboxes[3]);
    expect(dispatchBtn).toBeDisabled();
    await user.click(checkboxes[4]);
    await waitFor(() => expect(dispatchBtn).not.toBeDisabled());

    // Dispatch to China -> Bilingual Handoff Modal opens with customer PII stripped!
    await user.click(dispatchBtn);
    const confirmDialog = await screen.findByRole('dialog');
    expect(confirmDialog).toHaveTextContent('Lighting & Electrical');
    expect(confirmDialog).toHaveTextContent('Số tệp chia sẻ với đội TQ · 0');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Xác nhận gửi' }));
    await screen.findByText('HANDOFF-CVC-RFQ-2026-0101');
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('HANDOFF-CVC-RFQ-2026-0101');
    expect(dialog.textContent).toContain('CN01');
    expect(dialog.textContent).not.toContain('0909888777');
    expect(dialog.textContent).not.toContain('minhphat_vip');
    expect(dialog.textContent).not.toContain('ceo@minhphat.vn');
    expect(dialog.textContent).not.toContain('Minh Phat Trading Co., Ltd');

    // Accessibility check (axe-core)
    const axeResults = await axe.run(container);
    expect(axeResults.violations).toEqual([]);
  }
});
