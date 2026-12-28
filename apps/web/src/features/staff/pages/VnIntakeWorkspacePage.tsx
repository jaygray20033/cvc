import { uploadLimitBytes } from '@cvc/shared';
import {
  type CnTeamCode,
  EMPTY_INTAKE_CHECKLIST,
  type IntakeChecklistState,
  isCnTeamCode,
  isIntakeChecklistComplete,
  type NormalizedBilingualSpec,
  SOURCING_INTAKE_STATUSES,
} from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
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
  Textarea,
  useToast,
} from '@/components/ui';
import { DealRoomWorkspace } from '@/features/buyer/components/DealRoomWorkspace';
import { SupplierInvitation } from '@/features/deal-room/SupplierInvitation';
import { FilePreview } from '@/features/shared/FilePreview';
import { useNoticeTarget } from '@/features/shared/useNoticeTarget';
import type { RfqTranslation } from '@/features/staff/vn-intake-api';
import { ApiClientError, apiRequest } from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';
import { formatSpec } from '@/lib/spec-unit';

import { openIssues, StaffThread, ThreadCount, useThread } from '../StaffThread';
import {
  type BilingualHandoffSheetView,
  type SourcingContactChannelCode,
  vnIntakeApi,
  type VnIntakeDetailResponse,
  type VnIntakeQueueItem,
  type VnIntakeSlaFilter,
  type VnIntakeSlaView,
} from '../vn-intake-api';
import { PublishOptionsForm } from './PublishOptionsForm';

const CLIENT_PII_RE =
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:\+?84|0)(?:[\s.-]*\d){8,10}\b|\bzalo\s*[:=-]?\s*[a-z0-9_.+-]{3,}/i;

const COMPLETED_INTAKE_STATUSES = new Set<string>(['PROPOSALS_PUBLISHED', 'DEAL_ROOM_OPENED']);

