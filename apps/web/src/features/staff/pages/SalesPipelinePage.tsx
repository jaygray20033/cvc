import { Currency } from '@cvc/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Drawer,
  EmptyState,
  FormField,
  Input,
  Notice,
  NumberInput,
  Select,
  StatusBadge,
  Switch,
  Table,
  Tabs,
  Textarea,
  useToast,
} from '@/components/ui';
import { DealRoomWorkspace } from '@/features/buyer/components/DealRoomWorkspace';
import { SupplierInvitation } from '@/features/deal-room/SupplierInvitation';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';

import { staffApi } from '../api';
import { vnIntakeApi } from '../vn-intake-api';

export default function SalesPipelinePage({
  defaultTab = 'pipeline',
}: {
  defaultTab?: 'pipeline' | 'orders' | 'campaigns' | 'logistics';
}) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const tab =
    (searchParams.get('tab') as 'pipeline' | 'orders' | 'campaigns' | 'logistics') ?? defaultTab;
  const setTab = (next: string) => {
    const sp = new URLSearchParams(searchParams);
    sp.set('tab', next);
    setSearchParams(sp, { replace: true });
  };

  // F47 DoD: Sales defaults to seeing assigned scope!
  const navigate = useNavigate();
  const assignedOnly = searchParams.get('assignedOnly') !== 'false';
  const setAssignedOnly = (value: boolean) => {
    const next = new URLSearchParams(searchParams);
    next.set('assignedOnly', String(value));
    setSearchParams(next, { replace: true });
  };
  const claimMutation = useMutation({
    mutationFn: (id: string) => vnIntakeApi.claimSheet(id),
    onSuccess: (_, id) =>
      navigate('/app/staff/vn-intake/' + encodeURIComponent(id), { state: { fromPipeline: true } }),
    onError: (err) =>
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError')),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['staff', 'rfqs'] }),
  });
  const [selectedRfqId, setSelectedRfqId] = useState('');

  const [noteBody, setNoteBody] = useState('');
  const [selectedSuppliers, setSelectedSuppliers] = useState<string[]>([]);
  const activeDealRoomId = searchParams.get('roomId') ?? '';
  const setActiveDealRoomId = (id: string) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set('roomId', id);
    else next.delete('roomId');
    setSearchParams(next, { replace: true });
  };
  const [pageError, setPageError] = useState<string | null>(null);

  // Campaign draft state
  const [campName, setCampName] = useState('');
  const [campCap, setCampCap] = useState(200);
  const [campCostRaw, setCampCostRaw] = useState('120000');
  const [campRetailRaw, setCampRetailRaw] = useState('210000');
  const [campProductId, setCampProductId] = useState('');

  // Logistics stop state
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [newCarrier, setNewCarrier] = useState('SF Express');
  const [newTrackingNo, setNewTrackingNo] = useState('');
  const [stopShipmentId, setStopShipmentId] = useState('');
  const [stopCode, setStopCode] = useState('INTERNATIONAL_TRANSIT');
  const [stopDesc, setStopDesc] = useState('');
  const [stopLocation, setStopLocation] = useState('');

  const rfqsQuery = useQuery({
    queryKey: ['staff', 'rfqs', assignedOnly],
    queryFn: ({ signal }) => staffApi.listSourcingRequests({ assignedOnly, limit: 40 }, signal),
  });

  const rfqDetailQuery = useQuery({
    queryKey: ['staff', 'rfq-detail', selectedRfqId],
    queryFn: ({ signal }) => staffApi.getSourcingRequestDetail(selectedRfqId, signal),
    enabled: Boolean(selectedRfqId),
  });

  const suppliersQuery = useQuery({
    queryKey: ['staff', 'suppliers'],
    queryFn: ({ signal }) => staffApi.listActiveSuppliers(signal),
  });

  const ordersQuery = useQuery({
    queryKey: ['staff', 'orders', assignedOnly],
    queryFn: ({ signal }) => staffApi.listOrders({ assignedToMe: assignedOnly }, signal),
  });

  const campaignsQuery = useQuery({
    queryKey: ['staff', 'campaigns'],
    queryFn: ({ signal }) => staffApi.listAdminCampaigns({}, signal),
  });

  const productsPickerQuery = useQuery({
    queryKey: ['staff', 'products-picker'],
    queryFn: ({ signal }) => staffApi.listCatalogProductsForPicker(signal),
    enabled: tab === 'campaigns',
  });

  const presetsQuery = useQuery({
    queryKey: ['staff', 'shipping-presets'],
    queryFn: ({ signal }) => staffApi.getShippingPresets(signal),
    enabled: tab === 'logistics',
  });

  const orderShipmentsQuery = useQuery({
    queryKey: ['staff', 'order-shipments', selectedOrderId],
    queryFn: ({ signal }) => staffApi.listOrderShipments(selectedOrderId, signal),
    enabled: Boolean(selectedOrderId && tab === 'logistics'),
  });

  const addNoteMutation = useMutation({
    mutationFn: () => staffApi.addInternalNote(selectedRfqId, noteBody.trim()),
    onSuccess: () => {
      setPageError(null);
      setNoteBody('');
      pushToast(t('staff.sales.noteAddedToast'));
      void rfqDetailQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const inviteMutation = useMutation({
    mutationFn: () => staffApi.inviteSuppliers(selectedRfqId, selectedSuppliers),
    onSuccess: () => {
      setPageError(null);
      setSelectedSuppliers([]);
      pushToast(t('staff.sales.invitedToast'));
      void rfqDetailQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const createCampaignMutation = useMutation({
    mutationFn: () =>
      staffApi.createCampaign({
        name: campName.trim(),
        capacity: campCap,
        costPrice: Number(campCostRaw || '0'),
        retailPrice: Number(campRetailRaw || '0'),
        participantShareRate: 0.4,
        retailerShareRate: 0.4,
        cvcFeeRate: 0.2,
        lines: campProductId ? [{ productId: campProductId, plannedQty: campCap }] : undefined,
      }),
    onSuccess: () => {
      setPageError(null);
      setCampName('');
      pushToast(t('staff.sales.campaignCreatedToast'));
      void campaignsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const publishCampaignMutation = useMutation({
    mutationFn: (id: string) => staffApi.publishCampaign(id),
    onSuccess: () => {
      pushToast(t('admin.campaigns.updatedToast'));
      void campaignsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const createShipmentMutation = useMutation({
    mutationFn: () =>
      staffApi.createOrderShipment(selectedOrderId, {
        carrier: newCarrier.trim(),
        trackingNo: newTrackingNo.trim(),
      }),
    onSuccess: (sh) => {
      setNewTrackingNo('');
      setStopShipmentId(sh.id);
      pushToast(t('supplier.orders.shipmentSavedToast'));
      void orderShipmentsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const addStopMutation = useMutation({
    mutationFn: () =>
      staffApi.addShipmentStop(stopShipmentId, {
        type: stopCode,
        description: stopDesc.trim(),
        location: stopLocation.trim() || undefined,
      }),
    onSuccess: () => {
      setStopDesc('');
      setStopLocation('');
      pushToast(t('staff.sales.stopAddedToast'));
      void orderShipmentsQuery.refetch();
    },
    onError: (err) => {
      setPageError(err instanceof ApiClientError ? err.message : t('errors.unexpectedError'));
    },
  });

  const rfqDetail = rfqDetailQuery.data;
  const canUpdateRfq = !!rfqDetail?.assignedTo && ['OPEN', 'QUOTED'].includes(rfqDetail.status);

  const toggleSupplierSelection = (id: string) => {
    setSelectedSuppliers((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleCreateCampaign = (e: FormEvent) => {
    e.preventDefault();
    if (!campName.trim()) return;
    createCampaignMutation.mutate();
  };

  const pipelinePanel = (
    <div className="space-y-4">
      <Card className="p-4">
        <Switch
          checked={assignedOnly}
          onChange={setAssignedOnly}
          label={t('staff.sales.assignedOnlyToggle')}
        />
      </Card>

      <Card>
        <AsyncStateView
          isLoading={rfqsQuery.isLoading}
          error={rfqsQuery.error}
          isEmpty={(rfqsQuery.data?.items ?? []).length === 0}
          emptyTitle={t('common.noResults')}
          onRetry={() => void rfqsQuery.refetch()}
        >
          {(rfqsQuery.data?.items ?? []).length === 0 ? (
            <EmptyState title={t('common.noResults')} />
          ) : (
            <Table
              rowKey={(r) => r.id}
              rows={rfqsQuery.data?.items ?? []}
              columns={[
                {
                  key: 'no',
                  header: 'RFQ',
                  render: (r) => <span className="font-mono font-bold">{r.requestNo}</span>,
                },
                {
                  key: 'title',
                  header: t('supplier.products.colName'),
                  render: (r) => (
                    <div>
                      <div className="font-bold text-ink">{r.title}</div>
                      <div className="text-[11px] text-muted">{r.buyer.email}</div>
                    </div>
                  ),
                },
                {
                  key: 'assignee',
                  header: t('staff.sales.assignLabel'),
                  render: (r) => r.assignedTo?.email ?? '—',
                },
                {
                  key: 'quotes',
                  header: 'Quotes',
                  align: 'right',
                  render: (r) => String(r.quoteCount),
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
                    const active = ['OPEN', 'QUOTED'].includes(r.status);
                    const converted = r.status === 'CONVERTED' || r.status === 'SELECTED';
                    const claim =
                      active && !r.assignedTo && (!r.intakeStatus || r.intakeStatus === 'NEW');
                    return (
                      <div className="flex flex-wrap justify-end items-center gap-2">
                        {claim ? (
                          <Button
                            size="sm"
                            disabled={claimMutation.isPending}
                            onClick={() => claimMutation.mutate(r.id)}
                          >
                            {t('vnIntake.claimAction')}
                          </Button>
                        ) : active || converted ? (
                          <Link
                            className="font-semibold text-brand"
                            state={{ fromPipeline: true }}
                            to={'/app/staff/vn-intake/' + encodeURIComponent(r.id)}
                          >
                            {converted && r.dealRoomId
                              ? t('staff.sales.enterRoom')
                              : r.intakeStatus === 'CN_QUOTED'
                                ? t('staff.sales.prepareOptions')
                                : t('vnIntake.openSheetAction')}
                          </Link>
                        ) : null}
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setNoteBody('');
                            setSelectedSuppliers([]);
                            setSelectedRfqId(r.id);
                          }}
                        >
                          {t('staff.sales.rfqHistory')}
                        </Button>
                      </div>
                    );
                  },
                },
              ]}
            />
          )}
        </AsyncStateView>
      </Card>
    </div>
  );

  const ordersPanel = (
    <div className="space-y-4">
      {activeDealRoomId ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <CardHeader title="Deal Room" />
            <Button size="sm" variant="secondary" onClick={() => setActiveDealRoomId('')}>
              {t('common.close')}
            </Button>
          </div>
          <SupplierInvitation key={activeDealRoomId} roomId={activeDealRoomId} />
          <DealRoomWorkspace key={activeDealRoomId} roomId={activeDealRoomId} orderCurrency="VND" />
        </Card>
      ) : null}

      <Card>
        <AsyncStateView
          isLoading={ordersQuery.isLoading}
          error={ordersQuery.error}
          onRetry={() => void ordersQuery.refetch()}
        >
          {(ordersQuery.data?.items ?? []).length === 0 ? (
            <EmptyState title={t('common.noResults')} />
          ) : (
            <Table
              rowKey={(r) => r.id}
              rows={ordersQuery.data?.items ?? []}
              columns={[
                {
                  key: 'no',
                  header: 'Order',
                  render: (r) => <span className="font-mono font-bold">{r.orderNo}</span>,
                },
                {
                  key: 'supplier',
                  header: 'Supplier',
                  render: (r) => r.supplierName ?? '—',
                },
                {
                  key: 'amount',
                  header: 'Total',
                  align: 'right',
                  render: (r) =>
                    formatMoney(
                      Number(r.totalAmount),
                      r.currency === 'CNY' ? Currency.CNY : Currency.VND,
                      i18n.language,
                    ),
                },
                {
                  key: 'status',
                  header: t('common.status'),
                  render: (r) => <StatusBadge status={r.status} />,
                },
                {
                  key: 'room',
                  header: 'Deal Room',
                  align: 'right',
                  render: (r) =>
                    r.dealRoomId ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setActiveDealRoomId(r.dealRoomId!)}
                      >
                        Deal Room
                      </Button>
                    ) : (
                      '—'
                    ),
                },
              ]}
            />
          )}
        </AsyncStateView>
      </Card>
    </div>
  );

  const campaignsPanel = (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader title={t('staff.sales.createCampaignTitle')} />
        <form
          onSubmit={handleCreateCampaign}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5"
          noValidate
        >
          <FormField label={t('supplier.products.colName')} required>
            {(props) => (
              <Input {...props} value={campName} onChange={(e) => setCampName(e.target.value)} />
            )}
          </FormField>

          <FormField label={t('supplier.products.colCategory')}>
            {(props) => (
              <Select
                {...props}
                value={campProductId}
                onChange={(e) => setCampProductId(e.target.value)}
                options={[
                  { value: '', label: '—' },
                  ...(productsPickerQuery.data?.items ?? []).map((p) => ({
                    value: p.id,
                    label: `${p.sku} · ${p.name}`,
                  })),
                ]}
              />
            )}
          </FormField>

          <FormField label="Capacity">
            {(props) => (
              <Input
                {...props}
                type="number"
                min={1}
                value={campCap}
                onChange={(e) => setCampCap(Math.max(1, Number(e.target.value) || 1))}
              />
            )}
          </FormField>

          <FormField label="Cost (VND)">
            {(props) => (
              <NumberInput
                {...props}
                currency={Currency.VND}
                value={campCostRaw}
                onChange={setCampCostRaw}
              />
            )}
          </FormField>

          <FormField label="Retail (VND)">
            {(props) => (
              <NumberInput
                {...props}
                currency={Currency.VND}
                value={campRetailRaw}
                onChange={setCampRetailRaw}
              />
            )}
          </FormField>

          <div className="col-span-full">
            <Button
              type="submit"
              disabled={!campName.trim() || createCampaignMutation.isPending}
              loading={createCampaignMutation.isPending}
            >
              {t('admin.campaigns.createDraftAction')}
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <Table
          rowKey={(r) => r.id}
          rows={campaignsQuery.data?.items ?? []}
          columns={[
            { key: 'name', header: t('supplier.products.colName'), render: (r) => r.name },
            { key: 'stage', header: 'Stage', render: (r) => <Badge tone="blue">{r.stage}</Badge> },
            {
              key: 'cap',
              header: 'Committed',
              align: 'right',
              render: (r) => `${r.committed ?? 0} / ${r.capacity}`,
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
                r.status === 'DRAFT' ? (
                  <Button
                    size="sm"
                    onClick={() => publishCampaignMutation.mutate(r.id)}
                    loading={publishCampaignMutation.isPending}
                  >
                    {t('admin.campaigns.publishAction')}
                  </Button>
                ) : null,
            },
          ]}
        />
      </Card>
    </div>
  );

  const logisticsPanel = (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader title={t('staff.sales.addStopHeading')} />
        <FormField label="Order">
          {(props) => (
            <Select
              {...props}
              value={selectedOrderId}
              onChange={(e) => setSelectedOrderId(e.target.value)}
              options={[
                { value: '', label: '—' },
                ...(ordersQuery.data?.items ?? []).map((o) => ({
                  value: o.id,
                  label: `${o.orderNo} (${o.status})`,
                })),
              ]}
            />
          )}
        </FormField>

        {selectedOrderId ? (
          <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 md:grid-cols-2">
            <div className="space-y-3 rounded-md border border-line p-3">
              <h3 className="text-xs font-extrabold text-ink">
                {t('supplier.orders.shipmentCreateHeading')}
              </h3>
              <FormField label={t('supplier.orders.carrierLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={newCarrier}
                    onChange={(e) => setNewCarrier(e.target.value)}
                  />
                )}
              </FormField>
              <FormField label={t('supplier.orders.trackingNoLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={newTrackingNo}
                    onChange={(e) => setNewTrackingNo(e.target.value)}
                  />
                )}
              </FormField>
              <Button
                size="sm"
                disabled={!newTrackingNo.trim() || createShipmentMutation.isPending}
                loading={createShipmentMutation.isPending}
                onClick={() => createShipmentMutation.mutate()}
              >
                {t('supplier.orders.createShipmentAction')}
              </Button>
            </div>

            <div className="space-y-3 rounded-md border border-line p-3">
              <h3 className="text-xs font-extrabold text-ink">
                {t('supplier.orders.addStopHeading')}
              </h3>
              <FormField label="Shipment">
                {(props) => (
                  <Select
                    {...props}
                    value={stopShipmentId}
                    onChange={(e) => setStopShipmentId(e.target.value)}
                    options={[
                      { value: '', label: '—' },
                      ...(orderShipmentsQuery.data?.items ?? []).map((s) => ({
                        value: s.id,
                        label: `${s.carrier} · ${s.trackingNo}`,
                      })),
                    ]}
                  />
                )}
              </FormField>
              <FormField label={t('supplier.orders.stopTypeLabel')}>
                {(props) => (
                  <Select
                    {...props}
                    value={stopCode}
                    onChange={(e) => setStopCode(e.target.value)}
                    options={[
                      ...(presetsQuery.data?.shippingStops ?? []).map((st) => ({
                        value: st.code,
                        label: `${st.code} — ${st.label}`,
                      })),
                      { value: 'OTHER', label: 'OTHER' },
                    ]}
                  />
                )}
              </FormField>
              <FormField label={t('supplier.orders.stopDescLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={stopDesc}
                    onChange={(e) => setStopDesc(e.target.value)}
                  />
                )}
              </FormField>
              <FormField label={t('supplier.orders.stopLocationLabel')}>
                {(props) => (
                  <Input
                    {...props}
                    value={stopLocation}
                    onChange={(e) => setStopLocation(e.target.value)}
                  />
                )}
              </FormField>
              <Button
                size="sm"
                disabled={!stopShipmentId || !stopDesc.trim() || addStopMutation.isPending}
                loading={addStopMutation.isPending}
                onClick={() => addStopMutation.mutate()}
              >
                {t('supplier.orders.addStopAction')}
              </Button>
            </div>
          </div>
        ) : null}
      </Card>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('staff.sales.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('staff.sales.subtitle')}</p>
        </div>
        <Link to="/app/staff/network">
          <Button size="sm" variant="secondary">
            {t('nav.network')}
          </Button>
        </Link>
      </div>

      {pageError ? <Notice variant="danger">{pageError}</Notice> : null}

      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { key: 'pipeline', label: t('staff.sales.tabPipeline'), content: pipelinePanel },
          { key: 'orders', label: t('staff.sales.tabOrders'), content: ordersPanel },
          { key: 'campaigns', label: t('staff.sales.tabCampaigns'), content: campaignsPanel },
          { key: 'logistics', label: t('staff.sales.tabLogistics'), content: logisticsPanel },
        ]}
      />

      <Drawer
        open={Boolean(selectedRfqId)}
        onClose={() => setSelectedRfqId('')}
        title={rfqDetail ? `${rfqDetail.requestNo} — ${rfqDetail.title}` : 'RFQ'}
      >
        {rfqDetail ? (
          <div className="space-y-5 text-xs">
            <div className="rounded-md border border-line bg-surface-alt/50 p-3 space-y-1">
              <div className="font-bold text-ink">{rfqDetail.buyer.email}</div>
              {rfqDetail.content ? <p className="text-muted">{rfqDetail.content}</p> : null}
              <StatusBadge status={rfqDetail.status} />
            </div>

            <div className="space-y-2 rounded-md border border-line p-3">
              {canUpdateRfq && (
                <>
                  {' '}
                  <FormField label={t('staff.sales.internalNoteLabel')}>
                    {(props) => (
                      <Textarea
                        {...props}
                        rows={2}
                        value={noteBody}
                        onChange={(e) => setNoteBody(e.target.value)}
                      />
                    )}
                  </FormField>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={!noteBody.trim() || addNoteMutation.isPending}
                    loading={addNoteMutation.isPending}
                    onClick={() => addNoteMutation.mutate()}
                  >
                    {t('staff.sales.addNoteAction')}
                  </Button>
                </>
              )}

              {rfqDetail.internalNotes.map((n) => (
                <div key={n.id} className="rounded border border-line bg-surface-alt/40 p-2">
                  <div>{n.body}</div>
                  <div className="mt-1 text-[10px] text-muted">
                    {formatDateTime(n.createdAt, i18n.language)}
                  </div>
                </div>
              ))}
            </div>

            {canUpdateRfq && (
              <>
                {' '}
                <div className="space-y-2 rounded-md border border-line p-3">
                  <div className="font-bold text-ink">{t('staff.sales.inviteSuppliersLabel')}</div>
                  <div className="max-h-36 space-y-1.5 overflow-y-auto">
                    {(suppliersQuery.data?.items ?? []).map((sup) => (
                      <Checkbox
                        key={sup.id}
                        label={`${sup.name} (${sup.country})`}
                        checked={selectedSuppliers.includes(sup.id)}
                        onChange={() => toggleSupplierSelection(sup.id)}
                      />
                    ))}
                  </div>
                  <Button
                    size="sm"
                    disabled={selectedSuppliers.length === 0 || inviteMutation.isPending}
                    loading={inviteMutation.isPending}
                    onClick={() => inviteMutation.mutate()}
                  >
                    {t('staff.sales.inviteAction')}
                  </Button>
                </div>
              </>
            )}

            {(rfqDetail.quotes ?? []).length > 0 ? (
              <div className="space-y-2 rounded-md border border-line p-3">
                <div className="font-bold text-ink">Quotes ({rfqDetail.quotes?.length})</div>
                {(rfqDetail.quotes ?? []).map((qt) => (
                  <div key={qt.id} className="rounded border border-line p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <strong>{qt.supplier.name}</strong>
                      <StatusBadge status={qt.status} />
                    </div>
                    <div>
                      {formatMoney(Number(qt.unitPrice), qt.currency, i18n.language)} · MOQ {qt.moq}{' '}
                      · {qt.leadTimeDays}d
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
