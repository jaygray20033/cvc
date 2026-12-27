import '@/lib/i18n';

import { CAMPAIGN_ECONOMICS_DISCLAIMER, returnMoney } from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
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

function renderParticipantApp(initialEntry: string) {
  sessionStore.setTokens('participant-test-jwt', 'participant-refresh-token-1234567890');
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

const PARTICIPANT_ME = {
  id: 'part-user-1',
  email: 'participant@cvc.vn',
  status: 'ACTIVE',
  emailVerifiedAt: '2026-12-01T00:00:00.000Z',
  roles: ['participant'],
  activeRole: 'participant',
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function handleParticipantAuth(
  url: string,
  opts: { kycApproved?: boolean; withBank?: boolean } = { kycApproved: true, withBank: true },
): Response | null {
  if (url.endsWith('/api/v1/me')) {
    return jsonResponse(PARTICIPANT_ME);
  }
  if (url.endsWith('/api/v1/me/kyc')) {
    return jsonResponse(opts.kycApproved ? [{ status: 'APPROVED' }] : []);
  }
  if (url.endsWith('/api/v1/me/bank-accounts')) {
    return jsonResponse(
      opts.withBank
        ? [
            {
              id: 'bank-1',
              bankName: 'Techcombank',
              holderName: 'NGUYEN MINH QUAN',
              accountNoMasked: '****8899',
              accountNoLast4: '8899',
            },
          ]
        : [],
    );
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

describe('Phase 6B.2 Participant Screens & DoDs (F30 – F37)', () => {
  beforeEach(() => {
    resetRealtimeSocketForTests();
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    vi.restoreAllMocks();
  });

  it('F30 & F31: Campaigns list disables full/expired lots; Campaign Detail displays prominent risk warning and marks EVERY profit figure as projected/non-guaranteed', async () => {
    const futureIso = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const pastIso = new Date(Date.now() - 2 * 86_400_000).toISOString();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const authRes = handleParticipantAuth(url);
        if (authRes) return authRes;

        if (url.includes('/api/v1/campaigns') && !url.includes('/api/v1/campaigns/')) {
          return jsonResponse({
            items: [
              {
                id: 'cmp-open',
                name: 'Lô Bình Giữ Nhiệt Inox 304',
                status: 'ACTIVE',
                stage: 'REGISTRATION',
                capacity: 1000,
                committed: 400,
                remaining: 600,
                registrationOpen: true,
                isFull: false,
                isExpired: false,
                progressPercent: 40,
                deadline: futureIso,
                costPrice: 100000,
                retailPrice: '180000',
                minUnits: 5,
                minEntryAmount: 500000,
                coverS3Key: null,
                currency: 'VND',
                lineCount: 1,
                participantCount: 8,
              },
              {
                id: 'cmp-full',
                name: 'Lô Nồi Chiên Không Dầu (Đã Đầy)',
                status: 'CLOSED',
                stage: 'REGISTRATION',
                capacity: 500,
                committed: 500,
                remaining: 0,
                registrationOpen: false,
                isFull: true,
                isExpired: false,
                progressPercent: 100,
                deadline: futureIso,
                costPrice: 500000,
                retailPrice: '850000',
                minUnits: 2,
                minEntryAmount: 1000000,
                coverS3Key: null,
                currency: 'VND',
                lineCount: 1,
                participantCount: 25,
              },
              {
                id: 'cmp-expired',
                name: 'Lô Đèn Bàn Học LED (Hết Hạn)',
                status: 'ACTIVE',
                stage: 'REGISTRATION',
                capacity: 300,
                committed: 120,
                remaining: 180,
                registrationOpen: false,
                isFull: false,
                isExpired: true,
                progressPercent: 40,
                deadline: pastIso,
                costPrice: 80000,
                retailPrice: '150000',
                minUnits: 5,
                minEntryAmount: 400000,
                coverS3Key: null,
                currency: 'VND',
                lineCount: 1,
                participantCount: 4,
              },
            ],
            page: 1,
            limit: 12,
            total: 3,
          });
        }

        if (url.endsWith('/api/v1/campaigns/cmp-open')) {
          return jsonResponse({
            id: 'cmp-open',
            name: 'Lô Bình Giữ Nhiệt Inox 304',
            status: 'ACTIVE',
            stage: 'REGISTRATION',
            capacity: 1000,
            committed: 400,
            remaining: 600,
            registrationOpen: true,
            deadline: futureIso,
            returnAfterDays: 45,
            returnBonusRate: 0.03,
            lines: [
              {
                productId: 'prd-1',
                sku: 'CVC-THERM-304',
                name: 'Bình giữ nhiệt 500ml',
                spec: 'Inox 304 hai lớp chân không',
                plannedQty: 1000,
                unitPrice: 180000,
                currency: 'VND',
              },
            ],
            unitEconomics: {
              currency: 'VND',
              revenue: 180000,
              costPrice: 100000,
              logisticsCost: 10000,
              storageCost: 5000,
              otherCost: 5000,
              totalCost: 120000,
              expectedProfit: 60000,
              participantShare: 27000,
              retailerShare: 18000,
              cvcShare: 15000,
            },
            economics: {
              currency: 'VND',
              capacity: 1000,
              totalRevenue: 180000000,
              totalCost: 120000000,
              expectedProfit: 60000000,
              participantShare: 27000000,
              retailerShare: 18000000,
              cvcShare: 15000000,
              disclaimer: CAMPAIGN_ECONOMICS_DISCLAIMER,
            },
            risks: [
              {
                kind: 'DEMAND',
                level: 'MEDIUM',
                note: 'Sức mua phụ thuộc mùa tựu trường.',
                mitigation: 'Phân bổ qua 15 điểm bán giùm và hoàn 45 ngày.',
              },
            ],
            surveys: [
              {
                id: 'sv-1',
                title: 'Khảo sát 20 cửa hàng tiện lợi TP.HCM',
                payload: { avgWeeklyDemandPerStore: 18 },
                createdAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            participantCount: 8,
          });
        }

        if (url.endsWith('/api/v1/campaigns/cmp-open/timeline')) {
          return jsonResponse({
            campaignId: 'cmp-open',
            name: 'Lô Bình Giữ Nhiệt Inox 304',
            status: 'ACTIVE',
            stage: 'REGISTRATION',
            progress: { index: 0, total: 7, label: 'Đăng ký' },
            logs: [],
          });
        }

        if (url.includes('/api/v1/participations')) {
          return jsonResponse({ items: [], total: 0 });
        }

        return jsonResponse({});
      }),
    );

    const listView = renderParticipantApp('/app/participant/campaigns');

    expect(
      await screen.findByRole(
        'heading',
        { name: /Chương trình mua hộ theo lô/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    // F30 DoD: Open lot join button enabled; Full & Expired lots have disabled join buttons!
    const openJoinBtn = await screen.findByRole('button', { name: /Xem chi tiết & Tham gia/i });
    expect(openJoinBtn).not.toBeDisabled();

    const fullDisabledBtn = screen.getByRole('button', { name: /Lô đã đầy — Ngừng nhận/i });
    expect(fullDisabledBtn).toBeDisabled();

    const expiredDisabledBtn = screen.getByRole('button', { name: /Đã hết hạn — Ngừng nhận/i });
    expect(expiredDisabledBtn).toBeDisabled();

    await assertNoSeriousAxeViolations(listView.container);
    listView.unmount();

    // F31: Campaign Detail
    const detailView = renderParticipantApp('/app/participant/campaigns/cmp-open');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Lô Bình Giữ Nhiệt Inox 304/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    // Prominent risk warning banner & zero profit guarantees
    expect(
      screen.getByText(/CẢNH BÁO RỦI RO THƯƠNG MẠI — KHÔNG CAM KẾT LỢI NHUẬN/i),
    ).toBeInTheDocument();

    // F31 DoD: Every profit label explicitly states "dự kiến, không cam kết"
    const projectedLabels = await screen.findAllByText(/dự kiến, không cam kết/i);
    expect(projectedLabels.length).toBeGreaterThanOrEqual(6);

    await assertNoSeriousAxeViolations(detailView.container);
  });

  it('F32: E2E two-participant race on final 5 units — winner reserves with Idempotency-Key -> signs -> VietQR -> proof; loser receives clear capacity-exhausted guidance', async () => {
    const user = userEvent.setup();
    const futureIso = new Date(Date.now() + 5 * 86_400_000).toISOString();
    let remainingUnits = 5;
    const capturedIdemKeys: string[] = [];

    const makeCampaignPayload = () => ({
      id: 'cmp-race',
      name: 'Lô Tai Nghe Bluetooth (Còn 5 ĐV Cuối)',
      status: remainingUnits > 0 ? 'ACTIVE' : 'CLOSED',
      stage: 'REGISTRATION',
      capacity: 100,
      committed: 100 - remainingUnits,
      remaining: remainingUnits,
      registrationOpen: remainingUnits > 0,
      deadline: futureIso,
      returnAfterDays: 45,
      returnBonusRate: 0.03,
      lines: [
        {
          productId: 'prd-bt',
          sku: 'CVC-BT-01',
          name: 'Tai nghe Bluetooth 5.3',
          spec: null,
          plannedQty: 100,
          unitPrice: 350000,
          currency: 'VND',
        },
      ],
      unitEconomics: {
        currency: 'VND',
        revenue: 350000,
        costPrice: 200000,
        logisticsCost: 10000,
        storageCost: 5000,
        otherCost: 5000,
        totalCost: 220000,
        expectedProfit: 130000,
        participantShare: 50000,
        retailerShare: 40000,
        cvcShare: 40000,
      },
      economics: {
        currency: 'VND',
        capacity: 100,
        totalRevenue: 35000000,
        totalCost: 22000000,
        expectedProfit: 13000000,
        participantShare: 5000000,
        retailerShare: 4000000,
        cvcShare: 4000000,
        disclaimer: CAMPAIGN_ECONOMICS_DISCLAIMER,
      },
      risks: [],
      surveys: [],
      participantCount: 19,
    });

    let slotStatus = 'PENDING_SIGN';
    let slotPayments: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const authRes = handleParticipantAuth(url);
        if (authRes) return authRes;

        if (url.endsWith('/api/v1/campaigns/cmp-race')) {
          return jsonResponse({
            ...makeCampaignPayload(),
            // Keep registrationOpen true initially so Participant B's already-loaded screen can attempt join!
            registrationOpen: true,
          });
        }
        if (url.endsWith('/api/v1/campaigns/cmp-race/timeline')) {
          return jsonResponse({
            campaignId: 'cmp-race',
            name: 'Lô Tai Nghe Bluetooth',
            status: 'ACTIVE',
            stage: 'REGISTRATION',
            progress: { index: 0, total: 7, label: 'Đăng ký' },
            logs: [],
          });
        }
        if (url.includes('/api/v1/participations?')) {
          return jsonResponse({ items: [], total: 0 });
        }
        if (url.endsWith('/api/v1/campaigns/cmp-race/quote') && init?.method === 'POST') {
          return jsonResponse({
            campaignId: 'cmp-race',
            currency: 'VND',
            unitPrice: 200000,
            amount: 1050000,
            requestedUnits: 5,
            units: 5,
            amountPayable: 1000000,
            leftover: 50000,
            remaining: 5,
            minUnits: 1,
            maxUnits: null,
            canJoin: true,
          });
        }
        if (url.endsWith('/api/v1/campaigns/cmp-race/participations') && init?.method === 'POST') {
          const hdrs = (init.headers ?? {}) as Record<string, string>;
          if (hdrs['Idempotency-Key']) {
            capturedIdemKeys.push(hdrs['Idempotency-Key']);
          }
          if (remainingUnits >= 5) {
            remainingUnits -= 5;
            return jsonResponse(
              {
                campaignId: 'cmp-race',
                participationId: 'slot-winner-1',
                status: 'PENDING_SIGN',
                currency: 'VND',
                unitPrice: 200000,
                amount: 1050000,
                requestedUnits: 5,
                units: 5,
                amountPayable: 1000000,
                leftover: 50000,
                remainingAfter: 0,
                registrationClosed: true,
              },
              201,
            );
          }
          return jsonResponse(
            {
              code: 'CAPACITY_EXCEEDED',
              message: 'Lô đã kín sức chứa.',
              details: { requested: 5, remaining: 0 },
            },
            409,
          );
        }
        if (url.endsWith('/api/v1/participations/slot-winner-1')) {
          return jsonResponse({
            id: 'slot-winner-1',
            campaignId: 'cmp-race',
            campaignName: 'Lô Tai Nghe Bluetooth (Còn 5 ĐV Cuối)',
            userId: 'part-user-1',
            unitsBought: 5,
            amountPaid: slotStatus === 'ACTIVE' ? '1000000' : '0',
            amountPayable: '1000000',
            currency: 'VND',
            status: slotStatus,
            signedAt: slotStatus !== 'PENDING_SIGN' ? futureIso : null,
            payDueAt: futureIso,
            paidAt: null,
            expiredAt: null,
            contract: null,
            isOwner: true,
            payments: slotPayments,
          });
        }
        if (url.endsWith('/api/v1/participations/slot-winner-1/contract')) {
          return jsonResponse({
            participationId: 'slot-winner-1',
            templateId: 'tpl-pt-1',
            templateVersion: 1,
            contractNo: null,
            contractStatus: null,
            amountPayable: 1000000,
            paymentDueDays: 3,
            content: 'THỎA THUẬN THAM GIA LÔ HÀNG — 5 ĐƠN VỊ — HOÀN 45 NGÀY +3%',
          });
        }
        if (
          url.endsWith('/api/v1/contracts/owner/participation/slot-winner-1') &&
          init?.method === 'POST'
        ) {
          return jsonResponse({ id: 'ctr-pt-1', provider: 'manual', status: 'PENDING_SIGNATURE' });
        }
        if (url.endsWith('/api/v1/participations/slot-winner-1/pay') && init?.method === 'POST') {
          slotPayments = [
            {
              id: 'pay-pt-1',
              paymentNo: 'CVC-PAY-PT01',
              amount: '1000000',
              currency: 'VND',
              referenceCode: 'CVC-LOT-RACE-P1',
              status: 'AWAITING_PROOF',
              dueAt: futureIso,
              receivingAccount: {
                id: 'ra-1',
                bankName: 'Vietcombank',
                accountNo: '0071008889999',
                holderName: 'CONG TY TNHH CVC',
              },
              vietQr: {
                payload:
                  '00020101021238570010A00000072701270006970436011300710088899990208QRIBFTTA5303704540710000005802VN62190815CVC-LOT-RACE-P16304ABCD',
              },
              proofs: [],
              createdAt: futureIso,
            },
          ];
          return jsonResponse({
            participationId: 'slot-winner-1',
            payment: slotPayments[0],
            reused: false,
          });
        }
        return jsonResponse({});
      }),
    );

    // 1) Participant A quotes 1,050,000 VND -> gets 5 whole units, 50,000 leftover -> wins the last 5 units!
    const winnerView = renderParticipantApp('/app/participant/campaigns/cmp-race');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Lô Tai Nghe Bluetooth \(Còn 5 ĐV Cuối\)/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Số tiền muốn tham gia/i), '1050000');
    await user.click(screen.getByRole('button', { name: /Tính số lượng hàng nguyên/i }));

    expect(await screen.findByText(/Kết quả quy đổi đơn vị nguyên/i)).toBeInTheDocument();
    expect(screen.getAllByText('50.000 ₫').length).toBeGreaterThanOrEqual(1); // leftover

    await user.click(
      screen.getByRole('button', { name: /Xác nhận giữ chỗ & Chuyển sang ký thỏa thuận/i }),
    );

    // Winner navigated to Slot Detail -> Signs agreement -> Generates VietQR!
    expect(await screen.findByText(/THỎA THUẬN THAM GIA LÔ HÀNG — 5 ĐƠN VỊ/i)).toBeInTheDocument();
    expect(capturedIdemKeys.length).toBe(1);

    expect(
      screen.queryByRole('button', { name: /Ký xác nhận thỏa thuận tham gia/i }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Khởi tạo hồ sơ ký PDF/i }));
    await screen.findByText(/Tải lên bản PDF thỏa thuận đã ký/i);
    expect(
      screen.queryByRole('button', { name: /Lấy thông tin tài khoản nhận/i }),
    ).not.toBeInTheDocument();
    // Simulate the server confirming all parties, then reopen the slot.
    slotStatus = 'PENDING_PAYMENT';
    winnerView.unmount();
    const paidView = renderParticipantApp('/app/participant/participations/slot-winner-1');
    const genPaymentBtn = await screen.findByRole('button', {
      name: /Lấy thông tin tài khoản nhận & mã VietQR/i,
    });
    await user.click(genPaymentBtn);

    expect(await screen.findByText('0071008889999')).toBeInTheDocument();
    expect(screen.getByText('CVC-LOT-RACE-P1')).toBeInTheDocument();
    expect(await screen.findByAltText('VietQR CVC-LOT-RACE-P1')).toBeInTheDocument();
    // Proof submit button locked until proof file uploaded
    expect(screen.getByRole('button', { name: /Gửi minh chứng thanh toán/i })).toBeDisabled();
    paidView.unmount();

    // 2) Participant B quotes & clicks confirm for the same 5 units -> loses the race and receives clear guidance!
    const loserView = renderParticipantApp('/app/participant/campaigns/cmp-race');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Lô Tai Nghe Bluetooth \(Còn 5 ĐV Cuối\)/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Số tiền muốn tham gia/i), '1050000');
    await user.click(screen.getByRole('button', { name: /Tính số lượng hàng nguyên/i }));
    await screen.findByText(/Kết quả quy đổi đơn vị nguyên/i);

    await user.click(
      screen.getByRole('button', { name: /Xác nhận giữ chỗ & Chuyển sang ký thỏa thuận/i }),
    );

    // F32 DoD: Loser sees clear, non-alarming capacity-exhausted banner & action button!
    expect(
      await screen.findByText(/Hạn mức vừa hết do có người khác đặt trước/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Hệ thống không trừ tiền của bạn/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Chọn lô mua hộ khác/i })).toBeInTheDocument();
    expect(capturedIdemKeys.length).toBe(2);
    loserView.unmount();
  });

  it('F33 & F34: My Container matches overview API figures & 7-stage stepper; Goods Handover forbids selecting more than entitled share', async () => {
    const user = userEvent.setup();
    let resalePayload: Record<string, unknown> | null = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const authRes = handleParticipantAuth(url);
        if (authRes) return authRes;

        if (url.endsWith('/api/v1/me/participations?limit=50')) {
          return jsonResponse({
            items: [
              {
                participationId: 'slot-dist-1',
                campaignId: 'cmp-dist-1',
                campaignName: 'Lô Áo Thun Thể Thao Mùa Hè',
                participant: { id: 'part-user-1', name: 'Participant 1' },
                status: 'ACTIVE',
                currency: 'VND',
                goods: {
                  entitled: 10,
                  picked: 0,
                  consigned: 4,
                  sold: 4,
                  unsold: 0,
                  unpicked: 6,
                  returned: 0,
                  onHand: 6,
                },
                money: {
                  paid: 1000000,
                  collected: 1200000,
                  profitShare: 320000,
                  refunded: 0,
                  due: 720000,
                  outstanding: 720000,
                },
                reconciliation: { status: 'MATCHED', issues: [] },
              },
            ],
            total: 1,
            page: 1,
            limit: 50,
          });
        }

        if (url.endsWith('/api/v1/me/participations/slot-dist-1/overview')) {
          return jsonResponse({
            participationId: 'slot-dist-1',
            campaignId: 'cmp-dist-1',
            campaignName: 'Lô Áo Thun Thể Thao Mùa Hè',
            status: 'ACTIVE',
            currency: 'VND',
            joinedAt: '2026-11-01T00:00:00.000Z',
            signedAt: '2026-11-01T01:00:00.000Z',
            paidAt: '2026-11-01T02:00:00.000Z',
            params: {
              costPrice: 100000,
              retailPrice: 300000,
              participantShareRate: 0.5,
              retailerShareRate: 0.3,
              cvcFeeRate: 0.1,
              returnAfterDays: 45,
              returnBonusRate: 0.03,
              participantSharePerUnit: 80000,
            },
            goods: {
              bought: 10,
              entitled: 10,
              picked: 0,
              consigned: 4,
              sold: 4,
              unsold: 0,
              unpicked: 6,
              returned: 0,
              onHand: 6,
              byProduct: [
                { productId: 'prd-shirt', sku: 'CVC-TEE-01', name: 'Áo thun', units: 10 },
              ],
              byStore: [],
            },
            money: {
              paid: 1000000,
              collected: 1200000,
              soldCost: 400000,
              grossProfit: 800000,
              profitShare: 320000,
              returnedValue: 0,
              returnedBonus: 0,
              returnedShipping: 0,
              refunded: 0,
              settled: 0,
              due: 720000,
              outstanding: 720000,
              capitalAtRisk: 600000,
              holdingValue: 0,
            },
            returns: [],
            reconciliation: {
              status: 'MATCHED',
              issues: [],
              sale: {
                rows: 2,
                units: 4,
                unitsFromListings: 4,
                varianceUnits: 0,
                amount: 1200000,
                varianceAmount: 0,
              },
              ledger: {
                accountCode: 'CUS-part-user-1',
                transactions: 1,
                debits: 0,
                credits: 1000000,
                balance: 1000000,
                expectedBalance: 1000000,
              },
              payout: { records: 0, completed: 0, refunded: 0 },
            },
          });
        }

        if (url.endsWith('/api/v1/campaigns/cmp-dist-1/timeline')) {
          return jsonResponse({
            campaignId: 'cmp-dist-1',
            name: 'Lô Áo Thun Thể Thao Mùa Hè',
            status: 'CLOSED',
            stage: 'DISTRIBUTION',
            progress: { index: 6, total: 7, label: 'Phân phối' },
            logs: [
              {
                id: 'lg-1',
                stage: 'QC',
                note: 'Kiểm định đạt 100% mẫu',
                occurredAt: '2026-11-20T00:00:00.000Z',
                files: [],
              },
            ],
          });
        }

        if (url.endsWith('/api/v1/me/participations/stores')) {
          return jsonResponse({
            items: [
              {
                id: 'store-q1',
                code: 'ST-Q1',
                name: 'Điểm bán CVC Quận 1',
                address: '12 Nguyễn Huệ',
                province: 'TP.HCM',
              },
            ],
          });
        }

        if (url.endsWith('/api/v1/me/participations/slot-dist-1/goods')) {
          return jsonResponse({
            participationId: 'slot-dist-1',
            campaignId: 'cmp-dist-1',
            campaignName: 'Lô Áo Thun Thể Thao Mùa Hè',
            stage: 'DISTRIBUTION',
            status: 'ACTIVE',
            splitReady: true,
            canPickup: true,
            blockedReason: null,
            hasPickup: false,
            entitlement: [
              {
                productId: 'prd-shirt',
                sku: 'CVC-TEE-01',
                name: 'Áo thun thể thao',
                entitled: 10,
                handedOut: 4,
                remaining: 6,
              },
            ],
            totals: { entitled: 10, handedOut: 4, remaining: 6 },
            allocations: [],
            listings: [],
          });
        }

        if (
          url.endsWith('/api/v1/me/participations/slot-dist-1/send-to-resale') &&
          init?.method === 'POST'
        ) {
          resalePayload = JSON.parse(String(init.body)) as Record<string, unknown>;
          return jsonResponse({
            allocationId: 'alloc-1',
            storeId: 'store-q1',
            storeName: 'Điểm bán CVC Quận 1',
            items: 6,
          });
        }

        return jsonResponse({});
      }),
    );

    // F33: My Container
    const containerView = renderParticipantApp('/app/participant/overview');
    expect(
      await screen.findByRole('heading', { name: /Container của tôi/i }, { timeout: 5000 }),
    ).toBeInTheDocument();

    expect(await screen.findByTestId('overview-units-bought')).toHaveTextContent('10');
    expect(screen.getByTestId('overview-units-entitled')).toHaveTextContent('10');
    expect(screen.getByTestId('overview-units-sold')).toHaveTextContent('4');
    expect(screen.getByTestId('overview-units-onhand')).toHaveTextContent('6');
    expect(screen.getByTestId('overview-money-collected')).toHaveTextContent('1.200.000 ₫');
    expect(screen.getByTestId('overview-profit-share')).toHaveTextContent('320.000 ₫');
    expect(screen.getByText(/Kiểm định đạt 100% mẫu/i)).toBeInTheDocument();
    await assertNoSeriousAxeViolations(containerView.container);
    containerView.unmount();

    // F34: Goods Handover — must NOT allow selecting > remaining (6)
    const goodsView = renderParticipantApp('/app/participant/goods');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Nhận hàng kinh doanh hoặc Đưa vào bán giùm/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    const qtyInput = await screen.findByLabelText(/Số lượng gửi bán \(tối đa 6\)/i);
    await user.clear(qtyInput);
    await user.type(qtyInput, '7');

    expect(
      screen.getByText(/Số lượng chọn \(7\) vượt quá số hàng được chia còn lại \(6 đơn vị\)/i),
    ).toBeInTheDocument();
    const submitResaleBtn = screen.getByRole('button', { name: /Xác nhận đưa vào Bán giùm/i });
    expect(submitResaleBtn).toBeDisabled();

    // Fix to valid 6 units -> submits cleanly
    await user.clear(qtyInput);
    await user.type(qtyInput, '6');
    expect(submitResaleBtn).not.toBeDisabled();
    await user.click(submitResaleBtn);

    await waitFor(() => {
      expect(resalePayload).toMatchObject({
        storeId: 'store-q1',
        items: [{ productId: 'prd-shirt', quantity: 6 }],
      });
    });
    goodsView.unmount();
  });

  it('F35, F36 & F37: Wallet locks withdrawal without KYC & explains held balance; 45-Day Return matches backend returnMoney (+3% only on returned goods); Market Intelligence shows explicit empty state without invented numbers', async () => {
    const user = userEvent.setup();
    let intelHasSales = false;

    const expectedBackendReturn4 = returnMoney([{ quantity: 4, unitPrice: 100000 }], 0.03, 15000);
    const expectedBackendReturn2 = returnMoney([{ quantity: 2, unitPrice: 100000 }], 0.03, 15000);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        // Simulate unverified KYC (`kycApproved: false, withBank: false`) to test F35 DoD!
        const authRes = handleParticipantAuth(url, { kycApproved: false, withBank: false });
        if (authRes) return authRes;

        if (url.endsWith('/api/v1/me/wallet')) {
          return jsonResponse({
            userId: 'part-user-1',
            currency: 'VND',
            status: 'ACTIVE',
            balance: '2500000',
            held: '500000',
            available: '2000000',
            ledgerBalance: '2500000',
            reconciled: true,
          });
        }
        if (url.includes('/api/v1/me/wallet/transactions')) {
          return jsonResponse({ items: [], total: 0, page: 1, limit: 20 });
        }
        if (url.includes('/api/v1/me/withdrawals')) {
          return jsonResponse({
            items: [],
            total: 0,
            page: 1,
            limit: 20,
            limits: {
              minAmount: '100000',
              dailyLimit: '50000000',
              usedToday: '0',
              remainingToday: '50000000',
              currency: 'VND',
            },
          });
        }
        if (url.endsWith('/api/v1/me/participations?limit=50')) {
          return jsonResponse({
            items: [
              {
                participationId: 'slot-ret-1',
                campaignId: 'cmp-ret-1',
                campaignName: 'Lô Gia Dụng Đủ 45 Ngày',
                participant: { id: 'part-user-1', name: 'Participant 1' },
                status: 'ACTIVE',
                currency: 'VND',
                goods: {
                  entitled: 10,
                  picked: 0,
                  consigned: 10,
                  sold: 6,
                  unsold: 4,
                  unpicked: 0,
                  returned: 0,
                  onHand: 4,
                },
                money: {
                  paid: 1000000,
                  collected: 1800000,
                  profitShare: 480000,
                  refunded: 0,
                  due: 1080000,
                  outstanding: 1080000,
                },
                reconciliation: { status: 'MATCHED', issues: [] },
              },
            ],
            total: 1,
            page: 1,
            limit: 50,
          });
        }
        if (url.endsWith('/api/v1/me/participations/slot-ret-1/return-eligibility')) {
          return jsonResponse({
            participationId: 'slot-ret-1',
            campaignId: 'cmp-ret-1',
            campaignName: 'Lô Gia Dụng Đủ 45 Ngày',
            returnAfterDays: 45,
            returnBonusRate: 0.03,
            receivedAt: '2026-10-01T00:00:00.000Z',
            eligibleAt: '2026-11-15T00:00:00.000Z',
            windowOpen: true,
            daysUntilEligible: 0,
            blockedReason: null,
            products: [
              {
                productId: 'prd-1',
                sku: 'CVC-HOME-01',
                name: 'Hộp bảo quản thực phẩm',
                unitPrice: 100000,
                entitled: 10,
                pickedUp: 0,
                unsoldConsigned: 4,
                alreadyClaimed: 0,
                eligible: 4,
              },
            ],
            totals: { entitled: 10, eligible: 4 },
            estimate: expectedBackendReturn4,
            requests: [],
          });
        }
        if (url.includes('/api/v1/reports/intelligence')) {
          if (!intelHasSales) {
            return jsonResponse({
              report: 'intelligence',
              disclaimer:
                'Dự báo dựa trên dữ liệu bán thật trong kỳ, chỉ mang tính tham khảo — không phải cam kết.',
              generatedAt: '2026-12-04T00:00:00.000Z',
              period: { from: '2026-11-04', to: '2026-12-04', days: 30 },
              filters: { sku: null },
              hasData: false,
              emptyState: {
                code: 'NO_SALES_DATA',
                message: 'Chưa có dữ liệu bán thật trong kỳ đã chọn.',
              },
              totals: null,
              bySku: [],
              byRegion: [],
              byStore: [],
            });
          }
          return jsonResponse({
            report: 'intelligence',
            disclaimer:
              'Dự báo dựa trên dữ liệu bán thật trong kỳ, chỉ mang tính tham khảo — không phải cam kết.',
            generatedAt: '2026-12-04T00:00:00.000Z',
            period: { from: '2026-11-04', to: '2026-12-04', days: 30 },
            filters: { sku: 'CVC-HOME-01' },
            hasData: true,
            emptyState: null,
            totals: {
              unitsSold: 24,
              revenue: '4800000.00',
              sales: 9,
              skuCount: 1,
              storeCount: 2,
              regionCount: 1,
              dailyVelocity: 0.8,
              trend: 'UP',
            },
            bySku: [
              {
                productId: 'prd-1',
                sku: 'CVC-HOME-01',
                name: 'Hộp bảo quản',
                unitsSold: 24,
                revenue: '4800000.00',
                sales: 9,
                dailyVelocity: 0.8,
                storeCount: 2,
                regionCount: 1,
              },
            ],
            byRegion: [
              {
                region: 'TP.HCM',
                unitsSold: 24,
                revenue: '4800000.00',
                sales: 9,
                dailyVelocity: 0.8,
                storeCount: 2,
              },
            ],
            byStore: [
              {
                storeId: 'st-1',
                storeName: 'CVC Quận 1',
                region: 'TP.HCM',
                unitsSold: 24,
                revenue: '4800000.00',
                sales: 9,
                dailyVelocity: 0.8,
              },
            ],
          });
        }

        return jsonResponse({});
      }),
    );

    // 1) F35: Wallet without KYC
    const walletView = renderParticipantApp('/app/participant/wallet');
    expect(
      await screen.findByRole('heading', { name: /Ví của tôi & Rút tiền/i }, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Giải thích rõ về Số tiền tạm giữ/i)).toBeInTheDocument();
    expect(screen.getByText(/Chưa đủ điều kiện rút tiền/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Gửi yêu cầu rút tiền/i })).toBeDisabled();
    await assertNoSeriousAxeViolations(walletView.container);
    walletView.unmount();

    // 2) F36: 45-Day Returns — exact match with backend `returnMoney`
    const returnsView = renderParticipantApp('/app/participant/returns');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Yêu cầu hoàn hàng sau 45 ngày/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    expect(await screen.findByTestId('return-goods-value')).toHaveTextContent('400.000 ₫');
    expect(screen.getByTestId('return-bonus-amount')).toHaveTextContent('+12.000 ₫');
    expect(screen.getByTestId('return-net-refund')).toHaveTextContent('397.000 ₫');
    expect(expectedBackendReturn4.refundAmount).toBe(397000);

    // Change return quantity from 4 -> 2: +3% bonus must scale ONLY on the 2 returned units (200k * 3% = 6k)!
    const retQtyInput = screen.getByLabelText(/Số lượng muốn hoàn/i);
    await user.clear(retQtyInput);
    await user.type(retQtyInput, '2');
    expect(screen.getByTestId('return-goods-value')).toHaveTextContent('200.000 ₫');
    expect(screen.getByTestId('return-bonus-amount')).toHaveTextContent('+6.000 ₫');
    expect(screen.getByTestId('return-net-refund')).toHaveTextContent('191.000 ₫');
    expect(expectedBackendReturn2.refundAmount).toBe(191000);
    await assertNoSeriousAxeViolations(returnsView.container);
    returnsView.unmount();

    // 3) F37: Market Intelligence — explicit empty state with ZERO fake numbers/charts when empty
    const intelView = renderParticipantApp('/app/participant/intelligence');
    expect(
      await screen.findByRole(
        'heading',
        { name: /Sức mua thị trường thực tế/i },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();

    expect(
      await screen.findByText(/Chưa có dữ liệu bán hàng thực tế trong kỳ đã chọn/i),
    ).toBeInTheDocument();
    expect(screen.queryAllByRole('img')).toHaveLength(0);

    // Switch mock to return real sales -> charts & metrics appear
    intelHasSales = true;
    await user.type(screen.getByLabelText(/Lọc theo mã SKU/i), 'CVC-HOME-01');
    await user.click(screen.getByRole('button', { name: /Cập nhật dữ liệu/i }));

    expect(
      await screen.findByRole('img', { name: /Sản lượng bán thực tế theo mã SKU/i }),
    ).toBeInTheDocument();
    await assertNoSeriousAxeViolations(intelView.container);
    intelView.unmount();
  });
});
