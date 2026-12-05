import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Notice,
  Select,
  StatusBadge,
  Switch,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { compressImageBeforeUpload } from '@/lib/form-guards';
import { formatDateTime } from '@/lib/format';

import { staffApi } from '../api';
import {
  enqueuePendingInspection,
  listPendingInspections,
  type QueuedInspectionCount,
  removePendingInspection,
} from '../inspection-outbox';

export default function FieldInspectionPage({
  defaultTab = 'visits',
}: {
  defaultTab?: 'visits' | 'qc';
}) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = (searchParams.get('tab') as 'visits' | 'qc') ?? defaultTab;
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  const [storeId, setStoreId] = useState('');
  const [visitNote, setVisitNote] = useState('');
  const [selectedVisitId, setSelectedVisitId] = useState('');
  const [countInputs, setCountInputs] = useState<Record<string, string>>({});
  const [queuedList, setQueuedList] = useState<QueuedInspectionCount[]>([]);
  const [retryingQueue, setRetryingQueue] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);

  // QC state
  const [qcOrderId, setQcOrderId] = useState('');
  const [qcTemplateId, setQcTemplateId] = useState('');
  const [qcChecks, setQcChecks] = useState<Record<string, boolean>>({});
  const [qcPassed, setQcPassed] = useState(true);
  const [qcNote, setQcNote] = useState('');

  const reloadQueued = async () => {
    const list = await listPendingInspections();
    setQueuedList(list);
  };

  useEffect(() => {
    void reloadQueued();
  }, []);

  const storesQuery = useQuery({
    queryKey: ['staff', 'stores-directory'],
    queryFn: ({ signal }) => staffApi.listStoresDirectory(signal),
  });

  const visitsQuery = useQuery({
    queryKey: ['staff', 'inspector-visits'],
    queryFn: ({ signal }) => staffApi.listVisits({}, signal),
  });

  const visitDetailQuery = useQuery({
    queryKey: ['staff', 'inspector-visit', selectedVisitId],
    queryFn: ({ signal }) => staffApi.getVisitDetail(selectedVisitId, signal),
    enabled: Boolean(selectedVisitId),
  });

  const qcTemplatesQuery = useQuery({
    queryKey: ['staff', 'qc-templates'],
    queryFn: ({ signal }) => staffApi.listQcChecklists(signal),
    enabled: tab === 'qc',
  });

  const qcOrdersQuery = useQuery({
    queryKey: ['staff', 'qc-orders'],
    queryFn: ({ signal }) => staffApi.listOrders({ status: 'QC' }, signal),
    enabled: tab === 'qc',
  });

  const qcReportsQuery = useQuery({
    queryKey: ['staff', 'qc-reports'],
    queryFn: ({ signal }) => staffApi.listQcReports(signal),
    enabled: tab === 'qc',
  });

  const selectedTemplate = (qcTemplatesQuery.data ?? []).find((tpl) => tpl.id === qcTemplateId);

  useEffect(() => {
    if (selectedTemplate) {
      const next: Record<string, boolean> = {};
      for (const item of selectedTemplate.items) {
        next[item.key] = true;
      }
      setQcChecks(next);
      setQcPassed(true);
    }
  }, [selectedTemplate]);

  const createVisitMutation = useMutation({
    mutationFn: () =>
      staffApi.createVisit({
        storeId: storeId || undefined,
        note: visitNote.trim() || undefined,
      }),
    onSuccess: (created) => {
      setPageError(null);
      setVisitNote('');
      setSelectedVisitId(created.id);
      pushToast(t('staff.inspector.visitCreatedToast'));
      void visitsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const visitDetail = visitDetailQuery.data;

  const handleSubmitCounts = async (e: FormEvent) => {
    e.preventDefault();
    if (!visitDetail) return;
    const lots = visitDetail.storeLots ?? [];
    const payload = lots
      .filter((lot) => countInputs[lot.lotId] !== undefined && countInputs[lot.lotId] !== '')
      .map((lot) => ({
        lotId: lot.lotId,
        countedQuantity: Math.max(0, Math.floor(Number(countInputs[lot.lotId]) || 0)),
      }));
    if (payload.length === 0) return;

    try {
      await staffApi.submitVisitCounts(visitDetail.id, payload);
      await removePendingInspection(visitDetail.id);
      await reloadQueued();
      setPageError(null);
      pushToast(t('staff.inspector.countsSubmittedToast'));
      void visitDetailQuery.refetch();
      void visitsQuery.refetch();
    } catch (err) {
      // F48 DoD: Weak/offline mobile network queues count payload safely for one-tap retry!
      if (
        (err instanceof ApiClientError && (err.status === 0 || err.status >= 502)) ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        await enqueuePendingInspection({
          visitId: visitDetail.id,
          storeName: visitDetail.store.name,
          counts: payload,
          queuedAt: new Date().toISOString(),
        });
        await reloadQueued();
        setPageError(null);
        return;
      }
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleRetryQueued = async () => {
    setRetryingQueue(true);
    try {
      const pending = await listPendingInspections();
      for (const item of pending) {
        await staffApi.submitVisitCounts(item.visitId, item.counts);
        await removePendingInspection(item.visitId);
      }
      await reloadQueued();
      pushToast(t('staff.inspector.countsSubmittedToast'));
      void queryClient.invalidateQueries({ queryKey: ['staff', 'inspector-visits'] });
      if (selectedVisitId) void visitDetailQuery.refetch();
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    } finally {
      setRetryingQueue(false);
    }
  };

  const handleUploadCompressedPhoto = async (file: File) => {
    if (!visitDetail) return;
    setUploadPct(10);
    try {
      const compressed = await compressImageBeforeUpload(file);
      const uploaded = await uploadPlatformFile(compressed, 'general', (pct) => setUploadPct(pct));
      await staffApi.attachVisitPhoto(visitDetail.id, {
        fileObjectId: uploaded.fileId,
        caption: compressed.name,
      });
      setUploadPct(null);
      void visitDetailQuery.refetch();
    } catch (err) {
      setUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const createQcMutation = useMutation({
    mutationFn: () => {
      const items = selectedTemplate
        ? selectedTemplate.items.map((i) => ({
            key: i.key,
            label: i.label,
            required: i.required,
            passed: Boolean(qcChecks[i.key]),
          }))
        : undefined;
      return staffApi.createQcReport({
        orderId: qcOrderId || undefined,
        templateId: qcTemplateId || undefined,
        passed: qcPassed,
        items,
        note: qcNote.trim() || undefined,
      });
    },
    onSuccess: () => {
      setPageError(null);
      setQcNote('');
      pushToast(t('staff.inspector.qcCreatedToast'));
      void qcReportsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const visitsPanel = (
    <div className="space-y-6">
      {queuedList.length > 0 ? (
        <Notice variant="warning">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{t('staff.inspector.offlineQueuedNotice')}</span>
            <Button size="sm" loading={retryingQueue} onClick={() => void handleRetryQueued()}>
              {t('staff.inspector.retryPendingAction', { count: queuedList.length })}
            </Button>
          </div>
        </Notice>
      ) : null}

      <Card className="space-y-4">
        <CardHeader title={t('staff.inspector.tabVisits')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <FormField label={t('staff.inspector.selectStoreLabel')}>
            {(props) => (
              <Select
                {...props}
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
                options={[
                  { value: '', label: t('staff.inspector.centralWarehouseOption') },
                  ...(storesQuery.data?.items ?? []).map((s) => ({
                    value: s.id,
                    label: `${s.name}${s.province ? ` (${s.province})` : ''}`,
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label="Note">
            {(props) => (
              <Input {...props} value={visitNote} onChange={(e) => setVisitNote(e.target.value)} />
            )}
          </FormField>

          <div className="flex items-end">
            <Button
              fullWidth
              loading={createVisitMutation.isPending}
              onClick={() => createVisitMutation.mutate()}
            >
              {t('staff.inspector.createVisitAction')}
            </Button>
          </div>
        </div>
      </Card>

      {visitDetail ? (
        <Card className="space-y-4 border-teal/50">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardHeader
              title={`${visitDetail.store.name} · ${formatDateTime(visitDetail.inspectedAt, i18n.language)}`}
              subtitle={t('staff.inspector.blindCountHint')}
            />
            <StatusBadge status={visitDetail.status} />
          </div>

          <form onSubmit={(e) => void handleSubmitCounts(e)} className="space-y-3" noValidate>
            {(visitDetail.storeLots ?? []).map((lot) => (
              <div
                key={lot.lotId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3 text-xs"
              >
                <div>
                  <div className="font-bold text-ink">
                    {lot.product.sku} · {lot.product.name}
                  </div>
                  <div className="font-mono text-[11px] text-muted">
                    Lot: {lot.lotNo ?? lot.lotId.slice(-6)}
                  </div>
                </div>
                <div className="w-36">
                  <Input
                    type="number"
                    min={0}
                    aria-label={`${t('staff.inspector.countedQtyLabel')} ${lot.product.sku}`}
                    placeholder={t('staff.inspector.countedQtyLabel')}
                    value={countInputs[lot.lotId] ?? ''}
                    onChange={(e) =>
                      setCountInputs((prev) => ({ ...prev, [lot.lotId]: e.target.value }))
                    }
                  />
                </div>
              </div>
            ))}

            {(visitDetail.storeLots ?? []).length > 0 ? (
              <Button type="submit" fullWidth>
                {t('staff.inspector.submitCountsAction')}
              </Button>
            ) : null}
          </form>

          {visitDetail.counts.length > 0 ? (
            <div className="space-y-2 border-t border-line pt-4 text-xs">
              {visitDetail.counts.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded bg-surface-alt/60 p-2.5"
                >
                  <span>
                    <strong>{c.product.sku}</strong> · System: {c.systemQuantity} · Counted:{' '}
                    {c.countedQuantity}
                  </span>
                  <Badge tone={c.difference === 0 ? 'teal' : 'red'}>
                    Diff: {c.difference > 0 ? `+${c.difference}` : c.difference}
                  </Badge>
                </div>
              ))}
            </div>
          ) : null}

          <div className="space-y-2 border-t border-line pt-4">
            <p className="text-[11px] text-muted">{t('staff.inspector.photoCompressHint')}</p>
            <FileUpload
              label={t('staff.inspector.uploadPhotoLabel')}
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              progress={uploadPct}
              onSelectFile={(file) => void handleUploadCompressedPhoto(file)}
            />
          </div>
        </Card>
      ) : null}

      <Card>
        <AsyncStateView
          isLoading={visitsQuery.isLoading}
          error={visitsQuery.error}
          onRetry={() => void visitsQuery.refetch()}
        >
          {(visitsQuery.data?.items ?? []).length === 0 ? (
            <EmptyState title={t('common.noResults')} />
          ) : (
            <Table
              rowKey={(r) => r.id}
              rows={visitsQuery.data?.items ?? []}
              columns={[
                {
                  key: 'store',
                  header: 'Store',
                  render: (r) => <span className="font-bold">{r.store.name}</span>,
                },
                {
                  key: 'diff',
                  header: 'Variance',
                  align: 'right',
                  render: (r) => String(r.totals.difference),
                },
                {
                  key: 'status',
                  header: t('common.status'),
                  render: (r) => <StatusBadge status={r.status} />,
                },
                {
                  key: 'open',
                  header: t('common.actions'),
                  align: 'right',
                  render: (r) => (
                    <Button size="sm" variant="secondary" onClick={() => setSelectedVisitId(r.id)}>
                      {t('retailer.store.openActionDrawer')}
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </AsyncStateView>
      </Card>
    </div>
  );

  const qcPanel = (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader title={t('staff.inspector.qcTitle')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t('staff.inspector.selectTargetLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={qcOrderId}
                onChange={(e) => setQcOrderId(e.target.value)}
                options={[
                  { value: '', label: '—' },
                  ...(qcOrdersQuery.data?.items ?? []).map((o) => ({
                    value: o.id,
                    label: `${o.orderNo} · ${o.supplierName ?? ''}`,
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label={t('staff.inspector.checklistTemplateLabel')}>
            {(props) => (
              <Select
                {...props}
                value={qcTemplateId}
                onChange={(e) => setQcTemplateId(e.target.value)}
                options={[
                  { value: '', label: '—' },
                  ...(qcTemplatesQuery.data ?? []).map((tpl) => ({
                    value: tpl.id,
                    label: tpl.name,
                  })),
                ]}
              />
            )}
          </FormField>
        </div>

        {selectedTemplate ? (
          <div className="space-y-2 rounded-md border border-line bg-surface-alt/50 p-3">
            {selectedTemplate.items.map((item) => (
              <Checkbox
                key={item.key}
                label={`${item.label}${item.required ? ' *' : ''}`}
                checked={Boolean(qcChecks[item.key])}
                onChange={(e) => {
                  const next = { ...qcChecks, [item.key]: e.target.checked };
                  setQcChecks(next);
                  const allReqPassed = selectedTemplate.items
                    .filter((x) => x.required)
                    .every((x) => Boolean(next[x.key]));
                  setQcPassed(allReqPassed);
                }}
              />
            ))}
          </div>
        ) : null}

        <Switch
          checked={qcPassed}
          onChange={setQcPassed}
          label={t('staff.inspector.overallPassedLabel')}
        />

        <FormField label="QC Notes">
          {(props) => (
            <Textarea
              {...props}
              rows={2}
              value={qcNote}
              onChange={(e) => setQcNote(e.target.value)}
            />
          )}
        </FormField>

        <Button
          disabled={!qcOrderId || createQcMutation.isPending}
          loading={createQcMutation.isPending}
          onClick={() => createQcMutation.mutate()}
        >
          {t('staff.inspector.submitQcAction')}
        </Button>
      </Card>

      <Card>
        <Table
          rowKey={(r) => r.id}
          rows={qcReportsQuery.data?.items ?? []}
          columns={[
            {
              key: 'at',
              header: 'Date',
              render: (r) => formatDateTime(r.checkedAt, i18n.language),
            },
            {
              key: 'res',
              header: t('common.status'),
              render: (r) => (
                <Badge tone={r.passed ? 'teal' : 'red'}>{r.passed ? 'PASS' : 'FAIL'}</Badge>
              ),
            },
            { key: 'note', header: 'Notes', render: (r) => r.note ?? '—' },
          ]}
        />
      </Card>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('staff.inspector.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('staff.inspector.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'visits', label: t('staff.inspector.tabVisits'), content: visitsPanel },
          { key: 'qc', label: t('staff.inspector.tabQc'), content: qcPanel },
        ]}
      />
    </div>
  );
}
