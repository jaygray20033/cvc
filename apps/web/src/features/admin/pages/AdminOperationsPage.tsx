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
  Drawer,
  FormField,
  Notice,
  NumberInput,
  Select,
  StatusBadge,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import type { InspectionVisitView, QcReportItem } from '@/features/staff/api';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

import {
  adminApi,
  type AdminClaimQueueItem,
  type AdminRestockItem,
  type AdminReturnQueueItem,
  type AdminStockAdjustmentItem,
} from '../api';
import { ClaimAction, ReturnAction } from '../components/FinancialActions';

export type OperationsTab = 'claims' | 'inventory' | 'allocations' | 'qc-inspection' | 'returns';

function computeSla(createdAt: string, slaHours = 48): { dueIso: string; isOverdue: boolean } {
  const baseMs = new Date(createdAt).getTime();
  const safeBase = Number.isNaN(baseMs) ? Date.now() : baseMs;
  const dueMs = safeBase + slaHours * 3_600_000;
  return {
    dueIso: new Date(dueMs).toISOString(),
    isOverdue: Date.now() > dueMs,
  };
}

export default function AdminOperationsPage({
  defaultTab = 'claims',
}: {
  defaultTab?: OperationsTab;
}) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = (searchParams.get('tab') as OperationsTab) ?? defaultTab;
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  const [pageError, setPageError] = useState<string | null>(null);

  // Claim side-by-side drawer state
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [proposalKind, setProposalKind] = useState<
    'REFUND' | 'PARTIAL_REFUND' | 'RETURN' | 'REPLACE' | 'COMPENSATE'
  >('PARTIAL_REFUND');
  const [proposalAmount, setProposalAmount] = useState('0');
  const [claimNote, setClaimNote] = useState('');

  // Failed QC decision state
  const [qcDecisionKind, setQcDecisionKind] = useState<
    'REMEDY' | 'DISCOUNT' | 'REJECT_LOT' | 'COMPENSATION'
  >('REMEDY');
  const [qcNote, setQcNote] = useState('Factory rework requested');

  const claimsQuery = useQuery({
    queryKey: ['admin', 'claims'],
    queryFn: ({ signal }) => adminApi.listClaims(signal),
    enabled: tab === 'claims',
  });

  const claimDetailQuery = useQuery({
    queryKey: ['admin', 'claim-detail', selectedClaimId],
    queryFn: ({ signal }) => adminApi.getClaimDetail(selectedClaimId!, signal),
    enabled: Boolean(selectedClaimId),
  });

  const adjustmentsQuery = useQuery({
    queryKey: ['admin', 'stock-adjustments'],
    queryFn: ({ signal }) => adminApi.listStockAdjustments(signal),
    enabled: tab === 'inventory',
  });

  const restockQuery = useQuery({
    queryKey: ['admin', 'restock-requests'],
    queryFn: ({ signal }) => adminApi.listRestockRequests(signal),
    enabled: tab === 'inventory',
  });

  const discrepancyQuery = useQuery({
    queryKey: ['admin', 'discrepancy-transfers'],
    queryFn: ({ signal }) => adminApi.listDiscrepancyTransfers(signal),
    enabled: tab === 'allocations',
  });

  const qcReportsQuery = useQuery({
    queryKey: ['admin', 'qc-reports'],
    queryFn: ({ signal }) => adminApi.listAdminQcReports(signal),
    enabled: tab === 'qc-inspection',
  });

  const inspectionsQuery = useQuery({
    queryKey: ['admin', 'inspection-reports'],
    queryFn: ({ signal }) => adminApi.listAdminInspections(signal),
    enabled: tab === 'qc-inspection',
  });

  const retailReturnsQuery = useQuery({
    queryKey: ['admin', 'retail-returns'],
    queryFn: ({ signal }) => adminApi.listRetailReturns(signal),
    enabled: tab === 'returns',
  });

  const campaignReturnsQuery = useQuery({
    queryKey: ['admin', 'campaign-returns'],
    queryFn: ({ signal }) => adminApi.listCampaignReturns(signal),
    enabled: tab === 'returns',
  });

  const proposeClaimMutation = useMutation({
    mutationFn: () =>
      adminApi.proposeClaimResolution(selectedClaimId!, {
        kind: proposalKind,
        amount: Number(proposalAmount || '0') || undefined,
        note: claimNote.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void claimDetailQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const resolveClaimMutation = useMutation({
    mutationFn: (decision: 'ACCEPT' | 'REJECT') =>
      adminApi.resolveClaim(selectedClaimId!, {
        decision,
        note: claimNote.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      setSelectedClaimId(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'claims'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const adjustmentMutation = useMutation({
    mutationFn: (payload: { id: string; approve: boolean }) =>
      payload.approve
        ? adminApi.approveStockAdjustment(payload.id)
        : adminApi.rejectStockAdjustment(payload.id, 'Rejected by inventory admin'),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void adjustmentsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const restockMutation = useMutation({
    mutationFn: (id: string) => adminApi.approveRestockRequest(id),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void restockQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const decideQcMutation = useMutation({
    mutationFn: (id: string) =>
      adminApi.decideFailedQc(id, {
        decision: qcDecisionKind,
        note: qcNote.trim() || 'Reviewed by QC admin',
      }),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void qcReportsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const retailReturnMutation = useMutation({
    mutationFn: (id: string) => adminApi.approveRetailReturn(id, 'RESTOCK'),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void retailReturnsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const renderSlaBadge = (createdAt: string, slaHours = 48) => {
    const sla = computeSla(createdAt, slaHours);
    return (
      <Badge tone={sla.isOverdue ? 'red' : 'blue'} data-testid="ops-sla-badge">
        {sla.isOverdue
          ? t('admin.operations.slaOverdueLabel')
          : t('admin.operations.slaDueLabel', {
              due: formatDateTime(sla.dueIso, i18n.language),
            })}
      </Badge>
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('admin.operations.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('admin.operations.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'claims', label: t('admin.operations.tabClaims') },
          { key: 'inventory', label: t('admin.operations.tabInventory') },
          { key: 'allocations', label: t('admin.operations.tabAllocations') },
          { key: 'qc-inspection', label: t('admin.operations.tabQcInspection') },
          { key: 'returns', label: t('admin.operations.tabReturns') },
        ]}
      />

      {/* TAB 1: CLAIMS QUEUE WITH SIDE-BY-SIDE LOCKED TERMS & CONTRACT */}
      {tab === 'claims' ? (
        <Card className="space-y-4">
          <AsyncStateView
            isLoading={claimsQuery.isLoading}
            error={claimsQuery.error}
            onRetry={() => void claimsQuery.refetch()}
          >
            <Table<AdminClaimQueueItem>
              rowKey={(row) => row.id}
              rows={claimsQuery.data?.items ?? []}
              emptyTitle={t('common.noResults')}
              columns={[
                {
                  key: 'claimNo',
                  header: 'Claim / Order',
                  render: (row) => (
                    <div>
                      <div className="font-bold text-ink">{row.claimNo}</div>
                      <div className="text-[11px] text-muted">{row.order.orderNo}</div>
                    </div>
                  ),
                },
                {
                  key: 'type',
                  header: 'Type / Reason',
                  render: (row) => (
                    <div>
                      <div className="font-semibold text-ink">{row.type}</div>
                      <div className="text-xs text-muted">{row.reason}</div>
                    </div>
                  ),
                },
                {
                  key: 'sla',
                  header: 'SLA & Status',
                  render: (row) => (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={row.status} />
                      {renderSlaBadge(row.createdAt, 48)}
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
                      onClick={() => {
                        setClaimNote('');
                        setProposalKind(row.type === 'MISSING' ? 'REFUND' : 'RETURN');
                        setSelectedClaimId(row.id);
                        setProposalAmount(String(row.amount ?? 0));
                      }}
                    >
                      {t('admin.dashboard.goToQueueAction')}
                    </Button>
                  ),
                },
              ]}
            />
          </AsyncStateView>
        </Card>
      ) : null}

      {/* TAB 2: INVENTORY ADJUSTMENTS & RESTOCK REQUESTS */}
      {tab === 'inventory' ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <CardHeader title={t('admin.operations.tabInventory')} />
            <AsyncStateView
              isLoading={adjustmentsQuery.isLoading}
              error={adjustmentsQuery.error}
              onRetry={() => void adjustmentsQuery.refetch()}
            >
              <Table<AdminStockAdjustmentItem>
                rowKey={(row) => row.id}
                rows={adjustmentsQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'product',
                    header: 'SKU',
                    render: (row) => (
                      <span className="font-bold text-ink">
                        {row.product?.sku ?? row.lotId ?? row.id}
                      </span>
                    ),
                  },
                  {
                    key: 'qty',
                    header: 'Qty / Reason',
                    render: (row) => (
                      <div>
                        <div className="font-semibold text-ink">{row.quantity}</div>
                        <div className="text-xs text-muted">{row.reason}</div>
                      </div>
                    ),
                  },
                  {
                    key: 'sla',
                    header: 'SLA & Status',
                    render: (row) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={row.status} />
                        {renderSlaBadge(row.createdAt, 24)}
                      </div>
                    ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    render: (row) =>
                      row.status === 'PENDING' ? (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            loading={adjustmentMutation.isPending}
                            onClick={() => adjustmentMutation.mutate({ id: row.id, approve: true })}
                          >
                            {t('admin.operations.approveAdjustmentAction')}
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            loading={adjustmentMutation.isPending}
                            onClick={() =>
                              adjustmentMutation.mutate({ id: row.id, approve: false })
                            }
                          >
                            {t('admin.operations.rejectAdjustmentAction')}
                          </Button>
                        </div>
                      ) : null,
                  },
                ]}
              />
            </AsyncStateView>
          </Card>

          <Card className="space-y-4">
            <CardHeader title="Restock Requests" />
            <AsyncStateView
              isLoading={restockQuery.isLoading}
              error={restockQuery.error}
              onRetry={() => void restockQuery.refetch()}
            >
              <Table<AdminRestockItem>
                rowKey={(row) => row.id}
                rows={restockQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'store',
                    header: 'Store / SKU',
                    render: (row) => (
                      <div>
                        <div className="font-bold text-ink">{row.store?.name ?? '-'}</div>
                        <div className="text-xs text-muted">{row.product?.sku ?? '-'}</div>
                      </div>
                    ),
                  },
                  {
                    key: 'qty',
                    header: 'Qty',
                    render: (row) => row.quantity,
                  },
                  {
                    key: 'sla',
                    header: 'SLA & Status',
                    render: (row) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={row.status} />
                        {renderSlaBadge(row.createdAt, 24)}
                      </div>
                    ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    render: (row) =>
                      row.status === 'PENDING' ? (
                        <Button
                          size="sm"
                          loading={restockMutation.isPending}
                          onClick={() => restockMutation.mutate(row.id)}
                        >
                          {t('admin.operations.approveRestockAction')}
                        </Button>
                      ) : null,
                  },
                ]}
              />
            </AsyncStateView>
          </Card>
        </div>
      ) : null}

      {/* TAB 3: ALLOCATION & TRANSFER DISCREPANCY ALERTS */}
      {tab === 'allocations' ? (
        <Card className="space-y-4">
          <CardHeader title={t('admin.operations.tabAllocations')} />
          <AsyncStateView
            isLoading={discrepancyQuery.isLoading}
            error={discrepancyQuery.error}
            onRetry={() => void discrepancyQuery.refetch()}
          >
            <Table
              rowKey={(row) => row.id}
              rows={discrepancyQuery.data?.items ?? []}
              emptyTitle={t('common.noResults')}
              columns={[
                {
                  key: 'route',
                  header: 'From -> To',
                  render: (row) => (
                    <div>
                      <div className="font-bold text-ink">
                        {row.fromStore.name} {'->'} {row.toStore.name}
                      </div>
                      <div className="text-xs text-muted">{row.product?.sku ?? '-'}</div>
                    </div>
                  ),
                },
                {
                  key: 'variance',
                  header: 'Variance',
                  render: (row) => (
                    <span className="font-bold text-danger">
                      {row.receivedQuantity ?? 0} / {row.quantity} ({row.discrepancyReason ?? '-'})
                    </span>
                  ),
                },
                {
                  key: 'sla',
                  header: 'SLA & Status',
                  render: (row) => (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={row.status} />
                      {renderSlaBadge(row.sentAt, 24)}
                    </div>
                  ),
                },
              ]}
            />
          </AsyncStateView>
        </Card>
      ) : null}

      {/* TAB 4: QC REPORTS & FIELD INSPECTIONS */}
      {tab === 'qc-inspection' ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <CardHeader title="QC Reports" />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="Failed QC Decision">
                {(props) => (
                  <Select
                    {...props}
                    value={qcDecisionKind}
                    onChange={(e) =>
                      setQcDecisionKind(
                        e.target.value as 'REMEDY' | 'DISCOUNT' | 'REJECT_LOT' | 'COMPENSATION',
                      )
                    }
                    options={[
                      { value: 'REMEDY', label: 'REMEDY' },
                      { value: 'DISCOUNT', label: 'DISCOUNT' },
                      { value: 'REJECT_LOT', label: 'REJECT_LOT' },
                      { value: 'COMPENSATION', label: 'COMPENSATION' },
                    ]}
                  />
                )}
              </FormField>
              <FormField label="Decision Note">
                {(props) => (
                  <Textarea
                    {...props}
                    rows={1}
                    value={qcNote}
                    onChange={(e) => setQcNote(e.target.value)}
                  />
                )}
              </FormField>
            </div>
            <AsyncStateView
              isLoading={qcReportsQuery.isLoading}
              error={qcReportsQuery.error}
              onRetry={() => void qcReportsQuery.refetch()}
            >
              <Table<QcReportItem>
                rowKey={(row) => row.id}
                rows={qcReportsQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'reportNo',
                    header: 'QC Report',
                    render: (row) => <span className="font-bold text-ink">{row.id}</span>,
                  },
                  {
                    key: 'sla',
                    header: 'SLA & Status',
                    render: (row) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={row.passed ? 'PASSED' : 'FAILED'} />
                        {renderSlaBadge(row.checkedAt, 48)}
                      </div>
                    ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    render: (row) =>
                      !row.passed && !row.decision ? (
                        <Button
                          size="sm"
                          loading={decideQcMutation.isPending}
                          onClick={() => decideQcMutation.mutate(row.id)}
                        >
                          {t('admin.operations.decideQcAction')}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted">{row.decision?.decision ?? '-'}</span>
                      ),
                  },
                ]}
              />
            </AsyncStateView>
          </Card>

          <Card className="space-y-4">
            <CardHeader title="Field Inspections" />
            <AsyncStateView
              isLoading={inspectionsQuery.isLoading}
              error={inspectionsQuery.error}
              onRetry={() => void inspectionsQuery.refetch()}
            >
              <Table<InspectionVisitView>
                rowKey={(row) => row.id}
                rows={inspectionsQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'visitNo',
                    header: 'Visit / Store',
                    render: (row) => (
                      <div>
                        <div className="font-bold text-ink">{row.id}</div>
                        <div className="text-xs text-muted">{row.store?.name ?? '-'}</div>
                      </div>
                    ),
                  },
                  {
                    key: 'sla',
                    header: 'SLA & Status',
                    render: (row) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={row.status} />
                        {renderSlaBadge(row.inspectedAt, 48)}
                      </div>
                    ),
                  },
                ]}
              />
            </AsyncStateView>
          </Card>
        </div>
      ) : null}

      {/* TAB 5: RETAIL STORE RETURNS & 45-DAY CAMPAIGN RETURNS */}
      {tab === 'returns' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="space-y-4">
            <CardHeader title="Retail Store Returns" />
            <AsyncStateView
              isLoading={retailReturnsQuery.isLoading}
              error={retailReturnsQuery.error}
              onRetry={() => void retailReturnsQuery.refetch()}
            >
              <Table<AdminReturnQueueItem>
                rowKey={(row) => row.id}
                rows={retailReturnsQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'id',
                    header: 'Return',
                    render: (row) => (
                      <span className="font-bold text-ink">{row.returnNo ?? row.id}</span>
                    ),
                  },
                  {
                    key: 'sla',
                    header: 'SLA & Status',
                    render: (row) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={row.status} />
                        {renderSlaBadge(row.createdAt, 48)}
                      </div>
                    ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    render: (row) =>
                      row.status === 'PENDING' ? (
                        <Button
                          size="sm"
                          loading={retailReturnMutation.isPending}
                          onClick={() => retailReturnMutation.mutate(row.id)}
                        >
                          {t('admin.operations.approveReturnAction')}
                        </Button>
                      ) : null,
                  },
                ]}
              />
            </AsyncStateView>
          </Card>

          <Card className="space-y-4">
            <CardHeader title="45-Day Campaign Returns" />
            <AsyncStateView
              isLoading={campaignReturnsQuery.isLoading}
              error={campaignReturnsQuery.error}
              onRetry={() => void campaignReturnsQuery.refetch()}
            >
              <Table<AdminReturnQueueItem>
                rowKey={(row) => row.id}
                rows={campaignReturnsQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'id',
                    header: 'Return',
                    render: (row) => (
                      <span className="font-bold text-ink">{row.returnNo ?? row.id}</span>
                    ),
                  },
                  {
                    key: 'sla',
                    header: 'SLA & Status',
                    render: (row) => (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={row.status} />
                        {renderSlaBadge(row.createdAt, 48)}
                      </div>
                    ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    render: (row) => (
                      <ReturnAction
                        key={row.id}
                        row={row}
                        refresh={() => void campaignReturnsQuery.refetch()}
                      />
                    ),
                  },
                ]}
              />
            </AsyncStateView>
          </Card>
        </div>
      ) : null}

      {/* SIDE-BY-SIDE CLAIM REVIEW & CONTRACT / LOCKED TERMS DRAWER */}
      <Drawer
        open={Boolean(selectedClaimId)}
        onClose={() => setSelectedClaimId(null)}
        title={claimDetailQuery.data?.claimNo ?? ''}
      >
        {claimDetailQuery.data ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card className="space-y-3 p-4 text-xs" data-testid="claim-contract-side-by-side">
              <div className="font-bold text-ink">
                {t('admin.operations.contractSideBySideTitle')}
              </div>
              <div>
                <div className="font-semibold text-muted">Order</div>
                <div className="text-ink">
                  {claimDetailQuery.data.order.orderNo} —{' '}
                  {formatMoney(
                    claimDetailQuery.data.order.totalAmount,
                    claimDetailQuery.data.order.currency,
                    i18n.language,
                  )}
                </div>
              </div>
              <div>
                <div className="font-semibold text-muted">Contract</div>
                <div className="font-mono text-ink">
                  {claimDetailQuery.data.contract
                    ? `${claimDetailQuery.data.contract.status} (${claimDetailQuery.data.contract.fileHash ?? '-'})`
                    : '-'}
                </div>
              </div>
              <div>
                <div className="font-semibold text-muted">Locked Terms</div>
                <pre className="max-h-56 overflow-auto rounded bg-bg-subtle p-2 font-mono text-[11px] text-ink">
                  {JSON.stringify(claimDetailQuery.data.lockedTerms?.terms ?? {}, null, 2)}
                </pre>
              </div>
            </Card>

            <div className="space-y-3">
              <ClaimAction
                key={claimDetailQuery.data.id}
                claim={claimDetailQuery.data}
                refresh={() => {
                  void claimDetailQuery.refetch();
                  void claimsQuery.refetch();
                }}
              />
              {claimDetailQuery.data.canPropose !== false && (
                <>
                  <FormField label="Resolution Proposal">
                    {(props) => (
                      <Select
                        {...props}
                        value={proposalKind}
                        onChange={(e) =>
                          setProposalKind(
                            e.target.value as
                              'REFUND' | 'PARTIAL_REFUND' | 'RETURN' | 'REPLACE' | 'COMPENSATE',
                          )
                        }
                        options={[
                          { value: 'PARTIAL_REFUND', label: 'PARTIAL_REFUND' },
                          { value: 'REFUND', label: 'REFUND' },
                          { value: 'RETURN', label: 'RETURN' },
                          { value: 'REPLACE', label: 'REPLACE' },
                          { value: 'COMPENSATE', label: 'COMPENSATE' },
                        ]}
                      />
                    )}
                  </FormField>

                  <FormField label="Amount">
                    {(props) => (
                      <NumberInput
                        {...props}
                        currency={claimDetailQuery.data?.currency ?? 'VND'}
                        value={proposalAmount}
                        onChange={setProposalAmount}
                      />
                    )}
                  </FormField>
                </>
              )}
              <FormField label="Resolution Note">
                {(props) => (
                  <Textarea
                    {...props}
                    rows={3}
                    value={claimNote}
                    onChange={(e) => setClaimNote(e.target.value)}
                  />
                )}
              </FormField>

              <div className="flex flex-wrap gap-2">
                {claimDetailQuery.data.canPropose !== false && (
                  <Button
                    variant="secondary"
                    loading={proposeClaimMutation.isPending}
                    onClick={() => proposeClaimMutation.mutate()}
                  >
                    {t('admin.operations.proposeResolutionAction')}
                  </Button>
                )}
                {claimDetailQuery.data.canResolve !== false && (
                  <Button
                    loading={resolveClaimMutation.isPending}
                    onClick={() => resolveClaimMutation.mutate('ACCEPT')}
                  >
                    {t('admin.operations.resolveAcceptAction')}
                  </Button>
                )}
                {claimDetailQuery.data.canReject !== false && (
                  <Button
                    variant="danger"
                    loading={resolveClaimMutation.isPending}
                    onClick={() => resolveClaimMutation.mutate('REJECT')}
                  >
                    {t('admin.operations.resolveRejectAction')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
