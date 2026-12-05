import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';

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
  Notice,
  Select,
  StatusBadge,
  Stepper,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { DealRoomWorkspace } from '@/features/buyer/components/DealRoomWorkspace';
import { ApiClientError } from '@/lib/api-client';
import { type UploadedFileResult, uploadPlatformFile } from '@/lib/files-upload';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import { supplierApi } from '../api';

export default function SupplierOrderDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'deal-room' | 'samples' | 'contract' | 'production' | 'shipments'>(
    'deal-room',
  );
  const [pageError, setPageError] = useState<string | null>(null);

  // Sample actions state
  const [samplePhoto, setSamplePhoto] = useState<UploadedFileResult | null>(null);
  const [sampleNote, setSampleNote] = useState('');
  const [sampleCarrier, setSampleCarrier] = useState('');
  const [sampleTrackingNo, setSampleTrackingNo] = useState('');
  const [sampleTrackingUrl, setSampleTrackingUrl] = useState('');
  const [sampleStopType, setSampleStopType] = useState<
    'PICKED_UP' | 'IN_TRANSIT' | 'CUSTOMS' | 'DELIVERED' | 'OTHER'
  >('IN_TRANSIT');
  const [sampleStopDesc, setSampleStopDesc] = useState('');
  const [sampleStopLoc, setSampleStopLoc] = useState('');

  // Production report state
  const [prodFiles, setProdFiles] = useState<UploadedFileResult[]>([]);
  const [prodNote, setProdNote] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  // Shipment state
  const [shipCarrier, setShipCarrier] = useState('');
  const [shipTrackingNo, setShipTrackingNo] = useState('');
  const [shipTrackingUrl, setShipTrackingUrl] = useState('');
  const [shipExpectedAt, setShipExpectedAt] = useState('');
  const [shipProof, setShipProof] = useState<UploadedFileResult | null>(null);
  const [shipStopType, setShipStopType] = useState('IN_TRANSIT');
  const [shipStopDesc, setShipStopDesc] = useState('');
  const [shipStopLoc, setShipStopLoc] = useState('');

  const orderQuery = useQuery({
    queryKey: ['supplier', 'order', id],
    queryFn: ({ signal }) => supplierApi.getOrderDetail(id, signal),
    enabled: Boolean(id),
  });

  const order = orderQuery.data;

  const contractsQuery = useQuery({
    queryKey: ['supplier', 'order-contracts', id],
    queryFn: ({ signal }) => supplierApi.listOrderContracts(id, signal),
    enabled: Boolean(id),
  });

  const prodReportsQuery = useQuery({
    queryKey: ['supplier', 'production-reports', id],
    queryFn: ({ signal }) => supplierApi.listProductionReports(id, signal),
    enabled: Boolean(id),
  });

  const presetsQuery = useQuery({
    queryKey: ['supplier', 'shipping-presets'],
    queryFn: ({ signal }) => supplierApi.getShippingPresets(signal),
  });

  useRealtimeSubscription({
    onEvent: (event) => {
      if (event.startsWith('order.') || event === 'notification.new') {
        void orderQuery.refetch();
        void prodReportsQuery.refetch();
        void contractsQuery.refetch();
      }
    },
  });

  const refreshOrder = () => {
    void queryClient.invalidateQueries({ queryKey: ['supplier', 'order', id] });
    void queryClient.invalidateQueries({ queryKey: ['supplier', 'orders'] });
    void queryClient.invalidateQueries({ queryKey: ['supplier', 'production-reports', id] });
    void queryClient.invalidateQueries({ queryKey: ['supplier', 'order-contracts', id] });
  };

  // ---- Sample mutations ----
  const uploadSampleMutation = useMutation({
    mutationFn: (sampleId: string) =>
      supplierApi.uploadSampleMedia(sampleId, {
        fileObjectId: samplePhoto?.fileId,
        note: sampleNote.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setSamplePhoto(null);
      setSampleNote('');
      refreshOrder();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const shipSampleMutation = useMutation({
    mutationFn: (sampleId: string) =>
      supplierApi.shipSample(sampleId, {
        carrier: sampleCarrier.trim(),
        trackingNo: sampleTrackingNo.trim(),
        trackingUrl: sampleTrackingUrl.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setSampleTrackingNo('');
      setSampleTrackingUrl('');
      refreshOrder();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const addSampleStopMutation = useMutation({
    mutationFn: (sampleId: string) =>
      supplierApi.addSampleStop(sampleId, {
        type: sampleStopType,
        description: sampleStopDesc.trim(),
        location: sampleStopLoc.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setSampleStopDesc('');
      setSampleStopLoc('');
      refreshOrder();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  // ---- Production mutations ----
  const submitReportMutation = useMutation({
    mutationFn: () =>
      supplierApi.submitProductionReport(id, {
        fileObjectIds: prodFiles.map((f) => f.fileId),
        note: prodNote.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setProdFiles([]);
      setProdNote('');
      pushToast(t('supplier.orders.reportSavedToast'));
      refreshOrder();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const markReadyMutation = useMutation({
    mutationFn: () =>
      supplierApi.markOrderReadyToShip(id, {
        fileObjectIds: prodFiles.map((f) => f.fileId),
        note: prodNote.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setProdFiles([]);
      setProdNote('');
      pushToast(t('supplier.orders.readySavedToast'));
      refreshOrder();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  // ---- Shipment mutations ----
  const createShipmentMutation = useMutation({
    mutationFn: () =>
      supplierApi.createShipment(id, {
        carrier: shipCarrier.trim(),
        trackingNo: shipTrackingNo.trim(),
        trackingUrl: shipTrackingUrl.trim() || undefined,
        expectedAt: shipExpectedAt
          ? new Date(`${shipExpectedAt}T12:00:00Z`).toISOString()
          : undefined,
        proofFileObjectId: shipProof?.fileId,
      }),
    onSuccess: () => {
      setPageError(null);
      setShipTrackingNo('');
      setShipTrackingUrl('');
      setShipProof(null);
      pushToast(t('supplier.orders.shipmentSavedToast'));
      refreshOrder();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const addShipStopMutation = useMutation({
    mutationFn: (shipmentId: string) =>
      supplierApi.addShipmentStop(shipmentId, {
        type: shipStopType,
        description: shipStopDesc.trim(),
        location: shipStopLoc.trim() || undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setShipStopDesc('');
      setShipStopLoc('');
      pushToast(t('supplier.orders.shipmentSavedToast'));
      refreshOrder();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const handleUploadSampleFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const uploaded = await uploadPlatformFile(file, 'product_image');
      setSamplePhoto(uploaded);
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleUploadProdFiles = async (files: File[]) => {
    setUploadPct(10);
    try {
      const uploaded: UploadedFileResult[] = [];
      for (const file of files) {
        const res = await uploadPlatformFile(file, 'general', (pct) => setUploadPct(pct));
        uploaded.push(res);
      }
      setProdFiles((prev) => [...prev, ...uploaded]);
      setUploadPct(null);
    } catch (err) {
      setUploadPct(null);
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleUploadShipProof = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const uploaded = await uploadPlatformFile(file, 'shipping_proof');
      setShipProof(uploaded);
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleDownloadContract = async (contractId: string) => {
    try {
      const { url } = await supplierApi.getContractDocumentUrl(contractId);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  const handleUploadSignedContract = async (contractId: string, files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const uploaded = await uploadPlatformFile(file, 'general');
      await supplierApi.uploadSignedContractPdf(contractId, { fileId: uploaded.fileId });
      pushToast(t('retailer.store.signedUploadedToast'));
      refreshOrder();
    } catch (err) {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    }
  };

  // F45 DoD: Strict step gating! Action forms ONLY render at the valid order/sample step.
  const canActOnSamples = order?.status === 'NEGOTIATING' || order?.status === 'SAMPLING';
  const canReportProduction = order?.status === 'PRODUCTION' || order?.status === 'QC';
  const canMarkProductionReady =
    order?.status === 'PRODUCTION' &&
    ((order.allowedTransitions?.length ?? 0) === 0 ||
      Boolean(order.allowedTransitions?.includes('QC')));
  const canManageShipments =
    order?.status === 'QC' || order?.status === 'FINAL_PAYMENT' || order?.status === 'SHIPPING';

  const dealRoomPanel = order?.dealRoomId ? (
    <DealRoomWorkspace roomId={order.dealRoomId} orderCurrency={order.currency} />
  ) : (
    <EmptyState title={t('common.noResults')} />
  );

  const samplesPanel = order ? (
    <div className="space-y-4">
      {!canActOnSamples ? (
        <Notice variant="info">{t('supplier.orders.stepLockedHint')}</Notice>
      ) : null}

      {order.samples.length === 0 ? (
        <EmptyState title={t('common.noResults')} />
      ) : (
        order.samples.map((sample) => {
          const canUpload =
            canActOnSamples && ['REQUESTED', 'REVISION_REQUESTED'].includes(sample.status);
          const canShip =
            canActOnSamples &&
            ['REQUESTED', 'UPLOADED', 'REVISION_REQUESTED'].includes(sample.status);
          const canAddStop =
            canActOnSamples && ['SENT', 'SHIPPED', 'IN_TRANSIT'].includes(sample.status);

          return (
            <Card key={sample.id} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-bold text-ink">Sample #{sample.id.slice(-6)}</div>
                <StatusBadge status={sample.status} />
              </div>

              {sample.note ? <p className="text-xs text-muted">{sample.note}</p> : null}

              {canUpload ? (
                <div className="space-y-3 rounded-md border border-line p-3">
                  <h4 className="text-xs font-extrabold text-ink">
                    {t('supplier.orders.sampleUploadHeading')}
                  </h4>
                  <FileUpload
                    label={t('supplier.orders.sampleUploadHeading')}
                    accept="image/jpeg,image/png,image/webp"
                    onSelectFile={(file) => void handleUploadSampleFile([file])}
                  />
                  <FormField label={t('supplier.orders.sampleNoteLabel')}>
                    {(props) => (
                      <Input
                        {...props}
                        value={sampleNote}
                        onChange={(e) => setSampleNote(e.target.value)}
                      />
                    )}
                  </FormField>
                  <Button
                    size="sm"
                    disabled={!samplePhoto || uploadSampleMutation.isPending}
                    loading={uploadSampleMutation.isPending}
                    onClick={() => uploadSampleMutation.mutate(sample.id)}
                  >
                    {t('supplier.orders.sampleUploadAction')}
                  </Button>
                </div>
              ) : null}

              {canShip ? (
                <div className="space-y-3 rounded-md border border-line p-3">
                  <h4 className="text-xs font-extrabold text-ink">
                    {t('supplier.orders.sampleShipHeading')}
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <FormField label={t('supplier.orders.carrierLabel')} required>
                      {(props) => (
                        <Input
                          {...props}
                          value={sampleCarrier}
                          onChange={(e) => setSampleCarrier(e.target.value)}
                          placeholder="SF Express / DHL"
                        />
                      )}
                    </FormField>
                    <FormField label={t('supplier.orders.trackingNoLabel')} required>
                      {(props) => (
                        <Input
                          {...props}
                          value={sampleTrackingNo}
                          onChange={(e) => setSampleTrackingNo(e.target.value)}
                        />
                      )}
                    </FormField>
                    <FormField label={t('supplier.orders.trackingUrlLabel')}>
                      {(props) => (
                        <Input
                          {...props}
                          value={sampleTrackingUrl}
                          onChange={(e) => setSampleTrackingUrl(e.target.value)}
                        />
                      )}
                    </FormField>
                  </div>
                  <Button
                    size="sm"
                    disabled={
                      !sampleCarrier.trim() ||
                      !sampleTrackingNo.trim() ||
                      shipSampleMutation.isPending
                    }
                    loading={shipSampleMutation.isPending}
                    onClick={() => shipSampleMutation.mutate(sample.id)}
                  >
                    {t('supplier.orders.createShipmentAction')}
                  </Button>
                </div>
              ) : null}

              {canAddStop ? (
                <div className="space-y-3 rounded-md border border-line p-3">
                  <h4 className="text-xs font-extrabold text-ink">
                    {t('supplier.orders.sampleStopHeading')}
                  </h4>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <FormField label={t('supplier.orders.stopTypeLabel')}>
                      {(props) => (
                        <Select
                          {...props}
                          value={sampleStopType}
                          onChange={(e) =>
                            setSampleStopType(
                              e.target.value as
                                'PICKED_UP' | 'IN_TRANSIT' | 'CUSTOMS' | 'DELIVERED' | 'OTHER',
                            )
                          }
                          options={[
                            { value: 'PICKED_UP', label: 'PICKED_UP' },
                            { value: 'IN_TRANSIT', label: 'IN_TRANSIT' },
                            { value: 'CUSTOMS', label: 'CUSTOMS' },
                            { value: 'DELIVERED', label: 'DELIVERED' },
                            { value: 'OTHER', label: 'OTHER' },
                          ]}
                        />
                      )}
                    </FormField>
                    <FormField label={t('supplier.orders.stopDescLabel')} required>
                      {(props) => (
                        <Input
                          {...props}
                          value={sampleStopDesc}
                          onChange={(e) => setSampleStopDesc(e.target.value)}
                        />
                      )}
                    </FormField>
                    <FormField label={t('supplier.orders.stopLocationLabel')}>
                      {(props) => (
                        <Input
                          {...props}
                          value={sampleStopLoc}
                          onChange={(e) => setSampleStopLoc(e.target.value)}
                        />
                      )}
                    </FormField>
                  </div>
                  <Button
                    size="sm"
                    disabled={!sampleStopDesc.trim() || addSampleStopMutation.isPending}
                    loading={addSampleStopMutation.isPending}
                    onClick={() => addSampleStopMutation.mutate(sample.id)}
                  >
                    {t('supplier.orders.addStopAction')}
                  </Button>
                </div>
              ) : null}
            </Card>
          );
        })
      )}
    </div>
  ) : null;

  const contractPanel = (
    <div className="space-y-4">
      {(contractsQuery.data?.items ?? []).length === 0 ? (
        <EmptyState title={t('common.noResults')} />
      ) : (
        (contractsQuery.data?.items ?? []).map((ct) => {
          const canSignContract =
            order?.status === 'CONTRACT' &&
            ['PENDING_SIGNATURE', 'PARTIALLY_SIGNED'].includes(ct.status);
          return (
            <Card key={ct.id} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-bold text-ink">{ct.providerRef ?? ct.id}</span>
                <StatusBadge status={ct.status} />
              </div>

              <div className="flex flex-wrap gap-2">
                {ct.hasDocument ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleDownloadContract(ct.id)}
                  >
                    {t('retailer.store.downloadUnsignedPdf')}
                  </Button>
                ) : null}
              </div>

              {canSignContract ? (
                <FormField label={t('retailer.store.uploadSignedPdfLabel')}>
                  {() => (
                    <FileUpload
                      label={t('retailer.store.uploadSignedPdfLabel')}
                      accept="application/pdf"
                      onSelectFile={(file) => void handleUploadSignedContract(ct.id, [file])}
                    />
                  )}
                </FormField>
              ) : null}
            </Card>
          );
        })
      )}
    </div>
  );

  const productionPanel = (
    <div className="space-y-4">
      {!canReportProduction ? (
        <Notice variant="info">{t('supplier.orders.stepLockedHint')}</Notice>
      ) : (
        <Card className="space-y-4">
          <CardHeader title={t('supplier.orders.productionHeading')} />
          <FormField label={t('supplier.orders.productionMediaLabel')} required>
            {() => (
              <div className="space-y-2">
                <FileUpload
                  label={t('supplier.orders.productionMediaLabel')}
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                  progress={uploadPct}
                  onSelectFile={(file) => void handleUploadProdFiles([file])}
                />
                {prodFiles.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {prodFiles.map((f) => (
                      <Badge key={f.fileId} tone="teal">
                        {f.name}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </FormField>

          <FormField label={t('supplier.orders.productionNoteLabel')}>
            {(props) => (
              <Textarea
                {...props}
                rows={3}
                value={prodNote}
                onChange={(e) => setProdNote(e.target.value)}
              />
            )}
          </FormField>

          <div className="flex flex-wrap gap-2.5">
            <Button
              variant="secondary"
              disabled={prodFiles.length === 0 || submitReportMutation.isPending}
              loading={submitReportMutation.isPending}
              onClick={() => submitReportMutation.mutate()}
            >
              {t('supplier.orders.submitReportAction')}
            </Button>

            {canMarkProductionReady ? (
              <Button
                disabled={markReadyMutation.isPending}
                loading={markReadyMutation.isPending}
                onClick={() => markReadyMutation.mutate()}
              >
                {t('supplier.orders.markReadyAction')}
              </Button>
            ) : null}
          </div>

          {canMarkProductionReady ? (
            <p className="text-xs text-muted">{t('supplier.orders.readyToShipHint')}</p>
          ) : null}
        </Card>
      )}

      {(prodReportsQuery.data?.items ?? []).map((rep) => (
        <Card key={rep.id} className="space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-ink">
              {formatDateTime(rep.createdAt, i18n.language)}
            </span>
            {rep.ready ? (
              <Badge tone="teal">READY FOR QC</Badge>
            ) : (
              <Badge tone="gray">PROGRESS</Badge>
            )}
          </div>
          {rep.note ? <p className="text-ink">{rep.note}</p> : null}
          <div className="flex flex-wrap gap-1.5">
            {rep.media.map((m) => (
              <Badge key={m.id} tone="blue">
                {m.kind}
              </Badge>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );

  const shipmentsPanel = order ? (
    <div className="space-y-4">
      {!canManageShipments ? (
        <Notice variant="info">{t('supplier.orders.stepLockedHint')}</Notice>
      ) : (
        <Card className="space-y-4">
          <CardHeader title={t('supplier.orders.shipmentCreateHeading')} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField label={t('supplier.orders.carrierLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  list="carrier-presets"
                  value={shipCarrier}
                  onChange={(e) => setShipCarrier(e.target.value)}
                />
              )}
            </FormField>
            <datalist id="carrier-presets">
              {(presetsQuery.data?.carriers ?? []).map((c) => (
                <option key={c.code} value={c.name} />
              ))}
            </datalist>

            <FormField label={t('supplier.orders.trackingNoLabel')} required>
              {(props) => (
                <Input
                  {...props}
                  value={shipTrackingNo}
                  onChange={(e) => setShipTrackingNo(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.orders.trackingUrlLabel')}>
              {(props) => (
                <Input
                  {...props}
                  value={shipTrackingUrl}
                  onChange={(e) => setShipTrackingUrl(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.orders.expectedAtLabel')}>
              {(props) => (
                <Input
                  {...props}
                  type="date"
                  value={shipExpectedAt}
                  onChange={(e) => setShipExpectedAt(e.target.value)}
                />
              )}
            </FormField>

            <FormField label={t('supplier.orders.proofFileLabel')} fullWidth>
              {() => (
                <FileUpload
                  label={t('supplier.orders.proofFileLabel')}
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onSelectFile={(file) => void handleUploadShipProof([file])}
                />
              )}
            </FormField>
          </div>

          <Button
            disabled={
              !shipCarrier.trim() || !shipTrackingNo.trim() || createShipmentMutation.isPending
            }
            loading={createShipmentMutation.isPending}
            onClick={() => createShipmentMutation.mutate()}
          >
            {t('supplier.orders.createShipmentAction')}
          </Button>
        </Card>
      )}

      {order.shipments.map((sh) => {
        const timeline =
          (
            sh as unknown as {
              timeline?: Array<{
                id: string;
                type: string;
                description: string;
                location: string | null;
                occurredAt: string;
              }>;
            }
          ).timeline ??
          sh.stops ??
          [];
        return (
          <Card key={sh.id} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-bold text-ink">
                  {sh.carrier} · <span className="font-mono">{sh.trackingNo}</span>
                </div>
              </div>
              <StatusBadge status={sh.status} />
            </div>

            {timeline.length > 0 ? (
              <ul className="space-y-1.5 border-l-2 border-teal pl-3 text-xs">
                {timeline.map((st) => (
                  <li key={st.id}>
                    <strong>{st.type}</strong> — {st.description}
                    {st.location ? ` (${st.location})` : ''} ·{' '}
                    <span className="text-muted">
                      {formatDateTime(st.occurredAt, i18n.language)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            {canManageShipments && sh.status !== 'DELIVERED' && sh.status !== 'RETURNED' ? (
              <div className="space-y-3 border-t border-line pt-3">
                <h4 className="text-xs font-extrabold text-ink">
                  {t('supplier.orders.addStopHeading')}
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <FormField label={t('supplier.orders.stopTypeLabel')}>
                    {(props) => (
                      <Select
                        {...props}
                        value={shipStopType}
                        onChange={(e) => setShipStopType(e.target.value)}
                        options={[
                          ...(presetsQuery.data?.shippingStops ?? []).map((s) => ({
                            value: s.code,
                            label: `${s.code} — ${s.label}`,
                          })),
                          { value: 'OTHER', label: 'OTHER' },
                        ]}
                      />
                    )}
                  </FormField>
                  <FormField label={t('supplier.orders.stopDescLabel')} required>
                    {(props) => (
                      <Input
                        {...props}
                        value={shipStopDesc}
                        onChange={(e) => setShipStopDesc(e.target.value)}
                      />
                    )}
                  </FormField>
                  <FormField label={t('supplier.orders.stopLocationLabel')}>
                    {(props) => (
                      <Input
                        {...props}
                        value={shipStopLoc}
                        onChange={(e) => setShipStopLoc(e.target.value)}
                      />
                    )}
                  </FormField>
                </div>
                <Button
                  size="sm"
                  disabled={!shipStopDesc.trim() || addShipStopMutation.isPending}
                  loading={addShipStopMutation.isPending}
                  onClick={() => addShipStopMutation.mutate(sh.id)}
                >
                  {t('supplier.orders.addStopAction')}
                </Button>
              </div>
            ) : null}
          </Card>
        );
      })}
    </div>
  ) : null;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/app/supplier/orders" className="text-xs font-bold text-teal hover:underline">
          ← {t('supplier.orders.detailBack')}
        </Link>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <AsyncStateView
        isLoading={orderQuery.isLoading}
        error={orderQuery.error}
        onRetry={() => void orderQuery.refetch()}
      >
        {order ? (
          <div className="space-y-6">
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="font-mono text-2xl font-extrabold text-ink">{order.orderNo}</h1>
                  <p className="mt-0.5 text-xs text-muted">
                    {formatMoney(
                      Number(order.totalAmount),
                      order.currency === 'CNY' ? Currency.CNY : Currency.VND,
                      i18n.language,
                    )}
                  </p>
                </div>
                <StatusBadge status={order.status} />
              </div>

              {order.stepper?.length > 0 ? (
                <Stepper
                  ariaLabel={t('supplier.orders.title')}
                  steps={order.stepper.map((st) => ({
                    key: st.key,
                    label: st.label,
                    state:
                      st.state === 'done' ? 'done' : st.state === 'current' ? 'current' : 'pending',
                  }))}
                />
              ) : null}
            </Card>

            <Tabs
              value={tab}
              onChange={(v) =>
                setTab(v as 'deal-room' | 'samples' | 'contract' | 'production' | 'shipments')
              }
              items={[
                {
                  key: 'deal-room',
                  label: t('supplier.orders.tabDealRoom'),
                  content: dealRoomPanel,
                },
                {
                  key: 'samples',
                  label: t('supplier.orders.tabSamples'),
                  content: samplesPanel,
                },
                {
                  key: 'contract',
                  label: t('supplier.orders.tabContract'),
                  content: contractPanel,
                },
                {
                  key: 'production',
                  label: t('supplier.orders.tabProduction'),
                  content: productionPanel,
                },
                {
                  key: 'shipments',
                  label: t('supplier.orders.tabShipments'),
                  content: shipmentsPanel,
                },
              ]}
            />
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
