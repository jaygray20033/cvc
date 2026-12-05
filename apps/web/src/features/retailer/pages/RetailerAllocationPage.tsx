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
import { formatDateTime } from '@/lib/format';

import { retailerApi, type RetailTransferItem } from '../api';
import { StoreSelectorBar, useRetailerActiveStore } from '../components/StoreSelectorBar';

export default function RetailerAllocationPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { stores, activeStoreId, setActiveStoreId } = useRetailerActiveStore();

  const [tab, setTab] = useState<'inbound' | 'transfers' | 'restock'>('inbound');
  const [pageError, setPageError] = useState<string | null>(null);

  // Create transfer form state
  const [toStoreId, setToStoreId] = useState('');
  const [transferProductId, setTransferProductId] = useState('');
  const [transferQty, setTransferQty] = useState(1);
  const [transferNote, setTransferNote] = useState('');

  // Receive transfer modal state
  const [receivingTransfer, setReceivingTransfer] = useState<RetailTransferItem | null>(null);
  const [receivedQty, setReceivedQty] = useState(0);
  const [discrepancyReason, setDiscrepancyReason] = useState('');
  const [receiptPhoto, setReceiptPhoto] = useState<UploadedFileResult | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  // Restock request state
  const [restockProductId, setRestockProductId] = useState('');
  const [restockQty, setRestockQty] = useState(10);
  const [restockReason, setRestockReason] = useState('');

  const allocationsQuery = useQuery({
    queryKey: ['retailer', 'allocations', activeStoreId],
    queryFn: ({ signal }) =>
      retailerApi.listAllocations({ storeId: activeStoreId, limit: 50 }, signal),
    enabled: Boolean(activeStoreId),
  });

  const transfersQuery = useQuery({
    queryKey: ['retailer', 'transfers', activeStoreId],
    queryFn: ({ signal }) =>
      retailerApi.listTransfers({ storeId: activeStoreId, limit: 50 }, signal),
    enabled: Boolean(activeStoreId),
  });

  const directoryQuery = useQuery({
    queryKey: ['retailer', 'store-directory'],
    queryFn: ({ signal }) => retailerApi.listStoreDirectory(signal),
  });

  const inventoryQuery = useQuery({
    queryKey: ['retailer', 'inventory', activeStoreId],
    queryFn: ({ signal }) => retailerApi.getStoreInventory(activeStoreId, signal),
    enabled: Boolean(activeStoreId),
  });

  const restockQuery = useQuery({
    queryKey: ['retailer', 'restock-requests', activeStoreId],
    queryFn: ({ signal }) => retailerApi.listRestockRequests(activeStoreId, signal),
    enabled: Boolean(activeStoreId),
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['retailer', 'allocations', activeStoreId] });
    void queryClient.invalidateQueries({ queryKey: ['retailer', 'transfers', activeStoreId] });
    void queryClient.invalidateQueries({ queryKey: ['retailer', 'inventory', activeStoreId] });
    void queryClient.invalidateQueries({
      queryKey: ['retailer', 'restock-requests', activeStoreId],
    });
  };

  // Stock by productId at activeStore
  const stockByProduct = new Map<string, { sku: string; name: string; stock: number }>();
  for (const row of inventoryQuery.data?.items ?? []) {
    const cur = stockByProduct.get(row.product.id) ?? {
      sku: row.product.sku,
      name: row.product.name,
      stock: 0,
    };
    cur.stock += row.quantity;
    stockByProduct.set(row.product.id, cur);
  }

  const advanceAllocationMutation = useMutation({
    mutationFn: (id: string) => retailerApi.advanceAllocation(id),
    onSuccess: () => {
      setPageError(null);
      pushToast(t('retailer.allocation.allocationAdvancedToast'));
      refreshAll();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const createTransferMutation = useMutation({
    mutationFn: () =>
      retailerApi.createTransfer({
        fromStoreId: activeStoreId,
        toStoreId,
        productId: transferProductId,
        quantity: transferQty,
        note: transferNote.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setTransferQty(1);
      setTransferNote('');
      pushToast(t('retailer.allocation.transferCreatedToast'));
      refreshAll();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const receiveTransferMutation = useMutation({
    mutationFn: () => {
      if (!receivingTransfer) throw new Error('No transfer selected');
      const isShort = receivedQty < receivingTransfer.quantity;
      return retailerApi.receiveTransfer(receivingTransfer.id, {
        receivedQuantity: receivedQty,
        discrepancyReason: isShort ? discrepancyReason.trim() : undefined,
        receipts: receiptPhoto ? [{ fileObjectId: receiptPhoto.fileId }] : undefined,
      });
    },
    onSuccess: () => {
      setPageError(null);
      setReceivingTransfer(null);
      setReceiptPhoto(null);
      setDiscrepancyReason('');
      pushToast(t('retailer.allocation.transferReceivedToast'));
      refreshAll();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const restockMutation = useMutation({
    mutationFn: () =>
      retailerApi.createRestockRequest({
        storeId: activeStoreId,
        productId: restockProductId,
        quantity: restockQty,
        reason: restockReason.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setRestockQty(10);
      setRestockReason('');
      pushToast(t('retailer.allocation.restockCreatedToast'));
      refreshAll();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleUploadReceiptPhoto = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setUploadPct(10);
    try {
      const uploaded = await uploadPlatformFile(file, 'shipping_proof', (pct) => setUploadPct(pct));
      setReceiptPhoto(uploaded);
      setUploadPct(null);
    } catch (err) {
      setUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleTransferSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeStoreId || !toStoreId || !transferProductId || createTransferMutation.isPending) {
      return;
    }
    createTransferMutation.mutate();
  };

  const handleRestockSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeStoreId || !restockProductId || restockMutation.isPending) return;
    restockMutation.mutate();
  };

  const allocations = allocationsQuery.data?.items ?? [];
  const transfers = transfersQuery.data?.items ?? [];
  const destinationStores = (directoryQuery.data?.items ?? []).filter(
    (s) => s.id !== activeStoreId,
  );
  const selectedProductStock = transferProductId
    ? (stockByProduct.get(transferProductId)?.stock ?? 0)
    : 0;

  const inboundPanel = (
    <Card className="space-y-4">
      <CardHeader title={t('retailer.allocation.tabInbound')} />
      <AsyncStateView
        isLoading={allocationsQuery.isLoading}
        error={allocationsQuery.error}
        isEmpty={allocations.length === 0}
        emptyTitle={t('retailer.allocation.inboundEmpty')}
        onRetry={() => void allocationsQuery.refetch()}
      >
        {allocations.length === 0 ? (
          <EmptyState title={t('retailer.allocation.inboundEmpty')} />
        ) : (
          <Table
            rowKey={(r) => r.id}
            rows={allocations}
            columns={[
              {
                key: 'campaign',
                header: t('retailer.catalog.campaignOriginLabel'),
                render: (r) => r.campaign?.name ?? r.campaignId,
              },
              {
                key: 'lines',
                header: t('retailer.store.colProduct'),
                render: (r) =>
                  r.lines.map((l) => `${l.sku} (${l.productName}) × ${l.quantity}`).join(', '),
              },
              {
                key: 'total',
                header: t('pos.quantityLabel'),
                align: 'right',
                render: (r) => String(r.totalQuantity),
              },
              {
                key: 'time',
                header: 'Time',
                render: (r) => formatDateTime(r.allocatedAt, i18n.language),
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
                render: (r) => {
                  if (r.status === 'ALLOCATED') {
                    return (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={advanceAllocationMutation.isPending}
                        onClick={() => advanceAllocationMutation.mutate(r.id)}
                      >
                        {t('retailer.allocation.markInTransitAction')}
                      </Button>
                    );
                  }
                  if (r.status === 'IN_TRANSIT') {
                    return (
                      <Button
                        size="sm"
                        loading={advanceAllocationMutation.isPending}
                        onClick={() => advanceAllocationMutation.mutate(r.id)}
                      >
                        {t('retailer.allocation.confirmReceivedAction')}
                      </Button>
                    );
                  }
                  return null;
                },
              },
            ]}
          />
        )}
      </AsyncStateView>
    </Card>
  );

  const transfersPanel = (
    <div className="space-y-4">
      <Card className="space-y-4">
        <CardHeader title={t('retailer.allocation.createTransferTitle')} />
        <form
          onSubmit={handleTransferSubmit}
          className="grid grid-cols-1 gap-4 md:grid-cols-2"
          noValidate
        >
          <FormField label={t('retailer.allocation.toStoreLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={toStoreId}
                onChange={(e) => setToStoreId(e.target.value)}
                options={[
                  { value: '', label: `— ${t('retailer.allocation.toStoreLabel')} —` },
                  ...destinationStores.map((s) => ({
                    value: s.id,
                    label: `${s.name}${s.code ? ` (${s.code})` : ''}`,
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label={t('retailer.pos.selectStockProductLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={transferProductId}
                onChange={(e) => setTransferProductId(e.target.value)}
                options={[
                  { value: '', label: `— ${t('retailer.pos.selectStockProductLabel')} —` },
                  ...[...stockByProduct.entries()].map(([pid, info]) => ({
                    value: pid,
                    label: `${info.sku} · ${info.name} (${info.stock})`,
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label={t('retailer.allocation.transferQtyLabel')} required>
            {(props) => (
              <Input
                {...props}
                type="number"
                min={1}
                max={Math.max(1, selectedProductStock)}
                value={transferQty}
                onChange={(e) =>
                  setTransferQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))
                }
              />
            )}
          </FormField>

          <FormField label={t('pos.noteLabel')}>
            {(props) => (
              <Input
                {...props}
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
              />
            )}
          </FormField>

          <div className="col-span-full">
            <Button
              type="submit"
              disabled={
                !activeStoreId ||
                !toStoreId ||
                !transferProductId ||
                transferQty > selectedProductStock ||
                createTransferMutation.isPending
              }
              loading={createTransferMutation.isPending}
            >
              {t('retailer.allocation.submitTransferAction')}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-4">
        <CardHeader title={t('retailer.allocation.tabTransfers')} />
        {transfers.length === 0 ? (
          <EmptyState title={t('retailer.allocation.transfersEmpty')} />
        ) : (
          <Table
            rowKey={(r) => r.id}
            rows={transfers}
            columns={[
              {
                key: 'route',
                header: 'From → To',
                render: (r) => `${r.fromStore.name} → ${r.toStore.name}`,
              },
              {
                key: 'product',
                header: t('retailer.store.colProduct'),
                render: (r) =>
                  r.product ? `${r.product.sku} · ${r.product.name}` : (r.productId ?? '—'),
              },
              {
                key: 'qty',
                header: t('pos.quantityLabel'),
                align: 'right',
                render: (r) =>
                  r.receivedQuantity !== null
                    ? `${r.receivedQuantity} / ${r.quantity}`
                    : String(r.quantity),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => (
                  <div>
                    <StatusBadge status={r.status} />
                    {r.status === 'DISCREPANCY' && r.discrepancyQuantity ? (
                      <div className="mt-0.5 text-[11px] font-semibold text-red-700">
                        -{r.discrepancyQuantity}: {r.discrepancyReason}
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
                  r.status === 'IN_TRANSIT' && r.toStore.id === activeStoreId ? (
                    <Button
                      size="sm"
                      onClick={() => {
                        setReceivingTransfer(r);
                        setReceivedQty(r.quantity);
                        setDiscrepancyReason('');
                        setReceiptPhoto(null);
                      }}
                    >
                      {t('retailer.allocation.openReceiveModal')}
                    </Button>
                  ) : null,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );

  const restockPanel = (
    <div className="space-y-4">
      <Card className="space-y-4">
        <CardHeader title={t('retailer.allocation.restockTitle')} />
        <form
          onSubmit={handleRestockSubmit}
          className="grid grid-cols-1 gap-4 md:grid-cols-3"
          noValidate
        >
          <FormField label={t('retailer.pos.selectStockProductLabel')} required>
            {(props) => (
              <Select
                {...props}
                value={restockProductId}
                onChange={(e) => setRestockProductId(e.target.value)}
                options={[
                  { value: '', label: `— ${t('retailer.pos.selectStockProductLabel')} —` },
                  ...[...stockByProduct.entries()].map(([pid, info]) => ({
                    value: pid,
                    label: `${info.sku} · ${info.name}`,
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label={t('retailer.allocation.restockQtyLabel')} required>
            {(props) => (
              <Input
                {...props}
                type="number"
                min={1}
                value={restockQty}
                onChange={(e) =>
                  setRestockQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))
                }
              />
            )}
          </FormField>

          <FormField label={t('retailer.allocation.restockReasonLabel')}>
            {(props) => (
              <Input
                {...props}
                value={restockReason}
                onChange={(e) => setRestockReason(e.target.value)}
              />
            )}
          </FormField>

          <div className="col-span-full">
            <Button
              type="submit"
              disabled={!activeStoreId || !restockProductId || restockMutation.isPending}
              loading={restockMutation.isPending}
            >
              {t('retailer.allocation.submitRestockAction')}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-4">
        <CardHeader title={t('retailer.allocation.tabRestock')} />
        {(inventoryQuery.data?.items ?? []).length === 0 ? (
          <EmptyState title={t('common.noResults')} />
        ) : (
          <Table
            rowKey={(r) => `${r.lotId}-${r.storeId}`}
            rows={inventoryQuery.data?.items ?? []}
            columns={[
              {
                key: 'sku',
                header: 'SKU',
                render: (r) => <span className="font-mono font-bold">{r.product.sku}</span>,
              },
              {
                key: 'name',
                header: t('retailer.store.colProduct'),
                render: (r) => r.product.name,
              },
              {
                key: 'lot',
                header: 'Lot',
                render: (r) => r.lotNo ?? r.lotId.slice(-6),
              },
              {
                key: 'qty',
                header: t('retailer.store.metricOnHand'),
                align: 'right',
                render: (r) => (
                  <span className="flex items-center justify-end gap-2">
                    <strong>{r.quantity}</strong>
                    {r.lowStock ? <Badge tone="orange">Low</Badge> : null}
                  </span>
                ),
              },
            ]}
          />
        )}

        {(restockQuery.data?.items ?? []).length > 0 ? (
          <div className="space-y-2 border-t border-line pt-4 text-xs">
            {(restockQuery.data?.items ?? []).map((req) => (
              <div
                key={req.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-line p-2.5"
              >
                <span>
                  {req.product ? `${req.product.sku} · ${req.product.name}` : req.productId} ×{' '}
                  <strong>{req.quantity}</strong>
                </span>
                <StatusBadge status={req.status} />
              </div>
            ))}
          </div>
        ) : null}
      </Card>
    </div>
  );

  const missingUnits = receivingTransfer
    ? Math.max(0, receivingTransfer.quantity - receivedQty)
    : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-ink">{t('retailer.allocation.title')}</h1>
        <p className="mt-1 text-xs text-muted">{t('retailer.allocation.subtitle')}</p>
      </div>

      <StoreSelectorBar
        stores={stores}
        activeStoreId={activeStoreId}
        onSelectStore={setActiveStoreId}
      />

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={(v) => setTab(v as 'inbound' | 'transfers' | 'restock')}
        items={[
          { key: 'inbound', label: t('retailer.allocation.tabInbound'), content: inboundPanel },
          {
            key: 'transfers',
            label: t('retailer.allocation.tabTransfers'),
            content: transfersPanel,
          },
          { key: 'restock', label: t('retailer.allocation.tabRestock'), content: restockPanel },
        ]}
      />

      <Modal
        open={Boolean(receivingTransfer)}
        onClose={() => setReceivingTransfer(null)}
        title={t('retailer.allocation.receiveModalTitle')}
      >
        {receivingTransfer ? (
          <div className="space-y-4">
            <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs">
              <div className="font-bold text-ink">
                {receivingTransfer.product?.sku} · {receivingTransfer.product?.name}
              </div>
              <div className="mt-1 text-muted">
                {t('retailer.allocation.sentQtyInfo', { qty: receivingTransfer.quantity })}
              </div>
            </div>

            <FormField label={t('retailer.allocation.receivedQtyLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  type="number"
                  min={0}
                  max={receivingTransfer.quantity}
                  value={receivedQty}
                  onChange={(e) =>
                    setReceivedQty(
                      Math.max(
                        0,
                        Math.min(
                          receivingTransfer.quantity,
                          Math.floor(Number(e.target.value) || 0),
                        ),
                      ),
                    )
                  }
                />
              )}
            </FormField>

            {missingUnits > 0 ? (
              <Notice variant="warning">
                {t('retailer.allocation.discrepancyWarning', { missing: missingUnits })}
              </Notice>
            ) : null}

            {missingUnits > 0 ? (
              <FormField label={t('retailer.allocation.discrepancyReasonLabel')} required>
                {(props) => (
                  <Textarea
                    {...props}
                    rows={3}
                    value={discrepancyReason}
                    onChange={(e) => setDiscrepancyReason(e.target.value)}
                  />
                )}
              </FormField>
            ) : null}

            <FormField label={t('retailer.allocation.receiptPhotoLabel')}>
              {() => (
                <FileUpload
                  label={t('retailer.allocation.receiptPhotoLabel')}
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  progress={uploadPct}
                  onSelectFile={(file) => void handleUploadReceiptPhoto([file])}
                />
              )}
            </FormField>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setReceivingTransfer(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                type="button"
                disabled={
                  (missingUnits > 0 && discrepancyReason.trim().length < 3) ||
                  receiveTransferMutation.isPending
                }
                loading={receiveTransferMutation.isPending}
                onClick={() => receiveTransferMutation.mutate()}
              >
                {t('retailer.allocation.confirmTransferReceiveAction')}
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
