import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FileUpload,
  FormField,
  Input,
  Modal,
  Notice,
  Select,
  StatusBadge,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDate, formatMoney } from '@/lib/format';

import { retailerApi, type RetailSettlementItem } from '../api';
import { StoreSelectorBar, useRetailerActiveStore } from '../components/StoreSelectorBar';

export default function RetailerSettlementsPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { stores, activeStoreId, setActiveStoreId } = useRetailerActiveStore();

  const [tab, setTab] = useState<'settlements' | 'returns'>('settlements');
  const [pageError, setPageError] = useState<string | null>(null);

  // Dispute modal state (F42 DoD)
  const [disputingSettlement, setDisputingSettlement] = useState<RetailSettlementItem | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeFiles, setDisputeFiles] = useState<UploadedFileResult[]>([]);
  const [disputeUploadPct, setDisputeUploadPct] = useState<number | null>(null);

  // Faulty goods return form state
  const [salePage, setSalePage] = useState(1);
  const [saleId, setSaleId] = useState('');
  const [returnProduct, setReturnProduct] = useState('');
  const [returnQty, setReturnQty] = useState(1);
  const saleQuery = useQuery({
    queryKey: ['retailer', 'return-sales', activeStoreId, salePage],
    queryFn: ({ signal }) =>
      retailerApi.listSales(
        { storeId: activeStoreId, status: 'COMPLETED', limit: 25, page: salePage },
        signal,
      ),
    enabled: !!activeStoreId && tab === 'returns',
  });
  const sales = (saleQuery.data?.items ?? []).filter(
    (row) =>
      (row.store?.id ?? row.storeId) === activeStoreId &&
      row.status === 'COMPLETED' &&
      row.kind === 'SALE',
  );
  const selectedSale = sales.find((row) => row.id === saleId);
  const selectedLine = selectedSale?.lines.find((line) => line.productId === returnProduct);
  const selectSale = (id: string) => {
    setSaleId(id);
    setReturnProduct('');
    setReturnQty(1);
  };
  const [returnReason, setReturnReason] = useState('');
  const [returnPhotos, setReturnPhotos] = useState<UploadedFileResult[]>([]);
  const [returnUploadPct, setReturnUploadPct] = useState<number | null>(null);

  const settlementsQuery = useQuery({
    queryKey: ['retailer', 'settlements', activeStoreId],
    queryFn: ({ signal }) =>
      retailerApi.listSettlements({ storeId: activeStoreId || undefined, limit: 50 }, signal),
  });

  const returnsQuery = useQuery({
    queryKey: ['retailer', 'returns', activeStoreId],
    queryFn: ({ signal }) =>
      retailerApi.listReturns({ storeId: activeStoreId || undefined, limit: 50 }, signal),
  });

  const confirmMutation = useMutation({
    mutationFn: (id: string) => retailerApi.confirmSettlement(id),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('retailer.settlements.confirmedToast'));
      void queryClient.invalidateQueries({ queryKey: ['retailer', 'settlements'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const disputeMutation = useMutation({
    mutationFn: () => {
      if (!disputingSettlement) throw new Error('Missing settlement');
      return retailerApi.disputeSettlement(disputingSettlement.id, {
        reason: disputeReason.trim(),
        evidenceFileIds: disputeFiles.length > 0 ? disputeFiles.map((f) => f.fileId) : undefined,
      });
    },
    onSuccess: () => {
      setPageError(null);
      setDisputingSettlement(null);
      setDisputeReason('');
      setDisputeFiles([]);
      pushToast(t('retailer.settlements.disputedToast'));
      void queryClient.invalidateQueries({ queryKey: ['retailer', 'settlements'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const createReturnMutation = useMutation({
    mutationFn: () =>
      retailerApi.createReturn({
        storeId: activeStoreId,
        saleId,
        reason: returnReason.trim(),
        photos: returnPhotos.map((p) => p.fileId),
        lines: [
          {
            productId: returnProduct,
            quantity: returnQty,
          },
        ],
      }),
    onSuccess: () => {
      setPageError(null);
      selectSale('');
      setReturnReason('');
      setReturnPhotos([]);
      pushToast(t('retailer.settlements.returnCreatedToast'));
      void queryClient.invalidateQueries({ queryKey: ['retailer', 'returns'] });
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleUploadDisputeFiles = async (files: File[]) => {
    setDisputeUploadPct(10);
    try {
      const uploaded: UploadedFileResult[] = [];
      for (const file of files) {
        const res = await uploadPlatformFile(file, 'general', (pct) => setDisputeUploadPct(pct));
        uploaded.push(res);
      }
      setDisputeFiles((prev) => [...prev, ...uploaded]);
      setDisputeUploadPct(null);
    } catch (err) {
      setDisputeUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleUploadReturnPhotos = async (files: File[]) => {
    setReturnUploadPct(10);
    try {
      const uploaded: UploadedFileResult[] = [];
      for (const file of files) {
        const res = await uploadPlatformFile(file, 'general', (pct) => setReturnUploadPct(pct));
        uploaded.push(res);
      }
      setReturnPhotos((prev) => [...prev, ...uploaded]);
      setReturnUploadPct(null);
    } catch (err) {
      setReturnUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleReturnSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (
      !activeStoreId ||
      !selectedLine ||
      returnQty > selectedLine.quantity ||
      returnUploadPct !== null ||
      returnReason.trim().length < 3 ||
      returnPhotos.length === 0 ||
      createReturnMutation.isPending
    ) {
      return;
    }
    createReturnMutation.mutate();
  };

  const settlements = settlementsQuery.data?.items ?? [];
  const returns = returnsQuery.data?.items ?? [];

  const settlementsPanel = (
    <Card className="space-y-4">
      <CardHeader title={t('retailer.settlements.tabSettlements')} />
      <AsyncStateView
        isLoading={settlementsQuery.isLoading}
        error={settlementsQuery.error}
        isEmpty={settlements.length === 0}
        emptyTitle={t('retailer.settlements.emptySettlements')}
        onRetry={() => void settlementsQuery.refetch()}
      >
        {settlements.length === 0 ? (
          <EmptyState title={t('retailer.settlements.emptySettlements')} />
        ) : (
          <Table
            rowKey={(r) => r.id}
            rows={settlements}
            columns={[
              {
                key: 'no',
                header: t('retailer.settlements.colNo'),
                render: (r) => <span className="font-mono font-bold">{r.settlementNo}</span>,
              },
              {
                key: 'period',
                header: t('retailer.settlements.colPeriod'),
                render: (r) =>
                  `${formatDate(r.periodStart, i18n.language)} → ${formatDate(r.periodEnd, i18n.language)}`,
              },
              {
                key: 'sales',
                header: t('retailer.settlements.colSales'),
                align: 'right',
                render: (r) =>
                  formatMoney(r.salesRevenue, r.currency || Currency.VND, i18n.language),
              },
              {
                key: 'earning',
                header: t('retailer.settlements.colEarning'),
                align: 'right',
                render: (r) => (
                  <span className="font-bold text-teal">
                    {formatMoney(r.retailerEarning, r.currency || Currency.VND, i18n.language)}
                  </span>
                ),
              },
              {
                key: 'returns',
                header: t('retailer.settlements.colReturns'),
                align: 'right',
                render: (r) =>
                  formatMoney(r.returnAmount, r.currency || Currency.VND, i18n.language),
              },
              {
                key: 'due',
                header: t('retailer.settlements.colAmountDue'),
                align: 'right',
                render: (r) => (
                  <strong>
                    {formatMoney(r.amountDue, r.currency || Currency.VND, i18n.language)}
                  </strong>
                ),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => (
                  <div className="space-y-1">
                    <StatusBadge status={r.status} />
                    {r.status === 'DISPUTED' && r.disputeReason ? (
                      <div className="text-[11px] text-red-700">
                        {r.disputeReason}
                        {r.disputeEvidence.length > 0 ? (
                          <span className="ml-1">({r.disputeEvidence.length} file)</span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ),
              },
              {
                key: 'actions',
                header: t('common.actions'),
                align: 'right',
                render: (r) =>
                  r.status === 'DRAFT' || r.status === 'PENDING' ? (
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Button
                        size="sm"
                        loading={confirmMutation.isPending}
                        onClick={() => confirmMutation.mutate(r.id)}
                      >
                        {t('retailer.settlements.confirmAction')}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setDisputingSettlement(r);
                          setDisputeReason('');
                          setDisputeFiles([]);
                        }}
                      >
                        {t('retailer.settlements.disputeAction')}
                      </Button>
                    </div>
                  ) : null,
              },
            ]}
          />
        )}
      </AsyncStateView>
    </Card>
  );

  const returnsPanel = (
    <div className="space-y-4">
      <Card className="space-y-4">
        <CardHeader title={t('retailer.settlements.returnFormTitle')} />
        <form
          onSubmit={handleReturnSubmit}
          className="grid grid-cols-1 gap-4 md:grid-cols-3"
          noValidate
        >
          <div className="col-span-full space-y-2">
            <FormField label={t('retailer.settlements.returnSaleLabel')} required>
              {(props) => (
                <Select
                  {...props}
                  value={selectedSale?.id ?? ''}
                  onChange={(e) => selectSale(e.target.value)}
                  disabled={!sales.length || saleQuery.isError}
                  options={[
                    {
                      value: '',
                      label: saleQuery.isLoading
                        ? t('common.loading')
                        : !sales.length
                          ? t('common.noResults')
                          : t('retailer.settlements.returnSaleLabel'),
                    },
                    ...sales.map((sale) => ({
                      value: sale.id,
                      label: [
                        sale.saleNo ?? sale.id,
                        formatDate(sale.soldAt, i18n.language),
                        formatMoney(sale.totalAmount, sale.currency, i18n.language),
                      ].join(' · '),
                    })),
                  ]}
                />
              )}
            </FormField>
            {saleQuery.isError && (
              <Notice variant="danger">
                {saleQuery.error instanceof ApiClientError
                  ? saleQuery.error.message
                  : t('errors.unexpectedError')}{' '}
                <Button type="button" onClick={() => void saleQuery.refetch()}>
                  {t('common.retry')}
                </Button>
              </Notice>
            )}
            {(salePage > 1 || (saleQuery.data?.total ?? 0) > 25) && (
              <div className="flex gap-2">
                <Button
                  type="button"
                  disabled={salePage === 1}
                  onClick={() => {
                    selectSale('');
                    setSalePage((p) => p - 1);
                  }}
                >
                  {t('common.previousPage')}
                </Button>
                <Button
                  type="button"
                  disabled={salePage * 25 >= (saleQuery.data?.total ?? 0)}
                  onClick={() => {
                    selectSale('');
                    setSalePage((p) => p + 1);
                  }}
                >
                  {t('common.nextPage')}
                </Button>
              </div>
            )}
          </div>
          <FormField label={t('retailer.settlements.returnSkuLabel')} required>
            {(props) => (
              <Select
                {...props}
                disabled={!selectedSale}
                value={selectedLine?.productId ?? ''}
                onChange={(e) => {
                  setReturnProduct(e.target.value);
                  setReturnQty(1);
                }}
                options={[
                  { value: '', label: t('retailer.settlements.returnSkuLabel') },
                  ...(selectedSale?.lines ?? []).map((line) => ({
                    value: line.productId,
                    label: [
                      line.sku ?? line.productId,
                      line.productName,
                      '× ' + line.quantity,
                    ].join(' '),
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label={t('retailer.settlements.returnQtyLabel')} required>
            {(props) => (
              <Input
                {...props}
                type="number"
                min={1}
                max={selectedLine?.quantity}
                value={returnQty}
                onChange={(e) => setReturnQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
              />
            )}
          </FormField>

          <FormField label={t('retailer.settlements.returnUnitPriceLabel')} required>
            {(props) => (
              <Input
                {...props}
                readOnly
                value={
                  selectedLine
                    ? formatMoney(selectedLine.unitPrice, Currency.VND, i18n.language)
                    : ''
                }
              />
            )}
          </FormField>

          <FormField label={t('retailer.settlements.returnReasonLabel')} required fullWidth>
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
              />
            )}
          </FormField>

          <FormField label={t('retailer.settlements.returnPhotosLabel')} required fullWidth>
            {() => (
              <div className="space-y-2">
                <FileUpload
                  label={t('retailer.settlements.returnPhotosLabel')}
                  accept="image/jpeg,image/png,image/webp"
                  progress={returnUploadPct}
                  onSelectFile={(file) => void handleUploadReturnPhotos([file])}
                />
                {returnPhotos.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {returnPhotos.map((p) => (
                      <Badge key={p.fileId} tone="teal">
                        {p.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </FormField>

          <div className="col-span-full">
            <Button
              type="submit"
              disabled={
                !activeStoreId ||
                !selectedLine ||
                returnQty > selectedLine.quantity ||
                returnUploadPct !== null ||
                returnReason.trim().length < 3 ||
                returnPhotos.length === 0 ||
                createReturnMutation.isPending
              }
              loading={createReturnMutation.isPending}
            >
              {t('retailer.settlements.submitReturnAction')}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-4">
        <CardHeader title={t('retailer.settlements.tabReturns')} />
        {returns.length === 0 ? (
          <EmptyState title={t('retailer.settlements.emptyReturns')} />
        ) : (
          <Table
            rowKey={(r) => r.id}
            rows={returns}
            columns={[
              {
                key: 'no',
                header: 'No.',
                render: (r) => <span className="font-mono font-bold">{r.returnNo}</span>,
              },
              {
                key: 'reason',
                header: t('retailer.settlements.returnReasonLabel'),
                render: (r) => r.reason,
              },
              {
                key: 'amount',
                header: t('retailer.settlements.colReturns'),
                align: 'right',
                render: (r) =>
                  formatMoney(Number(r.refundAmount), r.currency || Currency.VND, i18n.language),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => <StatusBadge status={r.status} />,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('retailer.settlements.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('retailer.settlements.subtitle')}</p>
      </div>

      <StoreSelectorBar
        stores={stores}
        activeStoreId={activeStoreId}
        onSelectStore={(id) => {
          selectSale('');
          setSalePage(1);
          setReturnReason('');
          setReturnPhotos([]);
          setActiveStoreId(id);
        }}
      />

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={(v) => setTab(v as 'settlements' | 'returns')}
        items={[
          {
            key: 'settlements',
            label: t('retailer.settlements.tabSettlements'),
            content: settlementsPanel,
          },
          { key: 'returns', label: t('retailer.settlements.tabReturns'), content: returnsPanel },
        ]}
      />

      <Modal
        open={Boolean(disputingSettlement)}
        onClose={() => setDisputingSettlement(null)}
        title={t('retailer.settlements.disputeModalTitle', {
          no: disputingSettlement?.settlementNo ?? '',
        })}
      >
        <div className="space-y-4">
          <FormField label={t('retailer.settlements.disputeReasonLabel')} required>
            {(props) => (
              <Textarea
                {...props}
                rows={4}
                value={disputeReason}
                onChange={(e) => setDisputeReason(e.target.value)}
              />
            )}
          </FormField>

          <FormField label={t('retailer.settlements.disputeEvidenceLabel')}>
            {() => (
              <div className="space-y-2">
                <FileUpload
                  label={t('retailer.settlements.disputeEvidenceLabel')}
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  progress={disputeUploadPct}
                  onSelectFile={(file) => void handleUploadDisputeFiles([file])}
                />
                {disputeFiles.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {disputeFiles.map((f) => (
                      <Badge key={f.fileId} tone="teal">
                        {f.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </FormField>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setDisputingSettlement(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={disputeReason.trim().length < 3 || disputeMutation.isPending}
              loading={disputeMutation.isPending}
              onClick={() => disputeMutation.mutate()}
            >
              {t('retailer.settlements.submitDisputeAction')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
