import { Currency } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Button,
  Card,
  CardHeader,
  Drawer,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Metric,
  Notice,
  NumberInput,
  StatusBadge,
  Table,
  useToast,
} from '@/components/ui';
import type { PreparedContractDetail } from '@/features/participant/api';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatMoney } from '@/lib/format';
import { renderQrSvg } from '@/lib/qr-svg';
import { useRealtimeSubscription } from '@/lib/realtime';

import { retailerApi } from '../api';
import { StoreSelectorBar, useRetailerActiveStore } from '../components/StoreSelectorBar';

function getLocalDatetimeDefault(): string {
  const shifted = new Date(Date.now() - 60_000 + 7 * 3600_000);
  return shifted.toISOString().slice(0, 16);
}

export default function RetailerStorePage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { stores, activeStoreId, setActiveStoreId, isLoadingStores } = useRetailerActiveStore();

  const selectedRegId = searchParams.get('reg') ?? '';
  const [preparedContract, setPreparedContract] = useState<PreparedContractDetail | null>(null);
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  // Deposit proof state
  const [uploadedProof, setUploadedProof] = useState<UploadedFileResult | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [depositAmountRaw, setDepositAmountRaw] = useState('');
  const [senderBank, setSenderBank] = useState('');
  const [txRef, setTxRef] = useState('');
  const [transferredAt, setTransferredAt] = useState(getLocalDatetimeDefault);

  const setSelectedRegId = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('reg', id);
    else next.delete('reg');
    setSearchParams(next, { replace: true });
    setActionError(null);
    setPreparedContract(null);
  };

  // Store-scoped operational queries (F39 DoD: metrics match Sale / Settlement / Inventory)
  const inventoryQuery = useQuery({
    queryKey: ['retailer', 'inventory', activeStoreId],
    queryFn: ({ signal }) => retailerApi.getStoreInventory(activeStoreId, signal),
    enabled: Boolean(activeStoreId),
  });

  const salesQuery = useQuery({
    queryKey: ['retailer', 'sales', activeStoreId],
    queryFn: ({ signal }) => retailerApi.listSales({ storeId: activeStoreId, limit: 50 }, signal),
    enabled: Boolean(activeStoreId),
  });

  const settlementsQuery = useQuery({
    queryKey: ['retailer', 'settlements', activeStoreId],
    queryFn: ({ signal }) =>
      retailerApi.listSettlements({ storeId: activeStoreId, limit: 50 }, signal),
    enabled: Boolean(activeStoreId),
  });

  const allocationsQuery = useQuery({
    queryKey: ['retailer', 'allocations', activeStoreId],
    queryFn: ({ signal }) =>
      retailerApi.listAllocations({ storeId: activeStoreId, limit: 50 }, signal),
    enabled: Boolean(activeStoreId),
  });

  const registrationsQuery = useQuery({
    queryKey: ['retailer', 'registrations'],
    queryFn: ({ signal }) => retailerApi.listMyRegistrations({ limit: 50 }, signal),
  });

  const regDetailQuery = useQuery({
    queryKey: ['retailer', 'registration-detail', selectedRegId],
    queryFn: ({ signal }) => retailerApi.getRegistrationDetail(selectedRegId, signal),
    enabled: Boolean(selectedRegId),
  });

  const regDetail = regDetailQuery.data;

  const contractPreviewQuery = useQuery({
    queryKey: ['retailer', 'registration-contract-preview', selectedRegId],
    queryFn: ({ signal }) => retailerApi.getRegistrationContractPreview(selectedRegId, signal),
    enabled: Boolean(selectedRegId && regDetail?.status === 'PENDING_SIGN'),
  });

  const signUrlQuery = useQuery({
    queryKey: ['retailer', 'contract-sign-url', preparedContract?.id ?? regDetail?.contract?.id],
    queryFn: ({ signal }) =>
      retailerApi.getContractSignUrl((preparedContract?.id ?? regDetail?.contract?.id)!, signal),
    enabled: Boolean(
      (preparedContract?.id ?? regDetail?.contract?.id) && regDetail?.status === 'PENDING_SIGN',
    ),
  });

  const activeDepositPayment = regDetail?.payments?.[0] ?? null;

  useEffect(() => {
    if (regDetail && !depositAmountRaw) {
      setDepositAmountRaw(String(Math.round(Number(regDetail.depositAmount))));
    }
  }, [regDetail, depositAmountRaw]);

  useRealtimeSubscription({
    onEvent: (event) => {
      if (event === 'payment.status' || event === 'notification.new') {
        void registrationsQuery.refetch();
        if (selectedRegId) void regDetailQuery.refetch();
      }
    },
  });

  // Compute F39 store metrics strictly from Sale / Settlement / Inventory / Allocation
  const onHandUnits = inventoryQuery.data?.summary.totalUnits ?? 0;

  const salesList = salesQuery.data?.items ?? [];
  let soldUnitsNet = 0;
  let salesRevenueNet = 0;
  for (const sale of salesList) {
    const sign = sale.kind === 'REVERSAL' ? -1 : 1;
    const units = sale.lines.reduce((sum, line) => sum + line.quantity, 0);
    if (sale.status === 'COMPLETED') {
      soldUnitsNet += sign * units;
      salesRevenueNet += sign * Number(sale.totalAmount);
    }
  }

  const receivedAllocationsUnits = (allocationsQuery.data?.items ?? [])
    .filter((a) => a.status === 'RECEIVED')
    .reduce((sum, a) => sum + a.totalQuantity, 0);
  const receivedUnits = Math.max(receivedAllocationsUnits, onHandUnits + Math.max(0, soldUnitsNet));

  const settlementsList = settlementsQuery.data?.items ?? [];
  const amountDueTotal = settlementsList
    .filter((s) => s.status !== 'PAID' && s.status !== 'CANCELLED')
    .reduce((sum, s) => sum + Number(s.debtAmount ?? s.amountDue ?? 0), 0);
  const settledEarningTotal = settlementsList
    .filter((s) => s.status !== 'CANCELLED')
    .reduce((sum, s) => sum + Number(s.retailerEarning ?? 0), 0);

  // Mutations for agreement signing & deposit proof
  const prepareContractMutation = useMutation({
    mutationFn: () => retailerApi.prepareRegistrationContract(selectedRegId),
    onSuccess: (res) => {
      setActionError(null);
      setPreparedContract(res);
      void regDetailQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const quickSignMutation = useMutation({
    mutationFn: () => retailerApi.simulateSignRegistration(selectedRegId),
    onSuccess: () => {
      setActionError(null);
      pushToast(t('retailer.store.signedToast'));
      void regDetailQuery.refetch();
      void registrationsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === 'SIMULATED_SIGN_DISABLED') {
        prepareContractMutation.mutate();
        return;
      }
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const initDepositMutation = useMutation({
    mutationFn: () => retailerApi.initOrSubmitDeposit(selectedRegId, {}),
    onSuccess: () => {
      setActionError(null);
      void regDetailQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const submitDepositProofMutation = useMutation({
    mutationFn: () => {
      if (!uploadedProof) throw new Error('Missing deposit proof');
      return retailerApi.initOrSubmitDeposit(selectedRegId, {
        fileObjectId: uploadedProof.fileId,
        amount: Number(depositAmountRaw),
        transferredAt: new Date(transferredAt).toISOString(),
        senderBank: senderBank.trim(),
        transactionRef: txRef.trim(),
      });
    },
    onSuccess: () => {
      setActionError(null);
      setUploadedProof(null);
      pushToast(t('retailer.store.depositSubmittedToast'));
      void regDetailQuery.refetch();
      void registrationsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const cancelRegMutation = useMutation({
    mutationFn: () => retailerApi.cancelRegistration(selectedRegId),
    onSuccess: () => {
      setActionError(null);
      pushToast(t('retailer.store.cancelledToast'));
      void regDetailQuery.refetch();
      void registrationsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const handleUploadSignedContract = async (files: File[]) => {
    const file = files[0];
    const contractId = preparedContract?.id ?? regDetail?.contract?.id;
    if (!file || !contractId) return;
    setActionError(null);
    try {
      const uploaded = await uploadPlatformFile(file, 'general');
      await retailerApi.uploadSignedContractPdf(contractId, { fileId: uploaded.fileId });
      pushToast(t('retailer.store.signedUploadedToast'));
      void regDetailQuery.refetch();
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleUploadDepositFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setActionError(null);
    setUploadPct(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'payment_proof', (pct) => setUploadPct(pct));
      setUploadedProof(uploaded);
      setUploadPct(null);
    } catch (err) {
      setUploadPct(null);
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleDownloadContractPdf = async () => {
    const contractId = preparedContract?.id ?? regDetail?.contract?.id;
    if (!contractId) return;
    try {
      const { url } = await retailerApi.getContractDocumentUrl(contractId);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const registrations = registrationsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('retailer.store.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('retailer.store.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/app/retailer/catalog">
            <Button variant="secondary" icon="search">
              {t('retailer.store.exploreCatalogCta')}
            </Button>
          </Link>
          <Link to="/app/retailer/pos">
            <Button icon="scan">{t('nav.pos')}</Button>
          </Link>
        </div>
      </div>

      <StoreSelectorBar
        stores={stores}
        activeStoreId={activeStoreId}
        onSelectStore={setActiveStoreId}
      />

      {activeStoreId ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
          <Metric label={t('retailer.store.metricReceived')} value={String(receivedUnits)} />
          <Metric label={t('retailer.store.metricSold')} value={String(soldUnitsNet)} />
          <Metric label={t('retailer.store.metricOnHand')} value={String(onHandUnits)} />
          <Metric
            label={t('retailer.store.metricRevenue')}
            value={formatMoney(salesRevenueNet, Currency.VND, i18n.language)}
          />
          <Metric
            label={t('retailer.store.metricAmountDue')}
            value={formatMoney(amountDueTotal, Currency.VND, i18n.language)}
          />
          <Metric
            label={t('retailer.store.metricEarning')}
            value={formatMoney(settledEarningTotal, Currency.VND, i18n.language)}
          />
        </div>
      ) : null}

      <Card className="space-y-4">
        <CardHeader title={t('retailer.store.registrationsHeading')} />
        <AsyncStateView
          isLoading={registrationsQuery.isLoading || isLoadingStores}
          error={registrationsQuery.error}
          isEmpty={registrations.length === 0}
          emptyTitle={t('retailer.store.registrationsEmpty')}
          onRetry={() => void registrationsQuery.refetch()}
        >
          {registrations.length === 0 ? (
            <EmptyState
              title={t('retailer.store.registrationsEmpty')}
              action={
                <Link to="/app/retailer/catalog">
                  <Button iconRight="arrow">{t('retailer.store.exploreCatalogCta')}</Button>
                </Link>
              }
            />
          ) : (
            <Table
              rowKey={(r) => r.id}
              rows={registrations}
              columns={[
                {
                  key: 'regNo',
                  header: t('retailer.store.colRegNo'),
                  render: (r) => <span className="font-mono font-bold">{r.registrationNo}</span>,
                },
                {
                  key: 'product',
                  header: t('retailer.store.colProduct'),
                  render: (r) => (
                    <div>
                      <div className="font-semibold text-ink">{r.listing.product.name}</div>
                      <div className="font-mono text-[11px] text-muted">
                        {r.listing.product.sku}
                      </div>
                    </div>
                  ),
                },
                {
                  key: 'store',
                  header: t('retailer.store.colStore'),
                  render: (r) => r.store.name,
                },
                {
                  key: 'qty',
                  header: t('retailer.store.colQty'),
                  align: 'right',
                  render: (r) => String(r.quantity),
                },
                {
                  key: 'share',
                  header: t('retailer.store.colUnitShare'),
                  align: 'right',
                  render: (r) => formatMoney(r.retailerShareAmount, r.currency, i18n.language),
                },
                {
                  key: 'deposit',
                  header: t('retailer.store.colDeposit'),
                  align: 'right',
                  render: (r) =>
                    r.depositRequired
                      ? formatMoney(r.depositAmount, r.currency, i18n.language)
                      : '0',
                },
                {
                  key: 'status',
                  header: t('common.status'),
                  render: (r) => <StatusBadge status={r.status} />,
                },
                {
                  key: 'actions',
                  header: t('common.actions'),
                  align: 'right',
                  render: (r) => (
                    <Button size="sm" variant="secondary" onClick={() => setSelectedRegId(r.id)}>
                      {t('retailer.store.openActionDrawer')}
                    </Button>
                  ),
                },
              ]}
            />
          )}
        </AsyncStateView>
      </Card>

      <Drawer
        open={Boolean(selectedRegId)}
        onClose={() => setSelectedRegId('')}
        title={t('retailer.store.drawerTitle', { regNo: regDetail?.registrationNo ?? '' })}
      >
        <AsyncStateView
          isLoading={regDetailQuery.isLoading}
          error={regDetailQuery.error}
          onRetry={() => void regDetailQuery.refetch()}
        >
          {regDetail ? (
            <div className="space-y-5">
              {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface-alt/50 p-3 text-xs">
                <div>
                  <div className="font-bold text-ink">{regDetail.listing.product.name}</div>
                  <div className="text-muted">
                    {regDetail.store.name} · {t('retailer.store.colQty')}: {regDetail.quantity}
                  </div>
                </div>
                <StatusBadge status={regDetail.status} />
              </div>

              {regDetail.rejectionReason ? (
                <Notice variant="danger">{regDetail.rejectionReason}</Notice>
              ) : null}

              {regDetail.status === 'REGISTERED' ? (
                <Notice variant="info">{t('retailer.store.stepPendingApproval')}</Notice>
              ) : null}

              {regDetail.status === 'PENDING_SIGN' ? (
                <div className="space-y-4 rounded-md border border-line p-4">
                  <h3 className="text-sm font-extrabold text-ink">
                    {t('retailer.store.stepSignHeading')}
                  </h3>

                  {contractPreviewQuery.data?.content ? (
                    <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded border border-line bg-surface-alt p-3 font-sans text-xs text-ink">
                      {contractPreviewQuery.data.content}
                    </pre>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      loading={quickSignMutation.isPending}
                      onClick={() => quickSignMutation.mutate()}
                    >
                      {t('retailer.store.quickSignAction')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={prepareContractMutation.isPending}
                      onClick={() => prepareContractMutation.mutate()}
                    >
                      {t('retailer.store.prepareContractAction')}
                    </Button>
                    {preparedContract?.hasDocument || regDetail.contract ? (
                      <Button size="sm" variant="secondary" onClick={handleDownloadContractPdf}>
                        {t('retailer.store.downloadUnsignedPdf')}
                      </Button>
                    ) : null}
                    {signUrlQuery.data?.url ? (
                      <a href={signUrlQuery.data.url} target="_blank" rel="noopener noreferrer">
                        <Button size="sm" variant="secondary">
                          {t('retailer.store.openEsignLink')}
                        </Button>
                      </a>
                    ) : null}
                  </div>

                  {preparedContract || regDetail.contract ? (
                    <FormField label={t('retailer.store.uploadSignedPdfLabel')}>
                      {() => (
                        <FileUpload
                          label={t('retailer.store.uploadSignedPdfLabel')}
                          accept="application/pdf"
                          onSelectFile={(file) => void handleUploadSignedContract([file])}
                        />
                      )}
                    </FormField>
                  ) : null}
                </div>
              ) : null}

              {regDetail.status === 'PENDING_DEPOSIT' ? (
                <div className="space-y-4 rounded-md border border-line p-4">
                  <h3 className="text-sm font-extrabold text-ink">
                    {t('retailer.store.stepDepositHeading')}
                  </h3>

                  {!activeDepositPayment ? (
                    <Button
                      loading={initDepositMutation.isPending}
                      onClick={() => initDepositMutation.mutate()}
                    >
                      {t('retailer.store.initDepositAction')}
                    </Button>
                  ) : (
                    <div className="space-y-4">
                      {activeDepositPayment.warning ? (
                        <Notice variant="warning">{activeDepositPayment.warning}</Notice>
                      ) : null}

                      {activeDepositPayment.receivingAccount ? (
                        <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs space-y-1">
                          <div>
                            <strong>{activeDepositPayment.receivingAccount.bankName}</strong> ·{' '}
                            <span className="font-mono font-bold">
                              {activeDepositPayment.receivingAccount.accountNo}
                            </span>
                          </div>
                          <div>{activeDepositPayment.receivingAccount.holderName}</div>
                          <div>
                            Ref:{' '}
                            <span className="font-mono font-bold text-teal">
                              {activeDepositPayment.referenceCode}
                            </span>
                          </div>
                        </div>
                      ) : null}

                      {activeDepositPayment.vietQr?.payload ? (
                        <div
                          className="mx-auto w-44 rounded-md border border-line bg-white p-2"
                          dangerouslySetInnerHTML={{
                            __html: renderQrSvg(activeDepositPayment.vietQr.payload),
                          }}
                        />
                      ) : null}

                      {activeDepositPayment.status === 'AWAITING_PROOF' ? (
                        <div className="space-y-3">
                          <FormField label={t('pos.unitPriceLabel')} required>
                            {(props) => (
                              <NumberInput
                                {...props}
                                currency={Currency.VND}
                                value={depositAmountRaw}
                                onChange={setDepositAmountRaw}
                              />
                            )}
                          </FormField>

                          <FormField label={t('retailer.store.senderBankLabel')} required>
                            {(props) => (
                              <Input
                                {...props}
                                value={senderBank}
                                onChange={(e) => setSenderBank(e.target.value)}
                              />
                            )}
                          </FormField>

                          <FormField label={t('retailer.store.transactionRefLabel')} required>
                            {(props) => (
                              <Input
                                {...props}
                                value={txRef}
                                onChange={(e) => setTxRef(e.target.value)}
                              />
                            )}
                          </FormField>

                          <FormField label={t('retailer.store.transferredAtLabel')} required>
                            {(props) => (
                              <Input
                                {...props}
                                type="datetime-local"
                                value={transferredAt}
                                onChange={(e) => setTransferredAt(e.target.value)}
                              />
                            )}
                          </FormField>

                          <FormField label={t('retailer.store.uploadDepositProofLabel')} required>
                            {() => (
                              <FileUpload
                                label={t('retailer.store.uploadDepositProofLabel')}
                                accept="image/jpeg,image/png,image/webp,application/pdf"
                                progress={uploadPct}
                                onSelectFile={(file) => void handleUploadDepositFile([file])}
                              />
                            )}
                          </FormField>

                          <Button
                            fullWidth
                            disabled={
                              !uploadedProof ||
                              !senderBank.trim() ||
                              !txRef.trim() ||
                              submitDepositProofMutation.isPending
                            }
                            loading={submitDepositProofMutation.isPending}
                            onClick={() => submitDepositProofMutation.mutate()}
                          >
                            {t('retailer.store.submitDepositProofAction')}
                          </Button>
                        </div>
                      ) : (
                        <StatusBadge status={activeDepositPayment.status} />
                      )}
                    </div>
                  )}
                </div>
              ) : null}

              {['REGISTERED', 'PENDING_SIGN', 'PENDING_DEPOSIT'].includes(regDetail.status) &&
              activeDepositPayment?.status !== 'PROOF_SUBMITTED' ? (
                <div className="border-t border-line pt-4">
                  <Button
                    variant="danger"
                    size="sm"
                    loading={cancelRegMutation.isPending}
                    onClick={() => cancelRegMutation.mutate()}
                  >
                    {t('retailer.store.cancelRegAction')}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </AsyncStateView>
      </Drawer>
    </div>
  );
}
