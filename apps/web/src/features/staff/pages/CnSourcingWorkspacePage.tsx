import {
  CN_COMPANY_GROUPS,
  CN_COMPANY_TYPES,
  CN_QUOTE_MIMES,
  cnCompanyMime,
  cnQuoteFileLimit,
  cnQuoteToday,
  normalizeCnCode,
  normalizeFulfillment,
  uploadLimitBytes,
  validCnCode,
} from '@cvc/shared';
import {
  CN_SOURCING_CHANNELS,
  type CnMacroRegion,
  cnProgress,
  cnQuoteSources as quoteSources,
  type CnSourcingChannel,
  isCnQuotePrice,
  SOURCING_INCOTERMS,
  type SourcingIncotermsCode,
  unsafeFactoryInquiry,
} from '@cvc/shared';
import { completeCnReview } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { Icon } from '@/components/icons/Icon';
import {
  AsyncStateView,
  Badge,
  type BadgeTone,
  Button,
  Card,
  CardHeader,
  Checkbox,
  FormField,
  IconButton,
  Input,
  Metric,
  Modal,
  Notice,
  Pagination,
  Select,
  Switch,
  Textarea,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { FilePreview } from '@/features/shared/FilePreview';
import { useNoticeTarget } from '@/features/shared/useNoticeTarget';
import type { RfqTranslation } from '@/features/staff/vn-intake-api';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';
import { setActiveLocale } from '@/lib/i18n';
import { useRealtimeSubscription } from '@/lib/realtime';
import { bilingualUnit, formatSpec } from '@/lib/spec-unit';

import { channelSites, searchAreas } from '../cn-area-search';
import { batchParent, cnDraft } from '../cn-batch';
import { evaluatePricing } from '../cn-pricing';
import {
  type CnQueueStageFilter,
  cnSourcingApi,
  type CnSourcingSlaView,
  type CnSourcingTaskDetailResponse,
  type CnSupplierOptionSubmissionPayload,
  type CnWarehouseSupplierOption,
  type OptionDraftState,
} from '../cn-sourcing-api';
import { openIssues, StaffThread, useThread } from '../StaffThread';
import { CnFulfillmentPanel, CnFulfillmentSummary } from './CnFulfillmentPanel';
import { CnHandoff } from './CnHandoff';
import { CnIdentity, useIdentityChecks } from './CnIdentity';
import { CnProductPanel, evaluateProduct } from './CnProductPanel';
import { CnProgressLinks } from './CnProgress';
import { CnSupplierLookup, SupplierOrigin } from './CnSupplierLookup';
import { CnTerms, CnTermsSummary, evaluateTerms } from './CnTerms';
import { CnReviewSummary, CnVerificationPanel, editCnOption } from './CnVerification';
import { CnWarehouse } from './CnWarehouse';
import { HandoffRevision } from './HandoffRevision';
import { QuoteSource } from './QuoteSource';
function createEmptyOptionDraft(
  defaultQuantity: number | null,
  defaultUnit: string,
  indexSeed: number,
): OptionDraftState {
  return {
    uid: `opt-${Date.now()}-${indexSeed}`,
    mode: 'NEW',
    productName: '',
    product: undefined,
    model: '',
    quoteFileNames: [],
    legalNameEn: '',
    companyType: '',
    companyAddress: '',
    mainProducts: '',
    companyFiles: [],
    legalNameZh: '',
    unifiedSocialCreditCode: '',
    province: '',
    city: '',
    industrialCluster: '',
    establishedYear: '',
    factoryScale: '',
    certificationsSummary: '',
    sourceChannel: '',
    sourceNotes: {},
    validUntil: '',
    source1688Url: '',
    websiteUrl: '',
    contactName: '',
    contactPhone: '',
    contactWechat: '',
    businessLicenseFileId: null,
    businessLicenseName: '',
    businessCardFileId: null,
    businessCardName: '',
    legalVerificationConfirmed: false,
    unitPriceCny: '',
    quantityRaw: defaultQuantity ? String(defaultQuantity) : '',
    unit: defaultUnit || 'pcs',
    moqRaw: '',
    incoterms: 'EXW',
    taxIncluded: null,
    leadTimeDaysRaw: '',
    deliveryPlace: '',
    preliminaryPayment: { mode: '' },
    warrantyTerms: '',
    specMatchStatus: 'EXACT_MATCH',
    specDiffNotes: '',
    tieredPrices: [],
    quoteAttachmentFileIds: [],
  };
}

function companyFields(s: Partial<CnWarehouseSupplierOption> = {}): Partial<OptionDraftState> {
  return {
    companyType: CN_COMPANY_TYPES.find((v) => v === s.companyType) ?? '',
    companyAddress: s.companyAddress ?? '',
    mainProducts: s.mainProducts ?? '',
    legalNameEn: s.legalNameEn ?? '',
    unifiedSocialCreditCode: normalizeCnCode(s.unifiedSocialCreditCode ?? ''),
    province: s.province ?? '',
    city: s.city ?? '',
    industrialCluster: s.industrialCluster ?? '',
    establishedYear: s.establishedYear?.toString() ?? '',
    factoryScale: s.factoryScale ?? '',
    certificationsSummary: s.certificationsSummary ?? '',
    contactName: s.supplierContactName ?? '',
    contactPhone: s.supplierContactPhone ?? '',
    contactWechat: s.supplierContactWechat ?? '',
    websiteUrl: s.websiteUrl ?? '',
    source1688Url: s.source1688Url ?? '',
  };
}
function linkProfile(
  opt: OptionDraftState,
  s?: CnWarehouseSupplierOption,
  parent?: OptionDraftState,
): Partial<OptionDraftState> {
  const fields = companyFields(s);
  const fill = Object.fromEntries(
    (Object.keys(fields) as (keyof OptionDraftState)[])
      .filter((k) => !String(opt[k] ?? '').trim())
      .map((k) => [k, s ? fields[k] : parent?.[k]]),
  );
  return {
    ...fill,
    mode: s ? 'EXISTING' : 'NEW',
    existingSupplier: s,
    linkedUid: s ? undefined : parent?.uid,
    legalNameZh: s?.legalNameZh ?? parent?.legalNameZh ?? '',
    unifiedSocialCreditCode: normalizeCnCode(
      s?.unifiedSocialCreditCode ?? parent?.unifiedSocialCreditCode ?? '',
    ),
    legalVerificationConfirmed: false,
  };
}
function companyReady(o: OptionDraftState) {
  return !!(
    o.companyType &&
    o.companyAddress.trim() &&
    o.mainProducts.trim() &&
    o.province.trim() &&
    o.city.trim() &&
    o.contactName.trim() &&
    (o.contactPhone.trim() || o.contactWechat.trim()) &&
    validCnCode(o.unifiedSocialCreditCode)
  );
}
function formatDurationShort(ms: number): string {
  const absTotalMin = Math.max(0, Math.floor(Math.abs(ms) / 60_000));
  const hours = Math.floor(absTotalMin / 60);
  const mins = absTotalMin % 60;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

function stageBadgeTone(stage: string): BadgeTone {
  switch (stage) {
    case 'PENDING_ACCEPT':
      return 'orange';
    case 'IN_PROGRESS':
      return 'blue';
    case 'COMPLETED':
      return 'teal';
    default:
      return 'gray';
  }
}

function CnSlaBadge({ sla, nowMs }: { sla: CnSourcingSlaView; nowMs: number }) {
  const { t } = useTranslation();
  const received = useMemo(() => performance.now(), [sla]);
  if (sla.completedAt) {
    if (sla.isBreached)
      return (
        <Badge tone="red">
          {t('vnIntake.slaCompletedBadge')} ·{' '}
          {t('vnIntake.slaBreachedBadge', { time: formatDurationShort(sla.remainingMs) })}
        </Badge>
      );
    return (
      <Badge tone="teal">
        <Icon name="check" size={12} />
        <span>{t('vnIntake.slaCompletedBadge')}</span>
      </Badge>
    );
  }
  if (sla.isPaused) {
    return (
      <Badge tone="gray">
        <Icon name="clock" size={12} />
        <span>{t('vnIntake.slaPausedBadge')}</span>
      </Badge>
    );
  }
  const liveRemaining = sla.remainingMs - Math.max(0, nowMs - received);
  const isBreached = liveRemaining < 0 || sla.isBreached;
  const isWarning = !isBreached && liveRemaining <= 12 * 60 * 60 * 1000;
  const formatted = formatDurationShort(liveRemaining);

  if (isBreached) {
    return (
      <Badge tone="red">
        <Icon name="alert" size={12} />
        <span>{t('vnIntake.slaBreachedBadge', { time: formatted })}</span>
      </Badge>
    );
  }
  if (isWarning) {
    return (
      <Badge tone="orange">
        <Icon name="clock" size={12} />
        <span>{t('vnIntake.slaWarningBadge', { time: formatted })}</span>
      </Badge>
    );
  }
  return (
    <Badge tone="teal">
      <Icon name="clock" size={12} />
      <span>{t('vnIntake.slaHealthyBadge', { time: formatted })}</span>
    </Badge>
  );
}

export default function CnSourcingWorkspacePage() {
  const { me, activeRole } = useAuth();
  const { taskId } = useParams<{ taskId?: string }>();
  if (taskId) {
    return (
      <CnSourcingTaskDetailWorkspace key={[me?.id, activeRole, taskId].join(':')} taskId={taskId} />
    );
  }
  return <CnSourcingQueueDashboard />;
}

function OneTapZhViToggle() {
  const { t, i18n } = useTranslation();
  const { me } = useAuth();
  const isZh = i18n.language === 'zh';

  return (
    <Button
      size="sm"
      variant="soft"
      icon="globe"
      data-testid="cn-one-tap-locale-toggle"
      onClick={() => setActiveLocale(isZh ? 'vi' : 'zh', me?.id)}
    >
      {isZh ? t('cnSourcing.toggleLocaleZhToVi') : t('cnSourcing.toggleLocaleViToZh')}
    </Button>
  );
}

function CnSourcingQueueDashboard() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [stageFilter, setStageFilter] = useState<CnQueueStageFilter>('ALL');
  const [teamFilter, setTeamFilter] = useState('');
  const [mineOnly, setMineOnly] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(performance.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const refreshQueue = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['staff', 'cn-sourcing'] });
  }, [queryClient]);

  useRealtimeSubscription({
    enabled: true,
    onEvent: (event) => {
      if (event === 'sourcing.clarification' || event === 'notification.new') {
        refreshQueue();
      }
    },
  });

  const queueQuery = useQuery({
    queryKey: [
      'staff',
      'cn-sourcing',
      'queue',
      stageFilter,
      teamFilter,
      mineOnly,
      searchInput,
      page,
    ],
    refetchInterval: 60000,
    queryFn: ({ signal }) =>
      cnSourcingApi.getDashboardAndQueue(
        {
          stage: stageFilter,
          teamCode: teamFilter || undefined,
          mineOnly,
          q: searchInput.trim() || undefined,
          page,
          limit: 20,
        },
        signal,
      ),
  });

  const acceptMutation = useMutation({
    mutationFn: (targetTaskId: string) => cnSourcingApi.acceptTask(targetTaskId),
    onSuccess: (res) => {
      setConflictBanner(null);
      pushToast(t('cnSourcing.acceptSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'cn-sourcing'] });
      navigate(`/app/staff/cn-sourcing/${res.task.id}`);
    },
    onError: (err) => {
      void queryClient.invalidateQueries({ queryKey: ['staff', 'cn-sourcing'] });
      if (err instanceof ApiClientError && err.status === 409) {
        const msg = err.message || t('cnSourcing.acceptConflictToast');
        setConflictBanner(msg);
        pushToast(msg, 'error');
        return;
      }
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const viewer = queueQuery.data?.viewerContext;
  const kpis = queueQuery.data?.kpis;
  const isZh = i18n.language === 'zh';
  const assignedTeams = viewer?.assignedTeams ?? [];

  const allowedTeamDefs = (queueQuery.data?.teams ?? []).filter(
    (team) => viewer?.isLeadOrAdmin || assignedTeams.includes(team.code),
  );

  const totalPages = Math.max(
    1,
    Math.ceil((queueQuery.data?.total ?? 0) / (queueQuery.data?.limit ?? 20)),
  );

  const kpiCards: Array<{
    stage: CnQueueStageFilter;
    label: string;
    hint: string;
    value: number;
    icon: 'clock' | 'bell' | 'search' | 'check' | 'message';
  }> = [
    {
      stage: 'PENDING_ACCEPT',
      label: t('cnSourcing.kpiPendingAccept'),
      hint: t('cnSourcing.kpiPendingAcceptHint'),
      value: kpis?.pendingAcceptCount ?? 0,
      icon: 'bell',
    },
    {
      stage: 'IN_PROGRESS',
      label: t('cnSourcing.kpiInProgress'),
      hint: t('cnSourcing.kpiInProgressHint'),
      value: kpis?.inProgressCount ?? 0,
      icon: 'search',
    },
    {
      stage: 'DUE_SOON',
      label: t('cnSourcing.kpiDueSoon'),
      hint: t('cnSourcing.kpiDueSoonHint'),
      value: kpis?.dueSoonCount ?? 0,
      icon: 'clock',
    },
    {
      stage: 'COMPLETED',
      label: t('cnSourcing.kpiCompleted'),
      hint: t('cnSourcing.kpiCompletedHint'),
      value: kpis?.completedCount ?? 0,
      icon: 'check',
    },
    {
      stage: 'CLARIFICATION',
      label: t('cnSourcing.kpiClarifications'),
      hint: t('cnSourcing.kpiClarificationsHint'),
      value: kpis?.clarificationCount ?? 0,
      icon: 'message',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold tracking-widest text-teal uppercase">
            {t('cnSourcing.pageEyebrow')}
          </p>
          <h1 className="mt-1 font-heading text-2xl font-bold text-ink">
            {t('cnSourcing.pageTitle')}
          </h1>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            {t('cnSourcing.pageSubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={viewer?.isLeadOrAdmin ? 'blue' : 'teal'}>
            {viewer?.isLeadOrAdmin
              ? t('cnSourcing.leadBadge')
              : t('cnSourcing.assignedTeamsLabel', {
                  teams: assignedTeams.join(', ') || '—',
                })}
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/app/staff/sourcing-warehouse')}
          >
            {t('cnSourcing.warehouseRequote')}
          </Button>
          <OneTapZhViToggle />
        </div>
      </div>

      {conflictBanner ? (
        <Notice variant="danger" title={t('cnSourcing.acceptConflictToast')}>
          {conflictBanner}
        </Notice>
      ) : null}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {kpiCards.map((card) => {
          const active = stageFilter === card.stage;
          return (
            <button
              key={card.stage}
              aria-pressed={active}
              type="button"
              onClick={() => {
                setStageFilter((prev) => (prev === card.stage ? 'ALL' : card.stage));
                setPage(1);
              }}
              className={cn(
                'rounded-lg text-left transition focus:outline-none focus:ring-2 focus:ring-teal',
                active && 'ring-2 ring-teal',
              )}
            >
              <Metric
                label={card.label}
                value={card.value}
                hint={card.hint}
                icon={card.icon}
                className={cn(
                  'h-full transition hover:border-teal',
                  active && 'border-teal bg-mint/40',
                )}
              />
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <FormField label={t('cnSourcing.filterSearchLabel')}>
            {(props) => (
              <Input
                {...props}
                icon="search"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setPage(1);
                }}
                placeholder={t('cnSourcing.filterSearchPlaceholder')}
              />
            )}
          </FormField>

          <FormField label={t('cnSourcing.filterTeamLabel')}>
            {(props) => (
              <Select
                {...props}
                value={teamFilter}
                onChange={(e) => {
                  setTeamFilter(e.target.value);
                  setPage(1);
                }}
                options={[
                  { value: '', label: t('cnSourcing.filterAllAssignedTeams') },
                  ...allowedTeamDefs.map((team) => ({
                    value: team.code,
                    label: `${team.code} · ${isZh ? team.nameZh : team.nameVi}`,
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label={t('cnSourcing.filterStageLabel')}>
            {(props) => (
              <Select
                {...props}
                value={stageFilter}
                onChange={(e) => {
                  setStageFilter(e.target.value as CnQueueStageFilter);
                  setPage(1);
                }}
                options={[
                  { value: 'ALL', label: t('cnSourcing.filterAllStages') },
                  { value: 'PENDING_ACCEPT', label: t('cnSourcing.stagePENDING_ACCEPT') },
                  { value: 'IN_PROGRESS', label: t('cnSourcing.stageIN_PROGRESS') },
                  { value: 'DUE_SOON', label: t('cnSourcing.kpiDueSoon') },
                  { value: 'CLARIFICATION', label: t('cnSourcing.kpiClarifications') },
                  { value: 'COMPLETED', label: t('cnSourcing.stageCOMPLETED') },
                ]}
              />
            )}
          </FormField>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <Switch
            checked={mineOnly}
            onChange={(checked) => {
              setMineOnly(checked);
              setPage(1);
            }}
            label={t('cnSourcing.filterMineOnlyLabel')}
          />
        </div>
      </Card>

      {/* Queue Table */}
      <section aria-labelledby="cn-sourcing-queue-h2">
        <h2 id="cn-sourcing-queue-h2" className="sr-only">
          {t('cnSourcing.queueTitle')}
        </h2>
        <Card>
          <CardHeader
            title={t('cnSourcing.queueTitle')}
            subtitle={t('cnSourcing.queueSubtitle', { total: queueQuery.data?.total ?? 0 })}
          />

          <AsyncStateView
            isLoading={queueQuery.isLoading}
            error={queueQuery.error}
            onRetry={() => void queueQuery.refetch()}
            isEmpty={(queueQuery.data?.items.length ?? 0) === 0}
            emptyTitle={t('cnSourcing.queueEmptyTitle')}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[11px] font-bold tracking-wide text-muted uppercase">
                    <th className="px-3 py-2.5">{t('cnSourcing.colRequestNo')}</th>
                    <th className="px-3 py-2.5">{t('cnSourcing.colProduct')}</th>
                    <th className="px-3 py-2.5">{t('cnSourcing.colTeamAndCategory')}</th>
                    <th className="px-3 py-2.5">{t('cnSourcing.colQuantity')}</th>
                    <th className="px-3 py-2.5">{t('cnSourcing.colTimestamps')}</th>
                    <th className="px-3 py-2.5">{t('cnSourcing.colSla')}</th>
                    <th className="px-3 py-2.5">{t('cnSourcing.colQuotes')}</th>
                    <th className="px-3 py-2.5 text-right">{t('cnSourcing.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {queueQuery.data?.items.map((item) => {
                    const teamDef = allowedTeamDefs.find((tm) => tm.code === item.teamCode);
                    return (
                      <tr key={item.id} className="hover:bg-surface-alt/60">
                        <td className="px-3 py-3 align-top">
                          <div className="font-mono font-bold text-ink">{item.requestNo}</div>
                          <div className="mt-1">
                            <Badge tone={stageBadgeTone(item.stage)}>
                              {t(`cnSourcing.stage${item.stage}`)}
                            </Badge>
                          </div>
                        </td>

                        <td className="px-3 py-3 align-top">
                          <div className="font-bold text-ink">
                            {item.productNameZh ?? item.productNameVi ?? '—'}
                          </div>
                          {item.productNameZh && item.productNameVi ? (
                            <div className="mt-0.5 text-[11px] text-muted">
                              {item.productNameVi}
                            </div>
                          ) : null}
                        </td>

                        <td className="px-3 py-3 align-top">
                          <Badge tone="blue">
                            {item.teamCode}
                            {teamDef
                              ? ` · ${isZh ? team.nameZhSafe(teamDef) : teamDef.nameVi}`
                              : ''}
                          </Badge>
                          {item.category ? (
                            <div className="mt-1 text-[11px] text-ink">
                              {isZh
                                ? (item.category.nameZh ?? item.category.name)
                                : item.category.name}
                            </div>
                          ) : null}
                        </td>

                        <td className="px-3 py-3 align-top font-semibold text-ink">
                          {item.quantityUndetermined || item.quantity === null
                            ? t('vnIntake.qtyUndeterminedBadge')
                            : `${item.quantity.toLocaleString(i18n.language)} ${item.unit}`}
                        </td>

                        <td className="px-3 py-3 align-top text-[11px]">
                          <div className="text-muted">
                            {t('cnSourcing.dispatchedAtLabel', {
                              time: formatDateTime(item.dispatchedAt, i18n.language),
                            })}
                          </div>
                          <div className="mt-0.5 font-medium text-ink">
                            {item.acceptedAt
                              ? t('cnSourcing.acceptedAtLabel', {
                                  time: formatDateTime(item.acceptedAt, i18n.language),
                                })
                              : t('cnSourcing.notAcceptedYet')}
                          </div>
                        </td>

                        <td className="px-3 py-3 align-top">
                          <CnSlaBadge
                            sla={item.sla}

                            nowMs={nowMs}
                          />
                        </td>

                        <td className="px-3 py-3 align-top">
                          <Badge tone={item.submittedQuoteCount > 0 ? 'teal' : 'gray'}>
                            {item.submittedQuoteCount}
                          </Badge>
                        </td>

                        <td className="px-3 py-3 text-right align-top">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {!item.acceptedAt && !item.completedAt ? (
                              <Button
                                size="sm"
                                variant="primary"
                                loading={
                                  acceptMutation.isPending && acceptMutation.variables === item.id
                                }
                                onClick={() => acceptMutation.mutate(item.id)}
                              >
                                {t('cnSourcing.acceptTaskAction')}
                              </Button>
                            ) : null}

                            <Button
                              size="sm"
                              variant={item.acceptedAt ? 'primary' : 'secondary'}
                              onClick={() => navigate(`/app/staff/cn-sourcing/${item.id}`)}
                            >
                              {t('cnSourcing.openWorkspaceAction')}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4">
              <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
            </div>
          </AsyncStateView>
        </Card>
      </section>
    </div>
  );
}

const team = {
  nameZhSafe: (def: { nameZh: string }) => def.nameZh,
};

function CnSourcingTaskDetailWorkspace({ taskId }: { taskId: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const isZh = i18n.language === 'zh';

  const [nowMs, setNowMs] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(performance.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const { me, activeRole } = useAuth();
  const detailQuery = useQuery({
    gcTime: 0,
    queryKey: ['staff', 'cn-sourcing', 'detail', taskId, me?.id, activeRole],
    queryFn: ({ signal }) => cnSourcingApi.getTaskDetail(taskId, signal),
  });

  useRealtimeSubscription({
    enabled: true,
    onEvent: (event, payload) => {
      if (event === 'sourcing.clarification' && (!payload?.taskId || payload.taskId === taskId)) {
        void detailQuery.refetch();
      }
    },
  });

  // UI state
  const location = useLocation();
  const [tool, setTool] = useState<string | null>(null);
  const targetClarification = useNoticeTarget('clarification', tool === 'ask');
  const [expanded, setExpanded] = useState(false);
  const [removing, setRemoving] = useState('');
  const cancelRemoval = useCallback(() => setRemoving(''), []);
  const [focused, setFocused] = useState('');
  const closeTool = useCallback(() => setTool(null), []);
  const openTool = (name: string) => {
    setExpanded(false);
    setTool(name);
  };
  useEffect(() => {
    if (new URLSearchParams(location.search).has('handoff')) setTool(null);
    else if (
      new URLSearchParams(location.search).has('messageId') ||
      new URLSearchParams(location.search).has('clarification')
    )
      setTool('ask');
  }, [location.key, location.search]);

  const [inquiry, setInquiry] = useState<{ source: string; zh: string; vi: string } | null>(null);
  const [directory, setDirectory] = useState({ q: '', account: '', page: 1, selected: '' });
  const [provinceRegion, setProvinceRegion] = useState<CnMacroRegion | 'ALL'>('ALL');
  const [priorityOnly, setPriorityOnly] = useState(false);
  const [provinceSearch, setProvinceSearch] = useState('');
  const [checkedChannels, setCheckedChannels] = useState<CnSourcingChannel[]>([]);
  const [resultNotes, setResultNotes] = useState('');
  const [optionsDraft, setOptionsDraft] = useState<OptionDraftState[]>([]);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [attempted, setAttempted] = useState(false);
  const identities = useIdentityChecks(optionsDraft);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);

  const [expectedVersion, setVersion] = useState('');
  const hydrateFromTask = (data: CnSourcingTaskDetailResponse, replace = false) => {
    setVersion(data.task.version ?? '');
    setCheckedChannels(data.task.sourcingChannelsUsed);
    setResultNotes(data.task.cnResultNotes ?? '');
    if (replace || optionsDraft.length === 0) {
      const { requirement, reQuoteSuppliers } = data.task;
      if (data.task.draft) {
        const { cards, active } = data.task.draft;
        setOptionsDraft(
          cards.map(({ supplierContactName, supplierContactPhone, ...card }) => ({
            ...card,
            manualReview:
              data.task.reviewRevisionId &&
              card.reviewB !== data.task.reviewRevisionId &&
              card.manualReview
                ? {
                    ...card.manualReview,
                    checked: card.manualReview.checked.filter((k) => k !== 'specs'),
                  }
                : card.manualReview,
            product:
              card.product &&
              data.task.reviewRevisionId &&
              card.reviewB !== data.task.reviewRevisionId
                ? { ...card.product, confirmed: false }
                : card.product,
            unifiedSocialCreditCode: normalizeCnCode(
              card.existingSupplier?.unifiedSocialCreditCode || card.unifiedSocialCreditCode,
            ),
            companyFiles: [
              ...(card.companyFiles ?? []),
              ...(card.businessLicenseFileId
                ? [
                    {
                      group: 'license' as const,
                      id: card.businessLicenseFileId,
                      name: card.businessLicenseName || t('cnCompany.license'),
                    },
                  ]
                : []),
              ...(card.businessCardFileId
                ? [
                    {
                      group: 'card' as const,
                      id: card.businessCardFileId,
                      name: card.businessCardName || t('cnCompany.card'),
                    },
                  ]
                : []),
            ],
            businessLicenseFileId: null,
            businessLicenseName: '',
            businessCardFileId: null,
            businessCardName: '',
            contactName: supplierContactName ?? '',
            contactPhone: supplierContactPhone ?? '',
            contactWechat: card.contactWechat ?? '',
            source1688Url: card.source1688Url ?? '',
            websiteUrl: card.websiteUrl ?? '',
            unitPriceCny: card.unitPriceCny ?? '',
          })),
        );
        setFocused(active);
      } else if (reQuoteSuppliers?.length) {
        setOptionsDraft(
          reQuoteSuppliers.map((supplier, index) => ({
            ...createEmptyOptionDraft(requirement.quantity, requirement.unit, index + 1),
            ...companyFields(supplier),
            mode: 'EXISTING',
            existingSupplier: supplier,
            legalVerificationConfirmed: supplier.legalVerificationStatus === 'VERIFIED',
          })),
        );
        closeTool();
      } else {
        setOptionsDraft([createEmptyOptionDraft(requirement.quantity, requirement.unit, 1)]);
      }
    }
  };

  const reviewId = detailQuery.data?.task.reviewRevisionId;
  useEffect(() => {
    if (reviewId && detailQuery.data?.task.version) {
      setVersion(detailQuery.data.task.version);
      setOptionsDraft((prev) =>
        prev.map((card) =>
          card.product && card.reviewB !== reviewId
            ? editCnOption(card, { product: { ...card.product, confirmed: false } })
            : card,
        ),
      );
    }
  }, [reviewId]);
  const taskSyncKey = detailQuery.data
    ? `${detailQuery.data.task.id}:${detailQuery.data.task.acceptedAt ?? ''}:${detailQuery.data.task.completedAt ?? ''}`
    : '';

  useEffect(() => {
    if (detailQuery.data) {
      hydrateFromTask(detailQuery.data);
    }
  }, [taskSyncKey]);

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      pushToast(t('cnSourcing.copyError'), 'error');
      return;
    }
    pushToast(t('cnSourcing.copiedToast'), 'info');
  };

  const acceptMutation = useMutation({
    mutationFn: () => cnSourcingApi.acceptTask(taskId),
    onSuccess: (res) => {
      setConflictBanner(null);
      hydrateFromTask(res);
      pushToast(t('cnSourcing.acceptSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'cn-sourcing'] });
    },
    onError: (err) => {
      void detailQuery.refetch();
      if (err instanceof ApiClientError && err.status === 409) {
        const msg = err.message || t('cnSourcing.acceptConflictToast');
        setConflictBanner(msg);
        pushToast(msg, 'error');
        return;
      }
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const saveProgressMutation = useMutation({
    mutationFn: () =>
      cnSourcingApi.saveProgress(taskId, {
        expectedVersion,
        draft: cnDraft(optionsDraft, focused),
        sourcingChannelsUsed: checkedChannels,
        cnResultNotes: resultNotes.trim() || null,
      }),
    onSuccess: (res) => {
      hydrateFromTask(res);
      pushToast(t('cnSourcing.progressSavedToast'), 'info');
      if (res.task.draft?.conflicts?.some((c) => c.warehouse || c.duplicate || c.nameWarning))
        pushToast(t('cnIdentity.saved'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'cn-sourcing'] });
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const submitResultsMutation = useMutation({
    mutationFn: async () => {
      if (!batchReady || chosen.length !== batch.length) throw new Error(t('cnBatch.required'));
      const selected = batch.map((e) => e.opt);
      const rest = optionsDraft.filter((o) => !selected.includes(o));
      if (
        !checkedChannels.length &&
        selected.some((opt) => opt.sourceChannel !== 'DIRECT_RECONTACT')
      ) {
        throw new Error(t('cnSourcing.validationChannelRequired'));
      }

      const payloads: CnSupplierOptionSubmissionPayload[] = [];
      for (const { index, opt } of batch) {
        const hasExisting = opt.mode === 'EXISTING' && opt.existingSupplier;
        const hasNewName = opt.mode === 'NEW' && opt.legalNameZh.trim().length >= 2;
        if (
          opt.establishedYear &&
          (!/^[1-9]\d{3}$/.test(opt.establishedYear) ||
            Number(opt.establishedYear) > new Date().getUTCFullYear())
        )
          throw new Error(t('supplierDirectory.invalidYear'));
        if (!opt.sourceChannel || !quoteSources(opt, checkedChannels).includes(opt.sourceChannel))
          throw new Error(
            t('cnSourcing.optionCardHeading', { index: index + 1 }) +
              ' · ' +
              t('cnSourcing.requireSource'),
          );
        if (!hasExisting && !hasNewName)
          throw new Error(t('cnSourcing.validationSupplierRequired'));
        const pricing = evaluatePricing(opt);
        const terms = evaluateTerms(opt);
        if (pricing.issues.length || opt.taxIncluded === null || !terms)
          throw new Error(
            t('cnSourcing.optionCardHeading', { index: index + 1 }) +
              ' · ' +
              (pricing.issues.length
                ? t(`cnSourcing.${pricing.issues[0]}`)
                : t('cnTerms.required')),
          );
        const fulfillment = normalizeFulfillment(opt.fulfillment);
        if (!fulfillment)
          throw new Error(
            t('cnSourcing.optionCardHeading', { index: index + 1 }) +
              ' · ' +
              t('cnFulfillment.required'),
          );
        const comparison = evaluateProduct(opt, original?.specifications ?? []);
        if (!comparison.ready || !comparison.product.confirmed)
          throw new Error(
            t('cnSourcing.optionCardHeading', { index: index + 1 }) +
              ' · ' +
              t(original?.specifications.length ? 'cnProduct.required' : 'cnProduct.drawing'),
          );
        if (identities[index].blocked)
          throw new Error(
            t('cnSourcing.optionCardHeading', { index: index + 1 }) + ' · ' + t('cnIdentity.check'),
          );
        if (!companyReady(opt))
          throw new Error(
            t('cnSourcing.optionCardHeading', { index: index + 1 }) +
              ' · ' +
              t('cnCompany.required'),
          );
        if (!completeCnReview(opt.manualReview))
          throw new Error(
            t('cnSourcing.optionCardHeading', { index: index + 1 }) +
              ' · ' +
              t('cnReview.required'),
          );
        payloads.push({
          manualReview: opt.manualReview,
          companyType: opt.companyType,
          companyAddress: opt.companyAddress.trim(),
          mainProducts: opt.mainProducts.trim(),
          legalNameEn: opt.legalNameEn.trim() || undefined,
          companyFiles: opt.companyFiles,
          existingWarehouseSupplierId: hasExisting ? hasExisting.id : undefined,
          model: opt.model.trim() || undefined,
          linkedOption: batchParent(selected, opt),
          legalNameZh:
            opt.mode === 'NEW' ? opt.legalNameZh.trim() : opt.existingSupplier?.legalNameZh,
          unifiedSocialCreditCode: opt.unifiedSocialCreditCode.trim() || undefined,
          province: opt.province.trim() || undefined,
          city: opt.city.trim() || undefined,
          industrialCluster: opt.industrialCluster.trim() || undefined,
          establishedYear: opt.establishedYear ? Number(opt.establishedYear) : undefined,
          factoryScale: opt.factoryScale.trim() || undefined,
          certificationsSummary: opt.certificationsSummary.trim() || undefined,
          sourceChannel: opt.sourceChannel,
          sourceNote: opt.sourceNotes[opt.sourceChannel]?.trim() || undefined,
          source1688Url: opt.source1688Url.trim() || undefined,
          websiteUrl: opt.websiteUrl.trim() || undefined,
          contactName: opt.contactName.trim() || undefined,
          contactPhone: opt.contactPhone.trim() || undefined,
          contactWechat: opt.contactWechat.trim() || undefined,
          businessLicenseFileId: opt.businessLicenseFileId ?? undefined,
          businessCardFileId: opt.businessCardFileId ?? undefined,
          legalVerificationConfirmed: opt.legalVerificationConfirmed,
          ...pricing.input,
          incoterms: opt.incoterms,
          taxIncluded: opt.taxIncluded,
          ...terms,
          fulfillment,
          warrantyTerms: opt.warrantyTerms.trim() || undefined,
          ...(reviewId
            ? {
                revisionReview: {
                  revisionId: reviewId,
                  product: true as const,
                  verification: true as const,
                },
              }
            : {}),
          product: { ...comparison.product, title: opt.productName.trim() },
          specMatchStatus: !original?.specifications.length
            ? 'NEEDS_REVIEW'
            : comparison.exact
              ? 'EXACT_MATCH'
              : opt.specMatchStatus === 'ALTERNATIVE'
                ? 'ALTERNATIVE'
                : 'MINOR_DIFF',
          specDiffNotes:
            !original?.specifications.length || comparison.exact
              ? undefined
              : opt.specDiffNotes.trim(),
          quoteAttachmentFileIds: opt.quoteAttachmentFileIds,
        });
      }

      return cnSourcingApi.submitResults(taskId, {
        expectedVersion,
        sourcingChannelsUsed: checkedChannels,
        cnResultNotes: resultNotes.trim() || null,
        remainingDraft: rest.length ? cnDraft(rest, focused) : undefined,
        options: payloads,
      });
    },
    onSuccess: (res) => {
      setChosen([]);
      setAttempted(false);
      closeTool();
      queryClient.setQueryData(['staff', 'cn-sourcing', 'detail', taskId, me?.id, activeRole], res);
      hydrateFromTask(res, !res.task.completedAt);
      pushToast(t('cnSourcing.submitSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'cn-sourcing'] });
      void detailQuery.refetch();
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const handleFileUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    key: string,
    onUploaded: (fileId: string, fileName: string) => void,
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingKey(key);
    try {
      const quote = key.startsWith('qfile-');
      if (
        quote &&
        (!CN_QUOTE_MIMES.includes(file.type) ||
          !file.size ||
          file.size > cnQuoteFileLimit(file.type))
      )
        throw new Error(t('cnFulfillment.invalidFile'));
      const uploaded = await uploadPlatformFile(
        file,
        quote ? 'cn_quote' : key.startsWith('company-') ? 'cn_company' : 'general',
      );
      onUploaded(uploaded.fileId, uploaded.name);
      pushToast(t('cnSourcing.fileUploadedToast'), 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setUploadingKey(null);
      e.target.value = '';
    }
  };

  // Keep the card mounted but never transfer contacts, prices or documents across factories.
  const resetSupplier = (
    draft: OptionDraftState,
    mode: OptionDraftState['mode'],
    supplier?: CnWarehouseSupplierOption,
  ) => ({
    ...createEmptyOptionDraft(
      detailQuery.data?.task.requirement.quantity ?? null,
      detailQuery.data?.task.requirement.unit ?? 'pcs',
      1,
    ),
    ...companyFields(supplier),
    uid: draft.uid,
    linkedUid: undefined,
    mode,
    existingSupplier: supplier,
    legalVerificationConfirmed: supplier?.legalVerificationStatus === 'VERIFIED',
  });

  const detail = detailQuery.data;
  const task = detail?.task;
  const original = task?.requirement;
  const missing =
    original &&
    (!original.productNameZh ||
      original.specifications.some((s) => !s.labelZh || !s.valueZh) ||
      (original.technicalNotesForCn &&
        !original.technicalNotesForCn.includes('中文 · ') &&
        !/[\u3400-\u9fff]/u.test(original.technicalNotesForCn)));
  const translation = useQuery({
    queryKey: [
      'staff',
      'cn-sourcing',
      'translate',
      taskId,
      original?.productNameVi,
      original?.specifications,
      original?.technicalNotesForCn,
    ],
    queryFn: ({ signal }) =>
      apiRequest<RfqTranslation>(
        '/api/v1/staff/cn-sourcing/' + encodeURIComponent(taskId) + '/translate',
        { method: 'POST', signal },
      ),
    enabled: Boolean(
      missing && (detail?.viewerContext.isAcceptedByMe || detail?.viewerContext.isLeadOrAdmin),
    ),
    retry: false,
    staleTime: 300000,
    gcTime: 0,
  });
  const req =
    original && missing && translation.data?.normalizedSpecs
      ? {
          ...original,
          productNameZh: translation.data.normalizedProductNameZh ?? original.productNameZh,
          specifications: translation.data.normalizedSpecs,
          technicalNotesForCn: translation.data.internalNotesForCn ?? original.technicalNotesForCn,
        }
      : original;
  const toolkit = detail?.toolkit;
  const canEdit = detail?.viewerContext.canEdit ?? false;
  const thread = useThread(
    detail?.viewerContext.isAcceptedByMe || detail?.viewerContext.isLeadOrAdmin
      ? taskId
      : undefined,
  );
  const { refetch: reloadTask } = detailQuery;
  const applied = thread.data?.baseRevision;
  useEffect(() => {
    if (applied) void reloadTask();
  }, [applied, reloadTask]);
  const unresolved = openIssues(thread.data).length;
  const isReQuote = !!task?.reQuoteSuppliers?.length;
  const lockSupplier =
    !canEdit ||
    saveProgressMutation.isPending ||
    uploadingKey !== null ||
    submitResultsMutation.isPending;

  const filteredProvinces = useMemo(
    () => searchAreas(task?.teamCode ?? null, provinceRegion, provinceSearch, priorityOnly),
    [provinceRegion, provinceSearch, task?.teamCode, priorityOnly],
  );

  const toggleChannel = (channel: CnSourcingChannel, checked: boolean) => {
    if (!checked)
      setOptionsDraft((prev) =>
        prev.map((opt) => (opt.sourceChannel === channel ? { ...opt, sourceChannel: '' } : opt)),
      );
    setCheckedChannels((prev) =>
      CN_SOURCING_CHANNELS.filter((key) => (key === channel ? checked : prev.includes(key))),
    );
  };

  const updateOption = (idx: number, patch: Partial<OptionDraftState>) => {
    setChosen((prev) => prev.filter((uid) => uid !== optionsDraft[idx]?.uid));
    setOptionsDraft((prev) => prev.map((o, i) => (i === idx ? editCnOption(o, patch) : o)));
  };

  const tools = ['clusters', 'channels', 'warehouse', 'inquiry', 'ask'];
  const entries = optionsDraft.map((opt, index) => {
    const name = opt.mode === 'NEW' ? opt.legalNameZh.trim() : opt.existingSupplier?.legalNameZh;
    const pricing = evaluatePricing(opt);
    const price = isCnQuotePrice(pricing.input.unitPriceCny)
      ? formatMoney(pricing.input.unitPriceCny, 'CNY', i18n.language, 4)
      : '—';
    const progress = cnProgress(
      opt,
      original?.specifications ?? [],
      checkedChannels,
      identities[index].blocked,
      reviewId,
    );
    return {
      opt,
      pricing,
      index,
      name,
      price,
      progress,
      percent: progress.percent,
      absent: Object.values(progress.missing).flat(),
    };
  });
  const batch = entries.filter((e) => chosen.includes(e.opt.uid) && e.progress.ready);
  const batchReady = canEdit && !task?.draftLocked && !unresolved && batch.length > 0;
  const active = entries.find((r) => r.opt.uid === focused) ?? entries[0];
  const jump = (uid: string, field?: string) => {
    const card = document.getElementById(uid);
    const control =
      field &&
      card?.querySelector<HTMLElement>(
        '[data-entry="' + field + '"],[data-testid="' + field + '"]',
      );
    setFocused(uid);
    const target = control || card;

    if (control && control.matches(':disabled')) {
      const label = control.closest('label');
      if (label) {
        label.tabIndex = -1;
        label.focus({ preventScroll: true });
      }
    } else target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'center' });
  };
  const selectCard = (uid: string, field?: string) => {
    closeTool();
    setFocused(uid);
    requestAnimationFrame(() => jump(uid, field));
  };
  const fresh = () =>
    createEmptyOptionDraft(req?.quantity ?? null, req?.unit ?? 'pcs', optionsDraft.length + 1);
  const blank = () =>
    optionsDraft.find((o) => {
      const initial = fresh();
      return (Object.keys(o) as (keyof OptionDraftState)[]).every(
        (key) => key === 'uid' || JSON.stringify(o[key]) === JSON.stringify(initial[key]),
      );
    });
  const existingIndex = (id: string, productName = '') =>
    optionsDraft.findIndex(
      (o) => o.existingSupplier?.id === id && (!productName || o.productName === productName),
    );
  const applyWarehouseSupplierToDraft = (
    supplier?: CnWarehouseSupplierOption,
    productName = '',
  ) => {
    const hit = supplier ? optionsDraft[existingIndex(supplier.id, productName)] : undefined;
    if (hit) return selectCard(hit.uid);
    if (isReQuote || lockSupplier) return;
    const empty = blank();
    if (!empty && optionsDraft.length + (task?.submittedQuotes.length ?? 0) >= 10) {
      pushToast(t('cnCards.limit'), 'error');
      return;
    }
    const next = empty ?? fresh();
    const card = supplier ? { ...resetSupplier(next, 'EXISTING', supplier), productName } : next;
    setOptionsDraft((prev) =>
      empty ? prev.map((o) => (o.uid === empty.uid ? card : o)) : [...prev, card],
    );
    selectCard(next.uid);
  };
  const removeEntry = entries.find((e) => e.opt.uid === removing);
  const confirmRemoval = () => {
    if (!removeEntry || lockSupplier) return;
    setChosen((prev) => prev.filter((uid) => uid !== removing));
    const kept = optionsDraft.filter((o) => o.uid !== removing);
    if (!kept.length) kept.push(fresh());
    setOptionsDraft(kept);
    setRemoving('');
    selectCard(kept[Math.min(removeEntry.index, kept.length - 1)].uid);
  };
  const progressList = (
    <div className="space-y-3 text-sm [overflow-wrap:anywhere]">
      {entries.map(({ opt, index, name, price, progress, percent }) => (
        <section key={opt.uid} className="rounded-lg border border-line bg-surface p-3">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-teal">
            <span>{t('cnSourcing.optionCardHeading', { index: index + 1 })}</span>
            <span>{percent}%</span>
          </div>
          <div className="my-2 h-1.5 overflow-hidden rounded-full bg-surface-alt">
            <div className="h-full bg-teal" style={{ width: percent + '%' }} />
          </div>
          <strong>{name || '—'}</strong>
          <p className="mt-1 font-mono text-sm">
            <span data-testid="cn-price">{price}</span> · {opt.quantityRaw || '—'} {opt.unit}
          </p>

          <CnProgressLinks
            progress={progress}
            rows={original?.specifications ?? []}
            blocked={unresolved > 0}
            jump={(field) => jump(opt.uid, field)}
          />
        </section>
      ))}
      {unresolved > 0 && (
        <div className="grid gap-2 text-warning">
          <strong>{t('thread.open', { count: unresolved })}</strong>
          {openIssues(thread.data).map(
            ({ id, issue }) =>
              issue && (
                <button
                  key={id}
                  type="button"
                  className="rounded-md border border-current p-2 text-left"
                  onClick={() =>
                    navigate({
                      search: new URLSearchParams({ thread: taskId, messageId: id }).toString(),
                    })
                  }
                >
                  {issue.code} · {t('thread.' + issue.group)} ·{' '}
                  {t(
                    !issue.replied && !issue.corrected
                      ? 'thread.waitBoth'
                      : issue.replied
                        ? 'thread.waitCorrection'
                        : 'thread.waitAnswer',
                  )}{' '}
                  →
                </button>
              ),
          )}
        </div>
      )}
    </div>
  );
  const safeLinks =
    req?.referenceLinks.filter((link) => {
      if (!/^https?:\/\//i.test(link) || /[\\\s]/.test(link)) return false;
      try {
        const parsed = new URL(link);
        return !parsed.username && !parsed.password && !/\p{Cc}/u.test(decodeURIComponent(link));
      } catch {
        return false;
      }
    }) ?? [];
  const targetPrice =
    req?.targetUnitPrice && req.targetCurrency
      ? formatMoney(req.targetUnitPrice, req.targetCurrency, i18n.language, 4, 2)
      : '—';
  return (
    <AsyncStateView
      isLoading={detailQuery.isLoading}
      error={detailQuery.error}
      onRetry={() => void detailQuery.refetch()}
    >
      {detail && task && req && toolkit ? (
        <div
          className="space-y-5"
          onFocusCapture={(event) => {
            const field = event.target;
            if (
              !field.matches(':focus-visible') ||
              field.closest('nav.sticky, [role="dialog"]') ||
              !event.currentTarget.contains(field)
            )
              return;
            const bounds = field.getBoundingClientRect();
            const tools = event.currentTarget.querySelector('nav');
            const top = tools && tools.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING
              ? tools.getBoundingClientRect().bottom
              : 68;
            const bar = document.querySelector('[data-mobile-nav]');
            const bottom = bar?.getBoundingClientRect().top || window.innerHeight;
            if (bounds.top < top || bounds.bottom > bottom)
              field.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' });
          }}
        >
          {/* Top Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-4 shadow-card">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  icon="arrowLeft"
                  onClick={() => navigate('/app/staff/cn-sourcing')}
                >
                  {t('cnSourcing.backToQueue')}
                </Button>
                <h1 className="font-mono text-base font-bold text-ink">{task.requestNo}</h1>
                <Badge tone="blue">
                  {task.teamCode}
                  {task.teamDefinition
                    ? ` · ${isZh ? task.teamDefinition.nameZh : task.teamDefinition.nameVi}`
                    : ''}
                </Badge>
                <CnSlaBadge sla={task.sla} nowMs={nowMs} />
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-muted">
                <span>
                  {t('cnSourcing.dispatchedAtLabel', {
                    time: formatDateTime(task.dispatchedAt, i18n.language),
                  })}
                </span>
                <span
                  className="font-semibold text-ink"
                  data-testid="cn-accepted"
                  data-time={task.acceptedAt}
                >
                  {task.acceptedAt
                    ? t('cnSourcing.acceptedAtLabel', {
                        time: formatDateTime(task.acceptedAt, i18n.language),
                      })
                    : t('cnSourcing.notAcceptedYet')}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {detail.viewerContext.canAccept ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={acceptMutation.isPending}
                  onClick={() => acceptMutation.mutate()}
                >
                  {t('cnSourcing.acceptTaskAction')}
                </Button>
              ) : null}
              <OneTapZhViToggle />
            </div>
          </div>

          {conflictBanner ? (
            <Notice variant="danger" title={t('cnSourcing.acceptConflictToast')}>
              {conflictBanner}
            </Notice>
          ) : null}

          {detail.viewerContext.canAccept ? (
            <Notice variant="warning" title={t('cnSourcing.acceptRequiredBannerTitle')}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{t('cnSourcing.acceptRequiredBannerBody')}</span>
                <Button
                  size="sm"
                  variant="primary"
                  loading={acceptMutation.isPending}
                  onClick={() => acceptMutation.mutate()}
                >
                  {t('cnSourcing.acceptTaskAction')}
                </Button>
              </div>
            </Notice>
          ) : task.completedAt ? (
            <Notice variant="info" title={t('cnSourcing.completedBannerTitle')}>
              {t('cnSourcing.completedBannerBody', { count: task.submittedQuotes.length })}
            </Notice>
          ) : null}

          <h2 className="sr-only">{t('cnSourcing.pageTitle')}</h2>
          <nav
            aria-label={t('desk.tools')}
            className="sticky top-[68px] max-h-[35dvh] overflow-y-auto xl:max-h-none z-20 rounded-xl border border-line bg-surface p-2 text-sm shadow-card xl:top-20"
          >
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-teal xl:hidden">
              <button
                className="rounded-md bg-teal px-2 py-2 text-white"
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {t('desk.tools')} {expanded ? '−' : '+'}
              </button>
              <button
                type="button"
                className="py-2"
                data-testid="cn-ask-shortcut"
                onClick={() => openTool('ask')}
              >
                {t('desk.ask')}
                {unresolved ? ' (' + unresolved + ')' : ''}
              </button>
              {active && (
                <button
                  type="button"
                  className="py-2"
                  onClick={() => jump(active.opt.uid, active.absent[0])}
                >
                  #{active.index + 1} · {active.percent}%
                </button>
              )}
            </div>
            <div
              className={cn(
                'space-y-1 xl:grid xl:grid-cols-5 xl:gap-2 xl:space-y-0',
                !expanded && 'hidden',
              )}
            >
              {tools.map((key, i) => (
                <button
                  type="button"
                  key={key}
                  data-testid={'cn-tool-' + key}
                  className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface-alt px-2 py-3 text-left text-sm font-semibold hover:border-teal hover:bg-teal/10 xl:justify-center xl:text-center"
                  onClick={() => openTool(key)}
                >
                  <Icon
                    className="text-teal"
                    name={(['globe', 'search', 'store', 'file', 'message'] as const)[i]}
                    size={17}
                  />
                  <span>
                    {t('desk.' + key)}
                    {key === 'channels'
                      ? ' (' + checkedChannels.length + '/6)'
                      : key === 'ask' && unresolved
                        ? ' (' + unresolved + ')'
                        : ''}
                  </span>
                </button>
              ))}
            </div>
          </nav>
          <section
            className="min-w-0 rounded-xl border border-line border-t-2 border-t-teal bg-surface p-4 text-sm shadow-card [overflow-wrap:anywhere]"
            data-testid="cn-summary"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 lg:grid lg:grid-cols-[minmax(0,2fr)_1fr_1fr_auto] lg:divide-x lg:divide-line lg:[&>*+*]:pl-5">
              <div className="min-w-0 flex-1 lg:contents">
                <h2 className="line-clamp-2 text-base font-bold">
                  {(isZh ? req.productNameZh : req.productNameVi) ||
                    req.productNameVi ||
                    req.productNameZh ||
                    '—'}
                </h2>
                <p className="mt-1 text-sm text-muted">
                  {t('cnSourcing.reqQuantity')} ·{' '}
                  <b className="text-ink">
                    {req.quantityUndetermined || req.quantity === null
                      ? t('vnIntake.qtyUndeterminedBadge')
                      : req.quantity.toLocaleString(i18n.language) + ' ' + bilingualUnit(req.unit)}
                  </b>
                </p>
              </div>
              <div>
                <p className="text-xs text-muted">{t('desk.target')}</p>
                <strong>{targetPrice}</strong>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => openTool('sheet')}
                data-testid="cn-sheet"
              >
                {t('desk.sheet')}
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-xs">
              {req.specifications.slice(0, 9).map((s, i) => (
                <span key={i} className="max-w-full truncate rounded-md bg-surface-alt px-2 py-1.5">
                  {(isZh && s.labelZh) || s.labelVi} ·{' '}
                  <b>{formatSpec((isZh && s.valueZh) || s.valueVi, s.unit)}</b>
                </span>
              ))}
              {req.specifications.length > 9 && (
                <button type="button" onClick={() => openTool('sheet')}>
                  +{req.specifications.length - 9}
                </button>
              )}
              <button
                type="button"
                className="font-semibold text-teal"
                onClick={() => openTool('sheet')}
              >
                {t('cnSourcing.reqAttachments', { count: req.attachments.length })}
              </button>
            </div>
          </section>
          {task.draftLocked && (
            <p role="alert" className="rounded-lg border border-line p-3">
              {t('cnLibrary.restricted')}
            </p>
          )}
          {/* Submitted Quotes History (if already submitted) */}
          {task.submittedQuotes.length > 0 ? (
            <Card>
              <CardHeader
                title={t('cnSourcing.submittedQuotesHistoryTitle', {
                  count: task.submittedQuotes.length,
                })}
              />
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {task.submittedQuotes.map((sq, idx) => (
                  <div
                    key={sq.id}
                    className="rounded-md border border-line bg-surface-alt/50 p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-ink">
                        {t('cnBatch.sent')} · {formatDateTime(sq.quotedAt, i18n.language)} · #
                        {idx + 1} · {sq.supplier.legalNameZh}
                      </span>
                      <Badge
                        tone={
                          sq.supplier.legalVerificationStatus === 'VERIFIED' ? 'teal' : 'orange'
                        }
                      >
                        {sq.supplier.legalVerificationStatus}
                      </Badge>
                    </div>
                    <SupplierOrigin supplier={sq.supplier} />
                    {sq.handoffRevision && (
                      <HandoffRevision
                        key={sq.handoffRevision.pending?.id ?? sq.id}
                        quote={sq}
                        info={sq.handoffRevision}
                      />
                    )}
                    <div className="mt-2 text-xs">{t('cnSourcing.quoteOrigin')}</div>
                    {sq.offeredProduct && (
                      <p>
                        {sq.offeredProduct.details} {sq.offeredProduct.title} ·{' '}
                        {sq.offeredProduct.brand} · {sq.offeredProduct.values.join(' / ')}{' '}
                        {sq.offeredProduct.alternative}
                      </p>
                    )}
                    {sq.model && <strong>{sq.model}</strong>}
                    <QuoteSource channel={sq.sourceChannel} note={sq.sourceNote} />
                    {sq.discoverySnapshot && (
                      <div className="text-xs">
                        {t(
                          sq.discoverySnapshot.account === 'linked'
                            ? 'cnSourcing.registeredSupplier'
                            : 'cnSourcing.externalSupplier',
                        )}{' '}
                        · {t('cnSourcing.firstSource')}
                        <QuoteSource channel={sq.discoverySnapshot.firstSourceChannel} />
                        {t('cnIdentity.searched')}{' '}
                        {sq.discoverySnapshot.searched
                          .map((ch) => t(`cnSourcing.channel${ch}`))
                          .join(' · ')}
                      </div>
                    )}
                    {sq.validUntil && (
                      <p>
                        {t('cnSourcing.validUntil')} {sq.validUntil}
                      </p>
                    )}
                    <div className="mt-2 font-mono text-base font-bold text-teal">
                      {sq.unitPriceCny ? '¥' + sq.unitPriceCny + ' / ' + sq.unit : '—'}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <Badge tone="gray">MOQ {sq.moq}</Badge>
                      <Badge tone="blue">{sq.incoterms}</Badge>
                      <Badge tone={sq.taxIncluded ? 'teal' : 'gray'}>
                        {sq.taxIncluded
                          ? t('vnIntake.warehouseTaxIncluded')
                          : t('vnIntake.warehouseTaxExcluded')}
                      </Badge>
                      <Badge tone={sq.specMatchStatus === 'EXACT_MATCH' ? 'teal' : 'orange'}>
                        {t(`cnSourcing.specMatch${sq.specMatchStatus}`, {
                          defaultValue: sq.specMatchStatus,
                        })}
                      </Badge>
                    </div>
                    <CnTermsSummary quote={sq} />
                    <CnFulfillmentSummary value={sq.fulfillment} />
                    <CnReviewSummary review={sq.manualReview} />
                    <p>{sq.warrantyTerms}</p>
                    {sq.specDiffNotes ? (
                      <p className="mt-1.5 text-[11px] text-muted">{sq.specDiffNotes}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            </Card>
          ) : null}
          <Modal open={!!removeEntry} title={t('cnCards.confirm')} onClose={cancelRemoval}>
            {removeEntry && (
              <div className="space-y-3 [overflow-wrap:anywhere]">
                <p>
                  {removeEntry.name || '—'} · {removeEntry.opt.productName || '—'} ·{' '}
                  {removeEntry.opt.model || '—'} · {removeEntry.price}
                </p>
                <p>{t('cnCards.explain')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={cancelRemoval}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    data-testid="cn-confirm-remove"
                    variant="danger"
                    disabled={lockSupplier}
                    onClick={confirmRemoval}
                  >
                    {t('common.confirm')}
                  </Button>
                </div>
              </div>
            )}
          </Modal>
          <Modal
            open={!!tool}
            title={tool ? t('desk.' + tool) : ''}
            onClose={closeTool}
            maxWidthClass={tool === 'compare' ? 'max-w-6xl' : 'max-w-4xl'}
          >
            {tool === 'sheet' && (
              <>
                <p className="mb-3 text-sm">
                  {t('desk.target')} · {targetPrice}
                </p>{' '}
                <Card className="h-full border-l-4 border-l-teal">
                  <CardHeader
                    title={t('cnSourcing.reqCardTitle')}
                    subtitle={t('cnSourcing.reqCardSubtitle')}
                  />

                  <div className="space-y-4 text-xs">
                    <dl className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface-alt/40 p-3.5 sm:grid-cols-2">
                      <div>
                        <dt className="text-muted">{t('cnSourcing.reqProductZh')}</dt>
                        <dd className="text-sm font-bold text-teal">{req.productNameZh ?? '—'}</dd>
                        {translation.isFetching ? (
                          <dd>{t('reviewFiles.translating')}</dd>
                        ) : translation.isError || translation.data?.partial ? (
                          <dd>
                            <button
                              type="button"
                              className="text-teal underline"
                              onClick={() => void translation.refetch()}
                            >
                              {t('reviewFiles.translate')}
                            </button>
                          </dd>
                        ) : null}
                      </div>
                      <div>
                        <dt className="text-muted">{t('cnSourcing.reqProductVi')}</dt>
                        <dd className="font-semibold text-ink">{req.productNameVi ?? '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-muted">{t('cnSourcing.reqCategory')}</dt>
                        <dd className="font-medium text-ink">
                          {req.category
                            ? `${req.category.nameZh ?? req.category.name} (${req.category.name})`
                            : '—'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted">{t('cnSourcing.reqQuantity')}</dt>
                        <dd className="font-bold text-ink">
                          {req.quantityUndetermined || req.quantity === null
                            ? t('vnIntake.qtyUndeterminedBadge')
                            : `${req.quantity.toLocaleString(i18n.language)} ${bilingualUnit(req.unit)}`}
                        </dd>
                      </div>
                    </dl>

                    <div>
                      <h4 className="mb-1.5 font-bold text-ink">{t('cnSourcing.reqSpecsTitle')}</h4>
                      {req.specifications.length > 0 ? (
                        <div className="divide-y divide-line rounded border border-line bg-surface">
                          {req.specifications.map((sp, idx) => (
                            <div key={idx} className="grid grid-cols-2 gap-3 px-3 py-2">
                              <span className="font-medium text-muted">
                                {sp.labelZh ? `${sp.labelZh} / ${sp.labelVi}` : sp.labelVi}
                              </span>
                              <span className="font-semibold text-ink">
                                {sp.valueZh && sp.valueZh !== sp.valueVi
                                  ? formatSpec(sp.valueZh, sp.unit) +
                                    ' (' +
                                    formatSpec(sp.valueVi, sp.unit) +
                                    ')'
                                  : formatSpec(sp.valueVi, bilingualUnit(sp.unit))}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-muted">{t('cnSourcing.reqSpecsEmpty')}</p>
                      )}
                    </div>

                    {req.technicalNotesForCn ? (
                      <div>
                        <h4 className="mb-1 font-bold text-ink">{t('cnSourcing.reqTechNotes')}</h4>
                        <p className="rounded border border-line bg-surface-alt/40 p-2.5 whitespace-pre-wrap text-ink">
                          {req.technicalNotesForCn}
                        </p>
                      </div>
                    ) : null}

                    {req.awaitingReview ? (
                      <p>
                        {t('reviewFiles.waiting')} ({req.awaitingReview})
                      </p>
                    ) : null}
                    {req.attachments.length > 0 ? (
                      <div>
                        <h4 className="mb-1 font-bold text-ink">
                          {t('cnSourcing.reqAttachments', { count: req.attachments.length })}
                        </h4>
                        <ul className="space-y-1">
                          {req.attachments.map((att) => (
                            <li
                              key={att.id}
                              className="flex items-center justify-between rounded border border-line bg-surface px-2.5 py-1.5"
                            >
                              {detail.viewerContext.isLeadOrAdmin ||
                              detail.viewerContext.isAcceptedByMe ? (
                                <FilePreview
                                  expandMedia
                                  label={att.kind}
                                  endpoint={
                                    '/api/v1/staff/cn-sourcing/' +
                                    encodeURIComponent(taskId) +
                                    '/attachments/' +
                                    encodeURIComponent(att.id) +
                                    '/download'
                                  }
                                />
                              ) : (
                                <Badge tone="blue">{att.kind}</Badge>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {safeLinks.length > 0 ? (
                      <div>
                        <h4 className="mb-1 font-bold text-ink">{t('cnSourcing.reqRefLinks')}</h4>
                        <ul className="space-y-1">
                          {safeLinks.map((url, idx) => (
                            <li key={idx}>
                              <a
                                href={url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-full items-center gap-1 break-all text-teal underline"
                              >
                                <Icon name="link" size={12} />
                                <span>{url}</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                </Card>
              </>
            )}
            {tool === 'ask' && (
              <>
                {' '}
                <Card className="h-full">
                  <CardHeader
                    title={t('cnSourcing.clarifyCardTitle')}
                    subtitle={t('cnSourcing.clarifyCardSubtitle')}
                  />

                  <div className="space-y-3 text-xs">
                    {task.clarifications.length > 0 ? (
                      <ul className="max-h-60 space-y-2 overflow-y-auto pr-1">
                        {task.clarifications.map((cl) => (
                          <li
                            key={cl.id}
                            {...targetClarification(cl.id)}
                            className={cn(
                              'rounded-md border p-2.5 data-[notice-target]:ring-2 data-[notice-target]:ring-teal',
                              cl.authorSide === 'CN'
                                ? 'border-teal/40 bg-mint/40'
                                : 'border-line bg-surface-alt/60',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <Badge tone={cl.authorSide === 'CN' ? 'teal' : 'blue'}>
                                {cl.authorSide === 'CN'
                                  ? t('cnSourcing.clarifySideCN')
                                  : t('cnSourcing.clarifySideVN')}
                              </Badge>
                              <span className="text-[11px] text-muted">
                                {formatDateTime(cl.createdAt, i18n.language)}
                              </span>
                            </div>
                            <p className="mt-1.5 whitespace-pre-wrap text-ink">{cl.message}</p>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {(detail.viewerContext.isAcceptedByMe ||
                      detail.viewerContext.isLeadOrAdmin) && (
                      <StaffThread key={taskId} task={taskId} />
                    )}
                  </div>
                </Card>
              </>
            )}
            {tool === 'clusters' && (
              <div className="space-y-6">
                {/* Full 31-Province Directory */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <h3 className="text-sm font-bold text-ink">
                      {t('cnSourcing.provincesDirectoryTitle')}
                    </h3>
                    <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2">
                      <Select
                        aria-label={t('cnSourcing.provincesDirectoryTitle')}
                        value={provinceRegion}
                        onChange={(e) => setProvinceRegion(e.target.value as CnMacroRegion | 'ALL')}
                        options={[
                          { value: 'ALL', label: t('cnSourcing.provincesRegionAll') },
                          {
                            value: 'EAST_CENTRAL',
                            label: t('cnSourcing.provincesRegionEastCentral'),
                          },
                          {
                            value: 'WEST_NORTHEAST',
                            label: t('cnSourcing.provincesRegionWestNortheast'),
                          },
                        ]}
                      />
                      <Input
                        icon="search"
                        aria-label={t('cnSourcing.provincesSearchPlaceholder')}
                        value={provinceSearch}
                        onChange={(e) => setProvinceSearch(e.target.value)}
                        placeholder={t('cnSourcing.provincesSearchPlaceholder')}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <Checkbox
                      label={t('cnSourcing.priorityOnly')}
                      checked={priorityOnly}
                      onChange={(e) => setPriorityOnly(e.target.checked)}
                    />
                    <span role="status" className="ml-auto font-semibold text-teal">
                      {filteredProvinces.length}/31
                    </span>
                    {(priorityOnly || provinceSearch || provinceRegion !== 'ALL') && (
                      <button
                        type="button"
                        className="py-2 text-teal underline"
                        onClick={() => {
                          setProvinceSearch('');
                          setProvinceRegion('ALL');
                          setPriorityOnly(false);
                        }}
                      >
                        {t('cnSourcing.clearAreas')}
                      </button>
                    )}
                  </div>
                  {!filteredProvinces.length ? (
                    <p className="rounded-lg bg-surface-alt p-4 text-sm">
                      {t('cnSourcing.noAreas')}
                    </p>
                  ) : (
                    <ul
                      data-testid="cn-areas"
                      className="max-h-[48dvh] divide-y divide-line overflow-y-auto rounded-lg border border-line"
                    >
                      {filteredProvinces.map(({ prov, priority, cluster, keyword }) => (
                        <li
                          key={prov.code}
                          className="grid gap-2 p-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)]"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2 font-bold">
                              {prov.nameZh} · {prov.nameVi}
                              {priority && (
                                <Badge tone="teal">{t('cnSourcing.clustersPriorityBadge')}</Badge>
                              )}
                            </div>
                            <div>{isZh ? prov.keyCitiesZh : prov.keyCitiesVi}</div>
                            <div className="text-xs text-muted">
                              {isZh ? prov.focusProductsZh : prov.focusProductsVi}
                            </div>
                            {cluster && (
                              <div className="font-medium text-teal">
                                {isZh ? cluster.clusterZh : cluster.clusterVi}
                              </div>
                            )}
                          </div>
                          <div className="space-y-2">
                            <div className="flex flex-wrap gap-1">
                              {prov.teamCodes.map((tc) => (
                                <Badge key={tc} tone={tc === task.teamCode ? 'teal' : 'gray'}>
                                  {tc}
                                </Badge>
                              ))}
                            </div>
                            <button
                              type="button"
                              className="flex min-h-10 w-full select-text items-center gap-2 rounded border border-line bg-surface-alt px-2 py-1 text-left text-xs font-semibold text-teal hover:border-teal"
                              aria-label={t('cnSourcing.copyArea') + ' · ' + keyword}
                              onClick={() => void copyText(keyword)}
                            >
                              <Icon name="copy" size={14} />
                              <span lang="zh">{keyword}</span>
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {!priorityOnly && !provinceSearch.trim() && provinceRegion === 'ALL' && (
                  <div className="space-y-3">
                    <div>
                      <h3 className="text-base font-bold text-ink">
                        {t('cnSourcing.clustersSectionTitle')}
                      </h3>
                      <p className="text-xs text-muted">
                        {t('cnSourcing.clustersSectionSubtitle')}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                      {toolkit.recommendedClusters.map((cl) => (
                        <div
                          key={cl.id}
                          className="rounded-md border border-teal/40 bg-mint/30 p-3.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="font-bold text-ink">
                              {isZh
                                ? `${cl.provinceZh} · ${cl.cityZh}`
                                : `${cl.provinceVi} · ${cl.cityVi} (${cl.cityZh})`}
                            </div>
                            <Badge tone="teal">{t('cnSourcing.clustersPriorityBadge')}</Badge>
                          </div>
                          <div className="mt-1 font-semibold text-teal">
                            {isZh ? cl.clusterZh : `${cl.clusterVi} (${cl.clusterZh})`}
                          </div>
                          <p className="mt-1 text-muted">
                            {isZh ? cl.specialtyZh : cl.specialtyVi}
                          </p>
                          <div className="mt-2 text-[11px] text-ink">
                            <span className="font-semibold">
                              {t('cnSourcing.clustersMarketLabel')}
                            </span>{' '}
                            {cl.wholesaleMarketOrZoneZh}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {cl.sampleKeywordsZh.map((kw) => (
                              <button
                                key={kw}
                                type="button"
                                onClick={() => void copyText(kw)}
                                className="inline-flex items-center gap-1 rounded border border-line bg-surface px-2 py-1 text-[11px] font-medium text-ink hover:border-teal hover:text-teal"
                              >
                                <Icon name="copy" size={11} />
                                <span>{kw}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>

                    {toolkit.suggestedKeywordsZh.length > 0 ? (
                      <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs">
                        <span className="mr-2 font-semibold text-ink">
                          {t('cnSourcing.clustersKeywordsLabel')}
                        </span>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {toolkit.suggestedKeywordsZh.map((kw) => (
                            <Button
                              key={kw}
                              size="sm"
                              variant="secondary"
                              icon="copy"
                              onClick={() => void copyText(kw)}
                            >
                              {kw}
                            </Button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            )}
            {tool === 'inquiry' && (
              <section className="min-w-0 space-y-4" data-testid="cn-inquiry">
                <p className="rounded-md bg-mint p-3 text-sm text-teal">
                  {t('cnSourcing.inquiryTemplateSubtitle')}
                </p>
                {(['zh', 'vi'] as const).map((lang) => {
                  const source = JSON.stringify(toolkit.inquiryTemplate);
                  const draft =
                    inquiry?.source === source ? inquiry : { source, ...toolkit.inquiryTemplate };
                  const text = draft[lang];
                  const blocked = unsafeFactoryInquiry(text);
                  return (
                    <div key={lang} className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-sm font-bold" htmlFor={'factory-' + lang}>
                          {t('cnSourcing.inquiryLang.' + lang)}
                        </label>
                        <Button
                          type="button"
                          data-testid={'copy-inquiry-' + lang}
                          size="sm"
                          variant="secondary"
                          icon="copy"
                          disabled={blocked || !text.trim()}
                          onClick={() => void copyText(text)}
                        >
                          {t(
                            lang === 'zh'
                              ? 'cnSourcing.copyInquiryZhAction'
                              : 'cnSourcing.copyInquiryViAction',
                          )}
                        </Button>
                      </div>
                      <Textarea
                        id={'factory-' + lang}
                        lang={lang}
                        value={text}
                        rows={lang === 'zh' ? 11 : 14}
                        className="w-full resize-y leading-relaxed"
                        aria-invalid={blocked}
                        onChange={(e) => setInquiry({ ...draft, [lang]: e.target.value })}
                      />
                      {blocked && (
                        <p role="alert" className="text-sm text-danger">
                          {t('cnSourcing.inquiryBlocked')}
                        </p>
                      )}
                    </div>
                  );
                })}
                <p className="text-xs text-muted">{t('cnSourcing.inquiryHint')}</p>
                <Button
                  type="button"
                  data-testid="reset-inquiry"
                  size="sm"
                  variant="soft"
                  onClick={() => setInquiry(null)}
                >
                  {t('cnSourcing.inquiryReset')}
                </Button>
              </section>
            )}
            {tool === 'channels' && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-base font-bold text-ink">
                    {t('cnSourcing.channelsSectionTitle')}
                  </h3>
                  <p className="text-xs text-muted">{t('cnSourcing.channelsSectionSubtitle')}</p>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-alt p-3">
                  <strong
                    role="status"
                    data-testid="cn-channel-count"
                    className="text-sm text-teal"
                  >
                    {t('cnSourcing.checkedCount', { count: checkedChannels.length })}
                  </strong>
                  {canEdit && (
                    <Button
                      data-testid="cn-save-channels"
                      size="sm"
                      loading={saveProgressMutation.isPending}
                      disabled={
                        uploadingKey !== null ||
                        submitResultsMutation.isPending ||
                        !optionsDraft.length
                      }
                      onClick={() => saveProgressMutation.mutate()}
                    >
                      {t('cnSourcing.saveProgressAction')}
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {CN_SOURCING_CHANNELS.map((ch) => (
                    <div
                      key={ch}
                      className={cn(
                        'rounded-md border p-3.5 transition',
                        checkedChannels.includes(ch)
                          ? 'border-teal bg-mint/40'
                          : 'border-line bg-surface',
                      )}
                    >
                      <Checkbox
                        disabled={!canEdit || saveProgressMutation.isPending}
                        checked={checkedChannels.includes(ch)}
                        onChange={(e) => toggleChannel(ch, e.target.checked)}
                        label={
                          <div>
                            <div className="font-bold text-ink">{t(`cnSourcing.channel${ch}`)}</div>
                            <div className="mt-0.5 text-[11px] text-muted">
                              {t(`cnSourcing.channel${ch}Desc`)}
                            </div>
                          </div>
                        }
                      />
                      {channelSites[ch] && (
                        <a
                          href={channelSites[ch]}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-flex items-center gap-2 py-2 text-sm font-semibold text-teal underline"
                        >
                          <Icon name="link" size={14} />
                          {t('cnSourcing.openSite')} · {channelSites[ch]?.split('/')[2]}
                        </a>
                      )}
                      {ch === 'INTERNAL_DB' && (
                        <button
                          type="button"
                          className="mt-2 py-2 text-sm font-semibold text-teal underline"
                          onClick={() => openTool('warehouse')}
                        >
                          {t('desk.warehouse')}
                        </button>
                      )}
                      {ch === 'INDUSTRIAL_CLUSTER' && (
                        <button
                          type="button"
                          className="mt-2 py-2 text-sm font-semibold text-teal underline"
                          onClick={() => openTool('clusters')}
                        >
                          {t('desk.clusters')}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {tool === 'warehouse' && (
              <div className="space-y-2.5">
                <CnWarehouse
                  state={directory}
                  change={setDirectory}
                  pick={
                    canEdit && !isReQuote && !lockSupplier
                      ? applyWarehouseSupplierToDraft
                      : undefined
                  }
                  find={existingIndex}
                />
                {!directory.selected && !directory.q && !directory.account && (
                  <>
                    <h3 className="text-sm font-bold text-ink">
                      {t('cnSourcing.internalMatchesTitle')}
                    </h3>
                    {toolkit.internalWarehouseMatches.length > 0 ? (
                      <div className="space-y-2.5 text-xs">
                        {toolkit.internalWarehouseMatches.map((m) => (
                          <div
                            key={m.productId}
                            className="rounded-md border border-line bg-surface-alt/40 p-3"
                          >
                            <div className="font-bold text-ink">
                              {m.nameZh ?? m.nameVi} ({m.nameVi})
                            </div>
                            <div className="mt-2 divide-y divide-line rounded border border-line bg-surface">
                              {m.quotes.map((q) => (
                                <div
                                  key={q.id}
                                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                                >
                                  <div>
                                    <div className="font-semibold text-ink">
                                      {q.supplier.legalNameZh}
                                    </div>
                                    <SupplierOrigin supplier={q.supplier} />
                                    <div className="mt-2 text-xs">
                                      {t('cnSourcing.quoteOrigin')}
                                    </div>
                                    <QuoteSource channel={q.sourceChannel} />
                                    <div className="text-[11px] text-muted">
                                      {[q.supplier.province, q.supplier.industrialCluster]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-3">
                                    <span className="font-mono font-bold text-teal">
                                      {q.unitPriceCny ? '¥' + q.unitPriceCny + ' / ' + q.unit : '—'}
                                    </span>
                                    {canEdit ? (
                                      <Button
                                        size="sm"
                                        variant="soft"
                                        disabled={
                                          lockSupplier ||
                                          (isReQuote &&
                                            optionsDraft.some(
                                              (o) => o.existingSupplier?.id === q.supplier.id,
                                            ))
                                        }
                                        onClick={() =>
                                          applyWarehouseSupplierToDraft(
                                            q.supplier,
                                            m.nameZh || m.nameVi,
                                          )
                                        }
                                      >
                                        {existingIndex(q.supplier.id, m.nameZh || m.nameVi) >= 0
                                          ? t('cnCards.view', {
                                              n:
                                                existingIndex(q.supplier.id, m.nameZh || m.nameVi) +
                                                1,
                                            })
                                          : t('cnSourcing.useWarehouseSupplierAction')}
                                      </Button>
                                    ) : null}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted">{t('cnSourcing.internalMatchesEmpty')}</p>
                    )}
                  </>
                )}
              </div>
            )}
            {(tool === 'preview' || tool === 'compare' || tool === 'batch') &&
              canEdit &&
              !task.draftLocked && (
                <CnHandoff
                  preview={tool !== 'compare'}
                  entries={tool === 'batch' ? batch : entries}
                  rows={original?.specifications ?? []}
                  channels={checkedChannels}
                  notes={resultNotes}
                  request={[task.requestNo, req.productNameZh || req.productNameVi]
                    .filter(Boolean)
                    .join(' · ')}
                  blocked={unresolved > 0}
                  edit={selectCard}
                  close={closeTool}
                />
              )}
            {tool === 'batch' && canEdit && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <p>{t('cnBatch.remaining', { count: entries.length - batch.length })}</p>
                <Button
                  data-testid="cn-confirm-batch"
                  disabled={!batchReady || lockSupplier || chosen.length !== batch.length}
                  loading={submitResultsMutation.isPending}
                  onClick={() => submitResultsMutation.mutate()}
                >
                  {t('cnBatch.confirm', { count: batch.length })}
                </Button>
              </div>
            )}
          </Modal>
          <div className="grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_16rem] 2xl:grid-cols-[minmax(0,1fr)_19rem]">
            <div className="min-w-0 rounded-xl border border-line bg-surface p-3 shadow-card sm:p-4">
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-ink">
                      {t('cnSourcing.quotesSectionTitle')}
                    </h3>
                    <p className="text-xs text-muted">{t('cnSourcing.quotesSectionSubtitle')}</p>
                  </div>

                  {canEdit && !isReQuote ? (
                    <Button
                      size="sm"
                      variant="soft"
                      disabled={lockSupplier}
                      onClick={() => applyWarehouseSupplierToDraft()}
                    >
                      {t('cnSourcing.addSupplierOptionAction')}
                    </Button>
                  ) : null}
                </div>

                <nav
                  className="flex flex-wrap items-end gap-2 border-b border-teal pb-1"
                  aria-label={t('cnCards.cards')}
                >
                  {entries.map(({ opt, index, price }) => (
                    <Button
                      key={opt.uid}
                      className="rounded-b-none px-4 py-3 aria-pressed:border-teal aria-pressed:bg-mint"
                      size="sm"
                      variant={active?.opt.uid === opt.uid ? 'soft' : 'secondary'}
                      aria-pressed={active?.opt.uid === opt.uid}
                      onClick={() => jump(opt.uid)}
                    >
                      {t('cnSourcing.optionCardHeading', { index: index + 1 })}
                      {price !== '—' && <span className="ml-1 text-xs">{price}</span>}
                    </Button>
                  ))}
                  {active && (
                    <Button
                      size="sm"
                      data-testid="cn-jump-price"
                      onClick={() => jump(active.opt.uid, 'price')}
                    >
                      {t('cnCards.jump')}
                    </Button>
                  )}
                </nav>
                {entries.map(({ opt, pricing, index: idx, progress }) => (
                  <div
                    key={opt.uid}
                    id={opt.uid}
                    tabIndex={-1}
                    onFocus={() => setFocused(opt.uid)}
                    data-testid={`cn-supplier-option-card-${idx + 1}`}
                    className="min-w-0 space-y-4 rounded-lg border border-line bg-surface-alt/30 p-3 [overflow-wrap:anywhere] focus-within:border-teal sm:p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                      <h4 className="text-sm font-bold text-ink">
                        {t('cnSourcing.optionCardHeading', { index: idx + 1 })}
                      </h4>
                      {canEdit && (
                        <label className="flex items-center gap-2 text-sm font-semibold text-teal">
                          <input
                            type="checkbox"
                            data-testid="cn-batch-select"
                            checked={chosen.includes(opt.uid) && progress.ready}
                            disabled={lockSupplier || !progress.ready || unresolved > 0}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setChosen((prev) =>
                                checked
                                  ? [...prev.filter((uid) => uid !== opt.uid), opt.uid]
                                  : prev.filter((uid) => uid !== opt.uid),
                              );
                            }}
                          />
                          {t('cnBatch.select')} · {progress.percent}%
                        </label>
                      )}
                      <div className="flex flex-wrap items-center gap-2">
                        {!isReQuote && (
                          <>
                            <Button
                              size="sm"
                              variant={opt.mode === 'NEW' ? 'primary' : 'secondary'}
                              disabled={lockSupplier}
                              onClick={() =>
                                opt.mode !== 'NEW' && updateOption(idx, resetSupplier(opt, 'NEW'))
                              }
                            >
                              {t('cnSourcing.modeNewSupplier')}
                            </Button>
                            <Button
                              size="sm"
                              variant={opt.mode === 'EXISTING' ? 'primary' : 'secondary'}
                              disabled={lockSupplier}
                              onClick={() =>
                                opt.mode !== 'EXISTING' &&
                                updateOption(idx, resetSupplier(opt, 'EXISTING'))
                              }
                            >
                              {t('cnSourcing.modeExistingSupplier')}
                            </Button>
                          </>
                        )}
                        {canEdit && (!isReQuote || optionsDraft.length > 1) ? (
                          <Button
                            disabled={lockSupplier}
                            size="sm"
                            variant="danger"
                            data-testid="cn-remove"
                            onClick={() => setRemoving(opt.uid)}
                          >
                            {t('cnSourcing.removeOptionAction')}
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    <h3 className="font-semibold">A · {t('cnCompany.title')}</h3>
                    <CnIdentity
                      check={identities[idx]}
                      card={opt}
                      disabled={lockSupplier || isReQuote}
                      link={(s, parent) => updateOption(idx, linkProfile(opt, s, parent))}
                      unlink={() => updateOption(idx, { linkedUid: undefined })}
                    />
                    {(attempted || submitResultsMutation.isError) && !companyReady(opt) && (
                      <p role="alert" className="text-sm text-red-600">
                        {t('cnCompany.required')}
                      </p>
                    )}
                    {isReQuote && opt.existingSupplier ? (
                      <div className="space-y-1 text-sm [overflow-wrap:anywhere]">
                        <strong>{opt.existingSupplier.legalNameZh}</strong>
                        <SupplierOrigin supplier={opt.existingSupplier} />
                        {task.reQuoteSuppliers
                          ?.filter((s) => s.id === opt.existingSupplier?.id)
                          .map((s) => (
                            <div key={s.id}>
                              {[
                                s.supplierContactName,
                                s.supplierContactPhone,
                                s.supplierContactWechat,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          ))}
                      </div>
                    ) : opt.mode === 'EXISTING' ? (
                      <CnSupplierLookup
                        selected={opt.existingSupplier}
                        disabled={lockSupplier}
                        onSelect={(s) =>
                          updateOption(
                            idx,
                            s && s.id === opt.existingSupplier?.id
                              ? { existingSupplier: s, sourceChannel: '', sourceNotes: {} }
                              : resetSupplier(opt, 'EXISTING', s),
                          )
                        }
                      />
                    ) : (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                        <FormField label={t('cnSourcing.legalNameZhLabel')} required>
                          {(props) => (
                            <Input
                              {...props}
                              disabled={!canEdit}
                              data-entry="supplier"
                              value={opt.legalNameZh}
                              onChange={(e) => updateOption(idx, { legalNameZh: e.target.value })}
                              placeholder={t('cnSourcing.legalNameZhPlaceholder')}
                            />
                          )}
                        </FormField>
                      </div>
                    )}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                      <FormField label={t('cnSourcing.creditCodeLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            data-testid="company-code"
                            disabled={!canEdit || !!opt.existingSupplier?.unifiedSocialCreditCode}
                            aria-invalid={
                              !!opt.unifiedSocialCreditCode &&
                              !validCnCode(opt.unifiedSocialCreditCode)
                            }
                            value={opt.unifiedSocialCreditCode}
                            onChange={(e) =>
                              updateOption(idx, {
                                unifiedSocialCreditCode: normalizeCnCode(e.target.value),
                              })
                            }
                            placeholder={t('cnSourcing.creditCodePlaceholder')}
                          />
                        )}
                      </FormField>
                      <FormField label={t('cnCompany.type')} required>
                        {(props) => (
                          <select
                            {...props}
                            className="w-full rounded-md border border-line bg-surface p-2 text-sm"
                            data-testid="company-type"
                            disabled={!canEdit}
                            value={opt.companyType}
                            onChange={(e) =>
                              updateOption(idx, {
                                companyType:
                                  CN_COMPANY_TYPES.find((v) => v === e.target.value) ?? '',
                              })
                            }
                          >
                            <option value="">—</option>
                            {CN_COMPANY_TYPES.map((v) => (
                              <option key={v} value={v}>
                                {t('cnCompany.' + v)}
                              </option>
                            ))}
                          </select>
                        )}
                      </FormField>
                      {(['legalNameEn', 'companyAddress', 'mainProducts'] as const).map((k) => (
                        <FormField
                          key={k}
                          label={t('cnCompany.' + k)}
                          required={k !== 'legalNameEn'}
                        >
                          {(props) => (
                            <Input
                              {...props}
                              data-testid={'company-' + k}
                              maxLength={k === 'legalNameEn' ? 191 : 500}
                              disabled={!canEdit}
                              value={opt[k]}
                              onChange={(e) => updateOption(idx, { [k]: e.target.value })}
                            />
                          )}
                        </FormField>
                      ))}
                      {opt.unifiedSocialCreditCode && !validCnCode(opt.unifiedSocialCreditCode) && (
                        <p role="alert" className="text-sm text-red-600">
                          {t('cnCompany.code')}
                        </p>
                      )}

                      <FormField label={t('cnSourcing.provinceLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            data-testid="company-province"
                            maxLength={100}
                            value={opt.province}
                            onChange={(e) => updateOption(idx, { province: e.target.value })}
                            placeholder={t('cnSourcing.provincePlaceholder')}
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.cityLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            data-testid="company-city"
                            maxLength={100}
                            value={opt.city}
                            onChange={(e) => updateOption(idx, { city: e.target.value })}
                            placeholder={t('cnSourcing.cityPlaceholder')}
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.clusterLabel')}>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            value={opt.industrialCluster}
                            onChange={(e) =>
                              updateOption(idx, { industrialCluster: e.target.value })
                            }
                            placeholder={t('cnSourcing.clusterPlaceholder')}
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.source1688UrlLabel')}>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            value={opt.source1688Url}
                            onChange={(e) => updateOption(idx, { source1688Url: e.target.value })}
                            placeholder="https://detail.1688.com/..."
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.websiteUrlLabel')}>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            maxLength={500}
                            value={opt.websiteUrl}
                            onChange={(e) => updateOption(idx, { websiteUrl: e.target.value })}
                          />
                        )}
                      </FormField>
                      <FormField
                        label={t('cnSourcing.contactPhoneLabel')}
                        hint={t('cnCompany.contact')}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            type="tel"
                            data-testid="company-contactPhone"
                            maxLength={64}
                            value={opt.contactPhone}
                            onChange={(e) => updateOption(idx, { contactPhone: e.target.value })}
                          />
                        )}
                      </FormField>
                      <FormField label={t('cnSourcing.contactNameLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            data-testid="company-contactName"
                            maxLength={100}
                            value={opt.contactName}
                            onChange={(e) => updateOption(idx, { contactName: e.target.value })}
                          />
                        )}
                      </FormField>

                      <FormField
                        label={t('cnSourcing.contactWechatLabel')}
                        hint={t('cnCompany.contact')}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            data-testid="company-contactWechat"
                            maxLength={100}
                            value={opt.contactWechat}
                            onChange={(e) => updateOption(idx, { contactWechat: e.target.value })}
                          />
                        )}
                      </FormField>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <FormField label={t('supplierDirectory.year')}>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            inputMode="numeric"
                            maxLength={4}
                            data-entry="year"
                            value={opt.establishedYear}
                            onChange={(e) => updateOption(idx, { establishedYear: e.target.value })}
                          />
                        )}
                      </FormField>
                      <FormField label={t('supplierDirectory.scale')}>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            maxLength={191}
                            value={opt.factoryScale}
                            onChange={(e) => updateOption(idx, { factoryScale: e.target.value })}
                          />
                        )}
                      </FormField>
                      <FormField label={t('supplierDirectory.certs')}>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            maxLength={500}
                            value={opt.certificationsSummary}
                            onChange={(e) =>
                              updateOption(idx, { certificationsSummary: e.target.value })
                            }
                          />
                        )}
                      </FormField>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <FormField
                        label={t('cnSourcing.sourceChannelLabel')}
                        required
                        error={
                          (attempted || submitResultsMutation.isError) && !opt.sourceChannel
                            ? t('cnSourcing.requireSource')
                            : undefined
                        }
                        hint={
                          canEdit && (
                            <button
                              type="button"
                              className="text-xs font-semibold text-teal underline"
                              onClick={() => openTool('channels')}
                            >
                              {t('cnSourcing.reviewChannels')}
                            </button>
                          )
                        }
                      >
                        {(props) => (
                          <Select
                            {...props}
                            data-entry="source"
                            value={opt.sourceChannel}
                            disabled={!canEdit}
                            onChange={(e) =>
                              updateOption(idx, {
                                sourceChannel: e.target.value as OptionDraftState['sourceChannel'],
                              })
                            }
                            options={[
                              { value: '', label: t('cnSourcing.selectSource') },
                              ...quoteSources(opt, checkedChannels).map((ch) => ({
                                value: ch,
                                label: t(`cnSourcing.channel${ch}`),
                              })),
                            ]}
                          />
                        )}
                      </FormField>
                      <FormField label={t('cnSourcing.sourceNoteLabel')}>
                        {(props) => (
                          <Input
                            {...props}
                            data-entry="sourceNote"
                            value={
                              opt.sourceChannel ? (opt.sourceNotes[opt.sourceChannel] ?? '') : ''
                            }
                            maxLength={300}
                            disabled={!canEdit || !opt.sourceChannel}
                            placeholder={t(
                              opt.sourceChannel === 'INDUSTRIAL_CLUSTER'
                                ? 'cnIdentity.market'
                                : opt.sourceChannel === 'FAIR_WECHAT'
                                  ? 'cnIdentity.fair'
                                  : ['ALIBABA', 'OTHER_B2B', '1688'].includes(opt.sourceChannel)
                                    ? 'cnIdentity.url'
                                    : 'cnSourcing.sourceHint',
                            )}
                            onChange={(e) =>
                              updateOption(idx, {
                                sourceNotes: {
                                  ...opt.sourceNotes,
                                  [opt.sourceChannel]: e.target.value,
                                },
                              })
                            }
                          />
                        )}
                      </FormField>
                    </div>
                    {/* Business License (营业执照), Business Card & Legal Verification */}
                    <div className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface p-3 sm:grid-cols-2">
                      <p className="text-xs text-muted sm:col-span-2">{t('cnCompany.limit')}</p>
                      {CN_COMPANY_GROUPS.map((group) => {
                        const files = opt.companyFiles.filter((f) => f.group === group);
                        const allowed = cnCompanyMime(group);
                        return (
                          <div key={group} className="min-w-0 space-y-2 text-sm">
                            <label className="block font-medium">
                              {t('cnCompany.' + group)} ({files.length}/10)
                              <input
                                className="block w-full min-w-0 text-xs"
                                type="file"
                                data-testid={'company-file-' + group}
                                accept={allowed.join(',')}
                                disabled={lockSupplier || !!uploadingKey || files.length >= 10}
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (!f) return;
                                  if (
                                    !allowed.includes(f.type) ||
                                    !f.size ||
                                    f.size > uploadLimitBytes(f.type)
                                  ) {
                                    e.target.value = '';
                                    pushToast(t('cnCompany.limit'), 'error');
                                    return;
                                  }
                                  void handleFileUpload(
                                    e,
                                    'company-' + group + opt.uid,
                                    (id, name) =>
                                      updateOption(idx, {
                                        companyFiles: [...opt.companyFiles, { group, id, name }],
                                      }),
                                  );
                                }}
                              />
                            </label>
                            {files.map((f) => (
                              <div key={f.id} className="flex items-center justify-between gap-2">
                                <span className="[overflow-wrap:anywhere]">{f.name}</span>
                                <button
                                  type="button"
                                  className="shrink-0 text-red-600"
                                  disabled={lockSupplier}
                                  onClick={() =>
                                    updateOption(idx, {
                                      companyFiles: opt.companyFiles.filter(
                                        (item) => item.id !== f.id,
                                      ),
                                    })
                                  }
                                >
                                  {t('cnCompany.remove')}
                                </button>
                              </div>
                            ))}
                          </div>
                        );
                      })}
                      <div className="sm:col-span-2">
                        <Checkbox
                          disabled={!canEdit}
                          checked={opt.legalVerificationConfirmed}
                          onChange={(e) =>
                            updateOption(idx, {
                              legalVerificationConfirmed: e.target.checked,
                            })
                          }
                          label={t('cnSourcing.legalVerifiedCheckboxLabel')}
                        />
                      </div>
                    </div>

                    <CnProductPanel
                      card={opt}
                      rows={original?.specifications ?? []}
                      disabled={lockSupplier}
                      change={(patch) => updateOption(idx, patch)}
                      upload={handleFileUpload}
                    />
                    {/* CNY Pricing, Incoterms, Tax, Lead Time & Warranty */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
                      <FormField label={t('cnSourcing.unitPriceCnyLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            inputMode="decimal"
                            data-entry="price"
                            value={opt.unitPriceCny}
                            onChange={(e) => updateOption(idx, { unitPriceCny: e.target.value })}
                            placeholder="82.50"
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.quantityLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            type="number"
                            min={1}
                            disabled={!canEdit}
                            data-entry="quantityRaw"
                            value={opt.quantityRaw}
                            onChange={(e) => updateOption(idx, { quantityRaw: e.target.value })}
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.unitLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            data-entry="unit"
                            value={opt.unit}
                            onChange={(e) => updateOption(idx, { unit: e.target.value })}
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.moqLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            type="number"
                            min={1}
                            disabled={!canEdit}
                            data-entry="moqRaw"
                            value={opt.moqRaw}
                            onChange={(e) => updateOption(idx, { moqRaw: e.target.value })}
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.incotermsLabel')} required>
                        {(props) => (
                          <Select
                            {...props}
                            disabled={!canEdit}
                            data-entry="incoterms"
                            value={opt.incoterms}
                            onChange={(e) =>
                              updateOption(idx, {
                                incoterms: e.target.value as SourcingIncotermsCode,
                              })
                            }
                            options={SOURCING_INCOTERMS.map((inc) => ({
                              value: inc,
                              label: inc,
                            }))}
                          />
                        )}
                      </FormField>

                      <FormField label={t('cnSourcing.validUntil')} required>
                        {(props) => (
                          <Input
                            {...props}
                            type="date"
                            min={cnQuoteToday()}
                            data-entry="validUntil"
                            value={opt.validUntil}
                            disabled={!canEdit}
                            onChange={(e) => updateOption(idx, { validUntil: e.target.value })}
                          />
                        )}
                      </FormField>
                      <FormField label={t('cnSourcing.leadTimeDaysLabel')} required>
                        {(props) => (
                          <Input
                            {...props}
                            type="number"
                            min={1}
                            disabled={!canEdit}
                            max={365}
                            data-entry="leadTimeDaysRaw"
                            value={opt.leadTimeDaysRaw}
                            onChange={(e) => updateOption(idx, { leadTimeDaysRaw: e.target.value })}
                          />
                        )}
                      </FormField>

                      <FormField
                        label={t('cnSourcing.warrantyTermsLabel')}
                        className="lg:col-span-2"
                      >
                        {(props) => (
                          <Input
                            {...props}
                            disabled={!canEdit}
                            data-entry="warrantyTerms"
                            value={opt.warrantyTerms}
                            onChange={(e) => updateOption(idx, { warrantyTerms: e.target.value })}
                            placeholder={t('cnSourcing.warrantyTermsPlaceholder')}
                          />
                        )}
                      </FormField>
                    </div>

                    <FormField label={t('cnSourcing.quoteTax')} required>
                      {(props) => (
                        <Select
                          {...props}
                          disabled={!canEdit}
                          data-entry="taxIncluded"
                          value={opt.taxIncluded == null ? '' : String(opt.taxIncluded)}
                          onChange={(e) =>
                            updateOption(idx, {
                              taxIncluded: e.target.value === '' ? null : e.target.value === 'true',
                            })
                          }
                          options={[
                            { value: '', label: '—' },
                            { value: 'true', label: t('vnIntake.warehouseTaxIncluded') },
                            { value: 'false', label: t('vnIntake.warehouseTaxExcluded') },
                          ]}
                        />
                      )}
                    </FormField>
                    <div
                      className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm"
                      aria-live="polite"
                    >
                      <p className="font-semibold break-words">
                        {t('cnSourcing.goodsTotal')} ·{' '}
                        {pricing.total ? formatMoney(pricing.total, 'CNY', i18n.language, 4) : '—'}
                      </p>
                      {pricing.issues.map((issue) => (
                        <p className="text-red-700" key={issue}>
                          {t(`cnSourcing.${issue}`)}
                        </p>
                      ))}
                      {canEdit && pricing.issues.includes('mismatch') && pricing.applicable && (
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            updateOption(idx, { unitPriceCny: pricing.applicable!.unitPriceCny })
                          }
                        >
                          {t('cnSourcing.applyTier')} ·{' '}
                          {formatMoney(pricing.applicable.unitPriceCny, 'CNY', i18n.language, 4)}
                        </Button>
                      )}
                    </div>

                    {/* Tiered CNY Pricing */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-ink">
                          {t('cnSourcing.tieredPricesTitle')}
                        </span>
                        {canEdit ? (
                          <Button
                            disabled={opt.tieredPrices.length >= 10}
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              updateOption(idx, {
                                tieredPrices: [
                                  ...opt.tieredPrices,
                                  { minQty: 500, maxQty: null, unitPriceCny: '' },
                                ],
                              })
                            }
                          >
                            {t('cnSourcing.addTierAction')}
                          </Button>
                        ) : null}
                      </div>

                      {opt.tieredPrices.map((tier, tIdx) => (
                        <div key={tIdx} className="grid grid-cols-1 gap-2 sm:grid-cols-10">
                          <div className="sm:col-span-3">
                            <Input
                              type="number"
                              min={1}
                              disabled={!canEdit}
                              aria-label={`${t('cnSourcing.tierMinQtyPlaceholder')} ${tIdx + 1}`}
                              placeholder={t('cnSourcing.tierMinQtyPlaceholder')}
                              data-entry={'tier-min-' + tIdx}
                              value={tier.minQty || ''}
                              onChange={(e) =>
                                updateOption(idx, {
                                  tieredPrices: opt.tieredPrices.map((tr, i) =>
                                    i === tIdx ? { ...tr, minQty: Number(e.target.value) } : tr,
                                  ),
                                })
                              }
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <Input
                              type="number"
                              min={1}
                              disabled={!canEdit}
                              aria-label={`${t('cnSourcing.tierMaxQtyPlaceholder')} ${tIdx + 1}`}
                              placeholder={t('cnSourcing.tierMaxQtyPlaceholder')}
                              data-entry={'tier-max-' + tIdx}
                              value={tier.maxQty ?? ''}
                              onChange={(e) =>
                                updateOption(idx, {
                                  tieredPrices: opt.tieredPrices.map((tr, i) =>
                                    i === tIdx
                                      ? {
                                          ...tr,
                                          maxQty: e.target.value ? Number(e.target.value) : null,
                                        }
                                      : tr,
                                  ),
                                })
                              }
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <Input
                              disabled={!canEdit}
                              inputMode="decimal"
                              aria-label={`${t('cnSourcing.tierPriceCnyPlaceholder')} ${tIdx + 1}`}
                              placeholder={t('cnSourcing.tierPriceCnyPlaceholder')}
                              data-entry={'tier-price-' + tIdx}
                              value={tier.unitPriceCny}
                              onChange={(e) =>
                                updateOption(idx, {
                                  tieredPrices: opt.tieredPrices.map((tr, i) =>
                                    i === tIdx ? { ...tr, unitPriceCny: e.target.value } : tr,
                                  ),
                                })
                              }
                            />
                          </div>
                          <div className="flex items-center justify-end sm:col-span-1">
                            {canEdit ? (
                              <IconButton
                                icon="trash"
                                size="sm"
                                variant="danger"
                                aria-label={t('cnSourcing.removeTierAria')}
                                onClick={() =>
                                  updateOption(idx, {
                                    tieredPrices: opt.tieredPrices.filter((_, i) => i !== tIdx),
                                  })
                                }
                              />
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>

                    <CnTerms
                      opt={opt}
                      disabled={!canEdit}
                      change={(patch) => updateOption(idx, patch)}
                    />
                    <CnFulfillmentPanel
                      value={opt.fulfillment}
                      disabled={lockSupplier}
                      change={(fulfillment) => updateOption(idx, { fulfillment })}
                    />
                    {/* Specification Match & Differences */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {reviewId && canEdit && (
                        <fieldset className="col-span-full space-y-2 rounded-lg border border-line bg-surface-alt p-3">
                          <legend className="font-semibold">{t('thread.review')}</legend>
                          <label className="block">
                            <input
                              type="checkbox"
                              data-entry="reviewB"
                              checked={opt.reviewB === reviewId}
                              onChange={(e) =>
                                updateOption(idx, {
                                  reviewB: e.target.checked ? reviewId : undefined,
                                  reviewD: undefined,
                                })
                              }
                            />{' '}
                            {t('thread.reviewB')}
                          </label>
                          <label className="block">
                            <input
                              type="checkbox"
                              disabled={opt.reviewB !== reviewId}
                              data-entry="reviewD"
                              checked={opt.reviewD === reviewId}
                              onChange={(e) =>
                                updateOption(idx, {
                                  reviewD: e.target.checked ? reviewId : undefined,
                                })
                              }
                            />{' '}
                            {t('thread.reviewD')}
                          </label>
                        </fieldset>
                      )}

                      <FormField label={t('cnSourcing.uploadQuoteFilesLabel')}>
                        {(props) => (
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              {...props}
                              type="file"
                              data-testid="cn-quote-file"
                              disabled={lockSupplier || opt.quoteAttachmentFileIds.length >= 15}
                              accept={CN_QUOTE_MIMES.join(',')}
                              className="min-w-0 max-w-full text-xs"
                              onChange={(e) =>
                                void handleFileUpload(e, `qfile-${opt.uid}`, (fileId, fileName) =>
                                  updateOption(idx, {
                                    quoteAttachmentFileIds: [...opt.quoteAttachmentFileIds, fileId],
                                    quoteFileNames: [...opt.quoteFileNames, fileName],
                                  }),
                                )
                              }
                            />
                            {opt.quoteFileNames.map((name, i) => (
                              <span key={i} className="text-xs">
                                {name}{' '}
                                <button
                                  type="button"
                                  disabled={lockSupplier}
                                  className="text-red-700 underline"
                                  onClick={() =>
                                    updateOption(idx, {
                                      quoteFileNames: opt.quoteFileNames.filter((_, j) => j !== i),
                                      quoteAttachmentFileIds: opt.quoteAttachmentFileIds.filter(
                                        (_, j) => j !== i,
                                      ),
                                    })
                                  }
                                >
                                  {t('cnFulfillment.remove')}
                                </button>
                              </span>
                            ))}
                            {opt.quoteAttachmentFileIds.length > 0 ? (
                              <Badge tone="teal">
                                {t('cnSourcing.quoteFilesCount', {
                                  count: opt.quoteAttachmentFileIds.length,
                                })}
                              </Badge>
                            ) : null}
                          </div>
                        )}
                      </FormField>
                    </div>
                    <CnVerificationPanel
                      review={opt.manualReview}
                      disabled={lockSupplier}
                      specsReady={!!opt.product?.confirmed}
                      onChange={(manualReview) => updateOption(idx, { manualReview })}
                    />
                  </div>
                ))}

                <FormField label={t('cnSourcing.resultNotesLabel')}>
                  {(props) => (
                    <Textarea
                      {...props}
                      disabled={!canEdit}
                      value={resultNotes}
                      data-testid="cn-result-notes"
                      onChange={(e) => setResultNotes(e.target.value)}
                      placeholder={t('cnSourcing.resultNotesPlaceholder')}
                    />
                  )}
                </FormField>
              </div>
            </div>
            <aside
              data-testid="cn-comparison"
              className="min-w-0 space-y-2 xl:col-start-2 xl:row-start-1 xl:row-span-2 xl:sticky xl:top-40 xl:max-h-[calc(100dvh-11rem)] xl:overflow-y-auto"
            >
              {active && (
                <div
                  className="rounded-xl border border-teal/20 bg-teal/5 p-4 text-teal"
                  data-testid="cn-active-total"
                >
                  <div className="flex items-center justify-between gap-2 text-sm font-semibold">
                    <span>{t('cnSourcing.goodsTotal')}</span>
                    <span>#{active.index + 1}</span>
                  </div>
                  <div className="mt-2 break-words text-2xl font-bold">
                    {active.pricing.total
                      ? formatMoney(active.pricing.total, 'CNY', i18n.language, 4)
                      : '—'}
                  </div>
                </div>
              )}
              {active && (
                <dl className="space-y-2 rounded-lg border border-line bg-surface p-4 text-xs">
                  {[
                    [t('cnSourcing.moqLabel'), active.opt.moqRaw],
                    [t('cnSourcing.leadTimeDaysLabel'), active.opt.leadTimeDaysRaw],
                    [t('cnSourcing.validUntil'), active.opt.validUntil],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-2">
                      <dt className="text-muted">{label}</dt>
                      <dd className="font-bold">{value || '—'}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <h3 className="font-bold">{t('desk.progress')}</h3>
              {canEdit && !task.draftLocked && (
                <Button
                  type="button"
                  variant="secondary"
                  data-testid="cn-compare"
                  onClick={() => openTool('compare')}
                >
                  {t('desk.compare')}
                </Button>
              )}
              {progressList}
            </aside>
            <footer className="space-y-3 rounded-xl border border-line bg-surface p-3 shadow-card xl:col-start-1 xl:row-start-2">
              {canEdit ? (
                <div className="flex flex-wrap items-center justify-between gap-3 ">
                  <Button
                    variant="secondary"
                    loading={saveProgressMutation.isPending}
                    disabled={
                      uploadingKey !== null ||
                      submitResultsMutation.isPending ||
                      !optionsDraft.length
                    }
                    onClick={() => saveProgressMutation.mutate()}
                  >
                    {t('cnSourcing.saveProgressAction')}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!!task.draftLocked}
                    onClick={() => openTool('preview')}
                    data-testid="cn-preview"
                  >
                    {t('desk.preview')}
                  </Button>
                  <Button
                    variant="primary"
                    icon="check"
                    disabled={
                      saveProgressMutation.isPending || uploadingKey !== null || unresolved > 0
                    }
                    loading={submitResultsMutation.isPending}
                    onClick={() => {
                      setAttempted(true);
                      if (batchReady) {
                        setChosen(batch.map((e) => e.opt.uid));
                        openTool('batch');
                      } else pushToast(t('cnBatch.required'), 'error');
                    }}
                  >
                    {unresolved
                      ? t('thread.open', { count: unresolved })
                      : t('cnSourcing.submitResultsAction')}{' '}
                    ({batch.length})
                  </Button>
                </div>
              ) : null}
            </footer>
          </div>
        </div>
      ) : null}
    </AsyncStateView>
  );
}
