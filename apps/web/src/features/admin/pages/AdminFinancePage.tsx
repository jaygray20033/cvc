import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Drawer,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Modal,
  Notice,
  NumberInput,
  Select,
  StatusBadge,
  Switch,
  Table,
  Tabs,
  Textarea,
  useToast,
  VirtualList,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';

import {
  adminApi,
  type AdminDisbursementItem,
  type AdminLedgerTransactionItem,
  type AdminPaymentQueueItem,
} from '../api';
import { RetailPeriods, waitForProofScan } from '../components/FinancialActions';

type FinanceTab =
  'periods' | 'payments' | 'disbursements' | 'reconciliation' | 'fx-invoices' | 'ledger';

function formatApproverStamp(
  actorId: string | null | undefined,
  at: string | null | undefined,
  lang: string,
): string {
  if (!actorId) return '-';
  if (!at) return actorId;
  return `${actorId} (${formatDateTime(at, lang)})`;
}

export default function AdminFinancePage({ defaultTab = 'payments' }: { defaultTab?: FinanceTab }) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = (searchParams.get('tab') as FinanceTab) ?? defaultTab;
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  const [pageError, setPageError] = useState<string | null>(null);

  // Payments queue filters & review state
  const [paymentStatus, setPaymentStatus] = useState('PROOF_SUBMITTED');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(null);
  const [receivedAmountRaw, setReceivedAmountRaw] = useState('0');
  const [paymentNote, setPaymentNote] = useState('');
  const [checklist, setChecklist] = useState({
    correctReceivingAccount: false,
    correctAmount: false,
    correctReference: false,
    validTransferTime: false,
    uniqueProofImage: false,
    settledInBankStatement: false,
  });

  // Disbursements mark-paid modal state
  const [payingItem, setPayingItem] = useState<{
    kind: 'payout' | 'withdrawal';
    item: AdminDisbursementItem;
  } | null>(null);
  const [payoutProofFileId, setPayoutProofFileId] = useState('');
  const [payoutTxRef, setPayoutTxRef] = useState('');
  const [payoutNote, setPayoutNote] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);

  // Bank statement & reconciliation state
  const [lastImportId, setLastImportId] = useState('');

  // FX rate entry state
  const [fxRateRaw, setFxRateRaw] = useState('3550');
  const [fxNote, setFxNote] = useState('');

  // Ledger filter state
  const [ledgerCurrency, setLedgerCurrency] = useState('');

  const paymentsQuery = useQuery({
    queryKey: ['admin', 'payments', paymentStatus, overdueOnly],
    queryFn: ({ signal }) =>
      adminApi.listPayments(
        {
          status: paymentStatus === 'ALL' ? undefined : paymentStatus,
          overdueOnly,
        },
        signal,
      ),
    enabled: tab === 'payments',
  });

  const paymentDetailQuery = useQuery({
    queryKey: ['admin', 'payment-detail', selectedPaymentId],
    queryFn: ({ signal }) => adminApi.getPaymentDetail(selectedPaymentId!, signal),
    enabled: Boolean(selectedPaymentId),
  });

  const payoutsQuery = useQuery({
    queryKey: ['admin', 'payouts'],
    queryFn: ({ signal }) => adminApi.listPayouts(signal),
    enabled: tab === 'disbursements',
  });

  const withdrawalsQuery = useQuery({
    queryKey: ['admin', 'withdrawals'],
    queryFn: ({ signal }) => adminApi.listWithdrawals(signal),
    enabled: tab === 'disbursements',
  });

  const reconAlertsQuery = useQuery({
    queryKey: ['admin', 'recon-alerts'],
    queryFn: ({ signal }) => adminApi.getReconciliationAlerts(signal),
    enabled: tab === 'reconciliation' || tab === 'payments',
  });

  const fxRatesQuery = useQuery({
    queryKey: ['admin', 'fx-rates'],
    queryFn: ({ signal }) => adminApi.listFxRates(signal),
    enabled: tab === 'fx-invoices',
  });

  const unbilledQuery = useQuery({
    queryKey: ['admin', 'unbilled-invoices'],
    queryFn: ({ signal }) => adminApi.listUnbilledInvoices(signal),
    enabled: tab === 'fx-invoices',
  });

  const ledgerQuery = useQuery({
    queryKey: ['admin', 'ledger', ledgerCurrency],
    queryFn: ({ signal }) =>
      adminApi.listLedgerTransactions({ currency: ledgerCurrency || undefined }, signal),
    enabled: tab === 'ledger',
  });

  const conservationQuery = useQuery({
    queryKey: ['admin', 'conservation'],
    queryFn: ({ signal }) => adminApi.getConservationStatus(signal),
    enabled: tab === 'ledger',
  });

  const openPaymentReview = (row: AdminPaymentQueueItem) => {
    setSelectedPaymentId(row.id);
    setReceivedAmountRaw(String(row.requestedAmount ?? row.amount ?? 0));
    setPaymentNote('');
    setChecklist({
      correctReceivingAccount: false,
      correctAmount: false,
      correctReference: false,
      validTransferTime: false,
      uniqueProofImage: false,
      settledInBankStatement: false,
    });
  };

  const approvePaymentMutation = useMutation({
    mutationFn: () =>
      adminApi.approvePayment(selectedPaymentId!, {
        receivedAmount: Number(receivedAmountRaw || '0'),
        checklist,
        note: paymentNote.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      setSelectedPaymentId(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'payments'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const rejectPaymentMutation = useMutation({
    mutationFn: () =>
      adminApi.rejectPayment(
        selectedPaymentId!,
        paymentNote.trim() || 'Rejected by finance review',
      ),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      setSelectedPaymentId(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'payments'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const requestMorePaymentMutation = useMutation({
    mutationFn: () =>
      adminApi.requestMorePayment(
        selectedPaymentId!,
        paymentNote.trim() || 'Additional transfer receipt photo required',
      ),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      setSelectedPaymentId(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'payments'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const reversePaymentMutation = useMutation({
    mutationFn: () =>
      adminApi.reversePayment(
        selectedPaymentId!,
        paymentNote.trim() || 'Reversal entry recorded by finance admin',
      ),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      setSelectedPaymentId(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'payments'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'ledger'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const approveDisbursementMutation = useMutation({
    mutationFn: (payload: { kind: 'payout' | 'withdrawal'; id: string }) =>
      payload.kind === 'payout'
        ? adminApi.approvePayout(payload.id)
        : adminApi.approveWithdrawal(payload.id),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void queryClient.invalidateQueries({ queryKey: ['admin', 'payouts'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'withdrawals'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const markPaidMutation = useMutation({
    mutationFn: () => {
      if (!payingItem) throw new Error('Missing disbursement item');
      const body = {
        fileObjectId: payoutProofFileId,
        transactionRef: payoutTxRef.trim(),
        note: payoutNote.trim() || undefined,
      };
      return payingItem.kind === 'payout'
        ? adminApi.markPayoutPaid(payingItem.item.id, body)
        : adminApi.markWithdrawalPaid(payingItem.item.id, body);
    },
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      setPayingItem(null);
      setPayoutProofFileId('');
      setPayoutTxRef('');
      setPayoutNote('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'payouts'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'withdrawals'] });
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const uploadStatementMutation = useMutation({
    mutationFn: async (file: File) => {
      const content = await file.text();
      return adminApi.uploadBankStatement({
        fileName: file.name,
        content,
        encoding: 'utf8',
      });
    },
    onSuccess: (res) => {
      setPageError(null);
      setLastImportId(res.id);
      pushToast(t('common.saved'));
      void reconAlertsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const runReconMutation = useMutation({
    mutationFn: () => adminApi.runReconciliation(lastImportId),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void reconAlertsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const createFxMutation = useMutation({
    mutationFn: (e: FormEvent) => {
      e.preventDefault();
      return adminApi.createFxRate({
        baseCurrency: 'CNY',
        quoteCurrency: 'VND',
        rate: Number(fxRateRaw || '0'),
        note: fxNote.trim() || undefined,
      });
    },
    onSuccess: () => {
      setPageError(null);
      setFxNote('');
      pushToast(t('common.saved'));
      void fxRatesQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const approveFxMutation = useMutation({
    mutationFn: (id: string) => adminApi.approveFxRate(id),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void fxRatesQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const runConservationMutation = useMutation({
    mutationFn: () => adminApi.runConservationCheck(),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('common.saved'));
      void conservationQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setPageError(err.message);
    },
  });

  const allChecklistChecked = Object.values(checklist).every(Boolean);
  const suspectedFakeProofs = reconAlertsQuery.data?.suspectedFakeProofs ?? [];
  const paymentDetail = paymentDetailQuery.data;

  const handleUploadDisbursementProof = async (file: File) => {
    if (!payingItem) return;
    setPayoutProofFileId('');
    setUploadingProof(true);
    try {
      const uploaded = await uploadPlatformFile(
        file,
        payingItem.kind === 'payout' ? 'payout_proof' : 'withdrawal_proof',
      );
      await waitForProofScan(uploaded.fileId, t('closing.scan'));
      setPayoutProofFileId(uploaded.fileId);
    } catch (err) {
      if (err instanceof ApiClientError) setPageError(err.message);
    } finally {
      setUploadingProof(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('admin.finance.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('admin.finance.subtitle')}</p>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      {suspectedFakeProofs.length > 0 ? (
        <Notice variant="danger" data-testid="fake-proof-critical-banner">
          <div className="font-bold">{t('admin.finance.fakeProofCriticalBanner')}</div>
          <ul className="mt-1 list-disc pl-4 text-xs">
            {suspectedFakeProofs.map((fp) => (
              <li key={fp.paymentId}>
                {fp.paymentNo ?? fp.paymentId} — {fp.referenceCode ?? '-'} (
                {formatMoney(fp.amount, Currency.VND, i18n.language)})
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'payments', label: t('admin.finance.tabPayments') },
          { key: 'periods', label: t('closing.periods') },
          { key: 'disbursements', label: t('admin.finance.tabDisbursements') },
          { key: 'reconciliation', label: t('admin.finance.tabReconciliation') },
          { key: 'fx-invoices', label: t('admin.finance.tabFxInvoices') },
          { key: 'ledger', label: t('admin.finance.tabLedger') },
        ]}
      />

      {/* TAB 1: PAYMENT PROOFS QUEUE (SLA + 6-ITEM CHECKLIST + DUAL APPROVAL) */}
      {tab === 'payments' ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="w-56">
              <Select
                aria-label={t('common.status')}
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value)}
                options={[
                  { value: 'PROOF_SUBMITTED', label: 'PROOF_SUBMITTED' },
                  { value: 'PARTIALLY_PAID', label: 'PARTIALLY_PAID' },
                  { value: 'CONFIRMED', label: 'CONFIRMED' },
                  { value: 'ALL', label: 'ALL' },
                ]}
              />
            </div>
            <Switch
              checked={overdueOnly}
              onChange={setOverdueOnly}
              label={t('admin.finance.slaOverdueBadge')}
            />
          </div>

          <AsyncStateView
            isLoading={paymentsQuery.isLoading}
            error={paymentsQuery.error}
            onRetry={() => void paymentsQuery.refetch()}
          >
            <Table<AdminPaymentQueueItem>
              rowKey={(row) => row.id}
              rows={paymentsQuery.data?.items ?? []}
              emptyTitle={t('common.noResults')}
              columns={[
                {
                  key: 'paymentNo',
                  header: 'ID / Ref',
                  render: (row) => (
                    <div>
                      <div className="font-bold text-ink">{row.paymentNo}</div>
                      <div className="font-mono text-[11px] text-muted">{row.referenceCode}</div>
                    </div>
                  ),
                },
                {
                  key: 'amount',
                  header: t('admin.finance.receivedAmountLabel'),
                  render: (row) => (
                    <span className="font-bold text-ink">
                      {formatMoney(row.amount, row.currency, i18n.language)}
                    </span>
                  ),
                },
                {
                  key: 'sla',
                  header: 'SLA & Status',
                  render: (row) => (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={row.status} />
                      {row.reviewSla?.isOverdue ? (
                        <Badge tone="red">{t('admin.finance.slaOverdueBadge')}</Badge>
                      ) : null}
                      {row.requiresSecondApproval ? (
                        <Badge tone="orange">{t('admin.finance.dualApprovalBadge')}</Badge>
                      ) : null}
                    </div>
                  ),
                },
                {
                  key: 'approvers',
                  header: 'Approvers',
                  render: (row) => (
                    <div className="text-[11px] text-muted" data-testid="payment-approver-stamp">
                      {t('admin.finance.approverInfoLabel', {
                        first: formatApproverStamp(
                          row.firstApprovedById ?? row.confirmedById,
                          row.firstApprovedAt ?? row.confirmedAt,
                          i18n.language,
                        ),
                        second: formatApproverStamp(
                          row.secondApprovedById,
                          row.secondApprovedAt,
                          i18n.language,
                        ),
                      })}
                    </div>
                  ),
                },
                {
                  key: 'actions',
                  header: '',
                  render: (row) => (
                    <Button size="sm" variant="secondary" onClick={() => openPaymentReview(row)}>
                      {t('admin.dashboard.goToQueueAction')}
                    </Button>
                  ),
                },
              ]}
            />
          </AsyncStateView>
        </Card>
      ) : null}

      {tab === 'periods' && <RetailPeriods />}
      {/* TAB 2: DISBURSEMENTS (PAYOUTS & WITHDRAWALS WITH DUAL APPROVAL + PROOF UPLOAD) */}
      {tab === 'disbursements' ? (
        <div className="space-y-6">
          <Card className="space-y-4">
            <CardHeader title="Payouts" />
            <AsyncStateView
              isLoading={payoutsQuery.isLoading}
              error={payoutsQuery.error}
              onRetry={() => void payoutsQuery.refetch()}
            >
              <Table<AdminDisbursementItem>
                rowKey={(row) => row.id}
                rows={payoutsQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'no',
                    header: 'Payout',
                    render: (row) => (
                      <span className="font-bold text-ink">{row.payoutNo ?? row.id}</span>
                    ),
                  },
                  {
                    key: 'amount',
                    header: 'Amount',
                    render: (row) => formatMoney(row.amount, row.currency, i18n.language),
                  },
                  {
                    key: 'status',
                    header: t('common.status'),
                    render: (row) => (
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={row.status} />
                        {row.sla?.isOverdue ? (
                          <Badge tone="red">{t('admin.finance.slaOverdueBadge')}</Badge>
                        ) : null}
                      </div>
                    ),
                  },
                  {
                    key: 'approvers',
                    header: 'Approvers',
                    render: (row) => (
                      <span className="text-[11px] text-muted" data-testid="payout-approver-stamp">
                        {t('admin.finance.approverInfoLabel', {
                          first: formatApproverStamp(
                            row.firstApprovedById ?? row.approvedById,
                            row.firstApprovedAt ?? row.approvedAt,
                            i18n.language,
                          ),
                          second: formatApproverStamp(
                            row.secondApprovedById,
                            row.secondApprovedAt,
                            i18n.language,
                          ),
                        })}
                      </span>
                    ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    render: (row) => (
                      <div className="flex flex-wrap gap-2">
                        {row.status === 'PENDING' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={approveDisbursementMutation.isPending}
                            onClick={() =>
                              approveDisbursementMutation.mutate({ kind: 'payout', id: row.id })
                            }
                          >
                            Approve
                          </Button>
                        ) : null}
                        {row.status === 'APPROVED' ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setPayoutProofFileId('');
                              setPayoutTxRef('');
                              setPayoutNote('');
                              setPayingItem({ kind: 'payout', item: row });
                            }}
                          >
                            {t('admin.finance.markPaidAction')}
                          </Button>
                        ) : null}
                      </div>
                    ),
                  },
                ]}
              />
            </AsyncStateView>
          </Card>

          <Card className="space-y-4">
            <CardHeader title="Withdrawals" />
            <AsyncStateView
              isLoading={withdrawalsQuery.isLoading}
              error={withdrawalsQuery.error}
              onRetry={() => void withdrawalsQuery.refetch()}
            >
              <Table<AdminDisbursementItem>
                rowKey={(row) => row.id}
                rows={withdrawalsQuery.data?.items ?? []}
                emptyTitle={t('common.noResults')}
                columns={[
                  {
                    key: 'no',
                    header: 'Withdrawal',
                    render: (row) => (
                      <span className="font-bold text-ink">{row.withdrawalNo ?? row.id}</span>
                    ),
                  },
                  {
                    key: 'amount',
                    header: 'Amount',
                    render: (row) => formatMoney(row.amount, row.currency, i18n.language),
                  },
                  {
                    key: 'status',
                    header: t('common.status'),
                    render: (row) => <StatusBadge status={row.status} />,
                  },
                  {
                    key: 'approvers',
                    header: 'Approvers',
                    render: (row) => (
                      <span className="text-[11px] text-muted">
                        {t('admin.finance.approverInfoLabel', {
                          first: formatApproverStamp(
                            row.firstApprovedById ?? row.approvedById,
                            row.firstApprovedAt ?? row.approvedAt,
                            i18n.language,
                          ),
                          second: formatApproverStamp(
                            row.secondApprovedById,
                            row.secondApprovedAt,
                            i18n.language,
                          ),
                        })}
                      </span>
                    ),
                  },
                  {
                    key: 'actions',
                    header: '',
                    render: (row) => (
                      <div className="flex flex-wrap gap-2">
                        {row.status === 'PENDING' ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={approveDisbursementMutation.isPending}
                            onClick={() =>
                              approveDisbursementMutation.mutate({
                                kind: 'withdrawal',
                                id: row.id,
                              })
                            }
                          >
                            Approve
                          </Button>
                        ) : null}
                        {row.status === 'APPROVED' ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setPayoutProofFileId('');
                              setPayoutTxRef('');
                              setPayoutNote('');
                              setPayingItem({ kind: 'withdrawal', item: row });
                            }}
                          >
                            {t('admin.finance.markPaidAction')}
                          </Button>
                        ) : null}
                      </div>
                    ),
                  },
                ]}
              />
            </AsyncStateView>
          </Card>
        </div>
      ) : null}

      {/* TAB 3: BANK STATEMENT UPLOAD & RECONCILIATION */}
      {tab === 'reconciliation' ? (
        <Card className="space-y-4">
          <CardHeader title={t('admin.finance.tabReconciliation')} />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <FileUpload
              label={t('admin.finance.uploadStatementAction')}
              accept=".csv,text/csv"
              disabled={uploadStatementMutation.isPending}
              onSelectFile={(file) => uploadStatementMutation.mutate(file)}
            />
            <div className="flex flex-col justify-end gap-2">
              <FormField label="Import ID">
                {(props) => (
                  <Input
                    {...props}
                    value={lastImportId}
                    onChange={(e) => setLastImportId(e.target.value)}
                    placeholder="stmt_..."
                  />
                )}
              </FormField>
              <Button
                disabled={!lastImportId}
                loading={runReconMutation.isPending}
                onClick={() => runReconMutation.mutate()}
              >
                {t('admin.finance.runReconAction')}
              </Button>
            </div>
          </div>

          {(reconAlertsQuery.data?.openDiscrepancies ?? []).length > 0 ? (
            <div className="space-y-2 text-xs">
              {(reconAlertsQuery.data?.openDiscrepancies ?? []).map((disc) => (
                <div
                  key={disc.id}
                  className="flex items-center justify-between rounded-md border border-line p-3"
                >
                  <div>
                    <div className="font-bold text-ink">{disc.id}</div>
                    <div className="text-muted">{disc.note ?? '-'}</div>
                  </div>
                  <StatusBadge status={disc.status} />
                </div>
              ))}
            </div>
          ) : (
            <EmptyState title={t('common.noResults')} />
          )}
        </Card>
      ) : null}

      {/* TAB 4: CNY FX RATES & MANUAL E-INVOICE REMINDERS */}
      {tab === 'fx-invoices' ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="space-y-4">
            <CardHeader title="CNY / VND FX Rates" />
            <form onSubmit={(e) => createFxMutation.mutate(e)} className="space-y-3">
              <FormField label="1 CNY -> VND">
                {(props) => (
                  <NumberInput
                    {...props}
                    currency="VND"
                    value={fxRateRaw}
                    onChange={setFxRateRaw}
                  />
                )}
              </FormField>
              <FormField label="Note">
                {(props) => (
                  <Input {...props} value={fxNote} onChange={(e) => setFxNote(e.target.value)} />
                )}
              </FormField>
              <Button type="submit" size="sm" loading={createFxMutation.isPending}>
                {t('common.save')}
              </Button>
            </form>

            <AsyncStateView
              isLoading={fxRatesQuery.isLoading}
              error={fxRatesQuery.error}
              onRetry={() => void fxRatesQuery.refetch()}
            >
              <div className="space-y-2 text-xs">
                {(fxRatesQuery.data?.items ?? []).map((fx) => (
                  <div
                    key={fx.id}
                    className="flex items-center justify-between rounded-md border border-line p-3"
                  >
                    <div>
                      <div className="font-bold text-ink">
                        1 {fx.baseCurrency} = {fx.rate} {fx.quoteCurrency}
                      </div>
                      <div className="text-[11px] text-muted">
                        {t('admin.finance.approverInfoLabel', {
                          first: fx.createdById ?? '-',
                          second: fx.approvedById ?? '-',
                        })}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={fx.status} />
                      {fx.status !== 'ACTIVE' && fx.status !== 'APPROVED' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={approveFxMutation.isPending}
                          onClick={() => approveFxMutation.mutate(fx.id)}
                        >
                          Approve
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </AsyncStateView>
          </Card>

          <Card className="space-y-4">
            <CardHeader title="Unbilled Service Fees (Manual E-Invoice Queue)" />
            <AsyncStateView
              isLoading={unbilledQuery.isLoading}
              error={unbilledQuery.error}
              onRetry={() => void unbilledQuery.refetch()}
            >
              {(unbilledQuery.data?.items ?? []).length === 0 ? (
                <EmptyState title={t('common.noResults')} />
              ) : (
                <div className="space-y-2 text-xs">
                  {(unbilledQuery.data?.items ?? []).map((u) => (
                    <div
                      key={u.paymentId}
                      className="flex items-center justify-between rounded-md border border-line p-3"
                    >
                      <div>
                        <div className="font-bold text-ink">{u.referenceCode}</div>
                        <div className="text-muted">{u.paymentId}</div>
                      </div>
                      <span className="font-bold text-ink">
                        {formatMoney(u.amount, u.currency === 'CNY' ? 'CNY' : 'VND', i18n.language)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </AsyncStateView>
          </Card>
        </div>
      ) : null}

      {/* TAB 5: IMMUTABLE READ-ONLY LEDGER & MONEY CONSERVATION (ZERO EDIT/DELETE BUTTONS) */}
      {tab === 'ledger' ? (
        <div className="space-y-4" data-testid="admin-ledger-readonly-section">
          <Notice variant="warning">{t('admin.finance.ledgerReadOnlyBanner')}</Notice>

          <Card className="flex flex-wrap items-center justify-between gap-4 p-4">
            <div className="flex flex-wrap items-center gap-3">
              {conservationQuery.data?.latest?.status === 'MISMATCH' ||
              conservationQuery.data?.latest?.ledgerBalanced === false ? (
                <Badge tone="red">{t('admin.finance.conservationMismatchBadge')}</Badge>
              ) : (
                <Badge tone="teal">{t('admin.finance.conservationOkBadge')}</Badge>
              )}
              {conservationQuery.data?.latest?.checkedAt ? (
                <span className="text-xs text-muted">
                  {formatDateTime(conservationQuery.data.latest.checkedAt, i18n.language)}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              <Select
                aria-label="Currency"
                value={ledgerCurrency}
                onChange={(e) => setLedgerCurrency(e.target.value)}
                options={[
                  { value: '', label: 'ALL (VND + CNY)' },
                  { value: 'VND', label: 'VND' },
                  { value: 'CNY', label: 'CNY' },
                ]}
              />
              <Button
                size="sm"
                variant="secondary"
                loading={runConservationMutation.isPending}
                onClick={() => runConservationMutation.mutate()}
              >
                {t('admin.finance.runConservationAction')}
              </Button>
            </div>
          </Card>

          <AsyncStateView
            isLoading={ledgerQuery.isLoading}
            error={ledgerQuery.error}
            onRetry={() => void ledgerQuery.refetch()}
          >
            {(ledgerQuery.data?.items ?? []).length === 0 ? (
              <EmptyState title={t('common.noResults')} />
            ) : (
              <VirtualList<AdminLedgerTransactionItem>
                items={ledgerQuery.data?.items ?? []}
                itemHeight={76}
                height={420}
                ariaLabel={t('admin.finance.tabLedger')}
                getKey={(tx) => tx.id}
                renderItem={(tx) => (
                  <div className="flex h-full items-center justify-between border-b border-line/60 px-4 text-xs">
                    <div>
                      <div className="font-bold text-ink">
                        {tx.txNo ?? tx.id} · {tx.type} ({tx.currency})
                      </div>
                      <div className="text-[11px] text-muted">
                        {tx.refType ?? '-'} / {tx.refId ?? '-'} ·{' '}
                        {formatDateTime(tx.createdAt, i18n.language)}
                      </div>
                    </div>
                    <div className="text-right font-mono text-[11px] text-ink">
                      {(tx.entries ?? []).map((entry) => (
                        <div key={entry.id}>
                          {entry.side} {entry.account?.code ?? entry.accountCode ?? ''}:{' '}
                          {formatMoney(entry.amount, tx.currency, i18n.language)}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              />
            )}
          </AsyncStateView>
        </div>
      ) : null}

      {/* SIDE-BY-SIDE PAYMENT PROOF REVIEW DRAWER */}
      <Drawer
        open={Boolean(selectedPaymentId)}
        onClose={() => setSelectedPaymentId(null)}
        title={paymentDetail ? `${paymentDetail.paymentNo} (${paymentDetail.referenceCode})` : ''}
      >
        {paymentDetail ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-3">
              {paymentDetail.proofs.map((proof) => (
                <Card key={proof.id} className="space-y-2 p-3 text-xs">
                  <div className="font-bold text-ink">
                    {formatMoney(proof.declaredAmount, paymentDetail.currency, i18n.language)}
                  </div>
                  <div className="text-muted">
                    {proof.senderBank ?? '-'} · {proof.transactionRef ?? '-'}
                  </div>
                  {(proof.files ?? []).map((f) =>
                    f.zoomUrl || f.thumbnailUrl ? (
                      <img
                        key={f.id}
                        src={f.zoomUrl ?? f.thumbnailUrl ?? ''}
                        alt={paymentDetail.referenceCode}
                        className="max-h-80 w-full rounded border border-line object-contain"
                      />
                    ) : null,
                  )}
                </Card>
              ))}
            </div>

            <div className="space-y-3">
              <div className="rounded-md bg-bg-subtle p-3 text-xs text-muted">
                {t('admin.finance.approverInfoLabel', {
                  first: formatApproverStamp(
                    paymentDetail.dualApproval?.firstApprovedById ??
                      paymentDetail.firstApprovedById,
                    paymentDetail.dualApproval?.firstApprovedAt ?? paymentDetail.firstApprovedAt,
                    i18n.language,
                  ),
                  second: formatApproverStamp(
                    paymentDetail.dualApproval?.secondApprovedById ??
                      paymentDetail.secondApprovedById,
                    paymentDetail.dualApproval?.secondApprovedAt ?? paymentDetail.secondApprovedAt,
                    i18n.language,
                  ),
                })}
              </div>

              <FormField label={t('admin.finance.receivedAmountLabel')}>
                {(props) => (
                  <NumberInput
                    {...props}
                    currency={paymentDetail.currency}
                    value={receivedAmountRaw}
                    onChange={setReceivedAmountRaw}
                  />
                )}
              </FormField>

              <div className="space-y-2 rounded-md border border-line p-3">
                <Checkbox
                  checked={checklist.correctReceivingAccount}
                  onChange={(e) =>
                    setChecklist((prev) => ({
                      ...prev,
                      correctReceivingAccount: e.target.checked,
                    }))
                  }
                  label={t('admin.finance.check1Account')}
                />
                <Checkbox
                  checked={checklist.correctAmount}
                  onChange={(e) =>
                    setChecklist((prev) => ({ ...prev, correctAmount: e.target.checked }))
                  }
                  label={t('admin.finance.check2Amount')}
                />
                <Checkbox
                  checked={checklist.correctReference}
                  onChange={(e) =>
                    setChecklist((prev) => ({ ...prev, correctReference: e.target.checked }))
                  }
                  label={t('admin.finance.check3Ref')}
                />
                <Checkbox
                  checked={checklist.validTransferTime}
                  onChange={(e) =>
                    setChecklist((prev) => ({ ...prev, validTransferTime: e.target.checked }))
                  }
                  label={t('admin.finance.check4Time')}
                />
                <Checkbox
                  checked={checklist.uniqueProofImage}
                  onChange={(e) =>
                    setChecklist((prev) => ({ ...prev, uniqueProofImage: e.target.checked }))
                  }
                  label={t('admin.finance.check5Unique')}
                />
                <Checkbox
                  checked={checklist.settledInBankStatement}
                  onChange={(e) =>
                    setChecklist((prev) => ({
                      ...prev,
                      settledInBankStatement: e.target.checked,
                    }))
                  }
                  label={t('admin.finance.check6Statement')}
                />
              </div>

              <FormField label="Note / Reason">
                {(props) => (
                  <Textarea
                    {...props}
                    rows={2}
                    value={paymentNote}
                    onChange={(e) => setPaymentNote(e.target.value)}
                  />
                )}
              </FormField>

              <div className="flex flex-wrap gap-2">
                {paymentDetail.status !== 'CONFIRMED' ? (
                  <>
                    <Button
                      disabled={!allChecklistChecked}
                      loading={approvePaymentMutation.isPending}
                      onClick={() => approvePaymentMutation.mutate()}
                    >
                      {t('admin.finance.approvePaymentAction')}
                    </Button>
                    <Button
                      variant="secondary"
                      loading={requestMorePaymentMutation.isPending}
                      onClick={() => requestMorePaymentMutation.mutate()}
                    >
                      {t('admin.finance.requestMoreAction')}
                    </Button>
                    <Button
                      variant="danger"
                      loading={rejectPaymentMutation.isPending}
                      onClick={() => rejectPaymentMutation.mutate()}
                    >
                      {t('admin.finance.rejectPaymentAction')}
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="danger"
                    loading={reversePaymentMutation.isPending}
                    onClick={() => reversePaymentMutation.mutate()}
                  >
                    {t('admin.finance.reversePaymentAction')}
                  </Button>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </Drawer>

      {/* MARK DISBURSEMENT PAID MODAL */}
      <Modal
        open={Boolean(payingItem)}
        onClose={() => {
          if (!uploadingProof && !markPaidMutation.isPending) setPayingItem(null);
        }}
        title={t('admin.finance.markPaidAction')}
      >
        <div className="space-y-4">
          <FileUpload
            label={t('admin.finance.uploadPayoutProofLabel')}
            accept="image/jpeg,image/png,image/webp"
            disabled={uploadingProof}
            onSelectFile={(file) => void handleUploadDisbursementProof(file)}
          />
          <FormField label="Transaction Reference">
            {(props) => (
              <Input
                {...props}
                value={payoutTxRef}
                onChange={(e) => setPayoutTxRef(e.target.value)}
                placeholder="FT26..."
              />
            )}
          </FormField>
          <FormField label="Note">
            {(props) => (
              <Input
                {...props}
                value={payoutNote}
                onChange={(e) => setPayoutNote(e.target.value)}
              />
            )}
          </FormField>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                if (!uploadingProof && !markPaidMutation.isPending) setPayingItem(null);
              }}
            >
              {t('common.cancel')}
            </Button>
            <Button
              disabled={uploadingProof || !payoutProofFileId || payoutTxRef.trim().length < 3}
              loading={markPaidMutation.isPending}
              onClick={() => markPaidMutation.mutate()}
            >
              {t('admin.finance.markPaidAction')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
