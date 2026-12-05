import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  FormField,
  Input,
  Modal,
  Notice,
  NumberInput,
  Select,
  StatusBadge,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import {
  type PosSyncResponse,
  retailerApi,
  type RetailSaleItem,
  type SaleCsvImportResponse,
} from '@/features/retailer/api';
import {
  StoreSelectorBar,
  useRetailerActiveStore,
} from '@/features/retailer/components/StoreSelectorBar';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

import { usePosOutbox } from './hooks';

function freshIdemKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface ManualCartLine {
  sku: string;
  quantity: number;
  unitPriceRaw: string;
}

const SAMPLE_CSV = [
  'sku,quantity,unitPrice,soldAt,clientRef',
  'CVC-001,2,150000,2026-12-01T10:30:00Z,POS-BILL-001',
  'CVC-002,1,220000,2026-12-01T11:15:00Z,POS-BILL-002',
].join('\n');

export default function PosTerminalPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { isOnline, items: outboxItems, syncing, syncNow, recordOrQueueSale } = usePosOutbox();
  const { stores, activeStoreId, setActiveStoreId } = useRetailerActiveStore();

  const [activeTab, setActiveTab] = useState<'scan' | 'manual' | 'csv' | 'sync'>('scan');
  const [posError, setPosError] = useState<string | null>(null);

  // ---- QR / Barcode Camera & Scan state ----
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraDenied, setCameraDenied] = useState(false);
  const [scanCode, setScanCode] = useState('');
  const [scanQty, setScanQty] = useState(1);
  const [scanUnitPriceRaw, setScanUnitPriceRaw] = useState('');

  // ---- Manual checkout state ----
  const [manualLines, setManualLines] = useState<ManualCartLine[]>([
    { sku: '', quantity: 1, unitPriceRaw: '150000' },
  ]);
  const [manualClientRef, setManualClientRef] = useState('');
  const [manualNote, setManualNote] = useState('');

  // ---- CSV Import state ----
  const [csvFileName, setCsvFileName] = useState('pos-sales.csv');
  const [csvContent, setCsvContent] = useState('');
  const [csvOnError, setCsvOnError] = useState<'abort' | 'skip'>('abort');
  const [csvPreview, setCsvPreview] = useState<SaleCsvImportResponse | null>(null);

  // ---- External POS Sync JSON state ----
  const [syncBatchJson, setSyncBatchJson] = useState('');
  const [syncResult, setSyncResult] = useState<PosSyncResponse | null>(null);

  // ---- Reversal modal state ----
  const [reversingSale, setReversingSale] = useState<RetailSaleItem | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setPosError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraDenied(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraDenied(false);
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setCameraDenied(true);
      setCameraActive(false);
    }
  };

  // Store stock & recent sales queries
  const inventoryQuery = useQuery({
    queryKey: ['retailer', 'inventory', activeStoreId],
    queryFn: ({ signal }) => retailerApi.getStoreInventory(activeStoreId, signal),
    enabled: Boolean(activeStoreId && isOnline),
  });

  const recentSalesQuery = useQuery({
    queryKey: ['retailer', 'sales', activeStoreId],
    queryFn: ({ signal }) => retailerApi.listSales({ storeId: activeStoreId, limit: 20 }, signal),
    enabled: Boolean(activeStoreId && isOnline),
  });

  // Aggregate available stock by SKU at the selected store
  const stockBySku = new Map<string, { productId: string; name: string; stock: number }>();
  for (const row of inventoryQuery.data?.items ?? []) {
    const skuKey = row.product.sku.toUpperCase();
    const cur = stockBySku.get(skuKey) ?? {
      productId: row.product.id,
      name: row.product.name,
      stock: 0,
    };
    cur.stock += row.quantity;
    stockBySku.set(skuKey, cur);
  }

  const refreshStoreData = () => {
    void queryClient.invalidateQueries({ queryKey: ['retailer', 'inventory', activeStoreId] });
    void queryClient.invalidateQueries({ queryKey: ['retailer', 'sales', activeStoreId] });
  };

  // ---- Tab 1: QR Scan mutation ----
  const scanMutation = useMutation({
    mutationFn: async () => {
      const trimmedCode = scanCode.trim();
      const matchedStock = stockBySku.get(trimmedCode.toUpperCase());
      if (isOnline && matchedStock && scanQty > matchedStock.stock) {
        throw new Error(
          t('retailer.pos.stockExceededError', { qty: scanQty, stock: matchedStock.stock }),
        );
      }
      const optionalPrice = scanUnitPriceRaw.trim() ? Number(scanUnitPriceRaw) : undefined;
      if (!isOnline) {
        const res = await recordOrQueueSale({
          storeId: activeStoreId,
          lines: [
            {
              sku: trimmedCode,
              quantity: scanQty,
              unitPrice: optionalPrice ?? 0,
            },
          ],
        });
        return { mode: 'queued' as const, deduplicated: res.deduplicated, sku: trimmedCode };
      }
      const sale = await retailerApi.scanSale(
        {
          storeId: activeStoreId,
          code: trimmedCode,
          quantity: scanQty,
          unitPrice: optionalPrice,
        },
        freshIdemKey('pos-scan'),
      );
      return {
        mode: 'online' as const,
        sku: sale.lines[0]?.sku ?? sale.lines[0]?.product?.sku ?? trimmedCode,
      };
    },
    onSuccess: (res) => {
      setPosError(null);
      setScanCode('');
      setScanQty(1);
      if (res.mode === 'queued') {
        pushToast(res.deduplicated ? t('pos.duplicateBlocked') : t('pos.queuedOffline'));
      } else {
        pushToast(t('retailer.pos.scanSuccessToast', { sku: res.sku, qty: scanQty }));
        refreshStoreData();
      }
    },
    onError: (err) => {
      setPosError(err instanceof Error ? err.message : t('errors.unexpectedError'));
    },
  });

  // ---- Tab 2: Manual multi-line sale mutation ----
  const manualSaleMutation = useMutation({
    mutationFn: async () => {
      const normalizedLines = manualLines
        .map((l) => ({
          sku: l.sku.trim(),
          quantity: Math.floor(Number(l.quantity) || 0),
          unitPrice: Number(l.unitPriceRaw || '0'),
        }))
        .filter((l) => l.sku && l.quantity > 0 && Number.isFinite(l.unitPrice) && l.unitPrice >= 0);

      if (normalizedLines.length === 0) {
        throw new Error(t('common.required'));
      }

      if (isOnline && stockBySku.size > 0) {
        for (const line of normalizedLines) {
          const stockRow = stockBySku.get(line.sku.toUpperCase());
          if (stockRow && line.quantity > stockRow.stock) {
            throw new Error(
              t('retailer.pos.stockExceededError', {
                qty: line.quantity,
                stock: stockRow.stock,
              }),
            );
          }
        }
      }

      if (!isOnline) {
        const queued = await recordOrQueueSale({
          storeId: activeStoreId,
          externalId: manualClientRef.trim() || undefined,
          note: manualNote.trim() || undefined,
          lines: normalizedLines,
        });
        return { mode: 'offline' as const, deduplicated: queued.deduplicated };
      }

      try {
        await retailerApi.recordSale(
          {
            storeId: activeStoreId,
            clientRef: manualClientRef.trim() || undefined,
            note: manualNote.trim() || undefined,
            lines: normalizedLines,
          },
          freshIdemKey('pos-manual'),
        );
        return { mode: 'online' as const, count: normalizedLines.length };
      } catch (err) {
        if (err instanceof ApiClientError && (err.status === 0 || err.status >= 500)) {
          const queued = await recordOrQueueSale({
            storeId: activeStoreId,
            externalId: manualClientRef.trim() || undefined,
            note: manualNote.trim() || undefined,
            lines: normalizedLines,
          });
          return { mode: 'offline' as const, deduplicated: queued.deduplicated };
        }
        throw err;
      }
    },
    onSuccess: (res) => {
      setPosError(null);
      setManualLines([{ sku: '', quantity: 1, unitPriceRaw: '150000' }]);
      setManualClientRef('');
      setManualNote('');
      if (res.mode === 'offline') {
        pushToast(res.deduplicated ? t('pos.duplicateBlocked') : t('pos.queuedOffline'));
      } else {
        pushToast(t('pos.syncedSuccess', { count: 1 }));
        refreshStoreData();
      }
    },
    onError: (err) => {
      setPosError(err instanceof Error ? err.message : t('errors.unexpectedError'));
    },
  });

  // ---- Tab 3: CSV Import preview & commit ----
  const csvMutation = useMutation({
    mutationFn: (dryRun: boolean) =>
      retailerApi.importSalesCsv(
        {
          storeId: activeStoreId,
          fileName: csvFileName.trim() || 'pos-sales.csv',
          content: csvContent,
          onError: csvOnError,
          dryRun,
        },
        freshIdemKey(dryRun ? 'pos-csv-preview' : 'pos-csv-commit'),
      ),
    onSuccess: (res, dryRun) => {
      setPosError(null);
      setCsvPreview(res);
      if (!dryRun) {
        const importedCount = res.successRows ?? res.validRows ?? res.totalRows - res.failedRows;
        pushToast(t('retailer.pos.csvCommittedToast', { count: importedCount }));
        refreshStoreData();
      }
    },
    onError: (err) => {
      if (err instanceof ApiClientError && err.code === 'SALE_IMPORT_DUPLICATE') {
        setPosError(t('retailer.pos.csvDuplicateBlocked'));
        return;
      }
      setPosError(err instanceof Error ? err.message : t('errors.unexpectedError'));
    },
  });

  // ---- Tab 4: External POS Sync batch ----
  const posSyncBatchMutation = useMutation({
    mutationFn: async () => {
      const parsed = JSON.parse(syncBatchJson) as Array<{
        externalId: string;
        soldAt?: string;
        note?: string;
        lines: Array<{ sku?: string; productId?: string; quantity: number; unitPrice: number }>;
      }>;
      return retailerApi.posSyncBatch(
        { storeId: activeStoreId, transactions: parsed },
        freshIdemKey('pos-batch'),
      );
    },
    onSuccess: (res) => {
      setPosError(null);
      setSyncResult(res);
      pushToast(t('pos.syncedSuccess', { count: res.created }));
      refreshStoreData();
    },
    onError: (err) => {
      setPosError(err instanceof Error ? err.message : t('errors.unexpectedError'));
    },
  });

  // ---- Append-only Sale Reversal ----
  const reverseMutation = useMutation({
    mutationFn: () => {
      if (!reversingSale) throw new Error('No sale selected');
      return retailerApi.reverseSale(
        reversingSale.id,
        reverseReason.trim(),
        freshIdemKey('pos-rev'),
      );
    },
    onSuccess: () => {
      setReversingSale(null);
      setReverseReason('');
      pushToast(t('retailer.pos.reverseSuccessToast'));
      refreshStoreData();
    },
    onError: (err) => {
      setPosError(err instanceof Error ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleDownloadCsvTemplate = () => {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cvc-pos-import-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCsvFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFileName(file.name);
    const text = await file.text();
    setCsvContent(text);
    setCsvPreview(null);
  };

  const scanMatchedStock = scanCode.trim()
    ? stockBySku.get(scanCode.trim().toUpperCase())
    : undefined;

  const handleScanSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeStoreId || !scanCode.trim() || scanMutation.isPending) return;
    scanMutation.mutate();
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeStoreId || manualSaleMutation.isPending) return;
    manualSaleMutation.mutate();
  };

  const scanPanel = (
    <Card className="space-y-4">
      <CardHeader title={t('retailer.pos.cameraTitle')} />
      <p className="text-xs text-muted">{t('retailer.pos.cameraHint')}</p>

      <div className="flex flex-wrap gap-2">
        {!cameraActive ? (
          <Button type="button" variant="secondary" icon="scan" onClick={() => void startCamera()}>
            {t('retailer.pos.startCameraAction')}
          </Button>
        ) : (
          <Button type="button" variant="secondary" onClick={stopCamera}>
            {t('retailer.pos.stopCameraAction')}
          </Button>
        )}
      </div>

      {cameraActive ? (
        <div className="overflow-hidden rounded-lg border border-line bg-black">
          <video ref={videoRef} autoPlay playsInline muted className="h-48 w-full object-cover" />
        </div>
      ) : null}

      {cameraDenied ? (
        <Notice variant="warning">{t('retailer.pos.cameraDeniedNotice')}</Notice>
      ) : null}

      <form onSubmit={handleScanSubmit} className="space-y-4" noValidate>
        {stores.length === 0 ? (
          <FormField label={t('pos.storeIdLabel')} required>
            {(props) => (
              <Input
                {...props}
                value={activeStoreId}
                onChange={(e) => setActiveStoreId(e.target.value)}
              />
            )}
          </FormField>
        ) : null}

        <FormField label={t('retailer.pos.scanCodeLabel')} required>
          {(props) => (
            <Input
              {...props}
              icon="scan"
              value={scanCode}
              onChange={(e) => setScanCode(e.target.value)}
              placeholder={t('retailer.pos.scanCodePlaceholder')}
              autoComplete="off"
            />
          )}
        </FormField>

        {scanMatchedStock ? (
          <div className="rounded-md border border-teal/30 bg-mint/40 px-3 py-2 text-xs font-semibold text-ink">
            {scanMatchedStock.name} ·{' '}
            {t('retailer.pos.stockCapLabel', { stock: scanMatchedStock.stock })}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t('pos.quantityLabel')} required>
            {(props) => (
              <Input
                {...props}
                type="number"
                min={1}
                max={scanMatchedStock ? Math.max(1, scanMatchedStock.stock) : 100_000}
                inputMode="numeric"
                value={scanQty}
                onChange={(e) => setScanQty(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
              />
            )}
          </FormField>

          <FormField label={`${t('pos.unitPriceLabel')} (${t('common.optional')})`}>
            {(props) => (
              <NumberInput
                {...props}
                currency={Currency.VND}
                value={scanUnitPriceRaw}
                onChange={setScanUnitPriceRaw}
              />
            )}
          </FormField>
        </div>

        <Button
          type="submit"
          size="lg"
          fullWidth
          icon="scan"
          disabled={
            !activeStoreId ||
            !scanCode.trim() ||
            scanMutation.isPending ||
            Boolean(isOnline && scanMatchedStock && scanMatchedStock.stock <= 0)
          }
          loading={scanMutation.isPending}
        >
          {t('retailer.pos.scanRecordAction')}
        </Button>
      </form>
    </Card>
  );

  const manualPanel = (
    <Card className="space-y-4">
      <CardHeader title={t('retailer.pos.manualLinesHeading')} />
      <form onSubmit={handleManualSubmit} className="space-y-4" noValidate>
        {stores.length === 0 ? (
          <FormField label={t('pos.storeIdLabel')} required>
            {(props) => (
              <Input
                {...props}
                value={activeStoreId}
                onChange={(e) => setActiveStoreId(e.target.value)}
              />
            )}
          </FormField>
        ) : null}

        {stockBySku.size > 0 ? (
          <FormField label={t('retailer.pos.selectStockProductLabel')}>
            {(props) => (
              <Select
                {...props}
                value=""
                onChange={(e) => {
                  const chosenSku = e.target.value;
                  if (!chosenSku) return;
                  setManualLines((prev) => {
                    const copy = [...prev];
                    if (copy.length === 1 && !copy[0].sku) {
                      copy[0] = { ...copy[0], sku: chosenSku };
                      return copy;
                    }
                    return [...copy, { sku: chosenSku, quantity: 1, unitPriceRaw: '150000' }];
                  });
                }}
                options={[
                  { value: '', label: `— ${t('retailer.pos.selectStockProductLabel')} —` },
                  ...[...stockBySku.entries()].map(([sku, info]) => ({
                    value: sku,
                    label: `${sku} · ${info.name} (${info.stock})`,
                  })),
                ]}
              />
            )}
          </FormField>
        ) : null}

        <div className="space-y-3">
          {manualLines.map((line, index) => {
            const stockInfo = line.sku.trim()
              ? stockBySku.get(line.sku.trim().toUpperCase())
              : undefined;
            return (
              <div
                key={index}
                className="grid grid-cols-1 items-end gap-3 rounded-md border border-line p-3 sm:grid-cols-12"
              >
                <div className="sm:col-span-5">
                  <FormField
                    label={t('pos.skuLabel')}
                    required
                    hint={
                      stockInfo
                        ? t('retailer.pos.stockCapLabel', { stock: stockInfo.stock })
                        : undefined
                    }
                  >
                    {(props) => (
                      <Input
                        {...props}
                        value={line.sku}
                        onChange={(e) =>
                          setManualLines((prev) =>
                            prev.map((row, idx) =>
                              idx === index ? { ...row, sku: e.target.value } : row,
                            ),
                          )
                        }
                      />
                    )}
                  </FormField>
                </div>

                <div className="sm:col-span-3">
                  <FormField label={t('pos.quantityLabel')} required>
                    {(props) => (
                      <Input
                        {...props}
                        type="number"
                        min={1}
                        max={stockInfo ? Math.max(1, stockInfo.stock) : 100_000}
                        inputMode="numeric"
                        value={line.quantity}
                        onChange={(e) =>
                          setManualLines((prev) =>
                            prev.map((row, idx) =>
                              idx === index
                                ? {
                                    ...row,
                                    quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                                  }
                                : row,
                            ),
                          )
                        }
                      />
                    )}
                  </FormField>
                </div>

                <div className="sm:col-span-3">
                  <FormField label={t('pos.unitPriceLabel')} required>
                    {(props) => (
                      <NumberInput
                        {...props}
                        currency={Currency.VND}
                        value={line.unitPriceRaw}
                        onChange={(val) =>
                          setManualLines((prev) =>
                            prev.map((row, idx) =>
                              idx === index ? { ...row, unitPriceRaw: val } : row,
                            ),
                          )
                        }
                      />
                    )}
                  </FormField>
                </div>

                <div className="sm:col-span-1">
                  {manualLines.length > 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setManualLines((prev) => prev.filter((_, idx) => idx !== index))
                      }
                    >
                      ×
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          icon="plus"
          onClick={() =>
            setManualLines((prev) => [...prev, { sku: '', quantity: 1, unitPriceRaw: '150000' }])
          }
        >
          {t('retailer.pos.addLineAction')}
        </Button>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label={t('retailer.pos.clientRefLabel')}>
            {(props) => (
              <Input
                {...props}
                value={manualClientRef}
                onChange={(e) => setManualClientRef(e.target.value)}
              />
            )}
          </FormField>
          <FormField label={t('pos.noteLabel')}>
            {(props) => (
              <Input
                {...props}
                value={manualNote}
                onChange={(e) => setManualNote(e.target.value)}
              />
            )}
          </FormField>
        </div>

        <Button
          type="submit"
          size="lg"
          fullWidth
          icon="check"
          disabled={!activeStoreId || manualSaleMutation.isPending}
          loading={manualSaleMutation.isPending}
        >
          {t('pos.recordSale')}
        </Button>
      </form>
    </Card>
  );

  const csvPanel = (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardHeader title={t('retailer.pos.tabCsv')} />
        <Button type="button" size="sm" variant="secondary" onClick={handleDownloadCsvTemplate}>
          {t('retailer.pos.csvTemplateAction')}
        </Button>
      </div>

      <FormField label={t('retailer.pos.csvFileLabel')}>
        {(props) => (
          <Input
            {...props}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void handleCsvFileSelected(e)}
          />
        )}
      </FormField>

      <FormField label={t('retailer.pos.csvContentLabel')} required>
        {(props) => (
          <Textarea
            {...props}
            rows={5}
            value={csvContent}
            onChange={(e) => {
              setCsvContent(e.target.value);
              setCsvPreview(null);
            }}
            placeholder={SAMPLE_CSV}
          />
        )}
      </FormField>

      <FormField label={t('retailer.pos.csvOnErrorLabel')}>
        {(props) => (
          <Select
            {...props}
            value={csvOnError}
            onChange={(e) => setCsvOnError(e.target.value as 'abort' | 'skip')}
            options={[
              { value: 'abort', label: t('retailer.pos.csvAbortOnError') },
              { value: 'skip', label: t('retailer.pos.csvSkipOnError') },
            ]}
          />
        )}
      </FormField>

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={!activeStoreId || !csvContent.trim() || csvMutation.isPending}
          loading={csvMutation.isPending}
          onClick={() => csvMutation.mutate(true)}
        >
          {t('retailer.pos.csvPreviewAction')}
        </Button>
        <Button
          type="button"
          disabled={
            !activeStoreId ||
            !csvContent.trim() ||
            csvMutation.isPending ||
            (csvPreview !== null && csvOnError === 'abort' && csvPreview.failedRows > 0)
          }
          loading={csvMutation.isPending}
          onClick={() => csvMutation.mutate(false)}
        >
          {t('retailer.pos.csvCommitAction')}
        </Button>
      </div>

      {csvPreview ? (
        <div className="space-y-3 rounded-md border border-line bg-surface-alt/40 p-4 text-xs">
          <div className="font-bold text-ink">
            {t('retailer.pos.csvPreviewSummary', {
              total: csvPreview.totalRows,
              valid:
                csvPreview.validRows ??
                csvPreview.successRows ??
                csvPreview.totalRows - csvPreview.failedRows,
              failed: csvPreview.failedRows,
            })}
          </div>

          {csvPreview.errors.length > 0 ? (
            <div className="space-y-2">
              <div className="font-bold text-red-700">
                {t('retailer.pos.csvErrorsHeading', { count: csvPreview.errors.length })}
              </div>
              <ul className="list-disc space-y-1 pl-5 text-red-700">
                {csvPreview.errors.map((err, idx) => (
                  <li key={idx}>
                    Row {err.row}
                    {err.sku ? ` (${err.sku})` : ''}: {err.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );

  const syncPanel = (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardHeader title={t('pos.outboxTitle')} />
          {outboxItems.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              icon="refresh"
              loading={syncing}
              onClick={() => void syncNow()}
            >
              {syncing ? t('pos.syncing') : t('pos.syncNow')}
            </Button>
          ) : null}
        </div>
        {outboxItems.length === 0 ? (
          <EmptyState title={t('pos.outboxEmpty')} icon="check" />
        ) : (
          <Table
            rowKey={(r) => r.key}
            rows={outboxItems}
            columns={[
              {
                key: 'ref',
                header: 'Ref',
                render: (r) => <span className="font-mono">{r.externalId}</span>,
              },
              {
                key: 'sku',
                header: 'SKU',
                render: (r) =>
                  r.lines.map((l) => `${l.sku ?? l.productId} × ${l.quantity}`).join(', '),
              },
              {
                key: 'total',
                header: 'Total',
                align: 'right',
                render: (r) => {
                  const sum = r.lines.reduce((acc, l) => acc + l.quantity * l.unitPrice, 0);
                  return formatMoney(sum, Currency.VND, i18n.language);
                },
              },
              {
                key: 'soldAt',
                header: 'Time',
                render: (r) => formatDateTime(r.soldAt, i18n.language),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => (
                  <div>
                    <StatusBadge status={r.status} />
                    {r.lastError ? (
                      <div className="mt-0.5 text-[11px] text-red-700">{r.lastError}</div>
                    ) : null}
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>

      <Card className="space-y-4">
        <CardHeader title={t('retailer.pos.syncBatchLabel')} />
        <FormField label="JSON">
          {(props) => (
            <Textarea
              {...props}
              rows={4}
              value={syncBatchJson}
              onChange={(e) => setSyncBatchJson(e.target.value)}
              placeholder='[{"externalId":"EXT-001","lines":[{"sku":"CVC-001","quantity":1,"unitPrice":150000}]}]'
            />
          )}
        </FormField>
        <Button
          type="button"
          variant="secondary"
          disabled={!activeStoreId || !syncBatchJson.trim() || posSyncBatchMutation.isPending}
          loading={posSyncBatchMutation.isPending}
          onClick={() => posSyncBatchMutation.mutate()}
        >
          {t('retailer.pos.syncBatchAction')}
        </Button>

        {syncResult ? (
          <div className="rounded-md border border-line bg-surface-alt/40 p-3 text-xs">
            Created: <strong>{syncResult.created}</strong> · Skipped:{' '}
            <strong>{syncResult.skipped}</strong> · Failed: <strong>{syncResult.failed}</strong>
          </div>
        ) : null}
      </Card>
    </div>
  );

  const recentSales = recentSalesQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('pos.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('pos.subtitle')}</p>
        </div>
        <Badge tone={isOnline ? 'teal' : 'orange'}>
          {isOnline ? t('common.online') : t('common.offline')}
        </Badge>
      </div>

      <StoreSelectorBar
        stores={stores}
        activeStoreId={activeStoreId}
        onSelectStore={setActiveStoreId}
      />

      {posError ? <Notice variant="danger">{posError}</Notice> : null}

      <Tabs
        value={activeTab}
        onChange={(v) => {
          setPosError(null);
          setActiveTab(v as 'scan' | 'manual' | 'csv' | 'sync');
        }}
        items={[
          { key: 'scan', label: t('retailer.pos.tabScan'), content: scanPanel },
          { key: 'manual', label: t('retailer.pos.tabManual'), content: manualPanel },
          { key: 'csv', label: t('retailer.pos.tabCsv'), content: csvPanel },
          {
            key: 'sync',
            label: `${t('retailer.pos.tabSync')}${outboxItems.length > 0 ? ` (${outboxItems.length})` : ''}`,
            content: syncPanel,
          },
        ]}
      />

      {isOnline && activeStoreId ? (
        <Card className="space-y-4">
          <CardHeader title={t('retailer.pos.recentSalesHeading')} />
          {recentSales.length === 0 ? (
            <EmptyState title={t('retailer.pos.recentSalesEmpty')} />
          ) : (
            <Table
              rowKey={(r) => r.id}
              rows={recentSales}
              columns={[
                {
                  key: 'no',
                  header: 'No.',
                  render: (r) => <span className="font-mono font-bold">{r.saleNo ?? r.id}</span>,
                },
                {
                  key: 'lines',
                  header: 'SKU',
                  render: (r) =>
                    r.lines
                      .map((l) => `${l.sku ?? l.product?.sku ?? l.productId} × ${l.quantity}`)
                      .join(', '),
                },
                {
                  key: 'source',
                  header: 'Source',
                  render: (r) => <Badge tone="gray">{r.source}</Badge>,
                },
                {
                  key: 'amount',
                  header: 'Total',
                  align: 'right',
                  render: (r) =>
                    formatMoney(Number(r.totalAmount), r.currency || Currency.VND, i18n.language),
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
                  render: (r) =>
                    r.kind === 'SALE' && r.status === 'COMPLETED' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setReversingSale(r);
                          setReverseReason('');
                        }}
                      >
                        {t('retailer.pos.reverseAction')}
                      </Button>
                    ) : null,
                },
              ]}
            />
          )}
        </Card>
      ) : null}

      <Modal
        open={Boolean(reversingSale)}
        onClose={() => setReversingSale(null)}
        title={t('retailer.pos.reverseModalTitle', { saleNo: reversingSale?.saleNo ?? '' })}
      >
        <div className="space-y-4">
          <FormField label={t('retailer.pos.reverseReasonLabel')} required>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
              />
            )}
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setReversingSale(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={reverseReason.trim().length < 3 || reverseMutation.isPending}
              loading={reverseMutation.isPending}
              onClick={() => reverseMutation.mutate()}
            >
              {t('retailer.pos.reverseAction')}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
