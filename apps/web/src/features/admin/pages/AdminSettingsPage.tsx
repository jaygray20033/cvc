import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Input,
  Modal,
  Notice,
  StatusBadge,
  Table,
  Tabs,
  useToast,
  VirtualList,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime } from '@/lib/format';

import { adminApi, type AdminAuditLogRow, type AdminSystemSettingItem } from '../api';

export type SettingsTab = 'params' | 'templates' | 'audit' | 'jobs';

function parseSettingInput(raw: string, original: unknown): unknown {
  if (typeof original === 'number') {
    const n = Number(raw);
    return Number.isNaN(n) ? original : n;
  }
  if (typeof original === 'boolean') {
    return raw.trim().toLowerCase() === 'true';
  }
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export default function AdminSettingsPage({ defaultTab = 'params' }: { defaultTab?: SettingsTab }) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = (searchParams.get('tab') as SettingsTab) ?? defaultTab;
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  const [pageError, setPageError] = useState<string | null>(null);
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [historyKey, setHistoryKey] = useState<string | null>(null);

  // Audit filters & hash chain status
  const [actorFilter, setActorFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [chainValid, setChainValid] = useState<boolean | null>(null);

  const settingsQuery = useQuery({
    queryKey: ['admin', 'system-settings'],
    queryFn: ({ signal }) => adminApi.listSystemSettings(signal),
    enabled: tab === 'params',
  });

  const settingHistoryQuery = useQuery({
    queryKey: ['admin', 'system-setting-history', historyKey],
    queryFn: ({ signal }) => adminApi.getSettingHistory(historyKey!, signal),
    enabled: Boolean(historyKey),
  });

  const notifTemplatesQuery = useQuery({
    queryKey: ['admin', 'notification-templates'],
    queryFn: ({ signal }) => adminApi.listNotificationTemplates(signal),
    enabled: tab === 'templates',
  });

  const contractTemplatesQuery = useQuery({
    queryKey: ['admin', 'contract-templates'],
    queryFn: ({ signal }) => adminApi.listContractTemplates(signal),
    enabled: tab === 'templates',
  });

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs', actorFilter, actionFilter, entityFilter],
    queryFn: ({ signal }) =>
      adminApi.listAuditLogs(
        {
          actorId: actorFilter.trim() || undefined,
          action: actionFilter.trim() || undefined,
          entityType: entityFilter.trim() || undefined,
        },
        signal,
      ),
    enabled: tab === 'audit',
  });

  const jobsSummaryQuery = useQuery({
    queryKey: ['admin', 'jobs-summary'],
    queryFn: ({ signal }) => adminApi.getBackgroundJobsSummary(signal),
    enabled: tab === 'jobs',
  });

  const dlqQuery = useQuery({
    queryKey: ['admin', 'dlq-jobs'],
    queryFn: ({ signal }) => adminApi.listDeadLetterJobs(signal),
    enabled: tab === 'jobs',
  });

  const failedEmailsQuery = useQuery({
    queryKey: ['admin', 'failed-emails'],
    queryFn: ({ signal }) => adminApi.listFailedEmails(signal),
    enabled: tab === 'jobs',
  });

  const saveSettingMutation = useMutation({
    mutationFn: (item: AdminSystemSettingItem) => {
      const raw =
        draftValues[item.key] ??
        (typeof item.value === 'string' ? item.value : JSON.stringify(item.value));
      const parsed = parseSettingInput(raw, item.value);
      return adminApi.updateSystemSetting(item.key, parsed);
    },
    onSuccess: () => {
      setPageError(null);
      pushToast(t('admin.settings.settingSavedToast'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'system-settings'] });
      if (historyKey) {
        void settingHistoryQuery.refetch();
      }
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const verifyChainMutation = useMutation({
    mutationFn: () => adminApi.verifyAuditHashChain(),
    onSuccess: (res) => {
      setPageError(null);
      setChainValid(res.valid);
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const retryJobMutation = useMutation({
    mutationFn: (payload: { queue: string; jobId: string }) =>
      adminApi.retryFailedJob(payload.queue, payload.jobId),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void dlqQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const retryEmailMutation = useMutation({
    mutationFn: (id: string) => adminApi.retryFailedEmail(id),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void failedEmailsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const contractTemplates = Array.isArray(contractTemplatesQuery.data)
    ? contractTemplatesQuery.data
    : (contractTemplatesQuery.data?.items ?? []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('admin.settings.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('admin.settings.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'params', label: t('admin.settings.tabParams') },
          { key: 'templates', label: t('admin.settings.tabTemplates') },
          { key: 'audit', label: t('admin.settings.tabAudit') },
          { key: 'jobs', label: t('admin.settings.tabJobs') },
        ]}
      />

      {/* TAB 1: SYSTEM PARAMETERS & CHANGE HISTORY */}
      {tab === 'params' ? (
        <Card className="space-y-4">
          <AsyncStateView
            isLoading={settingsQuery.isLoading}
            error={settingsQuery.error}
            onRetry={() => void settingsQuery.refetch()}
          >
            <Table<AdminSystemSettingItem>
              rowKey={(row) => row.key}
              rows={settingsQuery.data ?? []}
              emptyTitle={t('common.noResults')}
              columns={[
                {
                  key: 'key',
                  header: 'Parameter',
                  render: (row) => (
                    <div>
                      <div className="font-mono text-xs font-bold text-ink">{row.key}</div>
                      <div className="text-[11px] text-muted">{row.description}</div>
                    </div>
                  ),
                },
                {
                  key: 'value',
                  header: 'Value',
                  render: (row) => {
                    const currentVal =
                      draftValues[row.key] ??
                      (typeof row.value === 'string' ? row.value : JSON.stringify(row.value));
                    return (
                      <Input
                        aria-label={row.key}
                        value={currentVal}
                        onChange={(e) =>
                          setDraftValues((prev) => ({ ...prev, [row.key]: e.target.value }))
                        }
                      />
                    );
                  },
                },
                {
                  key: 'version',
                  header: 'Version',
                  render: (row) => <Badge tone="gray">v{row.version}</Badge>,
                },
                {
                  key: 'actions',
                  header: '',
                  render: (row) => (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        loading={saveSettingMutation.isPending}
                        onClick={() => saveSettingMutation.mutate(row)}
                      >
                        {t('admin.settings.saveSettingAction')}
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setHistoryKey(row.key)}>
                        {t('admin.settings.viewHistoryAction')}
                      </Button>
                    </div>
                  ),
                },
              ]}
            />
          </AsyncStateView>
        </Card>
      ) : null}

      {/* TAB 2: NOTIFICATION & CONTRACT TEMPLATES */}
      {tab === 'templates' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="space-y-4">
            <CardHeader title="Notification Templates" />
            <AsyncStateView
              isLoading={notifTemplatesQuery.isLoading}
              error={notifTemplatesQuery.error}
              onRetry={() => void notifTemplatesQuery.refetch()}
            >
              <div className="space-y-2 text-xs">
                {(notifTemplatesQuery.data?.items ?? []).map((tpl) => (
                  <div key={tpl.eventKey} className="rounded-md border border-line p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-ink">{tpl.eventKey}</span>
                      <Badge tone={tpl.mandatory ? 'orange' : 'gray'}>
                        {tpl.channels.join(', ')}
                      </Badge>
                    </div>
                    <div className="mt-1 font-semibold text-ink">{tpl.sampleTitle}</div>
                    <div className="text-muted">{tpl.sampleBody}</div>
                  </div>
                ))}
              </div>
            </AsyncStateView>
          </Card>

          <Card className="space-y-4">
            <CardHeader title="Contract Templates" />
            <AsyncStateView
              isLoading={contractTemplatesQuery.isLoading}
              error={contractTemplatesQuery.error}
              onRetry={() => void contractTemplatesQuery.refetch()}
            >
              {contractTemplates.length === 0 ? (
                <EmptyState title={t('common.noResults')} />
              ) : (
                <div className="space-y-2 text-xs">
                  {contractTemplates.map((ct) => (
                    <div
                      key={ct.id}
                      className="flex items-center justify-between rounded-md border border-line p-3"
                    >
                      <div>
                        <div className="font-bold text-ink">{ct.title}</div>
                        <div className="font-mono text-[11px] text-muted">
                          {ct.type} · v{ct.version}
                        </div>
                      </div>
                      <StatusBadge status={ct.isActive ? 'ACTIVE' : 'DRAFT'} />
                    </div>
                  ))}
                </div>
              )}
            </AsyncStateView>
          </Card>
        </div>
      ) : null}

      {/* TAB 3: AUDIT LOG VIEWER + HASH-CHAIN VERIFICATION */}
      {tab === 'audit' ? (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-3">
                <FormField label="Actor ID">
                  {(props) => (
                    <Input
                      {...props}
                      value={actorFilter}
                      onChange={(e) => setActorFilter(e.target.value)}
                    />
                  )}
                </FormField>
                <FormField label="Action">
                  {(props) => (
                    <Input
                      {...props}
                      value={actionFilter}
                      onChange={(e) => setActionFilter(e.target.value)}
                    />
                  )}
                </FormField>
                <FormField label="Entity Type">
                  {(props) => (
                    <Input
                      {...props}
                      value={entityFilter}
                      onChange={(e) => setEntityFilter(e.target.value)}
                    />
                  )}
                </FormField>
              </div>
              <div className="flex items-center gap-2">
                {chainValid !== null ? (
                  <Badge tone={chainValid ? 'teal' : 'red'}>
                    {t('admin.settings.chainValidBadge')}
                  </Badge>
                ) : null}
                <Button
                  size="sm"
                  variant="secondary"
                  loading={verifyChainMutation.isPending}
                  onClick={() => verifyChainMutation.mutate()}
                >
                  {t('admin.settings.verifyHashChainAction')}
                </Button>
              </div>
            </div>
          </Card>

          <AsyncStateView
            isLoading={auditQuery.isLoading}
            error={auditQuery.error}
            onRetry={() => void auditQuery.refetch()}
          >
            {(auditQuery.data?.items ?? []).length === 0 ? (
              <EmptyState title={t('common.noResults')} />
            ) : (
              <VirtualList<AdminAuditLogRow>
                items={auditQuery.data?.items ?? []}
                itemHeight={68}
                height={420}
                ariaLabel={t('admin.settings.tabAudit')}
                getKey={(row) => row.id}
                renderItem={(row) => (
                  <div className="flex h-full items-center justify-between border-b border-line/60 px-4 text-xs">
                    <div>
                      <div className="font-mono font-bold text-ink">
                        {row.action} · {row.entityType ?? '-'}/{row.entityId ?? '-'}
                      </div>
                      <div className="text-[11px] text-muted">
                        Actor: {row.actorId ?? 'system'} ({row.actorRole ?? '-'}) ·{' '}
                        {formatDateTime(row.createdAt, i18n.language)}
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-muted">
                      {row.hash ? row.hash.slice(0, 12) : '-'}
                    </span>
                  </div>
                )}
              />
            )}
          </AsyncStateView>
        </div>
      ) : null}

      {/* TAB 4: BACKGROUND JOBS, DEAD-LETTER QUEUE & FAILED EMAILS */}
      {tab === 'jobs' ? (
        <div className="space-y-6">
          <Card className="space-y-3">
            <CardHeader title="Queue Summary" />
            <AsyncStateView
              isLoading={jobsSummaryQuery.isLoading}
              error={jobsSummaryQuery.error}
              onRetry={() => void jobsSummaryQuery.refetch()}
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {(jobsSummaryQuery.data?.items ?? []).map((q) => (
                  <div key={q.queue} className="rounded-md border border-line p-3 text-xs">
                    <div className="font-mono font-bold text-ink">{q.queue}</div>
                    <div className="mt-1 text-muted">{JSON.stringify(q.counts)}</div>
                  </div>
                ))}
              </div>
            </AsyncStateView>
          </Card>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="space-y-4">
              <CardHeader title="Dead-Letter Jobs" />
              <AsyncStateView
                isLoading={dlqQuery.isLoading}
                error={dlqQuery.error}
                onRetry={() => void dlqQuery.refetch()}
              >
                <Table
                  rowKey={(row) => row.id}
                  rows={dlqQuery.data?.items ?? []}
                  emptyTitle={t('common.noResults')}
                  columns={[
                    {
                      key: 'name',
                      header: 'Job',
                      render: (row) => (
                        <div>
                          <div className="font-bold text-ink">
                            {row.queue} / {row.name}
                          </div>
                          <div className="text-[11px] text-danger">{row.error}</div>
                        </div>
                      ),
                    },
                    {
                      key: 'actions',
                      header: '',
                      render: (row) => (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={retryJobMutation.isPending}
                          onClick={() =>
                            retryJobMutation.mutate({
                              queue: row.queue,
                              jobId: row.originalJobId || row.id,
                            })
                          }
                        >
                          {t('admin.settings.retryJobAction')}
                        </Button>
                      ),
                    },
                  ]}
                />
              </AsyncStateView>
            </Card>

            <Card className="space-y-4">
              <CardHeader title="Failed Emails" />
              <AsyncStateView
                isLoading={failedEmailsQuery.isLoading}
                error={failedEmailsQuery.error}
                onRetry={() => void failedEmailsQuery.refetch()}
              >
                <Table
                  rowKey={(row) => row.id}
                  rows={failedEmailsQuery.data?.items ?? []}
                  emptyTitle={t('common.noResults')}
                  columns={[
                    {
                      key: 'to',
                      header: 'Recipient / Subject',
                      render: (row) => (
                        <div>
                          <div className="font-bold text-ink">{row.to}</div>
                          <div className="text-xs text-muted">{row.subject}</div>
                        </div>
                      ),
                    },
                    {
                      key: 'actions',
                      header: '',
                      render: (row) => (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={retryEmailMutation.isPending}
                          onClick={() => retryEmailMutation.mutate(row.id)}
                        >
                          {t('admin.settings.retryEmailAction')}
                        </Button>
                      ),
                    },
                  ]}
                />
              </AsyncStateView>
            </Card>
          </div>
        </div>
      ) : null}

      {/* SETTING CHANGE HISTORY MODAL (F55 DoD) */}
      <Modal
        open={Boolean(historyKey)}
        onClose={() => setHistoryKey(null)}
        title={`${t('admin.settings.viewHistoryAction')}: ${historyKey ?? ''}`}
      >
        <AsyncStateView
          isLoading={settingHistoryQuery.isLoading}
          error={settingHistoryQuery.error}
          onRetry={() => void settingHistoryQuery.refetch()}
        >
          {(settingHistoryQuery.data ?? []).length === 0 ? (
            <EmptyState title={t('common.noResults')} />
          ) : (
            <div className="space-y-2 text-xs" data-testid="setting-history-list">
              {(settingHistoryQuery.data ?? []).map((h) => (
                <div key={h.id} className="rounded-md border border-line p-3">
                  <div className="flex items-center justify-between text-[11px] text-muted">
                    <span>
                      {h.actorId ?? 'system'} ({h.actorRole ?? '-'})
                    </span>
                    <span>{formatDateTime(h.createdAt, i18n.language)}</span>
                  </div>
                  <div className="mt-1 font-mono text-ink">
                    {JSON.stringify(h.before)} {'->'} {JSON.stringify(h.after)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </AsyncStateView>
      </Modal>
    </div>
  );
}
