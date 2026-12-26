import '@/lib/i18n';

import fs from 'node:fs';
import path from 'node:path';

import {
  buildFactoryInquiryTemplate,
  buildSuggestedChineseKeywords,
  CN_SOURCING_TEAMS,
  getClustersForCnTeam,
} from '@cvc/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getRoleNavItems } from '@/components/layout/role-nav';
import { resolveNotificationTargetPath } from '@/features/shared/inbox-api';

vi.mock('@/lib/files-upload', () => ({
  uploadPlatformFile: async (file: File) => ({ name: file.name, fileId: 'photo-' + file.name }),
}));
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
import { AuthProvider, useAuth } from '@/features/auth/AuthContext';
import { sessionStore } from '@/features/auth/session-store';
import { writeCookieConsent } from '@/lib/cookie-consent';
import { i18n, setActiveLocale, syncLocaleForUser } from '@/lib/i18n';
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

function walkWebSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'test' || entry.name === 'generated') continue;
      out.push(...walkWebSourceFiles(full));
    } else if (/\.(ts|tsx|css|html)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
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

describe('Phase H5.3 — China 9-Industry Sourcing Portal (/app/staff/cn-sourcing), GFW Safety & 3-Option CNY Submission', () => {
  beforeEach(() => {
    window.localStorage.clear();
    writeCookieConsent({ functional: false, analytics: false });
  });

  afterEach(() => {
    sessionStore.clearAllTabs();
    resetRealtimeSocketForTests();
    setActiveLocale('vi');
    vi.restoreAllMocks();
  });

  it('J1.3 switches from VN to CN in one browser and discards cached customer records', async () => {
    const client = new QueryClient();
    let account = 'vn';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (!String(input).endsWith('/api/v1/me')) return jsonResponse([]);
        return jsonResponse({
          id: account,
          activeRole: 'sales',
          roles: ['sales', account === 'cn' ? 'cn_sourcing' : 'vn_intake'],
        });
      }),
    );
    const { result } = renderHook(() => useAuth(), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>
          <AuthProvider>{children}</AuthProvider>
        </QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.initialized).toBe(true));
    await act(async () => {
      await result.current.establishSession('vn-session', 'vn-refresh');
    });
    expect(result.current.me?.id).toBe('vn');
    const key = ['staff', 'vn-intake', 'detail', 'rfq'];
    client.setQueryData(key, { contact: 'private' });
    account = 'cn';
    await act(async () => {
      await result.current.establishSession('cn-session', 'cn-refresh');
    });
    expect(result.current.me?.id).toBe('cn');
    expect(client.getQueryData(key)).toBeUndefined();
    expect(i18n.language).toBe('zh');
    setActiveLocale('vi', 'cn');
    await act(async () => {
      await result.current.refreshIdentity();
    });
    expect(i18n.language).toBe('vi');
  });

  it('J1.3 separates staff menus, account language choices and CN notification targets', () => {
    const vn = ['sales', 'vn_intake'];
    const cn = ['sales', 'cn_sourcing'];
    const keys = (roles: string[]) => getRoleNavItems('sales', roles).map((item) => item.key);
    expect(keys(vn)).not.toContain('cn-sourcing');
    expect(keys(['sales'])).not.toContain('cn-sourcing');
    expect(keys(cn)).not.toContain('vn-intake');
    expect(keys(['sales', 'cn_sourcing_lead'])).toEqual(
      expect.arrayContaining(['cn-sourcing', 'sourcing-warehouse']),
    );
    expect(keys([...vn, 'cn_sourcing'])).toEqual(
      expect.arrayContaining(['vn-intake', 'cn-sourcing']),
    );
    setActiveLocale('en');
    syncLocaleForUser('cn', cn);
    expect(i18n.language).toBe('zh');
    setActiveLocale('vi', 'cn');
    syncLocaleForUser('vn', vn);
    expect(i18n.language).toBe('vi');
    setActiveLocale('zh', 'vn');
    syncLocaleForUser('cn', cn);
    expect(i18n.language).toBe('vi');
    syncLocaleForUser('vn', vn);
    expect(i18n.language).toBe('zh');
    syncLocaleForUser('new-vn', vn);
    expect(i18n.language).toBe('vi');
    syncLocaleForUser();
    expect(i18n.language).toBe('en');
    expect(
      resolveNotificationTargetPath('sales', 'sourcing.cn_task_dispatched', { taskId: 'cn-100' }),
    ).toBe('/app/staff/cn-sourcing/cn-100');
  });
  it.each(['/app/staff/overview', '/app/staff/vn-intake/old', '/app/staff/pipeline'])(
    'J1.3 sends CN staff to their desk from %s before VN queries',
    async (path) => {
      const urls: string[] = [];
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          urls.push(url);
          if (url.endsWith('/api/v1/me'))
            return jsonResponse({
              id: 'cn-a',
              email: 'cn@example.invalid',
              activeRole: 'sales',
              roles: ['sales', 'cn_sourcing'],
              status: 'ACTIVE',
            });
          return jsonResponse({
            items: [],
            teams: [],
            kpis: {},
            viewerContext: { assignedTeams: [] },
            unreadCount: 0,
            total: 0,
          });
        }),
      );
      setActiveLocale('vi', 'cn-a');
      renderAt(path);
      await waitFor(() =>
        expect(screen.getByTestId('router-url')).toHaveTextContent('/app/staff/cn-sourcing'),
      );
      await screen.findByTestId('cn-one-tap-locale-toggle', {}, { timeout: 10000 });
      expect(i18n.language).toBe('vi');
      expect(
        urls.some((u) => u.includes('/staff/vn-intake') || u.includes('/admin/sourcing-requests')),
      ).toBe(false);
    },
  );
  it('DoD #1 (GFW Safety): loads zero external resources blocked in Mainland China across index.html and web bundle sources', () => {
    const webRoot = path.resolve(process.cwd());
    const indexHtml = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
    const srcFiles = walkWebSourceFiles(path.join(webRoot, 'src'));

    // External domains commonly blocked or throttled across the Great Firewall
    const gfwBlockedUrlPattern =
      /https?:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|ajax\.googleapis\.com|www\.google\.com\/recaptcha|www\.gstatic\.com|unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|connect\.facebook\.net)/i;

    expect(gfwBlockedUrlPattern.test(indexHtml)).toBe(false);

    const offenders: string[] = [];
    for (const file of srcFiles) {
      const content = fs
        .readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      if (gfwBlockedUrlPattern.test(content)) {
        offenders.push(path.relative(webRoot, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it('DoD #2: defaults CN staff to Simplified Chinese (zh), supports 1-tap zh<->vi toggle, accepts task independently, and submits 3 supplier options in 1 ticket', async () => {
    const user = userEvent.setup();
    const dispatchedIso = '2026-12-12T09:00:00.000Z';
    const dueIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    let acceptedAtIso: string | null = null;
    let completedAtIso: string | null = null;
    let draft: { active: string; cards: Array<{ model: string }> } | undefined;
    let submittedPayloadCapture: {
      sourcingChannelsUsed: string[];
      options: Array<Record<string, unknown>>;
    } | null = null;

    const specs = [
      { key: 'power', labelVi: 'Cong suat', labelZh: '功率', valueVi: '200W', valueZh: '200W' },
      { key: 'ip', labelVi: 'Chong nuoc', labelZh: '防护等级', valueVi: 'IP66', valueZh: 'IP66' },
    ];
    const clusters = getClustersForCnTeam('CN01');

    const buildTaskDetail = () => ({
      viewerContext: {
        userId: 'cn-user-1',
        isLeadOrAdmin: false,
        isAcceptedByMe: Boolean(acceptedAtIso),
        canAccept: !acceptedAtIso && !completedAtIso,
        canEdit: Boolean(acceptedAtIso) && !completedAtIso,
      },
      task: {
        draft,
        id: 'cn-task-101',
        intakeSheetId: 'sheet-101',
        requestId: 'rfq-101',
        requestNo: 'CVC-RFQ-2026-0101',
        teamCode: 'CN01',
        teamDefinition: CN_SOURCING_TEAMS[0],
        taskKind: 'FULL_SOURCING',
        intakeStatus: completedAtIso ? 'CN_QUOTED' : acceptedAtIso ? 'CN_ACCEPTED' : 'SENT_TO_CN',
        dispatchedAt: dispatchedIso,
        acceptedByCnUserId: acceptedAtIso ? 'cn-user-1' : null,
        acceptedAt: acceptedAtIso,
        completedAt: completedAtIso,
        sourcingChannelsUsed: submittedPayloadCapture?.sourcingChannelsUsed ?? [],
        cnResultNotes: null,
        sla: {
          slaDueAt: dueIso,
          isPaused: false,
          remainingMs: 24 * 60 * 60 * 1000,
          isWarning: false,
          isBreached: false,
        },
        requirement: {
          targetUnitPrice: '4.5',
          targetCurrency: 'CNY',
          productNameZh: '200W户外防水LED投光灯 IP66',
          productNameVi: 'Outdoor LED Floodlight 200W IP66',
          category: {
            id: 'cat-lighting',
            name: 'Lighting & Electrical',
            slug: 'lighting',
            nameZh: '照明与电气',
            nameEn: 'Lighting',
            cnTeamCode: 'CN01',
          },
          quantity: 1000,
          quantityUndetermined: false,
          unit: 'sets',
          specifications: specs,
          technicalNotesForCn: '5-year warranty, neutral export carton',
          specFilesProvided: false,
          referenceLinks: [
            'https://example.org/lamp',
            'javascript:alert(1)',
            'https://user@example.org/',
            '//example.org/test',
          ],
          attachments: [],
        },
        clarifications: [],
        submittedQuotes: (submittedPayloadCapture?.options ?? []).map((opt, i) => ({
          id: `sq-${i + 1}`,
          quotedAt: new Date().toISOString(),
          quantity: Number(opt.quantity ?? 1000),
          unit: String(opt.unit ?? 'sets'),
          unitPriceCny: String(opt.unitPriceCny),
          tieredPrices: [],
          moq: Number(opt.moq ?? 100),
          incoterms: String(opt.incoterms ?? 'EXW'),
          taxIncluded: Boolean(opt.taxIncluded),
          leadTimeDays: 15,
          warrantyTerms: '5Y',
          specMatchStatus: String(opt.specMatchStatus ?? 'EXACT_MATCH'),
          specDiffNotes: opt.specDiffNotes ? String(opt.specDiffNotes) : null,
          quoteAttachmentFileIds: [],
          sourceChannel: opt.sourceChannel,
          sourceNote: opt.sourceNote,
          supplier: {
            id: `sup-${i + 1}`,
            legalNameZh: String(opt.legalNameZh ?? '中山市古镇光耀照明科技有限公司'),
            displayNameVi: null,
            unifiedSocialCreditCode: '91442000MA5100001A',
            province: '广东省',
            city: '中山市',
            industrialCluster: '古镇灯饰照明产业带',
            legalVerificationStatus: 'VERIFIED',
          },
        })),
      },
      toolkit: {
        recommendedClusters: clusters,
        provincesCount: 31,
        suggestedKeywordsZh: buildSuggestedChineseKeywords({
          productNameZh: '200W户外防水LED投光灯',
          specs,
          topClusterCityZh: clusters[0]?.cityZh,
        }),
        inquiryTemplate: buildFactoryInquiryTemplate({
          productNameZh: '200W户外防水LED投光灯',
          quantity: 1000,
          unit: '套',
          specs,
        }),
        internalWarehouseMatches: [
          {
            productId: 'wh-product-1',
            nameVi: 'LED',
            nameZh: 'Boda LED',
            defaultUnit: '套',
            quotes: [
              {
                id: 'wh-quote-1',
                sourceChannel: 'ALIBABA',
                unitPriceCny: '4.60',
                unit: '套',
                supplier: {
                  id: 'wh-sup-existing-1',
                  firstSourceChannel: '1688',
                  account: 'linked',
                  canUseInternal: true,
                  legalNameZh: '中山市古镇光耀照明科技有限公司',
                  legalVerificationStatus: 'VERIFIED',
                },
              },
            ],
          },
        ],
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        if (url.endsWith('/api/v1/me')) {
          return jsonResponse({
            id: 'cn-user-1',
            email: 'cn-sourcing@cvc.dev',
            status: 'ACTIVE',
            emailVerifiedAt: dispatchedIso,
            roles: ['sales', 'cn_sourcing'],
            activeRole: 'sales',
          });
        }
        if (url.includes('/api/v1/notifications')) {
          return jsonResponse({ items: [], unreadCount: 0, total: 0 });
        }
        if (url.includes('/api/v1/staff/sourcing-warehouse/suppliers'))
          return jsonResponse({ items: [], total: 0 });
        if (url.includes('/api/v1/staff/cn-sourcing/suppliers')) {
          return jsonResponse({
            items: [
              {
                id: 'outside',
                legalNameZh: '外部工厂',
                account: 'external',
                canUseInternal: false,
                firstSourceChannel: 'FAIR_WECHAT',
                supplierContactWechat: 'contact-wechat',
              },
              {
                id: 'inactive',
                legalNameZh: '停用工厂',
                account: 'linked',
                canUseInternal: false,
                firstSourceChannel: null,
              },
              {
                id: 'wh-sup-existing-1',
                firstSourceChannel: '1688',
                account: 'linked',
                canUseInternal: true,
                legalNameZh: '中山市古镇光耀照明科技有限公司',
                displayNameVi: null,
                unifiedSocialCreditCode: '91442000MA5100001A',
                province: '广东省',
                city: '中山市',
                industrialCluster: '古镇灯饰照明产业带',
                legalVerificationStatus: 'VERIFIED',
              },
            ],
          });
        }
        if (url.includes('/api/v1/staff/cn-sourcing/cn-task-101/accept') && method === 'POST') {
          acceptedAtIso = '2026-12-12T10:30:00.000Z';
          return jsonResponse(buildTaskDetail());
        }
        if (
          url.includes('/api/v1/staff/cn-sourcing/cn-task-101/submit-results') &&
          method === 'POST'
        ) {
          submittedPayloadCapture = JSON.parse(String(init?.body ?? '{}')) as {
            sourcingChannelsUsed: string[];
            options: Array<Record<string, unknown>>;
          };
          draft = JSON.parse(String(init?.body)).remainingDraft;
          if (!draft) completedAtIso = '2026-12-12T15:00:00.000Z';
          return jsonResponse(buildTaskDetail());
        }
        if (url.includes('/api/v1/staff/cn-sourcing/cn-task-101')) {
          return jsonResponse(buildTaskDetail());
        }
        if (url.includes('/api/v1/staff/cn-sourcing')) {
          return jsonResponse({
            viewerContext: {
              userId: 'cn-user-1',
              sourcingRole: 'CN_SOURCING',
              assignedTeams: ['CN01'],
              isLeadOrAdmin: false,
            },
            kpis: {
              pendingAcceptCount: 1,
              inProgressCount: 0,
              completedCount: 0,
              clarificationCount: 0,
            },
            teams: CN_SOURCING_TEAMS,
            items: [
              {
                id: 'cn-task-101',
                requestId: 'rfq-101',
                requestNo: 'CVC-RFQ-2026-0101',
                teamCode: 'CN01',
                taskKind: 'FULL_SOURCING',
                stage: 'PENDING_ACCEPT',
                intakeStatus: 'SENT_TO_CN',
                productNameZh: '200W户外防水LED投光灯 IP66',
                productNameVi: 'Outdoor LED Floodlight 200W IP66',
                category: null,
                quantity: 1000,
                quantityUndetermined: false,
                unit: 'sets',
                dispatchedAt: dispatchedIso,
                acceptedByCnUserId: null,
                acceptedAt: null,
                completedAt: null,
                sourcingChannelsUsed: [],
                submittedQuoteCount: 0,
                clarificationCount: 0,
                sla: {
                  slaDueAt: dueIso,
                  isPaused: false,
                  remainingMs: 24 * 60 * 60 * 1000,
                  isWarning: false,
                  isBreached: false,
                },
              },
            ],
            total: 1,
            page: 1,
            limit: 20,
          });
        }
        if (url.includes('/staff/sourcing-thread/'))
          return jsonResponse({ side: 'CN', canSend: true, files: [], messages: [] });
        return jsonResponse({});
      }),
    );

    const { container } = renderAt('/app/staff/cn-sourcing');

    // 1. Automatically defaults to Simplified Chinese (`zh`) for CN sourcing login!
    expect(await screen.findByText('中国团队寻源与供应商报价工作台')).toBeInTheDocument();
    expect(i18n.language).toBe('zh');

    const urgent = screen.getByRole('button', { name: /即将超时/ });
    await user.click(urgent);
    await waitFor(() =>
      expect(
        vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('stage=DUE_SOON')),
      ).toBe(true),
    );
    await user.click(urgent);
    await screen.findByTestId('cn-one-tap-locale-toggle');
    // 1-tap toggle switches zh <-> vi cleanly
    const localeBtn = screen.getByTestId('cn-one-tap-locale-toggle');
    await user.click(localeBtn);
    await waitFor(() => expect(i18n.language).toBe('vi'));
    await user.click(localeBtn);
    await waitFor(() => expect(i18n.language).toBe('zh'));

    // 2. Click "接单处理" -> navigates to task workspace and records acceptedAt
    const acceptBtn = screen.getByRole('button', { name: '接单处理' });
    expect(screen.queryByTestId('cn-compare')).toBeNull();
    expect(screen.queryByTestId('cn-preview')).toBeNull();
    await user.click(acceptBtn);

    // Start in the supplier editor, with no required tool sequence.
    const firstCard = await screen.findByTestId('cn-supplier-option-card-1');
    const price = within(firstCard).getByPlaceholderText('82.50');
    expect(price).toHaveValue('');
    const progress = screen.getByTestId('cn-comparison');
    expect(within(progress).getByText('0%')).toBeVisible();
    expect(within(progress).getByTestId('cn-price')).toHaveTextContent('—');
    expect(screen.queryByTestId('cn-supplier-option-card-2')).toBeNull();
    expect(screen.getByTestId('cn-summary')).toHaveTextContent(/4\.5[0]? CNY/);
    fireEvent.change(price, { target: { value: '5.25' } });
    const close = async () =>
      user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }));
    await user.click(screen.getByTestId('cn-sheet'));
    expect(screen.getByRole('dialog')).toHaveTextContent('IP66');
    const links = within(screen.getByRole('dialog')).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://example.org/lamp');
    expect(links[0]).toHaveAttribute('target', '_blank');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    await close();
    await user.click(screen.getByTestId('cn-preview'));
    expect(screen.getByRole('dialog')).toHaveTextContent(/5\.25/);
    expect(submittedPayloadCapture).toBeNull();
    await close();
    expect(price).toHaveValue('5.25');
    await user.click(screen.getByTestId('cn-compare'));
    const comparisonTable = within(screen.getByRole('dialog')).getByRole('table');
    fireEvent.click(within(comparisonTable).getAllByRole('button', { name: /5\.25 CNY/ })[0]);
    await waitFor(() => expect(price).toHaveFocus());
    expect(price).toHaveValue('5.25');
    expect(submittedPayloadCapture).toBeNull();
    const inquiry = () => user.click(screen.getByTestId('cn-tool-inquiry'));
    await inquiry();
    const zh = () => screen.getByLabelText('中文') as HTMLTextAreaElement;
    const viDraft = () => screen.getByLabelText('Tiếng Việt') as HTMLTextAreaElement;
    const initial = [zh().value, viDraft().value];
    expect(initial[0]).toContain('MOQ');
    fireEvent.change(zh(), { target: { value: '请确认型号' } });
    expect(viDraft().value).toBe(initial[1]);
    fireEvent.change(viDraft(), { target: { value: 'Giá mục tiêu 4.5' } });
    expect(screen.getByTestId('copy-inquiry-vi')).toBeDisabled();
    fireEvent.change(viDraft(), { target: { value: 'Xin xác nhận model' } });
    await user.click(screen.getByTestId('copy-inquiry-zh'));
    expect(await navigator.clipboard.readText()).toBe('请确认型号');
    await close();
    await inquiry();
    await user.click(screen.getByTestId('copy-inquiry-vi'));
    expect(await navigator.clipboard.readText()).toBe('Xin xác nhận model');
    await user.click(screen.getByTestId('reset-inquiry'));
    expect([zh().value, viDraft().value]).toEqual(initial);
    await close();
    expect(price).toHaveValue('5.25');
    expect(submittedPayloadCapture).toBeNull();
    await user.click(screen.getByTestId('cn-tool-clusters'));
    expect(await screen.findByText(/古镇灯饰照明产业带/)).toBeInTheDocument();
    expect(screen.getByText(/中国大陆 31 省/)).toBeInTheDocument();
    const areas = () => within(screen.getByTestId('cn-areas'));
    expect(areas().getAllByRole('listitem')).toHaveLength(31);
    const directory = within(screen.getByRole('dialog'));
    const query = directory.getByPlaceholderText(/搜索省份/);
    fireEvent.change(query, { target: { value: 'co tran' } });
    expect(areas().getAllByRole('listitem')).toHaveLength(1);
    const kw = areas().getByRole('button', { name: /中山古镇/ });
    await user.click(kw);
    expect(await navigator.clipboard.readText()).toBe(kw.textContent);
    const denied = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValueOnce(new Error('denied'));
    await user.click(kw);
    expect(await screen.findByText(/无法自动复制/)).toBeVisible();
    denied.mockRestore();
    await user.selectOptions(directory.getByRole('combobox'), 'WEST_NORTHEAST');
    expect(directory.getByText('没有匹配的地区。')).toBeVisible();
    await user.click(directory.getByText('清除筛选'));
    await user.click(directory.getByRole('checkbox'));
    expect(areas().getAllByRole('listitem').length).toBeLessThan(31);
    expect(
      areas()
        .getAllByRole('listitem')
        .every((row) => row.textContent?.includes('CN01')),
    ).toBe(true);

    await close();
    await user.click(screen.getByTestId('cn-tool-warehouse'));
    // J5.1: copying an existing supplier must not claim a search or choose the quote source.
    await user.click(screen.getByRole('button', { name: '选用此供应商填入方案' }));
    // The price-only card is not empty. Picking the same warehouse product twice reopens card 2.
    expect(price).toHaveValue('5.25');
    const picked = screen.getByTestId('cn-supplier-option-card-2');
    expect(within(picked).getByTestId('cn-productName')).toHaveValue('Boda LED');
    expect(within(picked).getByTestId('cn-model')).toHaveValue('');
    expect(within(picked).getByPlaceholderText('82.50')).toHaveValue('');
    await user.click(screen.getByTestId('cn-tool-warehouse'));
    await user.click(screen.getByRole('button', { name: '查看方案 2' }));
    expect(screen.queryByTestId('cn-supplier-option-card-3')).toBeNull();
    const original = within(firstCard);
    fireEvent.change(original.getByTestId('company-companyAddress'), {
      target: { value: '新区 7' },
    });
    fireEvent.change(original.getByTestId('company-code'), {
      target: { value: '91442000ma5100001a' },
    });
    await user.click(
      within(await original.findByTestId('identity-collision', {}, { timeout: 5000 })).getByRole(
        'button',
        { name: '关联此档案' },
      ),
    );
    expect(original.getByLabelText(/选择数据仓已有供应商/)).toHaveValue('wh-sup-existing-1');
    expect(original.getByTestId('company-companyAddress')).toHaveValue('新区 7');
    expect(original.getByTestId('company-code')).toBeDisabled();
    expect(original.getByPlaceholderText('82.50')).toHaveValue('5.25');
    await user.click(within(firstCard).getByTestId('cn-remove'));
    await user.click(screen.getByTestId('cn-confirm-remove'));
    expect(screen.getByLabelText(/选择数据仓已有供应商/)).toHaveValue('wh-sup-existing-1');
    expect(screen.getByLabelText(/该供应商发现渠道/)).toHaveValue('');
    await user.click(screen.getByTestId('cn-tool-channels'));
    const channelCheckboxes = within(screen.getByRole('dialog')).getAllByRole('checkbox');
    expect(channelCheckboxes).toHaveLength(6);
    for (const box of channelCheckboxes) expect(box).not.toBeChecked();
    expect(channelCheckboxes[0]).toHaveAccessibleName(/已入驻 TTH/);
    await user.click(channelCheckboxes[0]); // INTERNAL_DB
    await user.click(channelCheckboxes[1]); // 1688
    await user.click(channelCheckboxes[4]); // INDUSTRIAL_CLUSTER
    const sites = within(screen.getByRole('dialog')).getAllByRole('link');
    expect(sites.map((link) => link.getAttribute('href'))).toEqual([
      'https://www.1688.com/',
      'https://www.alibaba.com/',
      'https://www.made-in-china.com/',
    ]);
    for (const link of sites) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
    expect(screen.getByTestId('cn-channel-count')).toHaveTextContent('3/6');
    await user.click(channelCheckboxes[1]);
    expect(screen.getByTestId('cn-channel-count')).toHaveTextContent('2/6');
    await user.click(channelCheckboxes[1]);
    expect(submittedPayloadCapture).toBeNull();

    await close();

    // Add 2 more supplier cards -> total 3 supplier option cards
    const addOptionBtn = screen.getByRole('button', { name: /\+ 添加另一套供应商报价方案/ });
    await user.click(addOptionBtn);
    await user.click(addOptionBtn);
    expect(screen.queryByTestId('cn-supplier-option-card-3')).toBeNull();
    const second = screen.getByTestId('cn-supplier-option-card-2');
    fireEvent.change(within(second).getByTestId('cn-model'), { target: { value: 'BD-5E' } });
    await user.click(addOptionBtn);

    expect(screen.getByTestId('cn-supplier-option-card-1')).toBeInTheDocument();
    expect(screen.getByTestId('cn-supplier-option-card-2')).toBeInTheDocument();
    expect(screen.getByTestId('cn-supplier-option-card-3')).toBeInTheDocument();

    // Resolve native labels inside each card without scanning every control on the page.
    const cards = screen.getAllByTestId(/^cn-supplier-option-card-/);
    const fields = (name: string | RegExp) =>
      cards.flatMap((card) =>
        Array.from(card.querySelectorAll('label[for]')).flatMap((label) => {
          const text = label.textContent?.trim() ?? '';
          if (!(typeof name === 'string' ? text === name : name.test(text))) return [];
          const field = document.getElementById(label.getAttribute('for')!);
          if (!field || !card.contains(field)) throw new Error('Unbound label ' + text);
          return [field];
        }),
      );
    const allFields = (name: string | RegExp) => {
      const result = fields(name);
      expect(result).toHaveLength(cards.length);
      return result;
    };
    const oneField = (name: string | RegExp) => {
      const result = fields(name);
      expect(result).toHaveLength(1);
      return result[0];
    };
    // Fill Option 1 (Existing supplier from warehouse + ¥82.00)
    await user.click(within(cards[0]).getAllByRole('button', { name: /新增供应商档案/ })[0]);
    const phone = allFields('工厂联系电话')[0];
    fireEvent.change(phone, { target: { value: '13800000000' } });
    await user.click(
      within(cards[0]).getAllByRole('button', { name: /从数据仓选择已有供应商/ })[0],
    );
    expect(allFields('工厂联系电话')[0]).toHaveValue('');
    const picker = oneField(/选择数据仓已有供应商/);
    await waitFor(() => expect(picker).toBeEnabled());
    const firstSource = allFields(/该供应商发现渠道/)[0];
    await user.selectOptions(picker, 'outside');
    expect(firstSource.querySelector('option[value="INTERNAL_DB"]')).toBeNull();
    expect(firstSource.querySelector('option[value="DIRECT_RECONTACT"]')).toHaveTextContent(
      '直接回访',
    );
    expect(screen.getByText(/contact-wechat/)).toBeVisible();
    await user.selectOptions(firstSource, 'DIRECT_RECONTACT');
    fireEvent.change(allFields('工厂联系电话')[0], {
      target: { value: '13800000001' },
    });
    fireEvent.change(screen.getAllByPlaceholderText('82.50')[0], { target: { value: '99.99' } });
    await user.selectOptions(picker, 'inactive');
    expect(allFields('工厂联系电话')[0]).toHaveValue('');
    expect(screen.getAllByPlaceholderText('82.50')[0]).toHaveValue('');
    expect(firstSource).toHaveValue('');
    expect(firstSource.querySelector('option[value="INTERNAL_DB"]')).toBeNull();
    expect(firstSource.querySelector('option[value="DIRECT_RECONTACT"]')).toBeNull();
    await user.selectOptions(picker, 'wh-sup-existing-1');
    expect(firstSource.querySelector('option[value="DIRECT_RECONTACT"]')).toBeNull();
    expect(firstSource.querySelector('option[value="INTERNAL_DB"]')).toBeInTheDocument();

    const priceInputs = screen.getAllByPlaceholderText('82.50');
    fireEvent.change(allFields('工厂联系电话')[0], {
      target: { value: '13800000002' },
    });
    fireEvent.change(allFields('企业官网 / 展厅链接')[0], {
      target: { value: 'https://example.com/factory' },
    });
    fireEvent.change(priceInputs[0], { target: { value: '82.00' } });

    // Fill Option 2 (New supplier #2 + ¥79.50)
    const legalNameInputs = screen.getAllByPlaceholderText(/中山市古镇光耀照明科技有限公司/);
    fireEvent.change(legalNameInputs[0], { target: { value: '中山市古镇星辉照明电器有限公司' } });
    fireEvent.change(priceInputs[1], { target: { value: '79.50' } });

    // Fill Option 3 (New supplier #3 + ¥76.00)
    fireEvent.change(legalNameInputs[1], { target: { value: '中山市古镇宏达光电制造厂' } });
    fireEvent.change(priceInputs[2], { target: { value: '76.00' } });

    for (const [i, card] of screen.getAllByTestId(/^cn-supplier-option-card-/).entries()) {
      const field = (key: string) => within(card).getByTestId('company-' + key);
      for (const [k, value] of Object.entries({
        type: 'MANUFACTURER',
        province: '广东',
        city: '中山',
        contactName: '王',
        contactWechat: 'wx-test',
        companyAddress: '古镇 12',
        mainProducts: 'LED',
      }))
        fireEvent.change(field(k), { target: { value } });
      if (i > 0) {
        if (i === 1) {
          fireEvent.change(field('code'), { target: { value: '91442000ma5100001a' } });
          expect(
            await within(card).findByTestId('identity-collision', {}, { timeout: 5000 }),
          ).toHaveTextContent('中山市古镇光耀照明科技有限公司');
        }
        if (i === 2) {
          fireEvent.change(field('code'), { target: { value: '91442000ma51000011' } });
          expect(within(card).getByText(/同一企业的各方案/)).toBeVisible();
        }
        const code = '91442000ma5100001' + i;
        fireEvent.change(field('code'), { target: { value: code } });
        expect(field('code')).toHaveValue(code.toUpperCase());
      }
    }
    await waitFor(() => expect(screen.queryAllByText(/正在核对资料库/)).toHaveLength(0), {
      timeout: 5000,
    });
    // Submit all 3 options back to Vietnam!
    const submitBtn = screen.getByRole('button', { name: /提交寻源结果回越南/ });
    for (const box of screen.getAllByTestId('cn-batch-select')) expect(box).toBeDisabled();
    const sources = allFields(/该供应商发现渠道/);
    expect(sources).toHaveLength(3);
    for (const source of sources) expect(source).toHaveValue('');
    await user.click(submitBtn);
    expect(submittedPayloadCapture).toBeNull();
    await waitFor(() => expect(sources[1]).toHaveAttribute('aria-invalid', 'true'));
    expect(allFields(/渠道详情/)[1]).toBeDisabled();
    await user.selectOptions(sources[0], 'INTERNAL_DB');
    await user.selectOptions(sources[1], '1688');
    fireEvent.change(allFields(/渠道详情/)[1], { target: { value: '仅限1688' } });
    await user.selectOptions(sources[1], 'INDUSTRIAL_CLUSTER');
    expect(allFields(/渠道详情/)[1]).toHaveValue('');
    fireEvent.change(allFields(/渠道详情/)[1], { target: { value: '不提交' } });
    await user.selectOptions(sources[1], '1688');
    expect(allFields(/渠道详情/)[1]).toHaveValue('仅限1688');
    await user.selectOptions(sources[2], 'INDUSTRIAL_CLUSTER');
    fireEvent.change(allFields(/渠道详情/)[2], { target: { value: '古镇' } });
    fireEvent.change(allFields('成立年份')[2], { target: { value: '2012' } });
    fireEvent.change(allFields('工厂规模')[2], { target: { value: '100 人' } });
    fireEvent.change(allFields('认证')[2], { target: { value: 'ISO 9001' } });
    for (const field of allFields(/交货地点或港口/))
      fireEvent.change(field, { target: { value: '上海港' } });
    for (const field of allFields(/生产交货周期/))
      fireEvent.change(field, { target: { value: '12' } });
    for (const key of ['sample', 'packaging', 'documents'])
      for (const field of screen.getAllByTestId('cn-cap-' + key))
        fireEvent.change(field, { target: { value: 'yes' } });
    const methods = allFields(/付款方式/);
    expect(methods[0]).toHaveValue('');
    for (const [i, mode] of ['DEPOSIT', 'PREPAID', 'UNCONFIRMED'].entries())
      fireEvent.change(methods[i], { target: { value: mode } });
    fireEvent.change(oneField(/定金比例/), { target: { value: '35' } });
    expect(screen.getByText(/尾款 · 65%/)).toBeVisible();
    expect(screen.getByText(/定金比例须大于/)).toBeVisible();
    const timing = oneField(/尾款支付时间/);
    fireEvent.click(progress.querySelector<HTMLButtonElement>('[data-missing="balanceTiming"]')!);
    expect(timing).toHaveFocus();
    fireEvent.change(oneField(/尾款支付时间/), {
      target: { value: 'AFTER_INSPECTION' },
    });
    for (const field of allFields(/报价税费/))
      fireEvent.change(field, { target: { value: 'false' } });
    for (const field of allFields(/最小起订量/))
      fireEvent.change(field, { target: { value: '100' } });
    for (const field of allFields(/报价有效期至/))
      fireEvent.change(field, { target: { value: '2099-12-31' } });
    fireEvent.change(allFields(/报价有效期至/)[2], {
      target: { value: '2099-01-31' },
    });
    await user.click(within(cards[0]).getAllByRole('button', { name: /添加阶梯区间/ })[0]);
    const tier = screen.getByPlaceholderText('单价 CNY (¥)');
    fireEvent.change(tier, { target: { value: '0.0000' } });
    await user.click(submitBtn);
    expect(submittedPayloadCapture).toBeNull();
    fireEvent.change(priceInputs[0], { target: { value: '4,80' } });
    fireEvent.change(allFields(/对应报价数量/)[0], { target: { value: '10000' } });
    expect(screen.getByText(/货款合计.*48,000 CNY/)).toBeVisible();
    fireEvent.change(tier, { target: { value: '4,50' } });
    expect(screen.getByText(/单价与适用阶梯不符/)).toBeVisible();
    await user.click(within(cards[0]).getByRole('button', { name: /应用阶梯价/ }));
    expect(screen.getByText(/货款合计.*45,000 CNY/)).toBeVisible();
    expect(priceInputs[1]).toHaveValue('79.50');
    for (const [i, card] of screen.getAllByTestId(/^cn-supplier-option-card-/).entries()) {
      const get = (k: string) => within(card).getByTestId(k);
      fireEvent.change(get('cn-productName'), { target: { value: 'BD LED ' + i } });
      fireEvent.change(get('cn-brand'), { target: { value: 'BD' } });
      fireEvent.click(get('product-copy'));
      expect(get('actual-0')).toHaveValue('');
      fireEvent.click(get('product-overwrite'));
      expect(get('actual-0')).toHaveValue('200W');
      expect(get('product-confirm')).toBeDisabled();
      await user.upload(
        get('product-photo'),
        new File(['lamp'], 'BD' + i + '.png', { type: 'image/png' }),
      );
      await waitFor(() => expect(get('product-confirm')).toBeEnabled());
      fireEvent.click(get('product-confirm'));
      if (i === 2) {
        fireEvent.change(get('actual-1'), { target: { value: '未知' } });
        expect(get('product-confirm')).not.toBeChecked();
        expect(get('product-confirm')).toBeDisabled();
        fireEvent.change(get('actual-1'), { target: { value: 'IP68' } });
        fireEvent.change(get('product-reason'), { target: { value: '防水增强' } });
        expect(get('product-confirm')).toBeDisabled();
        fireEvent.change(get('product-alternative'), { target: { value: 'BD-IP68' } });
        fireEvent.click(get('product-confirm'));
      }
      for (const key of ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'])
        fireEvent.click(get('cn-check-' + key));
    }
    const prices = screen.getAllByTestId('cn-check-price');
    expect(within(progress).getAllByText('100%')).toHaveLength(3);
    fireEvent.change(priceInputs[1], { target: { value: '79.51' } });
    expect(prices[0]).toBeChecked();
    expect(prices[1]).not.toBeChecked();
    expect(prices[2]).toBeChecked();
    expect(within(progress).getAllByText('100%')).toHaveLength(2);
    expect(within(progress).getByText('75%')).toBeVisible();
    const issue = progress.querySelector<HTMLButtonElement>('[data-missing="cn-check-price"]');
    expect(issue).not.toBeNull();
    fireEvent.click(issue!);
    expect(prices[1]).toHaveFocus();
    fireEvent.change(priceInputs[1], { target: { value: '79.50' } });
    fireEvent.click(prices[1]);
    expect(within(progress).getAllByText('100%')).toHaveLength(3);
    const choose = screen.getAllByTestId('cn-batch-select');
    fireEvent.click(choose[1]);
    await user.click(submitBtn);
    const preview = within(screen.getByRole('dialog'));
    expect(preview.getAllByRole('article')).toHaveLength(1);
    expect(preview.getByRole('article')).toHaveTextContent('79.5 CNY');
    expect(preview.getByRole('article')).not.toHaveTextContent('BD-IP68');
    expect(submittedPayloadCapture).toBeNull();
    await close();
    fireEvent.click(addOptionBtn);
    fireEvent.change(
      within(screen.getByTestId('cn-supplier-option-card-4')).getByTestId('cn-model'),
      { target: { value: 'pending-4' } },
    );
    fireEvent.click(addOptionBtn);
    fireEvent.change(
      within(screen.getByTestId('cn-supplier-option-card-5')).getByTestId('cn-model'),
      { target: { value: 'pending-5' } },
    );
    fireEvent.click(choose[0]);
    fireEvent.click(choose[2]);
    await user.click(submitBtn);
    expect(within(screen.getByRole('dialog')).getAllByRole('article')).toHaveLength(3);
    await user.click(screen.getByTestId('cn-confirm-batch'));
    await waitFor(() => expect(submittedPayloadCapture).not.toBeNull());
    const submitted = submittedPayloadCapture as unknown as {
      sourcingChannelsUsed: string[];
      options: Array<Record<string, unknown>>;
    } | null;
    expect(submitted?.options).toHaveLength(3);
    expect(submitted?.options[2]).toMatchObject({
      manualReview: { checked: ['contact', 'legal', 'price', 'specs', 'capacity', 'terms'] },
      specMatchStatus: 'MINOR_DIFF',
      product: { brand: 'BD', values: ['200W', 'IP68'], confirmed: true, alternative: 'BD-IP68' },
    });
    expect(submitted?.options.map((o) => o.sourceChannel)).toEqual([
      'INTERNAL_DB',
      '1688',
      'INDUSTRIAL_CLUSTER',
    ]);
    expect(submitted?.options[2]?.sourceNote).toBe('古镇');
    expect(submitted?.options[1]?.sourceNote).toBe('仅限1688');
    expect(submitted?.options[1]).not.toHaveProperty('sourceNotes');
    expect(submitted?.options[2]?.validUntil).toBe('2099-01-31');
    expect(submitted?.options[2]).toMatchObject({
      companyType: 'MANUFACTURER',
      companyAddress: '古镇 12',
      mainProducts: 'LED',
      unifiedSocialCreditCode: '91442000MA51000012',
      establishedYear: 2012,
      factoryScale: '100 人',
      certificationsSummary: 'ISO 9001',
    });
    expect(submitted?.options[0]).not.toHaveProperty('factoryScale');
    expect(submitted?.options[0]).toMatchObject({
      contactPhone: '13800000002',
      websiteUrl: 'https://example.com/factory',
      fulfillment: {
        sample: { available: true },
        packaging: { available: true },
        documents: { available: true },
      },
      deliveryPlace: '上海港',
      leadTimeDays: 12,
      preliminaryPayment: {
        mode: 'DEPOSIT',
        depositPercent: '35',
        balanceTiming: 'AFTER_INSPECTION',
      },
      unitPriceCny: '4.50',
      quantity: 10000,
      taxIncluded: false,
      tieredPrices: [{ minQty: 500, maxQty: null, unitPriceCny: '4.50' }],
    });
    expect(submitted?.sourcingChannelsUsed).toEqual(['INTERNAL_DB', '1688', 'INDUSTRIAL_CLUSTER']);

    expect(draft?.cards.map((c) => c.model)).toEqual(['pending-4', 'pending-5']);
    await waitFor(() => expect(screen.getAllByTestId('cn-model')).toHaveLength(2));
    const remaining = screen.getAllByTestId('cn-model');
    expect(remaining[0]).toHaveValue('pending-4');
    expect(remaining[1]).toHaveValue('pending-5');
    fireEvent.change(remaining[0], { target: { value: 'updated-4' } });
    expect(remaining[0]).toHaveValue('updated-4');
    // Accessibility check (axe-core) in Simplified Chinese UI
    const axeResults = await axe.run(container);
    expect(axeResults.violations).toEqual([]);
  }, 480000);
});