function formatDurationShort(ms: number): string {
  const absTotalMin = Math.max(0, Math.floor(Math.abs(ms) / 60_000));
  const hours = Math.floor(absTotalMin / 60);
  const mins = absTotalMin % 60;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

function statusBadgeTone(status: string): BadgeTone {
  switch (status) {
    case 'NEW':
      return 'orange';
    case 'IN_REVIEW':
    case 'READY_FOR_CN':
      return 'blue';
    case 'WAITING_CUSTOMER_INFO':
      return 'gray';
    case 'SENT_TO_CN':
    case 'CN_ACCEPTED':
      return 'blue';
    case 'CN_QUOTED':
    case 'PROPOSALS_PUBLISHED':
    case 'DEAL_ROOM_OPENED':
      return 'teal';
    default:
      return 'gray';
  }
}

function SlaCountdownBadge({
  sla,
  status,
  nowMs,
}: {
  sla: VnIntakeSlaView;
  status: string;
  nowMs: number;
}) {
  const { t } = useTranslation();

  const received = useMemo(() => performance.now(), [sla]);
  if (sla.completedAt || COMPLETED_INTAKE_STATUSES.has(status)) {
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

export default function VnIntakeWorkspacePage() {
  const { requestId } = useParams<{ requestId?: string }>();
  if (requestId) {
    return <VnIntakeDetailWorkspace key={requestId} requestId={requestId} />;
  }
  return <VnIntakeQueueDashboard />;
}

function VnIntakeQueueDashboard() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [slaFilter, setSlaFilter] = useState<VnIntakeSlaFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [claimedByFilter, setClaimedByFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [reassignTarget, setReassignTarget] = useState<VnIntakeQueueItem | null>(null);
  const [reassignUserId, setReassignUserId] = useState('');
  const [reassignNote, setReassignNote] = useState('');

  const [nowMs, setNowMs] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(performance.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const queueQuery = useQuery({
    queryKey: [
      'staff',
      'vn-intake',
      'queue',
      slaFilter,
      statusFilter,
      teamFilter,
      claimedByFilter,
      searchInput,
      page,
    ],
    queryFn: ({ signal }) =>
      vnIntakeApi.getDashboardAndQueue(
        {
          slaFilter,
          status: statusFilter || undefined,
          teamCode: teamFilter || undefined,
          claimedBy: claimedByFilter || undefined,
          q: searchInput.trim() || undefined,
          page,
          limit: 20,
        },
        signal,
      ),
  });

  const isLeadOrAdmin = queueQuery.data?.viewerContext.isLeadOrAdmin ?? false;

  const staffQuery = useQuery({
    queryKey: ['staff', 'vn-intake', 'staff-list'],
    queryFn: ({ signal }) => vnIntakeApi.listStaff(signal),
    enabled: isLeadOrAdmin,
  });

  const claimMutation = useMutation({
    mutationFn: (targetRequestId: string) => vnIntakeApi.claimSheet(targetRequestId),
    onSuccess: (res) => {
      setConflictBanner(null);
      pushToast(t('vnIntake.claimSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
      navigate(`/app/staff/vn-intake/${res.intakeSheet.requestId}`);
    },
    onError: (err) => {
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
      if (err instanceof ApiClientError && err.status === 409) {
        const msg = err.message || t('vnIntake.claimConflictToast');
        setConflictBanner(msg);
        pushToast(msg, 'error');
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      pushToast(msg, 'error');
    },
  });

  const reassignMutation = useMutation({
    mutationFn: (payload: { requestId: string; assigneeUserId: string; note?: string }) =>
      vnIntakeApi.reassignSheet(payload.requestId, {
        assigneeUserId: payload.assigneeUserId,
        note: payload.note,
      }),
    onSuccess: () => {
      setReassignTarget(null);
      setReassignNote('');
      pushToast(t('vnIntake.reassignSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const kpis = queueQuery.data?.kpis;
  const totalPages = Math.max(
    1,
    Math.ceil((queueQuery.data?.total ?? 0) / (queueQuery.data?.limit ?? 20)),
  );

  const kpiCards: Array<{
    filter: VnIntakeSlaFilter;
    label: string;
    hint: string;
    value: number;
    icon: 'bell' | 'edit' | 'clock' | 'alert' | 'check';
    highlight?: 'warning' | 'danger';
  }> = [
    {
      filter: 'UNCLAIMED',
      label: t('vnIntake.kpiUnclaimedNew'),
      hint: t('vnIntake.kpiUnclaimedNewHint'),
      value: kpis?.unclaimedNewCount ?? 0,
      icon: 'bell',
    },
    {
      filter: 'IN_REVIEW',
      label: t('vnIntake.kpiInReview'),
      hint: t('vnIntake.kpiInReviewHint'),
      value: kpis?.inReviewCount ?? 0,
      icon: 'edit',
    },
    {
      filter: 'WAITING_CUSTOMER',
      label: t('vnIntake.kpiWaitingCustomer'),
      hint: t('vnIntake.kpiWaitingCustomerHint'),
      value: kpis?.waitingCustomerCount ?? 0,
      icon: 'clock',
    },
    {
      filter: 'WARNING_12H',
      label: t('vnIntake.kpiWarning12h'),
      hint: t('vnIntake.kpiWarning12hHint'),
      value: kpis?.warningUnder12hCount ?? 0,
      icon: 'clock',
      highlight: 'warning',
    },
    {
      filter: 'BREACHED',
      label: t('vnIntake.kpiBreached48h'),
      hint: t('vnIntake.kpiBreached48hHint'),
      value: kpis?.breachedOver48hCount ?? 0,
      icon: 'alert',
      highlight: 'danger',
    },
    {
      filter: 'CN_QUOTED',
      label: t('vnIntake.kpiCnQuoted'),
      hint: t('vnIntake.kpiCnQuotedHint'),
      value: kpis?.cnQuotedReadyCount ?? 0,
      icon: 'check',
    },
  ];

  const statusOptions = [
    { value: '', label: t('vnIntake.filterAllStatuses') },
    ...SOURCING_INTAKE_STATUSES.map((st) => ({
      value: st,
      label: t(`vnIntake.status${st}`),
    })),
  ];

  const teamsQuery = useQuery({
    queryKey: ['staff', 'vn-intake', 'categories'],
    queryFn: ({ signal }) => vnIntakeApi.listCategoriesAndTeams(signal),
  });
  const teamOptions = [
    { value: '', label: t('vnIntake.filterAllTeams') },
    ...(teamsQuery.data?.cnTeams ?? []).map((team) => ({
      value: team.code,
      label: `${team.code} · ${i18n.language === 'zh' ? team.nameZh : team.nameVi}`,
    })),
  ];

  const assigneeOptions = useMemo(() => {
    const base = [
      { value: '', label: t('vnIntake.filterAllAssignees') },
      { value: 'unclaimed', label: t('vnIntake.filterUnclaimedOnly') },
      { value: 'me', label: t('vnIntake.filterClaimedByMe') },
    ];
    if (isLeadOrAdmin && staffQuery.data?.items) {
      for (const staff of staffQuery.data.items) {
        base.push({
          value: staff.id,
          label: `${staff.displayName ?? staff.email} (${staff.activeSheetCount})`,
        });
      }
    }
    return base;
  }, [isLeadOrAdmin, staffQuery.data?.items, t]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold tracking-widest text-teal uppercase">
            {t('vnIntake.pageEyebrow')}
          </p>
          <h1 className="mt-1 font-heading text-2xl font-bold text-ink">
            {t('vnIntake.pageTitle')}
          </h1>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            {t('vnIntake.pageSubtitle')}
          </p>
        </div>
        <Badge tone={isLeadOrAdmin ? 'blue' : 'teal'}>
          {isLeadOrAdmin ? t('vnIntake.leadModeBadge') : t('vnIntake.staffModeBadge')}
        </Badge>
      </div>

      {conflictBanner ? (
        <Notice variant="danger" title={t('vnIntake.claimConflictToast')}>
          {conflictBanner}
        </Notice>
      ) : null}

      {/* 6 Daily Shift KPI Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {kpiCards.map((card) => {
          const active = slaFilter === card.filter;
          return (
            <button
              key={card.filter}
              type="button"
              onClick={() => {
                setSlaFilter((prev) => (prev === card.filter ? 'ALL' : card.filter));
                setPage(1);
              }}
              className={cn(
                'text-left rounded-lg transition focus:outline-none focus:ring-2 focus:ring-teal',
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
                  card.highlight === 'danger' &&
                    card.value > 0 &&
                    'border-danger-border bg-danger-bg/30',
                  card.highlight === 'warning' &&
                    card.value > 0 &&
                    'border-warning-border bg-warning-bg/30',
                  active && 'border-teal bg-mint/40',
                )}
              />
            </button>
          );
        })}
      </div>

      {/* Filter Bar */}
      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <FormField label={t('vnIntake.filterSearchLabel')}>
            {(props) => (
              <Input
                {...props}
                icon="search"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  setPage(1);
                }}
                placeholder={t('vnIntake.filterSearchPlaceholder')}
              />
            )}
          </FormField>

          <FormField label={t('vnIntake.filterStatusLabel')}>
            {(props) => (
              <Select
                {...props}
                options={statusOptions}
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              />
            )}
          </FormField>

          <FormField label={t('vnIntake.filterCnTeamLabel')}>
            {(props) => (
              <Select
                {...props}
                options={teamOptions}
                value={teamFilter}
                onChange={(e) => {
                  setTeamFilter(e.target.value);
                  setPage(1);
                }}
              />
            )}
          </FormField>

          <FormField label={t('vnIntake.filterAssigneeLabel')}>
            {(props) => (
              <Select
                {...props}
                options={assigneeOptions}
                value={claimedByFilter}
                onChange={(e) => {
                  setClaimedByFilter(e.target.value);
                  setPage(1);
                }}
              />
            )}
          </FormField>
        </div>

        {(slaFilter !== 'ALL' || statusFilter || teamFilter || claimedByFilter || searchInput) && (
          <div className="mt-3 flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSlaFilter('ALL');
                setStatusFilter('');
                setTeamFilter('');
                setClaimedByFilter('');
                setSearchInput('');
                setPage(1);
              }}
            >
              {t('vnIntake.resetFilters')}
            </Button>
          </div>
        )}
      </Card>

      {/* 48h SLA Queue */}
      <section aria-labelledby="vn-intake-queue-h2">
        <h2 id="vn-intake-queue-h2" className="sr-only">
          {t('vnIntake.queueTitle')}
        </h2>
        <Card>
          <CardHeader
            title={t('vnIntake.queueTitle')}
            subtitle={t('vnIntake.queueSubtitle', { total: queueQuery.data?.total ?? 0 })}
          />

          <AsyncStateView
            isLoading={queueQuery.isLoading}
            error={queueQuery.error}
            onRetry={() => void queueQuery.refetch()}
            isEmpty={(queueQuery.data?.items.length ?? 0) === 0}
            emptyTitle={t('vnIntake.queueEmptyTitle')}
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-line text-[11px] font-bold tracking-wide text-muted uppercase">
                    <th className="px-3 py-2.5">{t('vnIntake.colRequestNo')}</th>
                    <th className="px-3 py-2.5">{t('vnIntake.colProduct')}</th>
                    <th className="px-3 py-2.5">{t('vnIntake.colCategoryAndTeam')}</th>
                    <th className="px-3 py-2.5">{t('vnIntake.colCustomer')}</th>
                    <th className="px-3 py-2.5">{t('vnIntake.colSla48h')}</th>
                    <th className="px-3 py-2.5">{t('vnIntake.colChecklist')}</th>
                    <th className="px-3 py-2.5">{t('vnIntake.colAssignee')}</th>
                    <th className="px-3 py-2.5 text-right">{t('vnIntake.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {queueQuery.data?.items.map((item) => (
                    <tr key={item.id} className="hover:bg-surface-alt/60">
                      <td className="px-3 py-3 align-top">
                        <div className="font-mono font-bold text-ink">{item.requestNo}</div>
                        <div className="mt-1">
                          <Badge tone={statusBadgeTone(item.status)}>
                            {t(`vnIntake.status${item.status}`)}
                          </Badge>
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <div className="font-semibold text-ink">{item.productDisplayVi}</div>
                        {item.productDisplayZh ? (
                          <div className="mt-0.5 text-[11px] text-teal">
                            {item.productDisplayZh}
                          </div>
                        ) : null}
                        <div className="mt-1 text-[11px] text-muted">
                          {item.quantityUndetermined || item.quantity === null
                            ? t('vnIntake.qtyUndeterminedBadge')
                            : `${item.quantity.toLocaleString(i18n.language)} ${item.unit}`}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        {item.confirmedCategory ? (
                          <div className="font-medium text-ink">{item.confirmedCategory.name}</div>
                        ) : item.categoryUnknownByCustomer ? (
                          <Badge tone="orange">{t('vnIntake.categoryUnknownBadge')}</Badge>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                        {item.targetCnTeamCode ? (
                          <div className="mt-1">
                            <Badge tone="blue">{item.targetCnTeamCode}</Badge>
                          </div>
                        ) : null}
                      </td>

                      <td className="px-3 py-3 align-top">
                        <div className="font-medium text-ink">
                          {item.customerDisplayName ?? '—'}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {item.preferredReplyChannels.map((ch) => (
                            <Badge key={ch} tone="gray">
                              {t(`vnIntake.channel${ch}`, { defaultValue: ch })}
                            </Badge>
                          ))}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <SlaCountdownBadge sla={item.sla} status={item.status} nowMs={nowMs} />
                        <div className="mt-1 text-[11px] text-muted">
                          {formatDateTime(item.sla.slaDueAt, i18n.language)}
                        </div>
                      </td>

                      <td className="px-3 py-3 align-top">
                        <Badge tone={item.checklistComplete ? 'teal' : 'gray'}>
                          {item.checklistCheckedCount}/5
                        </Badge>
                      </td>

                      <td className="px-3 py-3 align-top">
                        {item.claimedBy ? (
                          <div>
                            <div className="font-semibold text-ink">
                              {item.claimedBy.displayName ?? item.claimedBy.email}
                            </div>
                            <div className="text-[11px] text-muted">{item.claimedBy.email}</div>
                          </div>
                        ) : (
                          <Badge tone="orange">{t('vnIntake.unclaimedLabel')}</Badge>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right align-top">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          {!item.claimedBy &&
                          item.status === 'NEW' &&
                          ['OPEN', 'QUOTED'].includes(item.rfqStatus ?? 'OPEN') ? (
                            <Button
                              size="sm"
                              variant="primary"
                              loading={
                                claimMutation.isPending &&
                                claimMutation.variables === item.requestId
                              }
                              onClick={() => claimMutation.mutate(item.requestId)}
                            >
                              {t('vnIntake.claimAction')}
                            </Button>
                          ) : null}

                          <Button
                            size="sm"
                            variant={item.claimedBy ? 'primary' : 'secondary'}
                            onClick={() => navigate(`/app/staff/vn-intake/${item.requestId}`)}
                          >
                            {t('vnIntake.openSheetAction')}
                          </Button>

                          {isLeadOrAdmin &&
                          ['OPEN', 'QUOTED'].includes(item.rfqStatus ?? 'OPEN') ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setReassignTarget(item);
                                setReassignUserId(
                                  item.claimedBy?.id ?? staffQuery.data?.items[0]?.id ?? '',
                                );
                                setReassignNote('');
                              }}
                            >
                              {t('vnIntake.reassignAction')}
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4">
              <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
            </div>
          </AsyncStateView>
        </Card>
      </section>

      {/* Team Lead Reassignment Modal */}
      <Modal
        open={Boolean(reassignTarget)}
        onClose={() => setReassignTarget(null)}
        title={
          reassignTarget
            ? `${t('vnIntake.reassignModalTitle')} · ${reassignTarget.requestNo}`
            : t('vnIntake.reassignModalTitle')
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setReassignTarget(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              disabled={!reassignUserId || !reassignTarget}
              loading={reassignMutation.isPending}
              onClick={() => {
                if (!reassignTarget || !reassignUserId) return;
                reassignMutation.mutate({
                  requestId: reassignTarget.requestId,
                  assigneeUserId: reassignUserId,
                  note: reassignNote.trim() || undefined,
                });
              }}
            >
              {t('vnIntake.reassignConfirmAction')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <FormField label={t('vnIntake.reassignSelectLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={reassignUserId}
                onChange={(e) => setReassignUserId(e.target.value)}
                options={(staffQuery.data?.items ?? []).map((st) => ({
                  value: st.id,
                  label: `${st.displayName ?? st.email} (${st.activeSheetCount})`,
                }))}
              />
            )}
          </FormField>

          <FormField label={t('vnIntake.reassignNoteLabel')}>
            {(props) => (
              <Textarea
                {...props}
                value={reassignNote}
                onChange={(e) => setReassignNote(e.target.value)}
                placeholder={t('vnIntake.reassignNotePlaceholder')}
              />
            )}
          </FormField>
        </div>
      </Modal>
    </div>
  );
}

const intakeTabs = ['requestTab', 'discussionTab', 'optionsTab'] as const;
function VnIntakeDetailWorkspace({ requestId }: { requestId: string }) {
  const [originLog, showOrigin] = useState('');
  const [journal, setJournal] = useState(false);
  const [selectedTab, setTab] = useState<(typeof intakeTabs)[number] | null>(null);
  const threadLocation = useLocation();
  const threadParams = new URLSearchParams(threadLocation.search);
  useEffect(() => {
    const params = new URLSearchParams(threadLocation.search);
    if (params.has('handoff')) setTab('optionsTab');
    else if (params.has('thread')) setTab('discussionTab');
    else setTab(null);
  }, [threadLocation.key, threadLocation.search]);
  const fromPipeline = useLocation().state?.fromPipeline === true;
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [nowMs, setNowMs] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(performance.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const detailQuery = useQuery({
    queryKey: ['staff', 'vn-intake', 'detail', requestId],
    queryFn: ({ signal }) => vnIntakeApi.getSheetDetail(requestId, signal),
  });

  const catalogQuery = useQuery({
    queryKey: ['staff', 'vn-intake', 'categories'],
    queryFn: ({ signal }) => vnIntakeApi.listCategoriesAndTeams(signal),
  });

  const isLeadOrAdmin = detailQuery.data?.viewerContext.isLeadOrAdmin ?? false;
  const staffQuery = useQuery({
    queryKey: ['staff', 'vn-intake', 'staff-list'],
    queryFn: ({ signal }) => vnIntakeApi.listStaff(signal),
    enabled: isLeadOrAdmin,
  });

  // Right-pane form state synced from server sheet
  const [normProductVi, setNormProductVi] = useState('');
  const [normProductZh, setNormProductZh] = useState('');
  const [confirmedCategoryId, setConfirmedCategoryId] = useState('');
  const [targetCnTeamCode, setTargetCnTeamCode] = useState<string>('');
  const [normQtyRaw, setNormQtyRaw] = useState('');
  const [normUnit, setNormUnit] = useState('pcs');
  const [normSpecs, setNormSpecs] = useState<NormalizedBilingualSpec[]>([]);
  const [internalNotesCn, setInternalNotesCn] = useState('');
  const [checklist, setChecklist] = useState<IntakeChecklistState>(EMPTY_INTAKE_CHECKLIST);

  // Contact log form state
  const [selectedChannel, setContactChannel] = useState<SourcingContactChannelCode>();
  const [confirmedContact, setConfirmedContact] = useState(false);
  const allowedChannels = (detailQuery.data?.customerOriginal.preferredReplyChannels ?? []).filter(
    (ch): ch is SourcingContactChannelCode => ['ZALO', 'PHONE', 'WEB_CHAT', 'EMAIL'].includes(ch),
  );
  const contactChannel =
    selectedChannel && allowedChannels.includes(selectedChannel)
      ? selectedChannel
      : allowedChannels[0];
  const manual = contactChannel === 'PHONE' || contactChannel === 'ZALO';

  const [journalFiles, setJournalFiles] = useState<File[]>([]);
  const [fileKey, resetPicker] = useState(0);
  const [uploaded] = useState(() => new WeakMap<File, string>());
  const [replyTime, setReplyTime] = useState('');
  const [contactSummary, setContactSummary] = useState('');
  const validContact =
    !!contactChannel && contactSummary.trim().length >= 2 && /[\p{L}\p{N}]/u.test(contactSummary);
  useEffect(() => {
    setJournalFiles([]);
    resetPicker((k) => k + 1);
    showOrigin('');
    setContactChannel(undefined);
    setContactSummary('');
    setReplyTime('');
    setConfirmedContact(false);
  }, [requestId]);

  // Modals & banners
  const [conflictBanner, setConflictBanner] = useState<string | null>(null);
  const [handoffModalSheet, setHandoffModalSheet] = useState<BilingualHandoffSheetView | null>(
    null,
  );
  const [reassignOpen, setReassignOpen] = useState(false);
  const [reassignUserId, setReassignUserId] = useState('');
  const [reassignNote, setReassignNote] = useState('');

  const [expectedVersion, setVersion] = useState('');
  type Group = 'product' | 'demand' | 'specs' | 'files';
  const [editingRequest, setEditingRequest] = useState<{
    code: string;
    body: string;
    group: string;
  } | null>(null);
  const [draft, setDraft] = useState<{ group: Group; undo: () => void; initial: string } | null>(
    null,
  );
  const [confirmedTeam, setConfirmedTeam] = useState('');
  const hydrateFromDetail = (data: VnIntakeDetailResponse) => {
    setDraft(null);
    setConfirmedTeam('');
    const s = data.intakeSheet;
    setVersion(s.version ?? '');
    setNormProductVi(s.normalizedProductNameVi ?? '');
    setNormProductZh(s.normalizedProductNameZh ?? '');
    setConfirmedCategoryId(s.confirmedCategoryId ?? '');
    setTargetCnTeamCode(s.targetCnTeamCode ?? '');
    setNormQtyRaw(s.normalizedQuantity !== null ? String(s.normalizedQuantity) : '');
    setNormUnit(s.normalizedUnit ?? 'pcs');
    setNormSpecs(s.normalizedSpecs.length > 0 ? s.normalizedSpecs : []);
    setInternalNotesCn(s.internalNotesForCn ?? '');
    setChecklist(s.checklistState);
  };

  const sheetSyncKey = detailQuery.data
    ? `${detailQuery.data.intakeSheet.id}:${detailQuery.data.intakeSheet.status}:${detailQuery.data.intakeSheet.claimedBy?.id ?? ''}:${detailQuery.data.intakeSheet.dispatchedToCnAt ?? ''}`
    : '';

  useEffect(() => {
    if (detailQuery.data) {
      hydrateFromDetail(detailQuery.data);
    }
  }, [sheetSyncKey]);

  // A clarification can advance the sheet version while VN stays on the thread.
  const incoming = detailQuery.data?.intakeSheet;
  useEffect(() => {
    if (
      incoming?.dispatchedToCnAt &&
      !draft &&
      incoming.version &&
      incoming.version > expectedVersion &&
      detailQuery.data &&
      !detailQuery.isFetching
    )
      hydrateFromDetail(detailQuery.data);
  }, [incoming?.version, detailQuery.isFetching, Boolean(draft), expectedVersion]);

  const categories = catalogQuery.data?.categories ?? [];
  const cnTeams = (catalogQuery.data?.cnTeams ?? []).filter((team) => team.isActive !== false);

  const categoryNames = new Map(categories.map((cat) => [cat.id, cat.name]));
  const categoryOptions = categories.map((cat) => {
    const parent = cat.parentId ? categoryNames.get(cat.parentId) : null;
    const team = cnTeams.find((team) => team.code === cat.cnTeamCode);
    return {
      value: cat.id,
      label:
        [parent, cat.name + (cat.nameZh ? ' (' + cat.nameZh + ')' : '')]
          .filter(Boolean)
          .join(' › ') + (team ? ' → ' + team.code : ''),
    };
  });
  const handleCategoryChange = (nextCatId: string) => {
    setConfirmedTeam('');
    setConfirmedCategoryId(nextCatId);
    const found = categories.find((c) => c.id === nextCatId);
    setTargetCnTeamCode(cnTeams.find((team) => team.code === found?.cnTeamCode)?.code ?? '');
  };

  const hasClientPiiInNotes = useMemo(() => CLIENT_PII_RE.test(internalNotesCn), [internalNotesCn]);

  const checklistCheckedCount = Object.values(checklist).filter(Boolean).length;
  const isAllChecklistComplete = isIntakeChecklistComplete(checklist);
  const hasValidCnTeam = cnTeams.some((team) => team.code === targetCnTeamCode);

  const buildUpdatePayload = (
    overrideStatus?: 'IN_REVIEW' | 'WAITING_CUSTOMER_INFO' | 'READY_FOR_CN',
  ) => ({
    expectedVersion,
    normalizedProductNameVi: normProductVi.trim() || null,
    normalizedProductNameZh: normProductZh.trim() || null,
    confirmedCategoryId: confirmedCategoryId || null,
    targetCnTeamCode: isCnTeamCode(targetCnTeamCode) ? targetCnTeamCode : null,
    normalizedQuantity:
      normQtyRaw.trim() && Number(normQtyRaw) >= 1 ? Math.floor(Number(normQtyRaw)) : null,
    normalizedUnit: normUnit.trim() || null,
    normalizedSpecs: normSpecs
      .filter((row) => row.labelVi.trim() && row.valueVi.trim())
      .map((row, idx) => ({
        key: row.key || `spec_${idx + 1}`,
        labelVi: row.labelVi.trim(),
        labelZh: row.labelZh?.trim() || undefined,
        valueVi: row.valueVi.trim(),
        valueZh: row.valueZh?.trim() || undefined,
        unit: row.unit?.trim() || undefined,
      })),
    internalNotesForCn: internalNotesCn.trim() || null,
    checklistState: checklist,
    ...(overrideStatus ? { status: overrideStatus } : {}),
  });

  const groupPayload = (group: Group) => {
    const p = buildUpdatePayload();
    switch (group) {
      case 'product':
        return {
          normalizedProductNameVi: p.normalizedProductNameVi,
          normalizedProductNameZh: p.normalizedProductNameZh,
          confirmedCategoryId: p.confirmedCategoryId,
          targetCnTeamCode: p.targetCnTeamCode,
        };
      case 'specs':
        return { normalizedSpecs: p.normalizedSpecs };
      case 'demand':
        return { normalizedQuantity: p.normalizedQuantity, normalizedUnit: p.normalizedUnit };
      case 'files':
        return { internalNotesForCn: p.internalNotesForCn };
    }
  };
  const startGroup = (
    group: Group,
    issue: { code: string; body: string; group: string } | null = null,
  ) => {
    setEditingRequest(issue);
    setDraft({
      group,
      initial: JSON.stringify(groupPayload(group)),
      undo: () => {
        setNormProductVi(normProductVi);
        setNormProductZh(normProductZh);
        setConfirmedCategoryId(confirmedCategoryId);
        setTargetCnTeamCode(targetCnTeamCode);
        setNormQtyRaw(normQtyRaw);
        setNormUnit(normUnit);
        setNormSpecs(normSpecs);
        setInternalNotesCn(internalNotesCn);
        setConfirmedTeam('');
        setDraft(null);
      },
    });
  };
  const groupSave = useMutation({
    mutationFn: async (group: Group) =>
      vnIntakeApi.updateSheet(requestId, {
        expectedVersion,
        ...groupPayload(group),
        ...(group === 'product'
          ? { teamChangeConfirmed: !!confirmedTeam && confirmedTeam === targetCnTeamCode }
          : {}),
      }),
    onSuccess: (res, group) => {
      const flag =
        group === 'product'
          ? 'hasClearProductAndCategory'
          : group === 'demand'
            ? 'hasConfirmedPurchaseDemand'
            : 'hasSufficientSpecsOrSample';
      const changed = JSON.stringify(groupPayload(group)) !== draft?.initial;
      setVersion(res.intakeSheet.version ?? '');
      if (
        changed ||
        (detailQuery.data?.intakeSheet.checklistState[flag] &&
          !res.intakeSheet.checklistState[flag])
      )
        setChecklist((prev) => ({ ...prev, [flag]: false }));
      setDraft(null);
      setConfirmedTeam('');
      pushToast(t('vnIntake.saveSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : String(err), 'error'),
  });
  const translation = useMutation({
    mutationFn: async (includeRequirements: boolean) => {
      const {
        normalizedProductNameVi,
        normalizedProductNameZh,
        normalizedSpecs,
        internalNotesForCn,
      } = buildUpdatePayload();
      const result = await apiRequest<RfqTranslation>(
        '/api/v1/staff/vn-intake/' + encodeURIComponent(requestId) + '/translate',
        {
          method: 'POST',
          body: {
            normalizedProductNameVi,
            normalizedProductNameZh,
            normalizedSpecs,
            internalNotesForCn:
              includeRequirements && !internalNotesForCn ? undefined : internalNotesForCn,
          },
        },
      );
      return { result, normalizedProductNameVi, internalNotesForCn };
    },
    onSuccess: ({ result, normalizedProductNameVi, internalNotesForCn }) => {
      if (!result?.normalizedSpecs) return;
      if (normProductVi.trim() === normalizedProductNameVi)
        setNormProductZh((prev) => prev || result.normalizedProductNameZh || '');
      setNormSpecs((prev) =>
        prev.map((row) => {
          const match = result.normalizedSpecs.find(
            (s) =>
              s.key === row.key &&
              s.labelVi === row.labelVi.trim() &&
              s.valueVi === row.valueVi.trim(),
          );
          return match
            ? {
                ...row,
                labelZh: row.labelZh || match.labelZh,
                valueZh: row.valueZh || match.valueZh,
              }
            : row;
        }),
      );
      if (result.internalNotesForCn)
        setInternalNotesCn((prev) =>
          prev.trim() === (internalNotesForCn ?? '') ? result.internalNotesForCn! : prev,
        );
    },
  });

  const claimMutation = useMutation({
    mutationFn: () => vnIntakeApi.claimSheet(requestId),
    onSuccess: (res) => {
      setConflictBanner(null);
      hydrateFromDetail(res);
      pushToast(t('vnIntake.claimSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (err) => {
      void detailQuery.refetch();
      if (err instanceof ApiClientError && err.status === 409) {
        const msg = err.message || t('vnIntake.claimConflictToast');
        setConflictBanner(msg);
        pushToast(msg, 'error');
        return;
      }
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const saveMutation = useMutation({
    mutationFn: (overrideStatus?: 'IN_REVIEW' | 'WAITING_CUSTOMER_INFO' | 'READY_FOR_CN') =>
      vnIntakeApi.updateSheet(requestId, buildUpdatePayload(overrideStatus)),
    onSuccess: (res) => {
      hydrateFromDetail(res);
      pushToast(t('vnIntake.saveSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const contactLogMutation = useMutation({
    mutationFn: async (opts: {
      markWaitingCustomerInfo?: boolean;
      resumeInReview?: boolean;
      customerReply?: boolean;
      addToSheet?: boolean;
    }) => {
      const fileIds: string[] = [];
      for (const file of journalFiles) {
        const id = uploaded.get(file) ?? (await uploadPlatformFile(file, 'general')).fileId;
        uploaded.set(file, id);
        fileIds.push(id);
      }
      return vnIntakeApi.addContactLog(requestId, {
        ...(fileIds.length ? { fileIds } : {}),
        customerReply: opts.customerReply,
        addToSheet: opts.addToSheet,
        expectedVersion,
        replyAt:
          (opts.customerReply || opts.resumeInReview) && replyTime
            ? new Date(replyTime).toISOString()
            : undefined,
        channel: contactChannel,
        manualContactConfirmed:
          opts.markWaitingCustomerInfo && manual ? confirmedContact : undefined,
        summary: contactSummary.trim(),
        markWaitingCustomerInfo: opts.markWaitingCustomerInfo,
        resumeInReview: opts.resumeInReview,
      });
    },
    onSuccess: (res, opts) => {
      setJournalFiles([]);
      resetPicker((k) => k + 1);
      setConfirmedContact(false);
      setContactSummary('');
      setReplyTime('');
      hydrateFromDetail(res);
      pushToast(
        t(
          !opts.markWaitingCustomerInfo
            ? 'vnIntake.contactSavedToast'
            : manual
              ? 'vnIntake.manualRecorded'
              : contactChannel === 'EMAIL'
                ? 'vnIntake.emailQueued'
                : 'vnIntake.webPosted',
        ),
        'info',
      );
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const promote = useMutation({
    mutationFn: (path: string) =>
      apiRequest<VnIntakeDetailResponse>(path + '/add', {
        method: 'POST',
        body: { expectedVersion },
      }),
    onSuccess: (res) => {
      setVersion(res.intakeSheet.version ?? '');
      setChecklist((previous) => ({
        ...previous,
        hasSufficientSpecsOrSample: false,
        hasReviewedFiles: false,
        hasProtectedCustomerData: false,
      }));
      pushToast(t('vnIntake.fileAdded'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (error) => pushToast(error instanceof Error ? error.message : String(error), 'error'),
  });
  const [confirmation, setConfirmation] = useState<VnIntakeDetailResponse | null>(null);
  const prepareDispatch = useMutation({
    mutationFn: async () => {
      const saved = await vnIntakeApi.updateSheet(requestId, buildUpdatePayload());
      if (!isIntakeChecklistComplete(saved.intakeSheet.checklistState)) {
        hydrateFromDetail(saved);
        throw new Error(t('vnIntake.checklistSubtitle'));
      }
      setVersion(saved.intakeSheet.version ?? '');
      return saved;
    },
    onSuccess: (saved) => {
      setConfirmation(saved);
      queryClient.setQueryData(['staff', 'vn-intake', 'detail', requestId], saved);
    },
    onError: (err) => pushToast(err instanceof Error ? err.message : String(err), 'error'),
  });
  const dispatchMutation = useMutation({
    mutationFn: async () => {
      if (!confirmation || confirmation.bilingualHandoffPreview.requestId !== requestId)
        throw new Error(t('vnIntake.checklistSubtitle'));
      return vnIntakeApi.dispatchToCn(requestId, {
        expectedVersion: confirmation.intakeSheet.version ?? '',
        targetCnTeamCode: confirmation.intakeSheet.targetCnTeamCode as CnTeamCode,
      });
    },
    onSuccess: (res) => {
      hydrateFromDetail(res.detail);
      setConfirmation(null);
      setHandoffModalSheet(res.bilingualHandoffSheet);
      pushToast(t('vnIntake.dispatchSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const reassignMutation = useMutation({
    mutationFn: () =>
      vnIntakeApi.reassignSheet(requestId, {
        assigneeUserId: reassignUserId,
        note: reassignNote.trim() || undefined,
      }),
    onSuccess: (res) => {
      setReassignOpen(false);
      setReassignNote('');
      hydrateFromDetail(res);
      pushToast(t('vnIntake.reassignSuccessToast'), 'info');
      void queryClient.invalidateQueries({ queryKey: ['staff', 'vn-intake'] });
    },
    onError: (err) => {
      pushToast(err instanceof Error ? err.message : String(err), 'error');
    },
  });

  const detail = detailQuery.data;
  const canEdit = detail?.viewerContext.canEdit ?? false;
  const orig = detail?.customerOriginal;
  const sheet = detail?.intakeSheet;
  const entries = [...(sheet?.contactLogs ?? [])].sort(
    (a, b) => Date.parse(a.replyAt ?? a.contactedAt) - Date.parse(b.replyAt ?? b.contactedAt),
  );
  const supplements = entries.flatMap((log) =>
    (log.files ?? []).filter((file) => file.addedAt).map((file) => ({ log, file })),
  );
  useEffect(() => {
    if (!journal || !originLog) return;
    const timer = setTimeout(
      () => document.getElementById('journal-' + originLog)?.scrollIntoView?.({ block: 'center' }),
      50,
    );
    return () => clearTimeout(timer);
  }, [journal, originLog]);
  const waitingQuestion = sheet?.contactLogs.find((row) => row.slaAction === 'PAUSE');
  const shouldTranslate =
    canEdit &&
    (sheet?.status === 'IN_REVIEW' || sheet?.status === 'READY_FOR_CN') &&
    Boolean(normProductVi.trim());
  useEffect(() => {
    if (
      !shouldTranslate ||
      draft ||
      confirmation ||
      prepareDispatch.isPending ||
      saveMutation.isPending ||
      dispatchMutation.isPending
    )
      return;
    const timer = setTimeout(() => translation.mutate(true), 350);
    return () => clearTimeout(timer);
  }, [shouldTranslate, requestId, Boolean(draft)]);
  const tab =
    selectedTab ??
    ((sheet?.status === 'CN_QUOTED' ||
      (sheet?.status === 'PROPOSALS_PUBLISHED' && threadParams.has('offers'))) &&
    canEdit
      ? 'optionsTab'
      : 'requestTab');
  const targetClarification = useNoticeTarget('clarification', tab === 'discussionTab');
  const activeTask =
    sheet?.cnTasks.find((task) => task.id === threadParams.get('thread')) ?? sheet?.cnTasks[0];
  const currentThread = useThread(activeTask?.id);
  const pendingIssues =
    currentThread.data?.canSend && !currentThread.error ? openIssues(currentThread.data) : [];
  const messages = (sheet?.cnTasks ?? [])
    .flatMap((task) => task.clarifications.map((msg) => ({ ...msg, teamCode: task.teamCode })))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (orig && !detailQuery.error && ['CONVERTED', 'SELECTED'].includes(orig.rfqStatus))
    return (
      <div className="space-y-4">
        <Button
          variant="secondary"
          onClick={() => (fromPipeline ? navigate(-1) : navigate('/app/staff/vn-intake'))}
        >
          {t(fromPipeline ? 'staff.sales.tabPipeline' : 'vnIntake.backToQueue')}
        </Button>
        <h1 className="font-bold">
          {orig.requestNo} · {orig.title}
        </h1>
        {orig.dealRoomId ? (
          <>
            <SupplierInvitation key={orig.dealRoomId} roomId={orig.dealRoomId} />
            <DealRoomWorkspace
              key={orig.dealRoomId}
              roomId={orig.dealRoomId}
              orderCurrency={orig.orderCurrency ?? 'VND'}
            />
          </>
        ) : (
          <Notice variant="warning">
            {t(orig.roomAccessDenied ? 'staff.sales.roomDenied' : 'staff.sales.roomMissing')}
          </Notice>
        )}
      </div>
    );
  const busy =
    prepareDispatch.isPending ||
    saveMutation.isPending ||
    groupSave.isPending ||
    dispatchMutation.isPending ||
    translation.isPending ||
    contactLogMutation.isPending ||
    promote.isPending;
  const fileEditor = !!(
    canEdit &&
    sheet?.dispatchedToCnAt &&
    draft?.group === 'files' &&
    editingRequest?.group !== 'notes'
  );
  const contactFields = sheet ? (
    <>
      <FormField label={t('vnIntake.contactChannelLabel')}>
        {(props) => (
          <Select
            {...props}
            value={contactChannel}
            disabled={contactLogMutation.isPending}
            onChange={(e) => {
              setConfirmedContact(false);
              setContactChannel(e.target.value as SourcingContactChannelCode);
            }}
            options={allowedChannels.map((ch) => ({
              value: ch,
              label: t('vnIntake.channel' + ch),
            }))}
          />
        )}
      </FormField>

      {sheet.status === 'IN_REVIEW' && (
        <p className="text-sm text-muted">
          {t(
            manual
              ? 'vnIntake.manualHint'
              : contactChannel === 'EMAIL'
                ? 'vnIntake.emailHint'
                : 'vnIntake.webHint',
          )}
        </p>
      )}
      <FormField
        label={t(
          sheet.status === 'IN_REVIEW' ? 'vnIntake.questionLabel' : 'vnIntake.contactSummaryLabel',
        )}
      >
        {(props) => (
          <Textarea
            {...props}
            value={contactSummary}
            disabled={contactLogMutation.isPending}
            maxLength={2000}
            onChange={(e) => {
              setConfirmedContact(false);
              setContactSummary(e.target.value);
            }}
            placeholder={t('vnIntake.contactSummaryPlaceholder')}
          />
        )}
      </FormField>

      <label className="block text-xs text-muted">
        {t('vnIntake.logFiles')}
        <input
          type="file"
          multiple
          id="vn-replacement-upload"
          key={fileKey}
          accept="image/png,image/jpeg,image/webp,video/mp4,application/pdf"
          className="mt-2 block w-full min-w-0 text-xs"
          disabled={busy}
          onChange={(e) => {
            const chosen = Array.from(e.target.files ?? []);
            if (
              chosen.length > 10 ||
              chosen.some(
                (f) =>
                  !f.size ||
                  f.size > uploadLimitBytes(f.type) ||
                  ![
                    'image/png',
                    'image/jpeg',
                    'image/webp',
                    'video/mp4',
                    'application/pdf',
                  ].includes(f.type),
              )
            ) {
              e.target.value = '';
              setJournalFiles([]);
              pushToast(t('vnIntake.logFiles'), 'error');
              return;
            }
            setJournalFiles(chosen);
          }}
        />
      </label>
      {journalFiles.length > 0 && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setJournalFiles([]);
            resetPicker((k) => k + 1);
          }}
        >
          {t('vnIntake.clearFiles')}
        </Button>
      )}
    </>
  ) : null;
  const actions = (group: Group) => {
    if (!canEdit) return null;
    const invalid =
      group === 'product'
        ? !normProductVi.trim() || !confirmedCategoryId || !hasValidCnTeam
        : group === 'specs'
          ? normSpecs.some((row) => !row.labelVi.trim() || !row.valueVi.trim())
          : group === 'demand'
            ? !normUnit.trim() ||
              (!normQtyRaw && !orig?.quantityUndetermined) ||
              (!!normQtyRaw && (!Number.isInteger(Number(normQtyRaw)) || Number(normQtyRaw) < 1))
            : hasClientPiiInNotes;
    return (
      <div className="flex flex-wrap justify-end gap-2">
        {draft?.group === group && editingRequest && (
          <p className="w-full rounded-md bg-teal/10 p-2 text-sm [overflow-wrap:anywhere]">
            <strong>{editingRequest.code}</strong> · {editingRequest.body}
          </p>
        )}
        {draft?.group === group ? (
          <>
            <Button size="sm" variant="secondary" disabled={busy} onClick={draft.undo}>
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              disabled={busy || invalid || (fileEditor && !!journalFiles.length)}
              loading={groupSave.isPending}
              onClick={() => groupSave.mutate(group)}
            >
              {t('vnIntake.saveGroup')}
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || !!draft}
            onClick={() => startGroup(group)}
          >
            {t('vnIntake.editGroup')}
          </Button>
        )}
      </div>
    );
  };
  const reviewFiles = [
    ...(orig?.attachments ?? []).filter((a) => a.kind === 'MEDIA' || a.kind === 'SPEC_DOCUMENT'),
    ...(sheet?.contactLogs ?? []).flatMap((log) => (log.files ?? []).filter((f) => f.addedAt)),
  ];
  const pendingFiles = reviewFiles.filter((f) => !f.approvedForCn && !f.internalOnly).length;
  const sufficient =
    normSpecs.some((s) => s.labelVi.trim() && s.valueVi.trim()) ||
    !!internalNotesCn.trim() ||
    reviewFiles.some((f) => f.approvedForCn);
  const onDecision = ({ previous, current }: { previous: string; current: string }) => {
    setVersion((old) => (old === previous ? current : old));
    setChecklist((old) => ({ ...old, hasReviewedFiles: false, hasProtectedCustomerData: false }));
    setConfirmation(null);
  };
  const destination = confirmation?.bilingualHandoffPreview;
  const canDispatchState = sheet?.status === 'IN_REVIEW' || sheet?.status === 'READY_FOR_CN';
  const dispatchUnlocked =
    canEdit &&
    !draft &&
    !busy &&
    canDispatchState &&
    !pendingFiles &&
    sufficient &&
    Boolean(confirmedCategoryId) &&
    !!normUnit.trim() &&
    (!!orig?.quantityUndetermined || Number(normQtyRaw) > 0) &&
    isAllChecklistComplete &&
    hasValidCnTeam &&
    Boolean(normProductVi.trim()) &&
    !hasClientPiiInNotes;

  return (
    <AsyncStateView
      isLoading={detailQuery.isLoading}
      error={detailQuery.error}
      onRetry={() => void detailQuery.refetch()}
    >
      {detail && orig && sheet ? (
        <div
          onFocusCapture={(e) => {
            const field = e.target;
            if (!e.currentTarget.contains(field) || field.closest('footer')) return;
            const bounds = field.getBoundingClientRect();
            const top =
              e.currentTarget.querySelector('footer')?.getBoundingClientRect().top ??
              window.innerHeight;
            if (bounds.bottom > top - 10 || bounds.top < 80)
              field.scrollIntoView?.({ block: 'center' });
          }}
          className="space-y-4 [overflow-wrap:anywhere] [&_input]:scroll-mb-64 [&_textarea]:scroll-mb-64 [&_select]:scroll-mb-64 [&_button]:scroll-mb-64 [&_input]:scroll-mt-28 [&_textarea]:scroll-mt-28"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-4 shadow-card">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  icon="arrowLeft"
                  onClick={() => (fromPipeline ? navigate(-1) : navigate('/app/staff/vn-intake'))}
                >
                  {t(fromPipeline ? 'staff.sales.tabPipeline' : 'vnIntake.backToQueue')}
                </Button>
                <span className="font-mono text-sm font-semibold text-teal">{orig.requestNo}</span>
                <Badge tone={statusBadgeTone(sheet.status)}>
                  {t(`vnIntake.status${sheet.status}`)}
                </Badge>
                <SlaCountdownBadge sla={sheet.sla} status={sheet.status} nowMs={nowMs} />
              </div>
              <h1 className="text-xl font-bold text-ink">{orig.productName}</h1>
              <p className="text-xs text-muted">
                {t('vnIntake.detailSubtitle', {
                  createdAt: formatDateTime(orig.createdAt, i18n.language),
                  slaDueAt: formatDateTime(sheet.sla.slaDueAt, i18n.language),
                })}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {sheet.claimedBy ? (
                <Badge tone="teal">{sheet.claimedBy.displayName ?? sheet.claimedBy.email}</Badge>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  loading={claimMutation.isPending}
                  onClick={() => claimMutation.mutate()}
                >
                  {t('vnIntake.claimAction')}
                </Button>
              )}

              {detail.viewerContext.canReassign ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setReassignUserId(sheet.claimedBy?.id ?? staffQuery.data?.items[0]?.id ?? '');
                    setReassignOpen(true);
                  }}
                >
                  {t('vnIntake.reassignAction')}
                </Button>
              ) : null}

              <Button
                variant="soft"
                size="sm"
                onClick={() =>
                  setHandoffModalSheet(detail.dispatchedHandoff ?? detail.bilingualHandoffPreview)
                }
              >
                {t(
                  detail.dispatchedHandoff ? 'vnIntake.viewSent' : 'vnIntake.previewHandoffAction',
                )}
              </Button>
            </div>
          </div>

          {conflictBanner ? (
            <Notice variant="danger" title={t('vnIntake.claimConflictToast')}>
              {conflictBanner}
            </Notice>
          ) : null}

          {detail.viewerContext.canClaim ? (
            <Notice variant="warning" title={t('vnIntake.claimNoticeTitle')}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{t('vnIntake.claimNoticeBody')}</span>
                <Button
                  size="sm"
                  variant="primary"
                  loading={claimMutation.isPending}
                  onClick={() => claimMutation.mutate()}
                >
                  {t('vnIntake.claimAction')}
                </Button>
              </div>
            </Notice>
          ) : !canEdit && sheet.claimedBy ? (
            <Notice variant="info">
              {t('vnIntake.claimedByOtherNotice', {
                assignee: sheet.claimedBy.displayName ?? sheet.claimedBy.email,
              })}
            </Notice>
          ) : null}

          {sheet.status === 'WAITING_CUSTOMER_INFO' && (
            <Notice variant="warning">
              <strong>{t('vnIntake.waitingQuestion')}</strong>
              {waitingQuestion && (
                <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {t('vnIntake.channel' + waitingQuestion.channel)} · {waitingQuestion.summary}
                </p>
              )}
            </Notice>
          )}
          <h2 className="sr-only">{t('vnIntake.pageTitle')}</h2>
          <div
            role="tablist"
            aria-label={t('vnIntake.pageTitle')}
            className="grid grid-cols-3 border-b border-line sm:flex sm:gap-3"
          >
            {intakeTabs.map((key, index) => (
              <button
                type="button"
                key={key}
                id={'tab-' + key}
                role="tab"
                aria-selected={tab === key}
                aria-controls={'panel-' + key}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => setTab(key)}
                onKeyDown={(event) => {
                  const next =
                    event.key === 'ArrowLeft'
                      ? (index + 2) % 3
                      : event.key === 'ArrowRight'
                        ? (index + 1) % 3
                        : event.key === 'Home'
                          ? 0
                          : event.key === 'End'
                            ? 2
                            : null;
                  if (next === null) return;
                  event.preventDefault();
                  const id = intakeTabs[next];
                  setTab(id);
                  document.getElementById('tab-' + id)?.focus();
                }}
                className={cn(
                  'min-h-12 border-b-[3px] px-1 py-2 text-xs font-bold sm:px-3 sm:text-sm',
                  tab === key
                    ? 'border-teal text-teal'
                    : 'border-transparent text-muted hover:bg-surface-alt',
                )}
              >
                <Icon
                  className="mr-2 hidden sm:inline-block"
                  name={
                    key === 'discussionTab' ? 'message' : key === 'optionsTab' ? 'factory' : 'file'
                  }
                  size={16}
                />
                {t('vnIntake.' + key)}
                {key === 'discussionTab' && (
                  <span className="ml-1 inline-block rounded-full bg-surface-alt px-2 text-xs text-teal">
                    {activeTask ? <ThreadCount task={activeTask.id} /> : messages.length}
                  </span>
                )}
              </button>
            ))}
          </div>
          <section
            id="panel-requestTab"
            role="tabpanel"
            aria-labelledby="tab-requestTab"
            hidden={tab !== 'requestTab'}
            className="space-y-4 lg:space-y-0 lg:[&>[data-pair]>section]:rounded-none lg:[&>[data-pair]>section]:border-t-0 lg:[&>[data-pair]>section]:shadow-none lg:[&>[data-pair=product]>section]:rounded-t-xl lg:[&>[data-pair=product]>section]:border-t-2 lg:[&>[data-pair=files]>section]:rounded-b-xl"
          >
            <div data-pair="product" className="grid min-w-0 gap-2 lg:grid-cols-2 lg:gap-4">
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-blue-500 bg-surface p-4 text-sm">
                <h3 className="-mx-4 -mt-4 flex items-center gap-2 rounded-t-lg bg-blue-500/10 px-4 py-3 font-bold text-ink">
                  <Icon name="lock" size={16} />
                  {t('vnIntake.sourceTitle')}
                </h3>
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-muted">{t('vnIntake.origProductName')}</dt>
                    <dd className="font-semibold text-ink">{orig.productName}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">{t('vnIntake.origCategory')}</dt>
                    <dd className="font-medium text-ink">
                      {orig.categoryUnknownByCustomer ? (
                        <Badge tone="orange">{t('vnIntake.categoryUnknownBadge')}</Badge>
                      ) : (
                        (orig.categoryBreadcrumbSnapshot ?? orig.category?.name ?? '—')
                      )}
                    </dd>
                  </div>
                </dl>
              </section>
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-teal bg-surface p-4 shadow-card lg:[&_input:disabled]:h-7 lg:[&_input:disabled]:border-transparent lg:[&_input:disabled]:bg-transparent lg:[&_input:disabled]:px-0 lg:[&_input:disabled]:font-semibold lg:[&_input:disabled]:text-ink lg:[&_input:disabled]:opacity-100">
                <div className="-mx-4 -mt-4 flex flex-wrap items-center justify-between gap-2 rounded-t-lg bg-teal/10 px-4 py-2">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-teal">
                    <Icon name="file" size={16} />
                    {t('vnIntake.normalizedTitle')}
                  </h3>
                  {actions('product')}
                </div>
                {shouldTranslate && (
                  <div className="mb-3 space-y-2 text-xs">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={busy || !!draft}
                      onClick={() => translation.mutate(false)}
                    >
                      {t(
                        translation.isPending ? 'reviewFiles.translating' : 'reviewFiles.translate',
                      )}
                    </Button>
                    {translation.isError || translation.data?.result?.partial ? (
                      <Notice variant="warning">{t('reviewFiles.partial')}</Notice>
                    ) : translation.isSuccess ? (
                      <p className="text-muted">{t('reviewFiles.machine')}</p>
                    ) : null}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label={t('vnIntake.normProductViLabel')} required>
                    {(props) => (
                      <Input
                        {...props}
                        disabled={!canEdit || draft?.group !== 'product' || busy}
                        value={normProductVi}
                        onChange={(e) => {
                          setNormProductVi(e.target.value);
                          setNormProductZh('');
                        }}
                        placeholder={t('vnIntake.normProductViPlaceholder')}
                      />
                    )}
                  </FormField>

                  <FormField label={t('vnIntake.normProductZhLabel')}>
                    {(props) => (
                      <Input
                        {...props}
                        disabled={!canEdit || draft?.group !== 'product' || busy}
                        value={normProductZh}
                        onChange={(e) => setNormProductZh(e.target.value)}
                        placeholder={t('vnIntake.normProductZhPlaceholder')}
                      />
                    )}
                  </FormField>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label={t('vnIntake.confirmedCategoryLabel')} required>
                    {(props) => (
                      <Select
                        {...props}
                        disabled={!canEdit || draft?.group !== 'product' || busy}
                        value={confirmedCategoryId}
                        onChange={(e) => handleCategoryChange(e.target.value)}
                        options={[
                          { value: '', label: t('vnIntake.selectCategoryPlaceholder') },
                          ...categoryOptions,
                        ]}
                      />
                    )}
                  </FormField>

                  <FormField
                    label={t('vnIntake.targetCnTeamLabel')}
                    hint={t('vnIntake.autoMappedHint')}
                    required
                  >
                    {(props) => (
                      <Select
                        {...props}
                        disabled={!canEdit || draft?.group !== 'product' || busy}
                        value={targetCnTeamCode}
                        onChange={(e) => {
                          const team = e.target.value;
                          if (!team || !window.confirm(t('vnIntake.confirmTeam', { team }))) return;
                          setConfirmedTeam(team);
                          setTargetCnTeamCode(team);
                        }}
                        options={[
                          { value: '', label: t('vnIntake.selectCnTeamPlaceholder') },
                          ...cnTeams.map((team) => ({
                            value: team.code,
                            label: `${team.code} · ${team.nameVi} (${team.nameZh})`,
                          })),
                        ]}
                      />
                    )}
                  </FormField>
                </div>
              </section>
            </div>
            <div data-pair="demand" className="grid min-w-0 gap-2 lg:grid-cols-2 lg:gap-4">
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-blue-500 bg-surface p-4 text-sm">
                <h3 className="font-bold text-navy">{t('vnIntake.demandHeading')}</h3>
                <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <dt className="text-muted">{t('vnIntake.origQuantity')}</dt>
                    <dd className="font-semibold text-ink">
                      {orig.quantityUndetermined || orig.quantity === null
                        ? t('vnIntake.qtyUndeterminedBadge')
                        : `${orig.quantity.toLocaleString(i18n.language)} ${orig.quantityUnit}`}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">{t('vnIntake.origTargetPrice')}</dt>
                    <dd className="font-semibold text-ink">
                      {orig.targetUnitPrice
                        ? orig.targetCurrency === 'VND' ||
                          orig.targetCurrency === 'CNY' ||
                          orig.targetCurrency === 'USD'
                          ? formatMoney(
                              orig.targetUnitPrice,
                              orig.targetCurrency,
                              i18n.language,
                              4,
                              2,
                            )
                          : `${orig.targetUnitPrice} ${orig.targetCurrency}`
                        : '—'}
                    </dd>
                  </div>
                  {orig.market ? (
                    <div className="sm:col-span-2">
                      <dt className="text-muted">{t('vnIntake.origMarket')}</dt>
                      <dd className="text-ink">{orig.market}</dd>
                    </div>
                  ) : null}
                  {orig.content ? (
                    <div className="sm:col-span-2">
                      <dt className="text-muted">{t('vnIntake.origDescription')}</dt>
                      <dd className="whitespace-pre-wrap text-ink">{orig.content}</dd>
                    </div>
                  ) : null}
                </dl>
              </section>
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-teal bg-surface p-4 shadow-card lg:[&_input:disabled]:h-7 lg:[&_input:disabled]:border-transparent lg:[&_input:disabled]:bg-transparent lg:[&_input:disabled]:px-0 lg:[&_input:disabled]:font-semibold lg:[&_input:disabled]:text-ink lg:[&_input:disabled]:opacity-100">
                {actions('demand')}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {orig.quantityUndetermined && (
                    <p className="text-sm text-muted sm:col-span-2">{t('vnIntake.surveyMoq')}</p>
                  )}
                  <FormField label={t('vnIntake.normQuantityLabel')}>
                    {(props) => (
                      <Input
                        {...props}
                        type="number"
                        min={1}
                        disabled={!canEdit || draft?.group !== 'demand' || busy}
                        value={normQtyRaw}
                        onChange={(e) => setNormQtyRaw(e.target.value)}
                      />
                    )}
                  </FormField>

                  <FormField label={t('vnIntake.normUnitLabel')}>
                    {(props) => (
                      <Input
                        {...props}
                        disabled={!canEdit || draft?.group !== 'demand' || busy}
                        value={normUnit}
                        onChange={(e) => setNormUnit(e.target.value)}
                      />
                    )}
                  </FormField>
                </div>
              </section>
            </div>
            <div data-pair="specs" className="grid min-w-0 gap-2 lg:grid-cols-2 lg:gap-4">
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-blue-500 bg-surface p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-ink">{t('vnIntake.specHeading')}</h4>
                  <Badge tone={orig.specFilesProvided ? 'teal' : 'gray'}>
                    {orig.specFilesProvided
                      ? t('vnIntake.origSpecFilesYes')
                      : t('vnIntake.origSpecFilesNo')}
                  </Badge>
                </div>
                {orig.structuredSpecs.length > 0 ? (
                  <div className="divide-y divide-line rounded border border-line bg-surface">
                    {orig.structuredSpecs.map((sp, idx) => (
                      <div key={idx} className="flex justify-between gap-3 px-3 py-1.5">
                        <span className="font-medium text-muted">
                          {sp.label ?? sp.name ?? `#${idx + 1}`}
                        </span>
                        <span className="font-semibold text-ink">
                          {formatSpec(sp.value, sp.unit)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted">{t('reviewFiles.empty')}</p>
                )}
                {orig.additionalRequirements ? (
                  <div>
                    <div className="text-muted">{t('vnIntake.origAdditionalReq')}</div>
                    <p className="mt-0.5 whitespace-pre-wrap text-ink">
                      {orig.additionalRequirements}
                    </p>
                  </div>
                ) : null}
              </section>
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-teal bg-surface p-4 shadow-card lg:[&_input:disabled]:h-7 lg:[&_input:disabled]:border-transparent lg:[&_input:disabled]:bg-transparent lg:[&_input:disabled]:px-0 lg:[&_input:disabled]:font-semibold lg:[&_input:disabled]:text-ink lg:[&_input:disabled]:opacity-100">
                {actions('specs')}
                {/* Bilingual VI-ZH Spec Rows */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">
                      {t('vnIntake.normSpecsTitle')}
                    </span>
                    {canEdit && draft?.group === 'specs' && !busy ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        data-add-spec
                        onClick={() =>
                          setNormSpecs((prev) => [
                            ...prev,
                            {
                              key: crypto.randomUUID(),
                              labelVi: '',
                              labelZh: '',
                              valueVi: '',
                              valueZh: '',
                              unit: '',
                            },
                          ])
                        }
                      >
                        {t('vnIntake.addSpecRowAction')}
                      </Button>
                    ) : null}
                  </div>

                  {normSpecs.map((row, idx) => (
                    <div
                      key={row.key || idx}
                      className={
                        draft?.group === 'specs'
                          ? 'grid grid-cols-1 gap-2 rounded-md border border-line bg-surface-alt/40 p-2.5 xl:grid-cols-12'
                          : 'grid grid-cols-2 gap-2 border-b border-line pb-1 xl:grid-cols-12'
                      }
                    >
                      <div className="xl:col-span-3">
                        <Input
                          disabled={!canEdit || draft?.group !== 'specs' || busy}
                          aria-label={`${t('vnIntake.specLabelViPlaceholder')} ${idx + 1}`}
                          placeholder={t('vnIntake.specLabelViPlaceholder')}
                          value={row.labelVi}
                          onChange={(e) =>
                            setNormSpecs((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, labelVi: e.target.value, labelZh: '' } : r,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="xl:col-span-3">
                        <Input
                          disabled={!canEdit || draft?.group !== 'specs' || busy}
                          aria-label={`${t('vnIntake.specLabelZhPlaceholder')} ${idx + 1}`}
                          placeholder={t('vnIntake.specLabelZhPlaceholder')}
                          value={row.labelZh ?? ''}
                          onChange={(e) =>
                            setNormSpecs((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, labelZh: e.target.value } : r,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="xl:col-span-2">
                        <Input
                          disabled={!canEdit || draft?.group !== 'specs' || busy}
                          aria-label={`${t('vnIntake.specValueViPlaceholder')} ${idx + 1}`}
                          placeholder={t('vnIntake.specValueViPlaceholder')}
                          value={row.valueVi}
                          onChange={(e) =>
                            setNormSpecs((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, valueVi: e.target.value, valueZh: '' } : r,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="xl:col-span-3">
                        <Input
                          disabled={!canEdit || draft?.group !== 'specs' || busy}
                          aria-label={`${t('vnIntake.specValueZhPlaceholder')} ${idx + 1}`}
                          placeholder={t('vnIntake.specValueZhPlaceholder')}
                          value={row.valueZh ?? ''}
                          onChange={(e) =>
                            setNormSpecs((prev) =>
                              prev.map((r, i) =>
                                i === idx ? { ...r, valueZh: e.target.value } : r,
                              ),
                            )
                          }
                        />
                      </div>
                      <Input
                        disabled={!canEdit || draft?.group !== 'specs' || busy}
                        aria-label={t('vnIntake.specUnit') + ' ' + (idx + 1)}
                        placeholder={t('vnIntake.specUnit')}
                        value={row.unit ?? ''}
                        onChange={(e) =>
                          setNormSpecs((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, unit: e.target.value } : r)),
                          )
                        }
                      />
                      <div className="flex items-center justify-end xl:col-span-1">
                        {canEdit && draft?.group === 'specs' && !busy ? (
                          <IconButton
                            icon="trash"
                            size="sm"
                            variant="danger"
                            aria-label={t('vnIntake.removeSpecRowAria')}
                            onClick={() => setNormSpecs((prev) => prev.filter((_, i) => i !== idx))}
                          />
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
            <div
              tabIndex={-1}
              data-pair="files"
              className="grid min-w-0 gap-2 lg:grid-cols-2 lg:gap-4"
            >
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-blue-500 bg-surface p-4 text-sm">
                <div className="text-xs">
                  <div>
                    <div className="font-semibold text-ink">
                      {t('vnIntake.origAttachmentsTitle', { count: orig.attachments.length })}
                    </div>
                    {orig.attachments.length > 0 ? (
                      <ul className="mt-1.5 space-y-1">
                        {orig.attachments.map((att) => (
                          <li
                            key={att.id}
                            className="flex items-center justify-between rounded border border-line bg-surface px-2.5 py-1.5"
                          >
                            {(detail.viewerContext.isClaimedByMe || isLeadOrAdmin) &&
                            ['MEDIA', 'SPEC_DOCUMENT'].includes(att.kind) ? (
                              <FilePreview
                                label={att.kind + ' #' + (att.sortIndex + 1)}
                                endpoint={
                                  '/api/v1/staff/vn-intake/' +
                                  encodeURIComponent(requestId) +
                                  '/attachments/' +
                                  encodeURIComponent(att.id) +
                                  '/download'
                                }
                                key={JSON.stringify([
                                  att.fileObjectId,
                                  att.reviewTaskId,
                                  att.approvedForCn,
                                  att.internalOnly,
                                ])}
                                review={{
                                  onDecision,
                                  fileId: att.fileObjectId,
                                  approved: att.approvedForCn,
                                  internalOnly: att.internalOnly,
                                  taskId: att.reviewTaskId,
                                }}
                              />
                            ) : (
                              <Badge tone="blue">{att.kind}</Badge>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-muted">{t('vnIntake.origAttachmentsEmpty')}</p>
                    )}
                  </div>
                </div>
                {orig.referenceLinks.length > 0 ? (
                  <div>
                    <div className="font-semibold text-ink">{t('vnIntake.origRefLinksTitle')}</div>
                    <ul className="mt-1 space-y-1">
                      {orig.referenceLinks.map((url, idx) => (
                        <li key={idx}>
                          <a
                            href={url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 break-all text-teal underline"
                          >
                            <Icon name="link" size={12} />
                            <span>{url}</span>
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </section>
              <section className="min-w-0 space-y-3 rounded-xl border border-line border-t-4 border-t-teal bg-surface p-4 shadow-card lg:[&_input:disabled]:h-7 lg:[&_input:disabled]:border-transparent lg:[&_input:disabled]:bg-transparent lg:[&_input:disabled]:px-0 lg:[&_input:disabled]:font-semibold lg:[&_input:disabled]:text-ink lg:[&_input:disabled]:opacity-100">
                {actions('files')}
                {fileEditor && (
                  <div
                    data-testid="handoff-upload"
                    className="space-y-2 rounded-lg border border-line p-3"
                  >
                    <h4 className="font-bold">{t('thread.addFiles')}</h4>
                    {allowedChannels.length ? (
                      <>
                        {contactFields}
                        <Button
                          disabled={
                            busy ||
                            !validContact ||
                            !journalFiles.length ||
                            draft?.initial !== JSON.stringify(groupPayload('files'))
                          }
                          onClick={() =>
                            contactLogMutation.mutate({ customerReply: true, addToSheet: true })
                          }
                        >
                          {t('thread.recordFiles')}
                        </Button>
                        <p className="text-xs text-muted">{t('thread.fileHelp')}</p>
                      </>
                    ) : (
                      <Notice variant="warning">{t('vnIntake.noContactChannel')}</Notice>
                    )}
                  </div>
                )}
                {supplements.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="font-semibold">{t('vnIntake.supplements')}</h4>
                    {supplements.map(({ log, file }, i) => (
                      <div key={file.id} className="min-w-0 rounded-md border border-line p-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            showOrigin(log.id);
                            setJournal(true);
                          }}
                        >
                          {t('vnIntake.viewOrigin')} ·{' '}
                          {formatDateTime(log.replyAt ?? log.contactedAt, i18n.language)}
                        </Button>
                        {!file.approvedForCn && !file.internalOnly && (
                          <Badge tone="orange">{t('vnIntake.pendingReview')}</Badge>
                        )}
                        <FilePreview
                          key={JSON.stringify([
                            file.approvedForCn,
                            file.internalOnly,
                            file.fileObjectId,
                            file.reviewTaskId,
                          ])}
                          label={file.mime + ' #' + (i + 1)}
                          endpoint={
                            '/api/v1/staff/vn-intake/' +
                            requestId +
                            '/attachments/' +
                            file.id +
                            '/download'
                          }
                          review={{
                            onDecision,
                            fileId: file.fileObjectId,
                            approved: file.approvedForCn,
                            internalOnly: file.internalOnly,
                            taskId: file.reviewTaskId,
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
                {/* PII-Guarded Internal Technical Notes for China */}
                <FormField
                  label={t('vnIntake.internalNotesCnLabel')}
                  hint={t('vnIntake.piiZeroLeakRule')}
                  error={hasClientPiiInNotes ? t('vnIntake.internalNotesPiiWarning') : undefined}
                >
                  {(props) => (
                    <Textarea
                      {...props}
                      disabled={!canEdit || draft?.group !== 'files' || busy}
                      value={internalNotesCn}
                      onChange={(e) => setInternalNotesCn(e.target.value)}
                      placeholder={t('vnIntake.internalNotesCnPlaceholder')}
                    />
                  )}
                </FormField>
              </section>
            </div>
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <div className="min-w-0 space-y-3 text-xs">
                <section className="space-y-2 rounded-md border border-warning-border/60 bg-warning-bg/20 p-3.5">
                  <h4 className="font-bold text-ink">{t('vnIntake.contactHeading')}</h4>
                  <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <dt className="text-muted">{t('vnIntake.origContactName')}</dt>
                      <dd className="font-semibold text-ink">{orig.contactFullName ?? '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('vnIntake.origCompanyName')}</dt>
                      <dd className="font-semibold text-ink">
                        {orig.customerEntityType === 'BUSINESS'
                          ? (orig.companyName ?? t('vnIntake.origEntityBusiness'))
                          : t('vnIntake.origEntityIndividual')}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('vnIntake.origPhone')}</dt>
                      <dd className="font-mono font-semibold text-ink">
                        {orig.contactPhone ?? '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted">{t('vnIntake.origZalo')}</dt>
                      <dd className="font-mono font-semibold text-ink">
                        {orig.contactZalo ?? '—'}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-muted">{t('vnIntake.origEmail')}</dt>
                      <dd className="font-mono text-ink">{orig.contactEmail ?? '—'}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="text-muted">{t('vnIntake.origPreferredChannels')}</dt>
                      <dd className="mt-1 flex flex-wrap gap-1.5">
                        {orig.preferredReplyChannels.length > 0
                          ? orig.preferredReplyChannels.map((ch) => (
                              <Badge key={ch} tone="teal">
                                {t(`vnIntake.channel${ch}`, { defaultValue: ch })}
                              </Badge>
                            ))
                          : '—'}
                      </dd>
                    </div>
                  </dl>
                </section>
                <Card>
                  <CardHeader
                    title={t('vnIntake.contactLogTitle')}
                    subtitle={t('vnIntake.contactLogSubtitle')}
                  />

                  {canEdit && !allowedChannels.length && (
                    <Notice variant="warning">{t('vnIntake.noContactChannel')}</Notice>
                  )}
                  {canEdit && !fileEditor && allowedChannels.length > 0 ? (
                    <div className="mb-4 space-y-3 rounded-md border border-line bg-surface-alt/30 p-3.5">
                      {contactFields}
                      {manual && sheet.status === 'IN_REVIEW' && !sheet.sla.completedAt && (
                        <Checkbox
                          label={t('vnIntake.confirmOutside')}
                          checked={confirmedContact}
                          disabled={busy}
                          onChange={(e) => setConfirmedContact(e.target.checked)}
                        />
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={!!draft || busy || !validContact}
                          loading={contactLogMutation.isPending}
                          onClick={() => contactLogMutation.mutate({})}
                        >
                          {t('vnIntake.logOnlyAction')}
                        </Button>

                        <label className="text-xs">
                          {t('vnIntake.replyTime')}
                          <input
                            type="datetime-local"
                            step="1"
                            value={replyTime}
                            onChange={(e) => setReplyTime(e.target.value)}
                            className="block rounded border border-line bg-surface p-2"
                          />
                        </label>
                        {sheet.status !== 'WAITING_CUSTOMER_INFO' && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!!draft || busy || !validContact}
                            onClick={() => contactLogMutation.mutate({ customerReply: true })}
                          >
                            {t('vnIntake.recordCustomer')}
                          </Button>
                        )}
                        {sheet.status === 'WAITING_CUSTOMER_INFO' ? (
                          <>
                            <Button
                              size="sm"
                              variant="primary"
                              disabled={!!draft || busy || !validContact}
                              loading={contactLogMutation.isPending}
                              onClick={() => contactLogMutation.mutate({ resumeInReview: true })}
                            >
                              {t('vnIntake.logAndResumeSlaAction')}
                            </Button>
                          </>
                        ) : sheet.status === 'IN_REVIEW' && !sheet.sla.completedAt ? (
                          <Button
                            size="sm"
                            variant="navy"
                            disabled={
                              !!draft ||
                              busy ||
                              !validContact ||
                              (manual && !confirmedContact) ||
                              (contactChannel === 'WEB_CHAT' && contactSummary.trim().length > 500)
                            }
                            loading={contactLogMutation.isPending}
                            onClick={() =>
                              contactLogMutation.mutate({ markWaitingCustomerInfo: true })
                            }
                          >
                            {t(manual ? 'vnIntake.logAndPauseSlaAction' : 'vnIntake.sendAndWait')}
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </Card>
              </div>
              <Card className="border-2 border-teal/40">
                <CardHeader
                  title={t('vnIntake.checklistTitle')}
                  subtitle={t('vnIntake.checklistSubtitle')}
                  actions={
                    <Badge tone={isAllChecklistComplete ? 'teal' : 'orange'}>
                      {t('vnIntake.checklistProgress', { count: checklistCheckedCount })}
                    </Badge>
                  }
                />

                <div className="grid gap-1 [&_input]:size-5 [&_input]:shrink-0 [&_input]:scroll-my-[35dvh] [&_label]:flex [&_label]:min-h-11 [&_label]:items-center [&_label]:rounded-lg [&_label]:p-2 [&_label:hover]:bg-surface-alt">
                  <Checkbox
                    disabled={!canEdit || !!draft || busy}
                    checked={checklist.hasClearProductAndCategory}
                    onChange={({ currentTarget: { checked } }) =>
                      setChecklist((prev) => ({ ...prev, hasClearProductAndCategory: checked }))
                    }
                    label={t('vnIntake.check1ProductAndCategory')}
                  />

                  <Checkbox
                    disabled={!canEdit || !!draft || busy}
                    checked={checklist.hasConfirmedPurchaseDemand}
                    onChange={({ currentTarget: { checked } }) =>
                      setChecklist((prev) => ({ ...prev, hasConfirmedPurchaseDemand: checked }))
                    }
                    label={t('vnIntake.check3PurchaseDemand')}
                  />
                  <Checkbox
                    disabled={!canEdit || !!draft || busy}
                    checked={checklist.hasSufficientSpecsOrSample}
                    onChange={({ currentTarget: { checked } }) =>
                      setChecklist((prev) => ({ ...prev, hasSufficientSpecsOrSample: checked }))
                    }
                    label={t('vnIntake.check2SpecsOrSample')}
                  />
                  <Checkbox
                    disabled={!canEdit || !!draft || busy || !!pendingFiles || !sufficient}
                    checked={checklist.hasReviewedFiles && !pendingFiles}
                    onChange={({ currentTarget: { checked } }) =>
                      setChecklist((prev) => ({ ...prev, hasReviewedFiles: checked }))
                    }
                    label={t(reviewFiles.length ? 'vnIntake.checkFiles' : 'vnIntake.noFiles')}
                  />
                  {!!pendingFiles && (
                    <p className="text-xs text-warning">
                      {t('vnIntake.filesPending', { count: pendingFiles })}
                    </p>
                  )}
                  <Checkbox
                    disabled={!canEdit || !!draft || busy}
                    checked={checklist.hasProtectedCustomerData}
                    onChange={({ currentTarget: { checked } }) =>
                      setChecklist((prev) => ({ ...prev, hasProtectedCustomerData: checked }))
                    }
                    label={t('vnIntake.check4CustomerContact')}
                  />
                </div>

                {!isAllChecklistComplete || !hasValidCnTeam ? (
                  <p className="mt-3 text-xs font-medium text-warning">
                    {t('vnIntake.checklistLockedHint')}
                  </p>
                ) : null}
              </Card>
            </div>
          </section>
          <section
            id="panel-discussionTab"
            role="tabpanel"
            aria-labelledby="tab-discussionTab"
            hidden={tab !== 'discussionTab'}
          >
            <Card>
              <CardHeader title={t('vnIntake.discussionTab')} />
              {activeTask && (
                <StaffThread
                  version={expectedVersion}
                  key={activeTask.id}
                  task={activeTask.id}
                  request={requestId}
                  active={tab === 'discussionTab'}
                  editBlocked={busy || !!draft}
                  onEdit={
                    canEdit
                      ? ({ group, code }, body) => {
                          const pair = group === 'notes' ? 'files' : group;
                          setTab('requestTab');
                          startGroup(pair, { code, body, group });
                          requestAnimationFrame(() => {
                            const panel = document.querySelector<HTMLElement>(
                              '[data-pair="' + pair + '"]',
                            );
                            const target =
                              group === 'notes'
                                ? panel?.querySelector('textarea')
                                : group === 'files'
                                  ? panel
                                  : (panel?.querySelector<HTMLElement>(
                                      'input:not(:disabled),select:not(:disabled)',
                                    ) ?? panel?.querySelector<HTMLElement>('[data-add-spec]'));
                            (target ?? panel)?.focus({ preventScroll: true });
                            (target ?? panel)?.scrollIntoView?.({ block: 'center' });
                          });
                        }
                      : undefined
                  }
                />
              )}
              {messages.length ? (
                <ol className="space-y-3">
                  {messages.map((msg) => (
                    <li
                      key={msg.id}
                      {...targetClarification(msg.id)}
                      className={cn(
                        'max-w-[90%] rounded-xl p-4 text-sm data-[notice-target]:ring-2 data-[notice-target]:ring-teal',
                        msg.authorSide === 'VN' ? 'ml-auto bg-teal/10' : 'bg-surface-alt',
                      )}
                    >
                      <div className="mb-2 flex flex-wrap justify-between gap-2 text-xs">
                        <strong>{msg.authorSide === 'VN' ? 'VN' : msg.teamCode}</strong>
                        <time>{formatDateTime(msg.createdAt, i18n.language)}</time>
                      </div>
                      <p className="whitespace-pre-wrap">{msg.message}</p>
                    </li>
                  ))}
                </ol>
              ) : activeTask ? null : (
                <p>{t('vnIntake.noMessages')}</p>
              )}
            </Card>
          </section>
          <section
            role="tabpanel"
            id="panel-optionsTab"
            aria-labelledby="tab-optionsTab"
            hidden={tab !== 'optionsTab'}
          >
            {canEdit &&
            (sheet.status === 'CN_QUOTED' ||
              (tab === 'optionsTab' && sheet.status === 'PROPOSALS_PUBLISHED')) ? (
              <section id="rfq-options" className="scroll-mt-24">
                <PublishOptionsForm key={requestId + sheet.status} detail={detail} />
              </section>
            ) : (
              <Card>
                <p className="text-sm text-muted">
                  {t(sheet.proposalsPublishedAt ? 'vnIntake.optionsSent' : 'vnIntake.noOptions')}
                </p>
              </Card>
            )}
          </section>
          <footer
            data-testid="intake-actions"
            className="sticky max-h-[32dvh] overflow-y-auto bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-1 sm:gap-2 rounded-xl border border-line bg-surface p-2 shadow-lg [&_button]:min-h-9 lg:bottom-2 sm:p-3 [&_button]:min-w-0 [&_button]:whitespace-normal [&_button]:text-xs"
          >
            <Button variant="secondary" size="sm" onClick={() => setJournal(true)}>
              {t('vnIntake.journal')} ({sheet.contactLogs.length})
            </Button>
            {tab === 'requestTab' && (
              <>
                <span className="mr-auto text-xs font-semibold text-teal">
                  <span className="sm:hidden">{checklistCheckedCount}/5</span>
                  <span className="hidden sm:inline">
                    {t('vnIntake.checklistProgress', { count: checklistCheckedCount })}
                  </span>
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!canEdit || !!draft || busy || hasClientPiiInNotes}
                  loading={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(undefined)}
                >
                  <span className="hidden sm:inline">{t('vnIntake.saveDraftAction')}</span>
                  <span className="sm:hidden">{t('vnIntake.saveShort')}</span>
                </Button>

                {canEdit &&
                  pendingIssues.map(
                    ({ id, issue }) =>
                      issue && (
                        <Button
                          key={id}
                          size="sm"
                          disabled={!!draft || busy}
                          onClick={() =>
                            navigate(
                              {
                                search: new URLSearchParams({
                                  thread: activeTask!.id,
                                  messageId: id,
                                }).toString(),
                              },
                              { state: threadLocation.state },
                            )
                          }
                        >
                          {issue.code} · {t('thread.' + issue.group)} ·{' '}
                          {t(issue.corrected ? 'thread.reply' : 'thread.toCorrection')}
                        </Button>
                      ),
                  )}
                {sheet.status === 'SENT_TO_CN' ||
                sheet.status === 'CN_ACCEPTED' ||
                sheet.status === 'CN_QUOTED' ? (
                  <Badge tone="teal">
                    <Icon name="check" size={14} />
                    <span className="sm:hidden">{sheet.targetCnTeamCode ?? 'CN'}</span>
                    <span className="hidden sm:inline">
                      {t('vnIntake.dispatchedAlreadyBadge', {
                        team: sheet.targetCnTeamCode ?? 'CN',
                      })}
                    </span>
                  </Badge>
                ) : (
                  <Button
                    variant="primary"
                    icon="globe"
                    size="sm"
                    disabled={!dispatchUnlocked || saveMutation.isPending}
                    loading={prepareDispatch.isPending}
                    onClick={() => prepareDispatch.mutate()}
                  >
                    <span className="hidden sm:inline">{t('vnIntake.dispatchToCnAction')}</span>
                    <span className="sm:hidden">{t('vnIntake.sendShort')}</span>
                  </Button>
                )}
              </>
            )}
          </footer>
          <Modal
            open={journal}
            onClose={() => {
              showOrigin('');
              setJournal(false);
            }}
            title={t('vnIntake.contactLogTitle')}
          >
            <div className="[overflow-wrap:anywhere]">
              {sheet.contactLogs.length > 0 ? (
                <ul className="space-y-2.5 text-xs">
                  {entries.map((log) => (
                    <li
                      key={log.id}
                      id={'journal-' + log.id}
                      className={cn(
                        'rounded-md border border-line bg-surface p-3',
                        originLog === log.id && 'ring-2 ring-teal',
                      )}
                    >
                      <strong className="block mb-1 text-sm">
                        {t(
                          log.speaker === 'CUSTOMER'
                            ? 'vnIntake.customerSaid'
                            : 'vnIntake.staffSaid',
                        )}{' '}
                        · {formatDateTime(log.replyAt ?? log.contactedAt, i18n.language)}
                      </strong>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge tone="blue">{t(`vnIntake.channel${log.channel}`)}</Badge>
                          <span className="font-semibold text-ink">
                            {t('vnIntake.recordedBy')} {log.staff.displayName ?? log.staff.email}
                          </span>
                        </div>
                        <span className="text-[11px] text-muted">
                          {formatDateTime(log.contactedAt, i18n.language)}
                          {log.slaAction === 'PAUSE' && ' · ' + t('vnIntake.pauseSlaAction')}
                          {log.slaAction === 'RESUME' &&
                            ' · ' +
                              t('vnIntake.resumeSlaAction') +
                              (log.replyAt
                                ? ' (' + formatDateTime(log.replyAt, i18n.language) + ')'
                                : '')}
                        </span>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap text-ink">{log.summary}</p>
                      {log.files?.map((file, i) => {
                        const path =
                          '/api/v1/staff/vn-intake/' +
                          requestId +
                          '/contact-logs/' +
                          log.id +
                          '/files/' +
                          file.id;
                        return (
                          <div
                            key={file.id}
                            className="mt-2 space-y-2 rounded-md border border-line p-2"
                          >
                            <FilePreview
                              label={file.mime + ' #' + (i + 1)}
                              endpoint={path + '/download'}
                            />
                            {file.addedAt ? (
                              <Badge tone="teal">{t('vnIntake.alreadyAdded')}</Badge>
                            ) : (
                              log.speaker === 'CUSTOMER' &&
                              canEdit && (
                                <Button
                                  size="sm"
                                  disabled={busy || !!draft}
                                  onClick={() => promote.mutate(path)}
                                >
                                  {t('vnIntake.addToSheet')}
                                </Button>
                              )
                            )}
                          </div>
                        );
                      })}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted">{t('vnIntake.contactLogEmpty')}</p>
              )}
            </div>
          </Modal>
          <Modal
            open={!!destination}
            title={t('vnIntake.confirmDispatch')}
            onClose={() => {
              if (!dispatchMutation.isPending) setConfirmation(null);
            }}
            footer={
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={dispatchMutation.isPending}
                  onClick={() => {
                    setConfirmation(null);
                    startGroup('product');
                    document
                      .querySelector('[data-pair="product"]')
                      ?.scrollIntoView({ block: 'center' });
                  }}
                >
                  {t('vnIntake.adjust')}
                </Button>
                <Button
                  variant="primary"
                  loading={dispatchMutation.isPending}
                  disabled={
                    !dispatchUnlocked || confirmation?.intakeSheet.version !== expectedVersion
                  }
                  onClick={() => dispatchMutation.mutate()}
                >
                  {t('vnIntake.sendNow')}
                </Button>
              </div>
            }
          >
            {destination && (
              <div className="space-y-3 break-words">
                <strong>{destination.productNameVi}</strong>
                <p>
                  {t('vnIntake.confirmedCategoryLabel')} · {destination.category?.nameVi}
                </p>
                <p>
                  {t('vnIntake.handoffTeamLabel')} · {destination.targetCnTeam?.code} ·{' '}
                  {destination.targetCnTeam?.nameVi}
                </p>
                <p>{t('vnIntake.sharingCount', { count: destination.attachments.length })}</p>
                <p className="text-sm text-muted">{t('vnIntake.handoffNoCustomerPiiConfirm')}</p>
              </div>
            )}
          </Modal>
          {/* Bilingual Handoff Sheet Modal (Proves Customer PII is 100% Stripped) */}
          <Modal
            open={Boolean(handoffModalSheet)}
            onClose={() => setHandoffModalSheet(null)}
            title={t('vnIntake.handoffModalTitle')}
            maxWidthClass="max-w-2xl"
            footer={
              <Button variant="primary" onClick={() => setHandoffModalSheet(null)}>
                {t('common.close')}
              </Button>
            }
          >
            {handoffModalSheet ? (
              <div className="space-y-4 text-xs">
                <p>{t('vnIntake.sharingCount', { count: handoffModalSheet.attachments.length })}</p>
                <Notice variant="info" title={t('vnIntake.handoffNoCustomerPiiConfirm')}>
                  {t('vnIntake.handoffPiiStrippedBanner')}
                </Notice>

                <div className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface-alt/50 p-3.5 sm:grid-cols-2">
                  <div>
                    <div className="text-muted">{t('vnIntake.handoffDocCode')}</div>
                    <div className="font-mono font-bold text-ink">
                      {handoffModalSheet.documentCode}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">{t('vnIntake.handoffTeamLabel')}</div>
                    <div className="font-bold text-teal">
                      {handoffModalSheet.targetCnTeam
                        ? `${handoffModalSheet.targetCnTeam.code} · ${handoffModalSheet.targetCnTeam.nameZh} (${handoffModalSheet.targetCnTeam.nameVi})`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">{t('vnIntake.normProductViLabel')}</div>
                    <div className="font-semibold text-ink">
                      {handoffModalSheet.productNameVi ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">{t('vnIntake.normProductZhLabel')}</div>
                    <div className="font-semibold text-teal">
                      {handoffModalSheet.productNameZh ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">{t('vnIntake.confirmedCategoryLabel')}</div>
                    <div className="text-ink">
                      {handoffModalSheet.category
                        ? `${handoffModalSheet.category.nameVi} / ${handoffModalSheet.category.nameZh ?? ''}`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">{t('vnIntake.normQuantityLabel')}</div>
                    <div className="font-semibold text-ink">
                      {handoffModalSheet.quantity !== null
                        ? `${handoffModalSheet.quantity.toLocaleString(i18n.language)} ${handoffModalSheet.unit ?? ''}`
                        : t('vnIntake.qtyUndeterminedBadge')}
                    </div>
                  </div>
                </div>

                {handoffModalSheet.specifications.length > 0 ? (
                  <div>
                    <h3 className="mb-1.5 font-bold text-ink">{t('vnIntake.handoffSpecsLabel')}</h3>
                    <div className="divide-y divide-line rounded border border-line">
                      {handoffModalSheet.specifications.map((sp, i) => (
                        <div key={i} className="grid grid-cols-2 gap-2 px-3 py-1.5">
                          <span className="font-medium text-muted">
                            {sp.labelVi} {sp.labelZh ? `/ ${sp.labelZh}` : ''}
                          </span>
                          <span className="font-semibold text-ink">
                            {formatSpec(sp.valueVi, sp.unit)}{' '}
                            {sp.valueZh && sp.valueZh !== sp.valueVi
                              ? '/ ' + formatSpec(sp.valueZh, sp.unit)
                              : ''}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {handoffModalSheet.technicalNotesForCn ? (
                  <div>
                    <h3 className="mb-1 font-bold text-ink">{t('vnIntake.handoffNotesLabel')}</h3>
                    <p className="rounded border border-line bg-surface-alt/40 p-2.5 whitespace-pre-wrap text-ink">
                      {handoffModalSheet.technicalNotesForCn}
                    </p>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Modal>

          {/* Team Lead Reassign Modal inside Detail */}
          <Modal
            open={reassignOpen}
            onClose={() => setReassignOpen(false)}
            title={`${t('vnIntake.reassignModalTitle')} · ${orig.requestNo}`}
            footer={
              <>
                <Button variant="secondary" onClick={() => setReassignOpen(false)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="primary"
                  disabled={!reassignUserId}
                  loading={reassignMutation.isPending}
                  onClick={() => reassignMutation.mutate()}
                >
                  {t('vnIntake.reassignConfirmAction')}
                </Button>
              </>
            }
          >
            <div className="space-y-4">
              <FormField label={t('vnIntake.reassignSelectLabel')} required>
                {(props) => (
                  <Select
                    {...props}
                    value={reassignUserId}
                    onChange={(e) => setReassignUserId(e.target.value)}
                    options={(staffQuery.data?.items ?? []).map((st) => ({
                      value: st.id,
                      label: `${st.displayName ?? st.email} (${st.activeSheetCount})`,
                    }))}
                  />
                )}
              </FormField>

              <FormField label={t('vnIntake.reassignNoteLabel')}>
                {(props) => (
                  <Textarea
                    {...props}
                    value={reassignNote}
                    onChange={(e) => setReassignNote(e.target.value)}
                    placeholder={t('vnIntake.reassignNotePlaceholder')}
                  />
                )}
              </FormField>
            </div>
          </Modal>
        </div>
      ) : null}
    </AsyncStateView>
  );
}
